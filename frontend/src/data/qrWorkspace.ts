/**
 * What the QR labels page decides, with no Vue and no DOM in it: which
 * printers can print a QR label, what the selected printer says about itself
 * and its roll, where the admin is in compose → preview → send → check, and
 * how a reply from the server is put into words.
 *
 * The at-most-once protocol itself (one idempotency key per physical label)
 * lives in `qrPrintIntent.ts` and is not touched here: this module only reads
 * the outcome codes it produces.
 */
import type { PingResult, Printer, PrinterDeviceStatus, PrinterStatus, PrintLog } from '../api/types';
import { pillFor, warningSuffix } from './printerPill';
import { printerMediaMismatch } from './printerSettings';
import { qrOutcome, type QrOutcome } from './qrPrintIntent';
import { RESULTS, resultOf } from './adminResults';
import { printProblem } from './adminOverview';
import { printFailure } from './printerStatus';

// ── printers and rolls ──────────────────────────────────────────────────────

/** The one profile the QR workflow supports (server: `require_brother`). */
export function qrPrinters<P extends Pick<Printer, 'protocol' | 'model'>>(printers: readonly P[]): P[] {
  return printers.filter(printer => printer.protocol === 'brother_ql' && printer.model === 'QL-1110NWBc');
}

export type QrRollId = 'DK-2246' | 'DK-2205';

export interface QrRoll {
  id: QrRollId;
  /** Nominal width, as printed on the box. */
  widthMm: number;
  /** Printable dots across the roll at 300 dpi (server: `MEDIA`). */
  dots: number;
  label: string;
}

export const QR_ROLLS: readonly QrRoll[] = [
  { id: 'DK-2246', widthMm: 103, dots: 1200, label: 'DK-2246 · 103 mm continuous' },
  { id: 'DK-2205', widthMm: 62, dots: 696, label: 'DK-2205 · 62 mm continuous' },
];

const rollById = (id: unknown) => QR_ROLLS.find(roll => roll.id === id);

export const QR_LENGTH_MIN = 30;
export const QR_LENGTH_MAX = 200;

/** A length the server will accept. The field can hold text while it is being typed. */
export function qrLengthValid(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= QR_LENGTH_MIN && value <= QR_LENGTH_MAX;
}

export interface QrLabelShape {
  widthMm: number;
  /** `null` while the length field holds nothing usable. */
  lengthMm: number | null;
  /** Width over height of the bitmap that would print, for `aspect-ratio`. */
  ratio: number;
}

/** The outline of the label before there is a preview: roll width by length. */
export function qrLabelShape(media: unknown, length: unknown): QrLabelShape {
  const roll = rollById(media) ?? QR_ROLLS[0]!;
  const lengthMm = qrLengthValid(length) ? length : null;
  const heightDots = ((lengthMm ?? 60) * 300) / 25.4;
  return { widthMm: roll.widthMm, lengthMm, ratio: roll.dots / heightDots };
}

// ── what the printer says ───────────────────────────────────────────────────

export type QrLed = 'ok' | 'warn' | 'bad' | 'idle';

export interface QrPrinterState {
  led: QrLed;
  /** Working on something: being checked, busy or printing. */
  pulse: boolean;
  /** "Ready", "Offline", "Cover open", "Checking…", "Not checked". */
  state: string;
  /** What to do about it, or why it is not known. Empty when there is nothing to add. */
  detail: string;
}

/** The server's word for a ping it skipped because a job holds the printer. */
const BUSY = 'Printer busy; status check skipped';

/**
 * A status read in the shape of a ping, so one function (`pillFor`, the
 * reading Print and Kiosk show) words both.
 */
export function statusAsPing(status: PrinterStatus): PingResult {
  const error = status.online ? '' : status.connection_state === 'busy' ? BUSY : 'Printer unreachable';
  return { printer_id: status.printer_id, ok: status.online, ms: null, error, device_status: status.device_status };
}

const capitalise = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

const ADVICE: Record<string, string> = {
  offline: 'The printer does not answer on the network. You can still preview the label.',
  'cover open': 'Close the cover before sending.',
  'no labels': 'Load a roll before sending.',
  'printer error': 'Look at the printer for a jam or a blinking light before sending.',
  busy: 'Another job holds the printer right now.',
};

/**
 * The selected printer in words. `status` is this page's own read
 * (`GET /api/printers/{id}/status`); until it answers, `ping` is what the
 * shell last heard (`undefined` never checked, `null` being checked).
 * Advisory only: nothing here ever blocks a send.
 */
export function qrPrinterState(input: {
  status?: PrinterStatus | null;
  ping?: PingResult | null;
  checking?: boolean;
}): QrPrinterState {
  const checking = input.checking === true;
  const source = input.status ? statusAsPing(input.status) : input.ping;
  const pill = pillFor(source);
  switch (pill.tone) {
    case 'muted':
      return checking
        ? { led: 'idle', pulse: true, state: 'Checking…', detail: '' }
        : { led: 'idle', pulse: false, state: 'Not checked', detail: '' };
    case 'checking':
      return { led: 'idle', pulse: true, state: 'Checking…', detail: '' };
    case 'danger':
      return { led: 'bad', pulse: checking, state: capitalise(pill.label), detail: ADVICE[pill.label] ?? '' };
    case 'warn': {
      // Busy and printing are a printer doing its job, not a fault; only low supplies turn the
      // LED amber, as on every admin page (printerState).
      const working = /^(busy|printing)/i.test(pill.label);
      return {
        led: warningSuffix(source?.device_status?.warnings) ? 'warn' : 'ok',
        pulse: working || checking,
        state: capitalise(pill.label),
        detail: ADVICE[pill.label] ?? '',
      };
    }
    default: {
      const ready = source?.device_status?.state === 'ready';
      const detail = ready
        ? ''
        : input.status && !input.status.snmp_enabled
          ? 'Status monitoring is off for this printer, so its state and roll are not read.'
          : 'The printer answers, but has not reported its own state.';
      return { led: 'ok', pulse: checking, state: ready ? 'Ready' : 'Online', detail };
    }
  }
}

export interface QrLoadedRoll {
  /** False when the printer reported no width: offline, monitoring off, or no roll. */
  known: boolean;
  /** "62 mm continuous", as the printer reports it. */
  text: string;
  /** The supported roll that reading means, if it is one. */
  roll: QrRollId | null;
}

const MEDIA_WORDS: Record<string, string> = { continuous: 'continuous', die_cut: 'die-cut' };

export function qrLoadedRoll(
  device: Pick<PrinterDeviceStatus, 'media_width_mm' | 'media_type'> | null | undefined,
): QrLoadedRoll {
  const width = device?.media_width_mm;
  if (width === null || width === undefined) return { known: false, text: '', roll: null };
  const type = device?.media_type ?? null;
  const word = type ? (MEDIA_WORDS[type] ?? '') : '';
  const roll = QR_ROLLS.find(candidate => !printerMediaMismatch(candidate.id, width, type))?.id ?? null;
  return { known: true, text: word ? `${width} mm ${word}` : `${width} mm`, roll };
}

export interface QrRollCheck {
  tone: 'ok' | 'warn' | 'muted';
  text: string;
  /** The supported roll the printer reports instead of the selected one. */
  suggest: QrRollId | null;
}

/** The selected roll against what the printer reports. Advice, never a gate. */
export function qrRollCheck(selected: string, loaded: QrLoadedRoll): QrRollCheck {
  if (!loaded.known) {
    return { tone: 'muted', text: 'The printer has not reported its roll. Look at the roll before sending.', suggest: null };
  }
  if (loaded.roll === selected) {
    return { tone: 'ok', text: `The printer reports ${loaded.text}: ${selected} is loaded.`, suggest: null };
  }
  if (loaded.roll) {
    return { tone: 'warn', text: `The printer reports ${loaded.text}. That is ${loaded.roll}, not ${selected}.`, suggest: loaded.roll };
  }
  return {
    tone: 'warn',
    text: `The printer reports ${loaded.text}. QR labels need a DK-2246 or DK-2205 continuous roll.`,
    suggest: null,
  };
}

// ── the fields ──────────────────────────────────────────────────────────────

/** The server limits QR contents in UTF-8 bytes, not characters. */
export const QR_SCAN_MAX_BYTES = 512;

export function utf8Length(text: string): number {
  return new TextEncoder().encode(text).length;
}

/** Counted exactly as sent: nothing is trimmed, spaces are payload. */
export function qrScanSize(text: string): { bytes: number; over: boolean } {
  const bytes = utf8Length(text);
  return { bytes, over: bytes > QR_SCAN_MAX_BYTES };
}

// ── where the admin is ──────────────────────────────────────────────────────

export type QrStepKey = 'compose' | 'preview' | 'send' | 'check';

export interface QrFlow {
  /** QR contents are filled in. */
  hasScan: boolean;
  /** A preview of exactly what the form holds now is on screen. */
  hasPreview: boolean;
  /** The form changed after the last preview. */
  stale: boolean;
  /** A send is in flight. */
  sending: boolean;
  /** A label was submitted and the request is not closed yet. */
  activeIntent: boolean;
  /** That label may have printed, so the physical label has to be looked at. */
  needsCheck: boolean;
}

/** The next thing to do. */
export function qrStep(flow: QrFlow): QrStepKey {
  if (flow.activeIntent) return flow.needsCheck ? 'check' : 'send';
  if (flow.sending || flow.hasPreview) return 'send';
  return flow.hasScan ? 'preview' : 'compose';
}

const STEPS: readonly { key: QrStepKey; label: string }[] = [
  { key: 'compose', label: 'Compose' },
  { key: 'preview', label: 'Preview' },
  { key: 'send', label: 'Send' },
  { key: 'check', label: 'Check' },
];

export interface QrStepView {
  key: QrStepKey;
  label: string;
  state: 'done' | 'current' | 'todo';
}

export function qrSteps(flow: QrFlow): QrStepView[] {
  const at = STEPS.findIndex(step => step.key === qrStep(flow));
  return STEPS.map((step, index) => ({ ...step, state: index < at ? 'done' : index === at ? 'current' : 'todo' }));
}

/** The line beside the Send button: why it is off, or what pressing it means. */
export function qrSendHint(flow: QrFlow): string {
  if (!flow.hasScan) return 'Enter the QR contents, then preview the label.';
  if (flow.stale) return 'The label changed after the preview. Preview it again to send.';
  if (!flow.hasPreview) return 'Preview the label to enable sending.';
  return 'Sends exactly one label. Sent means the data was transferred; the roll and the printed label are not confirmed automatically.';
}

// ── replies ─────────────────────────────────────────────────────────────────

const NOTHING = 'Something went wrong.';

/** An error as its message: no "Error: " prefix, never an empty line. */
export function errorText(error: unknown): string {
  if (error instanceof Error) return error.message || NOTHING;
  return typeof error === 'string' && error ? error : NOTHING;
}

export interface QrSendReply {
  /** What is known about the physical label; recorded on the print intent. */
  code: QrOutcome;
  message: string;
  /** The print history entry, when the server named one. */
  logId: number | null;
  sessionExpired: boolean;
}

const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' ? (value as Record<string, unknown>) : null;

/**
 * Reads the answer to `POST /api/qr-labels`. A reply that proves nothing
 * about the label (an expired session, a proxy's HTML page) stays `unknown`:
 * an earlier attempt with the same key may have printed.
 */
export function qrSendReply(status: number, bodyText: string): QrSendReply {
  let result: unknown = null;
  let readable = true;
  try {
    result = JSON.parse(bodyText);
  } catch {
    readable = false;
  }
  const ok = status >= 200 && status < 300;
  const code = qrOutcome(ok, result);
  const body = record(result);
  const detail = ok ? body : record(body?.detail);
  const logId = typeof detail?.log_id === 'number' && Number.isSafeInteger(detail.log_id) ? detail.log_id : null;
  const said = typeof detail?.message === 'string' && detail.message.trim() ? detail.message : '';

  if (status === 401) {
    return {
      code,
      logId,
      sessionExpired: true,
      message:
        'Your admin session has expired, so the server refused this request and sent nothing for it. ' +
        'If this repeats an earlier send, that one may still have printed: look at the printer.',
    };
  }
  let message: string;
  if (!readable) {
    message =
      `The server's reply could not be read (HTTP ${status}). The label may or may not have been sent. ` +
      'Check the same request before starting another attempt.';
  } else if (code === 'sent') {
    message = said || 'Sent to printer; check physical label.';
  } else if (!ok) {
    message = said ? printFailure(said) : 'Request failed. Check the printer before starting another attempt.';
  } else {
    message = 'No delivery result received. Check the same request before starting another attempt.';
  }
  return { code, message, logId, sessionExpired: false };
}

/** A send that threw: no reply at all, or an error before anything left the browser. */
export function qrSendFailure(error: unknown): string {
  const name = error instanceof Error ? error.name : '';
  if (name === 'AbortError' || name === 'TimeoutError') {
    return 'No reply within 60 seconds. The label may have been sent: check the same request, then look at the printer.';
  }
  if (error instanceof TypeError) {
    return 'The server could not be reached. If the request got through, the label may have been sent: check the same request before starting another attempt.';
  }
  return errorText(error);
}

/** A preview never reaches a printer, so its failures are only ever about the label. */
export function qrPreviewFailure(status: number, detail: string): { message: string; sessionExpired: boolean } {
  if (status === 401) {
    return { message: 'Your admin session has expired. Nothing was sent to the printer.', sessionExpired: true };
  }
  return { message: detail, sessionExpired: false };
}

/** A preview that threw: the request never got an answer. */
export function qrPreviewError(error: unknown): string {
  if (error instanceof TypeError) return 'The server could not be reached, so there is no preview. Nothing was sent to the printer.';
  return errorText(error);
}

// ── the outcome banner ──────────────────────────────────────────────────────

export interface QrBanner {
  tone: 'ok' | 'danger' | 'warn' | 'info';
  /** The state in a word or two. */
  chip: string;
  /** What to do next. */
  title: string;
  /** `status` is read politely, `alert` at once. */
  live: 'status' | 'alert';
  /** PrimeIcons classes. */
  icon: string;
  /** The Print history filter that shows this attempt. */
  historyStatus: 'sent' | 'error' | 'uncertain' | null;
}

const UNKNOWN_TITLES: Partial<Record<QrOutcome, string>> = {
  uncertain: 'Sending had started. Check the printer before sending again.',
  in_progress_or_unknown: 'The request is still running or was interrupted. Check the printer first.',
  key_conflict: 'This request does not match the one sent before. Check the printer first.',
  unknown: 'No clear answer came back. Check the printer before sending again.',
};

export function qrOutcomeBanner(code: QrOutcome, sessionExpired = false): QrBanner {
  if (code === 'sent') {
    return { tone: 'ok', chip: RESULTS.sent.word, title: 'Check the physical label', live: 'status', icon: 'pi pi-check-circle', historyStatus: 'sent' };
  }
  if (code === 'error_not_sent') {
    return {
      tone: 'danger', chip: RESULTS.notSent.word, title: 'Nothing was printed. It is safe to try again.',
      live: 'alert', icon: 'pi pi-times-circle', historyStatus: 'error',
    };
  }
  return {
    tone: 'warn',
    // Print history files this attempt under the same word.
    chip: sessionExpired ? 'Session expired' : RESULTS.unconfirmed.word,
    title: sessionExpired ? 'Sign in again, then look at the printer' : (UNKNOWN_TITLES[code] ?? UNKNOWN_TITLES.unknown!),
    live: 'alert',
    icon: 'pi pi-exclamation-triangle',
    historyStatus: 'uncertain',
  };
}

/** A failure with no submitted request behind it: a preview, or a send that never left the browser. */
export function qrProblemBanner(kind: 'preview' | 'send', sessionExpired = false): QrBanner {
  if (sessionExpired) {
    return {
      tone: 'warn', chip: 'Session expired', title: 'Sign in again to continue',
      live: 'alert', icon: 'pi pi-exclamation-triangle', historyStatus: null,
    };
  }
  return {
    tone: 'danger',
    chip: kind === 'preview' ? 'Preview failed' : 'Not sent',
    title: 'Nothing was sent to the printer',
    live: 'alert',
    icon: 'pi pi-times-circle',
    historyStatus: null,
  };
}

/** While "Check same request" is asking the server again. */
export const QR_CHECKING_BANNER: QrBanner = {
  tone: 'info', chip: 'Checking', title: 'Asking the server about this request…',
  live: 'status', icon: 'pi pi-spinner pi-spin', historyStatus: null,
};

// ── a printer from a link ───────────────────────────────────────────────────

/**
 * `#qr-labels?printer=<id>`: which printer to select, or why not. `frozen`
 * means a request is in flight or a sent label is waiting to be checked;
 * changing the printer then would change a submitted request.
 */
export function qrPreselect(wanted: unknown, printerIds: readonly number[], frozen: boolean): { id: number | null; note: string } {
  const id = typeof wanted === 'number' ? wanted : typeof wanted === 'string' && /^\d+$/.test(wanted) ? Number(wanted) : NaN;
  if (!Number.isSafeInteger(id) || id <= 0) return { id: null, note: '' };
  if (!printerIds.includes(id)) {
    return { id: null, note: 'The link asked for a printer that is not a Brother QL-1110NWBc, so it cannot print QR labels.' };
  }
  if (frozen) {
    return { id: null, note: 'Finish checking the label that was just sent before switching to another printer.' };
  }
  return { id, note: '' };
}

// ── recent labels ───────────────────────────────────────────────────────────

export interface QrRecentRow {
  id: number;
  ts: string;
  scan: string;
  /** A roll this page can select again; empty for anything else. */
  media: QrRollId | '';
  printer: string;
  reference: string;
  operator: string;
  /** Sent through the machine API rather than from this page. */
  viaApi: boolean;
  tone: 'ok' | 'warn' | 'danger' | 'muted';
  result: string;
  /** What the server stored, as it stored it. The page shows `problem`. */
  error: string;
  /** Why it did not go through, in the words Overview and Print history use (`printProblem`); empty for a label that was sent. */
  problem: string;
}

type RecentSource = Pick<
  PrintLog,
  'id' | 'ts' | 'label_kind' | 'qr_scan' | 'media_code' | 'source_reference' | 'printer_name' | 'operator' | 'operator_source' | 'status' | 'error'
>;

function resultFields(status: string): Pick<QrRecentRow, 'tone' | 'result'> {
  const known = resultOf(status);
  return known ? { tone: known.tone, result: known.word } : { tone: 'muted', result: status || 'Unknown' };
}

/** The QR rows of a history page (newest first, as the API returns them). */
export function qrRecentRows(logs: readonly RecentSource[], limit = 6): QrRecentRow[] {
  return logs
    .filter(log => log.label_kind === 'qr')
    .slice(0, Math.max(0, limit))
    .map(log => ({
      id: log.id,
      ts: log.ts,
      scan: log.qr_scan,
      media: rollById(log.media_code)?.id ?? '',
      printer: log.printer_name,
      reference: log.source_reference,
      operator: log.operator,
      viaApi: log.operator_source === 'api',
      // The words and tones every admin page uses for a print's result (adminResults.ts).
      ...resultFields(log.status),
      error: log.error,
      problem: printProblem(log),
    }));
}
