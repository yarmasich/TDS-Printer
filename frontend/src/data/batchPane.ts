/**
 * What the batch pane ("This batch") shows and asks, as data, so node can
 * test it (tests/batch-pane.test.mjs). The pane's components only render
 * these views and call the print session; nothing here sends.
 *
 * - The header count, each destination group's head and note, folded runs.
 * - The attention blocks, pinned in this order: labels that may have printed,
 *   the result of the last attempt, leftovers (kiosk), a note after "Print
 *   again". Words come from data/printOutcome.ts (the spec's exact sentences).
 * - The footer: the in-place question, live progress, the printer choice,
 *   the soft hold, or the Print button (data/printPlan.ts printButton).
 * - The one-column bar, the badge step's sentences, the Recent drawer rows.
 * - Two gates: the Ctrl/Cmd+Enter shortcut, and CONFIRM_INERT_MS for a
 *   control that appears under a finger.
 */
import type { CartItem, Project } from '@/api/types';
import type { PrintResultState } from '@/composables/useBatchPrint';
import { groupState, type BatchFold, type BatchGroup, type BatchRow, type BatchView, type ChoiceNeeded, type PrinterRef, type UncertainRow } from './batchView';
import { CONFIRM_INERT_MS, type PrintButtonState, type PrintHold, type ReviewQuestion } from './printPlan';
import {
  clockTime, lostBlock, notSentBlock, rangeText, sentBlock, STORE_UNREAD_MARK, uncertainBlock, unreadableBlock,
  type NotSent, type Outcome, type OutcomeLabel,
} from './printOutcome';
import { printAgainIds, type RecentBatch, type RecentLabel } from './recentBatches';
import { ledFor, type BarDestination, type LedTone } from './operatorShell';

/** The all-sent block folds into the strip on the kiosk after this long. */
export const SENT_FOLD_KIOSK_MS = 90_000;

/**
 * Another component (a result row's "Resolve", the last-batch strip) asks the
 * pane to show itself: in one column the sheet opens, and the block named by
 * `focus` takes the focus.
 */
export const BATCH_SHOW_EVENT = 'tds-batch-show';
/** A block to focus, or 'recent' to open the Recent drawer (the last-batch strip's "Details"). */
export type BatchFocus = 'unconfirmed' | 'leftover' | 'result' | 'recent';

export function showBatch(focus?: BatchFocus, target: EventTarget | null = typeof document === 'undefined' ? null : document) {
  target?.dispatchEvent(new CustomEvent(BATCH_SHOW_EVENT, { detail: { focus } }));
}

/** The kiosk's idle reset (or anyone) closes the batch sheet and Recent. The badge step is closed by the session. */
export const BATCH_HIDE_EVENT = 'tds-batch-hide';

export function hideBatch(target: EventTarget | null = typeof document === 'undefined' ? null : document) {
  target?.dispatchEvent(new CustomEvent(BATCH_HIDE_EVENT));
}

const labels = (n: number) => `${n} ${n === 1 ? 'label' : 'labels'}`;

function names(list: string[]): string {
  if (list.length <= 1) return list[0] ?? '';
  return `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
}

// ── header ──────────────────────────────────────────────────────────────

/** "5 labels", "3 labels · 1 to check", "1 to check" or "empty". */
export function countLine(view: Pick<BatchView, 'queued' | 'printing' | 'uncertain'>): string {
  const count = view.queued + view.printing;
  const check = view.uncertain.length;
  const parts: string[] = [];
  if (count) parts.push(labels(count));
  if (check) parts.push(`${check} to check`);
  return parts.length ? parts.join(' · ') : 'empty';
}

// ── groups ──────────────────────────────────────────────────────────────

export interface GroupHead {
  title: string;
  /** The printer's state in words ("Ready", "Cover open"); '' without a printer. */
  word: string;
  led: LedTone;
  pulse: boolean;
  /** Queued labels in the group. */
  count: number;
  /** What to do about it: a fault's remedy, or why the group cannot print. */
  remedy: string;
  /** A faulted printer: "Check again" makes one fresh ping. */
  checkable: boolean;
  printerId: number | null;
}

export interface GroupContext {
  stationName?: string;
  /** The cart rows, for the template name of a group that cannot print. */
  items?: Pick<CartItem, 'id' | 'template_name'>[];
}

export function groupHead(group: BatchGroup, context: GroupContext = {}): GroupHead {
  const base = { count: group.count, pulse: false, checkable: false, printerId: null as number | null, word: '', remedy: '' };
  if (group.printer) {
    const led = ledFor({ tone: group.tone });
    return {
      ...base, title: group.printer.name, word: group.stateWord, led: led.tone, pulse: led.pulse,
      remedy: group.remedy, checkable: group.held, printerId: group.printer.id,
    };
  }
  if (group.needsChoice) return { ...base, title: 'Choose a printer', led: 'warn' };
  const discipline = group.rows[0]?.discipline || 'This discipline';
  const firstId = group.rows[0]?.ids[0];
  const template = context.items?.find(i => i.id === firstId)?.template_name ?? '';
  const station = context.stationName || 'this station';
  switch (group.problem) {
    case 'noTemplate':
      return { ...base, title: 'No label template', led: 'bad', remedy: `${discipline} has no label template. Ask an administrator.` };
    case 'notAllowed':
      return {
        ...base, title: 'No printer for this station', led: 'bad',
        remedy: template
          ? `None of the printers for ${template} is allowed on ${station}. Ask an administrator.`
          : `None of this template's printers is allowed on ${station}. Ask an administrator.`,
      };
    default:
      return { ...base, title: 'No printer', led: 'bad', remedy: 'No printer is set for this label template. Ask an administrator.' };
  }
}

/**
 * Owner decision 7: a printer fault is said once. While the notice row under
 * the bar states the fault of printer `noticed`, with its own "Check again",
 * that printer's group keeps its LED and state word and drops the remedy and
 * its second "Check again". Any other printer's group still says its fault.
 */
export function saidOnce(head: GroupHead, noticed: number | null | undefined): GroupHead {
  if (noticed == null || head.printerId !== noticed || !head.checkable) return head;
  return { ...head, remedy: '', checkable: false };
}

export interface HoldView {
  /** One short line per held printer: what blocks Print; the remedy only when the notice row does not say it. */
  lines: { key: string; title: string; remedy: string }[];
  /** The printers the hold's own "Check again" asks; empty when the notice row has the only one. */
  checkIds: number[];
}

/** The soft hold in place of Print, with the notice row's printer said once (see saidOnce). */
export function holdView(holds: readonly (PrintHold & { printerId: number | null })[], noticed: number | null | undefined): HoldView {
  const said = (h: { printerId: number | null }) => noticed != null && h.printerId === noticed;
  return {
    lines: holds.map(h => ({ key: h.printer, title: h.title, remedy: said(h) ? '' : h.remedy })),
    checkIds: holds.filter(h => !said(h)).map(h => h.printerId).filter((id): id is number => id != null),
  };
}

/** "2 labels are from 16K-EW-HL": rows in this group from another site. */
export function groupNote(group: Pick<BatchGroup, 'rows'>): string {
  const other = group.rows.filter(r => r.otherSite);
  if (!other.length) return '';
  const n = other.reduce((sum, r) => sum + r.copies, 0);
  const where = [...new Set(other.map(r => r.discipline).filter(Boolean))];
  return `${labels(n)} ${n === 1 ? 'is' : 'are'} from ${names(where)}`;
}

export type GroupLine =
  | { kind: 'row'; row: BatchRow }
  | { kind: 'fold'; key: string; text: string; open: boolean; rows: BatchRow[]; fold: BatchFold };

/** The group's rows with runs of more than six consecutive cables folded ("7.1 to 7.36 · 36 labels"). */
export function groupLines(group: Pick<BatchGroup, 'key' | 'rows' | 'folded'>, open: ReadonlySet<string>): GroupLine[] {
  const lines: GroupLine[] = [];
  let i = 0;
  while (i < group.rows.length) {
    const fold = group.folded.find(f => f.from === i);
    if (fold) {
      const key = `${group.key}|${fold.first}|${fold.last}`;
      lines.push({
        kind: 'fold', key, fold, open: open.has(key),
        text: `${fold.first} to ${fold.last} · ${labels(fold.count)}`,
        rows: group.rows.slice(fold.from, fold.to + 1),
      });
      i = fold.to + 1;
    } else {
      lines.push({ kind: 'row', row: group.rows[i]! });
      i++;
    }
  }
  return lines;
}

/** Queued labels that were already sent today: they print again (a "Reprint" chip; the Reason picker asks). */
export function reprintIds(view: Pick<BatchView, 'groups'>, sentToday: (labelId: number) => number | null): Set<number> {
  const out = new Set<number>();
  for (const group of view.groups) {
    for (const row of group.rows) {
      if (row.status === 'queued' && row.labelId != null && sentToday(row.labelId) != null) out.add(row.labelId);
    }
  }
  return out;
}

/** A queued label of a project that needs a badge: the Operator picker reads "Badge at print". */
export function badgeAtPrint(items: Pick<CartItem, 'status' | 'project_name'>[], projects: Pick<Project, 'name' | 'require_rfid'>[]): boolean {
  const badge = new Set(projects.filter(p => p.require_rfid).map(p => p.name));
  return items.some(i => i.status === 'queued' && badge.has(i.project_name));
}

/**
 * Remembered printer choices that are still eligible, to show on the group
 * at once. useBatchPrint re-validates them on every print anyway.
 */
export function choicePrefill(needed: Pick<ChoiceNeeded, 'templateId' | 'printers'>[], remembered: Record<number, number>): [number, number][] {
  const out: [number, number][] = [];
  for (const template of needed) {
    const id = remembered[template.templateId];
    if (id !== undefined && template.printers.some(p => p.id === id)) out.push([template.templateId, id]);
  }
  return out;
}

/** Remove (x) on a row with copies: the newest copy first, then the rest. */
export function removalOrder(row: Pick<BatchRow, 'ids'>): number[] {
  return [...row.ids].sort((a, b) => b - a);
}

export interface EmptyView { group: BatchGroup | null; title: string; body: string }

/**
 * An empty batch: the printer this site prints on (the bar's destination) as
 * an empty group, so the operator sees where labels will come out and, when
 * it is faulted, the remedy; then one sentence.
 */
export function emptyView(destination: BarDestination | null | undefined): EmptyView {
  const words = { title: 'Nothing to print yet', body: 'Labels you add appear here, under the printer they will come out of.' };
  if (destination?.kind !== 'printer') return { group: null, ...words };
  const printer = { id: destination.printerId, name: destination.name };
  return {
    group: {
      key: `p:${printer.id}`, printer, needsChoice: null, problem: null, rows: [], folded: [], count: 0,
      ...groupState(printer, destination.ping),
    },
    ...words,
  };
}

/** A reprint is queued, reasons exist and none is set: the Reason picker asks to be set. */
export function reasonHighlight({ reprints, reasons, reason }: { reprints: number; reasons: number; reason: string }): boolean {
  return reprints > 0 && reasons > 0 && !reason;
}

// ── attention ───────────────────────────────────────────────────────────

export type BlockTone = 'ok' | 'warn' | 'danger' | 'info';
export type BlockKind = 'unconfirmed' | 'sent' | 'notSent' | 'lost' | 'unreadable' | 'error' | 'leftover' | 'note';
export type BlockActionId = 'printed' | 'notPrinted' | 'printAgain' | 'done' | 'checkAgain' | 'keep' | 'clearLeftover' | 'dismiss';

export interface BlockAction {
  id: BlockActionId;
  label: string;
  /** The cart row it answers for (printed, notPrinted). */
  itemId?: number;
  /** The printer to check (checkAgain). */
  printerId?: number;
  /** Ignores input for CONFIRM_INERT_MS after it appears. */
  inert?: boolean;
}

export interface BlockItem { itemId: number; cable: string; text: string; actions: BlockAction[] }

export interface AttentionBlock {
  key: string;
  kind: BlockKind;
  tone: BlockTone;
  /** The orange attention edge (a label that may have printed). */
  edge: boolean;
  title: string;
  body: string;
  /** One entry per label to answer for (unconfirmed). */
  items: BlockItem[];
  actions: BlockAction[];
  /** The server's own sentences, under "Details". */
  details: string[];
  /** "Print again": the labels that were sent. */
  again?: RecentLabel[];
}

export interface AttentionNote { key: string; tone: BlockTone; title: string; body: string }

export interface AttentionInput {
  view: BatchView;
  /** useBatchPrint().result */
  result: PrintResultState | null;
  /** When that result arrived (epoch ms). */
  resultAt: number | null;
  /** useBatchPrint().error: a failure before anything was sent. */
  error: string;
  leftover: { count: number; since: string } | null;
  /** Recent batches (server or device), for when a label that may have printed was sent, and where. */
  recent: Pick<RecentBatch, 'at' | 'labels'>[];
  /** Printers this station may use, to find the one to check by name. */
  printers?: PrinterRef[];
  /** Blocks the operator folded away (Done, Dismiss). */
  dismissed: ReadonlySet<string>;
  note?: AttentionNote | null;
  timeZone?: string;
}

/** The block of a failure before anything was sent (useBatchPrint().error). */
export const FAILURE_KEY = 'failure';

const storeMarked = (row: Pick<UncertainRow, 'error'>) => (row.error ?? '').startsWith(STORE_UNREAD_MARK);

/** The labels that were sent, as "Print again" takes them. */
export function sentLabelsOf(outcome: Pick<Outcome, 'sentLabels'>): RecentLabel[] {
  return outcome.sentLabels.map(l => ({ labelId: l.labelId, cable: l.cable, text: l.text, printer: l.printer, status: 'sent' }));
}

function unconfirmedBlock(rows: UncertainRow[], input: AttentionInput): AttentionBlock | null {
  if (!rows.length) return null;
  const outcome = input.result?.kind === 'outcome' ? input.result.outcome : null;
  const times: (number | null)[] = [];
  const list: OutcomeLabel[] = rows.map((row) => {
    const fromResult = outcome?.uncertain.find(l => l.itemId === row.id);
    if (fromResult) {
      times.push(input.resultAt);
      return { ...fromResult, cable: fromResult.cable || row.cable, text: fromResult.text || row.text };
    }
    const batch = row.labelId == null ? undefined
      : input.recent.find(b => b.labels.some(l => l.labelId === row.labelId && l.status === 'uncertain'));
    const label = batch?.labels.find(l => l.labelId === row.labelId && l.status === 'uncertain');
    times.push(batch?.at ?? null);
    return { itemId: row.id, labelId: row.labelId, cable: row.cable, text: row.text, printer: label?.printer ?? '' };
  });
  const known = times.filter((t): t is number => t != null);
  const at = known.length === times.length && new Set(known.map(t => clockTime(t, input.timeZone))).size === 1
    ? clockTime(known[0]!, input.timeZone) : undefined;
  const words = uncertainBlock(list, at);
  return {
    key: 'unconfirmed', kind: 'unconfirmed', tone: 'warn', edge: true, title: words.title, body: words.body, actions: [], details: [],
    items: rows.map(row => ({
      itemId: row.id, cable: row.cable, text: row.text,
      actions: [
        { id: 'printed', label: 'It printed', itemId: row.id, inert: true },
        ...(row.labelId != null ? [{ id: 'notPrinted' as const, label: 'It did not print: queue it again', itemId: row.id, inert: true }] : []),
      ],
    })),
  };
}

const PHYSICAL = new Set(['cover', 'media', 'fault', 'offline', 'busy']);

function printerIdOf(name: string, input: AttentionInput): number | undefined {
  const fromGroup = input.view.groups.find(g => g.printer?.name === name)?.printer?.id;
  return fromGroup ?? input.printers?.find(p => p.name === name)?.id;
}

function resultBlocks(input: AttentionInput, at: string): AttentionBlock[] {
  const result = input.result;
  const stamp = input.resultAt ?? 0;
  const marked = input.view.uncertain.filter(storeMarked).length;
  if (!result) {
    return input.error
      // FAILURE_KEY: dismissing it clears useBatchPrint's error rather than hiding the next one.
      ? [{ key: FAILURE_KEY, kind: 'error', tone: 'danger', edge: false, title: 'Not sent', body: input.error, items: [], details: [],
        actions: [{ id: 'dismiss', label: 'Dismiss' }] }]
      : [];
  }
  switch (result.kind) {
    case 'alreadySending':
      return []; // the footer follows the send
    case 'error':
      return [{ key: `error:${stamp}`, kind: 'error', tone: 'danger', edge: false, title: result.title, body: result.message, items: [], details: [],
        actions: [{ id: 'dismiss', label: 'Dismiss' }] }];
    case 'lost': {
      const words = lostBlock();
      return [{ key: `lost:${stamp}`, kind: 'lost', tone: 'warn', edge: false, title: words.title, body: words.body, items: [], actions: [], details: [] }];
    }
    case 'outcome': {
      const { outcome } = result;
      if (result.unreadable) {
        const words = unreadableBlock(marked || outcome.submitted.length);
        return [{ key: `unreadable:${stamp}`, kind: 'unreadable', tone: 'warn', edge: false, title: words.title, body: words.body, items: [], actions: [], details: [] }];
      }
      const blocks: AttentionBlock[] = [];
      if (outcome.kind === 'allSent') {
        const words = sentBlock(outcome, at);
        const again = sentLabelsOf(outcome);
        blocks.push({
          key: `sent:${stamp}`, kind: 'sent', tone: 'ok', edge: false, title: words.title, body: words.body, items: [], details: [], again,
          actions: [...(printAgainIds({ labels: again }).length ? [{ id: 'printAgain' as const, label: 'Print again' }] : []), { id: 'done', label: 'Done' }],
        });
      }
      const queued = new Set(input.view.groups.flatMap(g => g.rows.filter(r => r.status === 'queued').flatMap(r => r.ids)));
      for (const entry of outcome.notSent) {
        const items = entry.items.filter(l => queued.has(l.itemId));
        if (!items.length) continue;
        const words = notSentBlock({ ...entry, items } as NotSent);
        const printerId = PHYSICAL.has(entry.cause) ? printerIdOf(entry.printer, input) : undefined;
        blocks.push({
          key: `notSent:${stamp}:${entry.printer}|${entry.cause}|${entry.details[0] ?? ''}`, kind: 'notSent', tone: 'danger', edge: false,
          title: words.title, body: words.body, items: [], details: entry.details,
          actions: printerId != null ? [{ id: 'checkAgain', label: `Check ${entry.printer} again`, printerId }] : [],
        });
      }
      return blocks;
    }
    default:
      return [];
  }
}

/** The attention blocks, pinned in the spec's order. */
export function attentionBlocks(input: AttentionInput): AttentionBlock[] {
  const at = input.resultAt != null ? clockTime(input.resultAt, input.timeZone) : '';
  // Rows the store marked itself because it could not re-read the cart are
  // spoken for by the "lost" or "unreadable" block until the cart is read.
  const local = input.result?.kind === 'lost' || (input.result?.kind === 'outcome' && input.result.unreadable);
  const unsure = input.view.uncertain.filter(row => !(local && storeMarked(row)));
  const blocks: AttentionBlock[] = [];
  const unconfirmed = unconfirmedBlock(unsure, input);
  if (unconfirmed) blocks.push(unconfirmed);
  blocks.push(...resultBlocks(input, at));
  if (input.leftover && input.leftover.count > 0) {
    const { count, since } = input.leftover;
    blocks.push({
      key: 'leftover', kind: 'leftover', tone: 'info', edge: false,
      title: `${labels(count)} ${count === 1 ? 'was' : 'were'} left in the batch${since ? ` at ${since}` : ''}`, body: '',
      items: [], details: [], actions: [{ id: 'keep', label: 'Keep' }, { id: 'clearLeftover', label: 'Clear' }],
    });
  }
  if (input.note) {
    blocks.push({ key: input.note.key, kind: 'note', tone: input.note.tone, edge: false, title: input.note.title, body: input.note.body,
      items: [], details: [], actions: [{ id: 'dismiss', label: 'Dismiss' }] });
  }
  return blocks.filter(b => b.kind === 'unconfirmed' || b.key === FAILURE_KEY || !input.dismissed.has(b.key));
}

const SEVERITY: BlockTone[] = ['danger', 'warn', 'ok', 'info'];

/** The one-column bar takes the tone of the most serious block. */
export function barTone(blocks: Pick<AttentionBlock, 'tone'>[]): BlockTone | null {
  for (const tone of SEVERITY) if (blocks.some(b => b.tone === tone)) return tone;
  return null;
}

/** Kinds that never open the sheet: "all sent" folds into the strip; the
 *  kiosk's idle reset (leftovers) closes sheets; a note answers a tap made in
 *  the Recent drawer. */
const QUIET = new Set<BlockKind>(['sent', 'leftover', 'note']);

/** In one column the sheet opens by itself for a new result or question, except "all sent". */
export function newAttention(previous: ReadonlySet<string>, blocks: Pick<AttentionBlock, 'key' | 'kind'>[]): boolean {
  return blocks.some(b => !QUIET.has(b.kind) && !previous.has(b.key));
}

/** "All sent" folds into the last-batch strip at the next search: the keys to put away. */
export function sentToFold(blocks: Pick<AttentionBlock, 'key' | 'kind'>[]): string[] {
  return blocks.filter(b => b.kind === 'sent').map(b => b.key);
}

/** Recent's orange count: labels that may have printed, and labels the last print did not send. */
export function recentAttention(view: Pick<BatchView, 'uncertain' | 'groups'>): number {
  const notSent = view.groups.flatMap(g => g.rows).filter(r => r.status === 'queued' && r.error).reduce((n, r) => n + r.copies, 0);
  return view.uncertain.length + notSent;
}

// ── footer ──────────────────────────────────────────────────────────────

export type FooterView =
  | { kind: 'button'; state: PrintButtonState }
  | { kind: 'question'; title: string; detail: string; notes: string[]; confirmLabel: string }
  | { kind: 'progress'; title: string; sub: string; note: string; done: number; total: number }
  | { kind: 'choosing'; title: string; sub: string }
  | { kind: 'badge'; title: string; sub: string; count: number }
  | { kind: 'offline'; title: string; sub: string; count: number }
  | { kind: 'held'; holds: (PrintHold & { printerId: number | null })[] };

export interface FooterInput {
  view: BatchView;
  phase: string;
  /** session.printButton */
  button: PrintButtonState;
  question: ReviewQuestion | null;
  /** session.progress.progress */
  progress: { total: number; done: number } | null;
  stalled: boolean;
  /** useBatchPrint().sending: the batch as it was sent, while this device's request runs. */
  sending: BatchView | null;
  /** The last press met a batch already being sent (409). */
  alreadySending: boolean;
  /** No answer from the print server (the page's notice row says so): Print is off with that reason. */
  offline?: boolean;
}

function destinationLine(view: Pick<BatchView, 'destinations'>, short: boolean): string {
  const going = view.destinations.filter(d => d.count > 0);
  if (!going.length) return '';
  if (going.length === 1) return short ? going[0]!.printer.name : `to ${going[0]!.printer.name}`;
  return short ? `${going.length} printers` : going.map(d => `${d.count} to ${d.printer.name}`).join(' · ');
}

export function footerView(input: FooterInput): FooterView {
  const { view, phase } = input;
  if (phase === 'asking' && input.question) {
    const q = input.question;
    return { kind: 'question', title: q.title, detail: q.detail, notes: q.notes, confirmLabel: q.confirmLabel };
  }
  if (phase === 'badge') {
    return { kind: 'badge', title: 'Scan your badge', sub: `to print ${labels(view.sendable)}`, count: view.sendable };
  }
  if (phase === 'choosing') {
    const templates = names(view.choicesNeeded.map(c => c.templateName));
    return { kind: 'choosing', title: 'Choose a printer', sub: `for ${templates || 'this batch'} above, then printing continues` };
  }
  if (phase === 'sending' && input.progress && input.sending) {
    const { total, done } = input.progress;
    return {
      kind: 'progress', title: `Sending ${Math.min(done + 1, total)} of ${total}`, sub: destinationLine(input.sending, false),
      note: input.stalled ? 'Still sending. The printer may be busy.' : '', done, total,
    };
  }
  if (view.printing > 0 && phase === 'idle') {
    return {
      kind: 'progress', title: 'Sending…',
      sub: input.alreadySending ? 'This batch is already being sent' : `${labels(view.printing)} being sent`,
      note: input.stalled ? 'Still sending. The printer may be busy.' : '', done: 0, total: view.printing,
    };
  }
  if (input.offline && phase === 'idle' && (input.button.kind === 'print' || input.button.kind === 'held')) {
    const title = input.button.kind === 'print' ? input.button.title : `Print ${labels(view.sendable + view.held)}`;
    return { kind: 'offline', title, sub: 'No connection to the print server', count: view.sendable + view.held };
  }
  if (input.button.kind === 'held') {
    return {
      kind: 'held',
      holds: input.button.holds.map(h => ({ ...h, printerId: view.groups.find(g => g.printer?.name === h.printer)?.printer?.id ?? null })),
    };
  }
  return { kind: 'button', state: input.button };
}

// ── one column: the bottom bar ──────────────────────────────────────────

export interface BarSummary { title: string; line: string; led: LedTone | null }

/** Left of the bottom bar: how many, and where they go. */
export function barSummary(view: BatchView): BarSummary {
  const count = view.queued + view.printing;
  if (!count) return { title: view.uncertain.length ? `${view.uncertain.length} to check` : 'Batch is empty', line: '', led: null };
  const going = view.groups.filter(g => g.printer && g.count > 0);
  const title = `${count} in batch`;
  if (!going.length) return { title, line: '', led: null };
  const worst = going.find(g => !g.ready) ?? null;
  if (going.length === 1 || worst) {
    const g = worst ?? going[0]!;
    return { title, line: `${g.printer!.name} · ${g.stateWord}`, led: ledFor({ tone: g.tone }).tone };
  }
  return { title, line: `${going.length} printers · Ready`, led: 'ok' };
}

export interface BarButton {
  title: string;
  sub: string;
  disabled: boolean;
  /** print: run the print; open: open the sheet (something to answer there); none. */
  action: 'print' | 'open' | 'none';
}

/** The short Print of the bottom bar. */
export function barButton(footer: FooterView, view: BatchView): BarButton {
  switch (footer.kind) {
    case 'question': return { title: 'Review', sub: footer.title, disabled: false, action: 'open' };
    case 'choosing': return { title: 'Choose printer', sub: 'to print', disabled: false, action: 'open' };
    case 'badge': return { title: 'Scan badge', sub: `to print ${footer.count}`, disabled: false, action: 'open' };
    case 'offline': return { title: `Print ${footer.count}`, sub: 'No connection', disabled: true, action: 'none' };
    case 'progress': return { title: footer.title, sub: destinationLine(view, true), disabled: true, action: 'none' };
    case 'held': return { title: 'Print held', sub: footer.holds[0]?.title ?? '', disabled: false, action: 'open' };
    default: break;
  }
  const state = footer.state;
  switch (state.kind) {
    case 'print': return { title: `Print ${view.sendable}`, sub: destinationLine(view, true), disabled: false, action: 'print' };
    case 'checking': return { title: 'Checking…', sub: '', disabled: true, action: 'none' };
    case 'sending': return { title: 'Sending…', sub: '', disabled: true, action: 'none' };
    case 'leftover': return { title: 'Review', sub: state.title.replace(/^Review /, ''), disabled: false, action: 'open' };
    case 'unconfirmed': return { title: 'Nothing to send', sub: 'Answer first', disabled: false, action: 'open' };
    case 'blocked': return { title: 'Nothing to send', sub: 'See why', disabled: false, action: 'open' };
    default: return { title: state.title, sub: state.sub, disabled: true, action: 'none' };
  }
}

// ── badge step ──────────────────────────────────────────────────────────

/** "to print 4 labels:" / "3 on Printer Test 150 · 1 on WS1" */
export function badgeTarget(view: Pick<BatchView, 'sendable' | 'destinations'>): { count: string; where: string } {
  const going = view.destinations.filter(d => d.count > 0);
  const where = going.length === 1 ? `on ${going[0]!.printer.name}` : going.map(d => `${d.count} on ${d.printer.name}`).join(' · ');
  return { count: labels(view.sendable), where };
}

export interface BadgeMessage { kind: 'none' | 'refused' | 'busy' | 'notConfigured'; text: string; next: string }

/**
 * What the badge step says after an attempt. The server's sentence for a
 * refusal ("No active employee was found for this RFID card."), then the next
 * step; a fresh scan is always needed. The composable's own sentence when the
 * integration is not configured, with Cancel only.
 */
export function badgeMessage(error: string, ready: boolean, wait: number | null = null): BadgeMessage {
  const text = (error ?? '').trim();
  if (!text) return { kind: 'none', text: '', next: '' };
  if (!ready && /not configured/i.test(text)) return { kind: 'notConfigured', text, next: '' };
  if (/directory is busy/i.test(text)) {
    // `wait`: seconds left of the server's Retry-After (null: it gave none).
    if (wait === null || !Number.isFinite(wait)) return { kind: 'busy', text: 'The badge directory is busy.', next: 'Wait a few seconds, then scan again.' };
    if (wait <= 0) return { kind: 'busy', text: 'The badge directory is busy.', next: 'Scan again.' };
    const s = Math.ceil(wait);
    return { kind: 'busy', text: `The badge directory is busy. Scan again in ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}.`, next: '' };
  }
  return { kind: 'refused', text, next: 'Scan again, or ask your lead.' };
}

// ── Recent ──────────────────────────────────────────────────────────────

export interface RecentRowLabel { cable: string; text: string; printer: string; word: 'Sent' | 'Not sent' | 'Unconfirmed'; tone: 'ok' | 'danger' | 'warn' }

export interface RecentRow {
  id: string;
  /** "10:42" today, "4 Dec 09:05" before. */
  time: string;
  range: string;
  /** The disciplines printed ("16K-EW-LS"), so a row says what it was; '' when unknown. */
  where: string;
  /** "Sent 12 to Printer Test 150", "Sent 7 to 2 printers", "Nothing sent". */
  line: string;
  flags: { tone: 'warn' | 'danger'; text: string }[];
  canPrintAgain: boolean;
  labels: RecentRowLabel[];
}

const WORDS: Record<RecentLabel['status'], Pick<RecentRowLabel, 'word' | 'tone'>> = {
  sent: { word: 'Sent', tone: 'ok' },
  notSent: { word: 'Not sent', tone: 'danger' },
  uncertain: { word: 'Unconfirmed', tone: 'warn' },
};

function dayKey(at: number, timeZone?: string): string {
  return new Intl.DateTimeFormat('en-GB', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone }).format(at);
}

export function recentRows(batches: RecentBatch[], now: number = Date.now(), timeZone?: string): RecentRow[] {
  const today = dayKey(now, timeZone);
  return batches.map((batch) => {
    const time = dayKey(batch.at, timeZone) === today
      ? clockTime(batch.at, timeZone)
      : `${new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone }).format(batch.at)} ${clockTime(batch.at, timeZone)}`;
    const printers = batch.printers.filter(p => p.sent > 0);
    const line = !batch.sent ? 'Nothing sent'
      : printers.length === 1 ? `Sent ${batch.sent} to ${printers[0]!.name}`
        : printers.length > 1 ? `Sent ${batch.sent} to ${printers.length} printers` : `Sent ${batch.sent}`;
    const flags: RecentRow['flags'] = [];
    if (batch.uncertain) flags.push({ tone: 'warn', text: `${batch.uncertain} unconfirmed` });
    if (batch.notSent) flags.push({ tone: 'danger', text: `${batch.notSent} not sent` });
    return {
      id: batch.id, time, range: rangeText(batch.labels), where: [...new Set(batch.labels.map(l => l.discipline ?? '').filter(Boolean))].join(', '), line, flags,
      canPrintAgain: printAgainIds(batch).length > 0,
      labels: batch.labels.map(l => ({ cable: l.cable, text: l.text, printer: l.printer, ...WORDS[l.status] })),
    };
  });
}

// ── gates ───────────────────────────────────────────────────────────────

/** The shortcut as the Print button names it: "⌘ Enter" on a Mac or an iPad (as the read-back line does), else "Ctrl+Enter". */
export function shortcutLabel(platform: string): string {
  return /Mac|iPhone|iPad|iPod/i.test(platform) ? '⌘ Enter' : 'Ctrl+Enter';
}

/** Ctrl+Enter or Cmd+Enter, and nothing more: Print from anywhere. */
export function isPrintShortcut(event: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>): boolean {
  return event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey;
}

/**
 * Where a Ctrl/Cmd+Enter was pressed: on the page or in the batch sheet it
 * prints (through useBatchPrint().run(), which refuses a second run); in a
 * confirm or another sheet it does nothing, and so does a held key or one a
 * field already handled.
 */
export type ShortcutPlace = 'page' | 'batchSheet' | 'dialog' | 'confirm';

export function printShortcutAllowed(
  event: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey' | 'repeat' | 'defaultPrevented'>,
  place: ShortcutPlace,
): boolean {
  if (!isPrintShortcut(event) || event.repeat || event.defaultPrevented) return false;
  return place === 'page' || place === 'batchSheet';
}

/** A control that appears (or changes) under a finger ignores input for CONFIRM_INERT_MS. */
export function inertGate(now: () => number = () => Date.now(), ms: number = CONFIRM_INERT_MS) {
  let until = 0;
  return {
    arm() { until = now() + ms; },
    open() { return now() >= until; },
  };
}
