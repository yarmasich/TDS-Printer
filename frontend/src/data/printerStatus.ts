/**
 * How the admin reads a printer's state.
 *
 * `pillFor` (printerPill.ts) is the reading Print and Kiosk show their
 * operators; this module turns the same reading into what the admin draws
 * with it — an LED, a chip and a sentence — so the Printers list, a
 * printer's detail block, the settings dialog and the Overview cannot
 * disagree.
 *
 * Admin only: the printers store, which Print and Kiosk load too, must not
 * import it. What the store needs (the last SNMP reading, a status check read
 * as a ping, the bounded fan-out) lives in printerReading.ts and is
 * re-exported here.
 */
import type { PingResult } from '@/api/types';
import { pillFor, warningSuffix } from './printerPill';

export {
  DEVICE_READING_MAX_AGE_MS, pingFromStatus, runLimited, withDeviceReading, type DeviceReading,
} from './printerReading';

export type StateLed = 'ok' | 'warn' | 'bad' | 'idle';
/** The tones of `StatusChip` a printer state uses. */
export type StateTone = 'ok' | 'warn' | 'danger' | 'accent' | 'muted';
export type StateKind = 'unknown' | 'checking' | 'offline' | 'fault' | 'busy' | 'warning' | 'ready' | 'online';

export interface PrinterStateView {
  kind: StateKind;
  /** "Ready", "Online", "Offline", "Cover open", "Printing", "Ready · ribbon low", "Checking…", "Not checked". */
  label: string;
  led: StateLed;
  /** Working on something right now: checking, printing or busy. */
  pulse: boolean;
  tone: StateTone;
  /** Why, or what to do about it; empty when there is nothing to add. */
  advice: string;
}

type Ping = PingResult | null | undefined;

const capitalise = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** "[Errno 61] Connection refused" is the server's socket error; the number helps nobody. */
const socketReason = (error: string) => error.replace(/^\[Errno -?\d+\]\s*/, '').trim().replace(/[.\s]+$/, '');

function offlineAdvice(error: string): string {
  const reason = socketReason(error);
  return reason ? `It did not answer on the network (${reason}).` : 'It did not answer on the network.';
}

/** How the server words a print that failed on the socket: `send to 10.0.0.5:9100 failed: …`. */
const SOCKET_FAILURE = /^(connect|send) to \S+ failed: ([\s\S]*?)(?:\.\s+(Outcome unknown[\s\S]*))?$/;

/**
 * How it words a QR label that failed (server/app/printer_brother.py):
 * `Brother transport: <reason>. Nothing sent.` when no byte left, or
 * `… Outcome unknown; check physical label before retrying.` once one did.
 */
const BROTHER_FAILURE = /^Brother transport:\s*([\s\S]*?)[.\s]*\s(Nothing sent\.|Outcome unknown[\s\S]*)$/;

/** The server's own sentence for a send that waited too long for the printer: it says itself that nothing was sent. */
const SAYS_NOTHING_SENT = /\bnothing was sent\b/i;

/**
 * Why a print did not go through, in the words the Printers page uses. The
 * server stores its socket error ("send to 192.168.0.250:9100 failed:
 * [Errno 64] Host is down", or for a QR label "Brother transport: [Errno 64]
 * Host is down. Nothing sent."): the address is the printer's own and the
 * errno helps nobody, but the reason and what the server says about the
 * outcome ("Nothing sent.", "Outcome unknown; …") stay. Anything that is
 * not one of those forms is returned unchanged.
 */
export function printFailure(error: string): string {
  const text = error.trim();
  const brother = BROTHER_FAILURE.exec(text);
  if (brother) {
    const [, raw = '', outcome = ''] = brother;
    const reason = socketReason(raw);
    const cutOff = outcome.startsWith('Outcome unknown');
    if (!cutOff && SAYS_NOTHING_SENT.test(reason)) return `${reason}.`;
    const lead = cutOff ? 'The connection broke while the label was being sent' : 'The printer did not answer';
    return `${reason ? `${lead} (${reason})` : lead}. ${outcome}`;
  }
  const match = SOCKET_FAILURE.exec(text);
  if (!match) return error;
  const [, verb, raw = '', outcome] = match;
  const reason = socketReason(raw);
  // Older servers wrote "send to" for a printer that never answered; only a
  // cut-off send carries the warning that the label may have printed.
  const lead = verb === 'send' && outcome ? 'The connection broke while the label was being sent' : 'The printer did not answer';
  const sentence = reason ? `${lead} (${reason})` : lead;
  return outcome ? `${sentence}. ${outcome}` : sentence;
}

/** A printer's state as the admin shows it. `null` = being checked, `undefined` = never checked. */
export function printerState(ping: Ping): PrinterStateView {
  const pill = pillFor(ping);
  if (pill.tone === 'muted') return { kind: 'unknown', label: 'Not checked', led: 'idle', pulse: false, tone: 'muted', advice: '' };
  if (pill.tone === 'checking' || !ping) return { kind: 'checking', label: 'Checking…', led: 'idle', pulse: true, tone: 'muted', advice: '' };
  if (pill.tone === 'danger') {
    return pill.label === 'offline'
      ? { kind: 'offline', label: 'Offline', led: 'bad', pulse: false, tone: 'danger', advice: offlineAdvice(ping.error) }
      : { kind: 'fault', label: capitalise(pill.label), led: 'bad', pulse: false, tone: 'danger', advice: pill.title ?? '' };
  }
  if (pill.tone === 'warn') {
    const working = /^(busy|printing)/i.test(pill.label);
    // Busy and printing are a printer doing its job; only low supplies are a warning.
    const low = warningSuffix(ping.device_status?.warnings) !== '';
    return {
      kind: low ? 'warning' : 'busy',
      label: capitalise(pill.label),
      led: low ? 'warn' : 'ok',
      pulse: working,
      tone: low ? 'warn' : 'accent',
      advice: pill.title ?? '',
    };
  }
  const state = ping.device_status?.state;
  if (state === 'ready') return { kind: 'ready', label: 'Ready', led: 'ok', pulse: false, tone: 'ok', advice: '' };
  return {
    kind: 'online', label: 'Online', led: 'ok', pulse: false, tone: 'ok',
    advice: state === 'unknown' ? 'It answers on the network, but did not report its state over SNMP.' : '',
  };
}

/**
 * A state with warnings ("Ready · ribbon low · labels low") may take two
 * lines where it is shown in a narrow place; it breaks between its phrases,
 * never inside one ("labels" / "low").
 */
export function keepPhrases(label: string): string {
  return label.split(' · ').map(phrase => phrase.replace(/ /g, '\u00a0')).join(' · ');
}

// ── what the printer reported, in words ─────────────────────────────────────

export interface DeviceFacts {
  /** The roll the printer detected: "103 mm continuous"; empty when it reports none. */
  media: string;
  /** Lifetime media length: "1,204 m"; empty when not reported. */
  counter: string;
  /** When the printer was read (an ISO time for `formatWhen`); empty when it was not. */
  checkedAt: string;
  /** How fast it answered on the network: "4 ms"; empty when it did not. */
  latency: string;
}

export function deviceFacts(ping: Ping): DeviceFacts {
  const device = ping?.device_status;
  const width = device?.media_width_mm;
  const type = device?.media_type && device.media_type !== 'unknown' ? ` ${device.media_type.replace(/_/g, ' ')}` : '';
  return {
    media: typeof width === 'number' ? `${width} mm${type}` : '',
    counter: typeof device?.counter === 'number' ? `${device.counter.toLocaleString('en-US')} m` : '',
    checkedAt: device?.checked_at ?? '',
    latency: ping?.ok && typeof ping.ms === 'number' ? `${ping.ms} ms` : '',
  };
}
