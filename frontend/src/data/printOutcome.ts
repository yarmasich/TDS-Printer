/**
 * What a print did, in the admin's words: Sent, Not sent, Unconfirmed
 * (components/admin/history/HistoryTiles.vue). "Sent" means handed to the
 * printer; a result never says "printed".
 *
 * `outcomeOf` reads a POST /api/cart/print answer against the batch as it was
 * just before the request; `outcomeFromCart` rebuilds the same picture from
 * the cart alone when the answer was lost (a row that is gone was sent, a
 * queued row was not, a printing row is still pending, an uncertain row may
 * have printed). The block helpers hold the exact wording of the spec.
 */
import type { CartItem } from '@/api/types';
import type { BatchView } from './batchView';
import { compareCable } from './cableNo';

/** POST /api/cart/print. `uncertain` is sent by the server; older frontend types omit it. */
export interface PrintResultLike {
  ok: number;
  errors: { item_id: number; error: string; uncertain?: boolean }[];
  log_ids?: number[];
  printers?: { printer_name: string; sent: number; failed: number }[];
}

export type Cause = 'cover' | 'media' | 'fault' | 'offline' | 'busy' | 'uncertain' | 'config' | 'other';

/**
 * The store marks every local queued row with this when it cannot re-read the
 * cart after a print (stores/cart.ts:96-105). After a 200 the answer is the
 * truth for those rows: the mark only stops them being offered again.
 */
export const STORE_UNREAD_MARK = 'Could not refresh print status';

const UNCERTAIN = ['outcome unknown', 'unexpected print failure', 'printing was interrupted', 'could not refresh print status', 'outcome could not'];
const CONFIG = ['not allowed on this station', 'choose a printer for template', 'not available on this station', 'no template', 'template is missing'];

/** The kind of failure a server sentence names. An unknown outcome wins over everything. */
export function causeOf(sentence: string): Cause {
  const text = (sentence ?? '').toLowerCase();
  if (UNCERTAIN.some(s => text.includes(s))) return 'uncertain';
  if (text.includes('cover is open')) return 'cover';
  if (text.includes('no labels loaded')) return 'media';
  if (text.includes('reports a fault')) return 'fault';
  if (/connect to .*failed/.test(text)) return 'offline';
  if (text.includes('printer is busy')) return 'busy';
  if (CONFIG.some(s => text.includes(s))) return 'config';
  return 'other';
}

export interface OutcomeLabel {
  itemId: number;
  labelId: number | null;
  cable: string;
  text: string;
  /** Destination printer's name; '' when the batch could not route the row. */
  printer: string;
  /** The label's discipline, so Recent can say what was printed ("7.1 to 7.12 · 16K-EW-LS"). */
  discipline?: string;
}

export interface NotSent {
  printer: string;
  cause: Cause;
  /** Plain-language sentence for the block. */
  sentence: string;
  /** The server's own sentences, each once, for "Details". */
  details: string[];
  items: OutcomeLabel[];
}

export interface PrinterTally { printer: string; sent: number; failed: number }

export type OutcomeKind = 'allSent' | 'notSent' | 'uncertain' | 'partly' | 'sending' | 'empty';

export interface Outcome {
  kind: OutcomeKind;
  /** Labels handed to the printer. */
  sent: number;
  submitted: OutcomeLabel[];
  sentLabels: OutcomeLabel[];
  byPrinter: PrinterTally[];
  notSent: NotSent[];
  uncertain: OutcomeLabel[];
  /** Rows still being sent (a lost answer only). */
  pending: OutcomeLabel[];
  settled: boolean;
}

/** The queued rows of the batch as it was sent, one entry per cart item. */
function submittedOf(before: BatchView): OutcomeLabel[] {
  return before.groups.flatMap(group => group.rows
    .filter(row => row.status === 'queued')
    .flatMap(row => row.ids.map(itemId => ({
      itemId, labelId: row.labelId, cable: row.cable, text: row.text, printer: group.printer?.name ?? '',
      ...(row.discipline ? { discipline: row.discipline } : {}),
    }))));
}

function printerOf(label: OutcomeLabel, error: string): string {
  if (label.printer) return label.printer;
  const named = /^Printer (.+?) (?:cover is open|has no labels loaded|reports a fault)/.exec(error);
  return named?.[1] ?? 'The printer';
}

const withStop = (text: string) => (/[.!?]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`);

function sentenceFor(cause: Cause, printer: string, error: string): string {
  switch (cause) {
    case 'cover': return `${printer}: the cover is open. Close the printhead, then print again.`;
    case 'media': return `${printer} has no labels loaded. Load labels, then print again.`;
    case 'fault': return `${printer} reports a fault (ribbon, jam or service). Check it, then print again.`;
    case 'offline': return `${printer} is not answering. Check its power and network, then print again.`;
    case 'busy': return `${printer} is busy with another job. Nothing was sent. Print again in a moment.`;
    case 'config': return `${withStop(error)} Ask an administrator.`;
    default: return error.trim() ? error.trim() : 'Not sent.';
  }
}

class NotSentList {
  private entries = new Map<string, NotSent>();
  add(label: OutcomeLabel, error: string) {
    const cause = causeOf(error);
    const printer = printerOf(label, error);
    const physical = !['config', 'other'].includes(cause);
    const key = physical ? `${printer}|${cause}` : `${printer}|${cause}|${error}`;
    let entry = this.entries.get(key);
    if (!entry) {
      entry = { printer, cause, sentence: sentenceFor(cause, printer, error), details: [], items: [] };
      this.entries.set(key, entry);
    }
    if (error && !entry.details.includes(error)) entry.details.push(error);
    entry.items.push({ ...label, printer });
  }
  list() { return [...this.entries.values()]; }
}

function kindOf(sent: number, notSent: NotSent[], uncertain: OutcomeLabel[], pending: OutcomeLabel[]): OutcomeKind {
  if (pending.length) return 'sending';
  const failed = notSent.length > 0 || uncertain.length > 0;
  if (!failed) return sent > 0 ? 'allSent' : 'empty';
  if (sent > 0) return 'partly';
  return uncertain.length ? 'uncertain' : 'notSent';
}

function tally(labels: OutcomeLabel[], failed: OutcomeLabel[]): PrinterTally[] {
  const byName = new Map<string, PrinterTally>();
  const get = (name: string) => byName.get(name) ?? byName.set(name, { printer: name, sent: 0, failed: 0 }).get(name)!;
  for (const label of labels) if (label.printer) get(label.printer).sent++;
  for (const label of failed) if (label.printer) get(label.printer).failed++;
  return [...byName.values()];
}

/** The outcome of one print request, read against the batch just before it. */
export function outcomeOf(before: BatchView, result: PrintResultLike, after: CartItem[] | null): Outcome {
  const submitted = submittedOf(before);
  const errors = new Map(result.errors.map(e => [e.item_id, e]));
  const now = after ? new Map(after.map(i => [i.id, i])) : null;
  const sentLabels: OutcomeLabel[] = [];
  const uncertain: OutcomeLabel[] = [];
  const notSent = new NotSentList();
  for (const label of submitted) {
    const error = errors.get(label.itemId);
    const row = now?.get(label.itemId);
    if (error) {
      if (error.uncertain || causeOf(error.error) === 'uncertain' || row?.status === 'uncertain') uncertain.push(label);
      else notSent.add(label, error.error);
    } else if (row?.status === 'uncertain' && !row.error.startsWith(STORE_UNREAD_MARK)) {
      // The server reports every failed row; this one it lost track of.
      uncertain.push(label);
    } else if (row?.status === 'queued' && row.error) {
      notSent.add(label, row.error);
    } else {
      sentLabels.push(label);
    }
  }
  const list = notSent.list();
  const byPrinter = result.printers?.length
    ? result.printers.map(p => ({ printer: p.printer_name, sent: p.sent, failed: p.failed }))
    : tally(sentLabels, [...list.flatMap(n => n.items), ...uncertain]);
  return {
    kind: kindOf(result.ok, list, uncertain, []), sent: result.ok, submitted, sentLabels, byPrinter,
    notSent: list, uncertain, pending: [], settled: true,
  };
}

/** A lost answer, rebuilt from the cart: gone = sent, queued = not sent, printing = pending. */
export function outcomeFromCart(before: BatchView, after: CartItem[]): Outcome {
  const submitted = submittedOf(before);
  const now = new Map(after.map(i => [i.id, i]));
  const sentLabels: OutcomeLabel[] = [];
  const uncertain: OutcomeLabel[] = [];
  const pending: OutcomeLabel[] = [];
  const notSent = new NotSentList();
  for (const label of submitted) {
    const row = now.get(label.itemId);
    if (!row || row.status === 'printed') sentLabels.push(label);
    else if (row.status === 'printing') pending.push(label);
    else if (row.status === 'uncertain') uncertain.push(label);
    else notSent.add(label, row.error);
  }
  const list = notSent.list();
  return {
    kind: kindOf(sentLabels.length, list, uncertain, pending), sent: sentLabels.length, submitted, sentLabels,
    byPrinter: tally(sentLabels, [...list.flatMap(n => n.items), ...uncertain]),
    notSent: list, uncertain, pending, settled: pending.length === 0,
  };
}

/* ── Wording ─────────────────────────────────────────────────────────────── */

export interface OutcomeBlock { tone: 'ok' | 'warn' | 'danger'; title: string; body: string }

const labels = (n: number) => `${n} ${n === 1 ? 'label' : 'labels'}`;

function names(list: string[]): string {
  if (list.length <= 1) return list[0] ?? '';
  if (list.length === 2) return `${list[0]} and ${list[1]}`;
  if (list.length === 3) return `${list[0]}, ${list[1]} and ${list[2]}`;
  return `${list.slice(0, 3).join(', ')} and ${list.length - 3} more`;
}

/** "10:42": hours and minutes on a 24-hour clock, in the viewer's zone. */
export function clockTime(at: number, timeZone?: string): string {
  return new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone }).format(at);
}

/** "7.1 to 7.12" from the cable numbers; the first text line when there are none. */
export function rangeText(list: Pick<OutcomeLabel, 'cable' | 'text'>[]): string {
  const cables = list.map(l => l.cable).filter(Boolean).sort(compareCable);
  if (!cables.length) return list[0]?.text ?? '';
  const first = cables[0]!;
  const last = cables[cables.length - 1]!;
  return first === last ? first : `${first} to ${last}`;
}

/** "Sent 12 labels" / "to Printer Test 150 at 10:42. Sent means handed to the printer: …" */
export function sentBlock(outcome: Outcome, at: string): OutcomeBlock {
  const n = outcome.sent;
  const printers = outcome.byPrinter.filter(p => p.sent > 0);
  const where = printers.length === 1 ? `to ${printers[0]!.printer} `
    : printers.length ? `to ${names(printers.map(p => `${p.printer} (${p.sent})`))} ` : '';
  return {
    tone: 'ok',
    title: `Sent ${labels(n)}`,
    body: `${where}at ${at}. Sent means handed to the printer: check that ${labels(n)} came out.`,
  };
}

/** "2 labels not sent" / the cause, then where the labels are now. */
export function notSentBlock(entry: NotSent): OutcomeBlock {
  const n = entry.items.length;
  const still = n === 1 ? 'the label is still in the batch.' : `the ${n} labels are still in the batch.`;
  const held = ['cover', 'media', 'fault', 'offline'].includes(entry.cause);
  const body = held
    ? `${entry.sentence} Nothing was sent to ${entry.printer}; ${still}`
    : `${entry.sentence} ${still.charAt(0).toUpperCase()}${still.slice(1)}`;
  return { tone: 'danger', title: `${labels(n)} not sent`, body };
}

/** "1 label may have printed" / "7.12 was sent at 10:42, then … stopped answering. …" */
export function uncertainBlock(list: OutcomeLabel[], at?: string): OutcomeBlock {
  const n = list.length;
  const who = names(list.map(l => l.cable || l.text || 'A label'));
  const printers = names([...new Set(list.map(l => l.printer).filter(Boolean))]) || 'the printer';
  return {
    tone: 'warn',
    title: `${labels(n)} may have printed`,
    body: `${who} ${n === 1 ? 'was' : 'were'} sent${at ? ` at ${at}` : ''}, then ${printers} stopped answering. Look at the printer before anything else.`,
  };
}

/** The answer to the print request never arrived. */
export function lostBlock(): OutcomeBlock {
  return {
    tone: 'warn',
    title: 'Lost contact while sending',
    body: 'The server may still be sending. Checking the batch, next try in 3 s. Do not print these labels again until this clears (5 minutes at most).',
  };
}

/** The cart could not be re-read after the print (the store marked the rows uncertain). */
export function unreadableBlock(count: number): OutcomeBlock {
  return {
    tone: 'warn',
    title: 'Connection lost while sending',
    body: count === 1 ? 'This label may have printed. Check the printer.' : `These ${count} labels may have printed. Check the printer.`,
  };
}

/** "Last batch 10:42 · 7.1 to 7.12 · Sent 11 to Printer Test 150 · 1 unconfirmed" */
export function stripLine(outcome: Outcome, at: string): string {
  const parts = [`Last batch ${at}`];
  const range = rangeText(outcome.submitted);
  if (range) parts.push(range);
  const printers = names(outcome.byPrinter.filter(p => p.sent > 0).map(p => p.printer));
  parts.push(outcome.sent ? `Sent ${outcome.sent}${printers ? ` to ${printers}` : ''}` : 'Nothing sent');
  if (outcome.uncertain.length) parts.push(`${outcome.uncertain.length} unconfirmed`);
  const notSent = outcome.notSent.reduce((n, entry) => n + entry.items.length, 0);
  if (notSent) parts.push(`${notSent} not sent`);
  return parts.join(' · ');
}
