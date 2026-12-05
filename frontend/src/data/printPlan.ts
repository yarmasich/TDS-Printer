/**
 * What the keys and the Print button will do, as data.
 *
 * Owner decision (2026-12-05): no direct print anywhere. A second Enter in the
 * search field may add the hits (the bulk Add button by keyboard); it never
 * prints. `planFor` therefore only ever answers `add`, `pick` or `blocked`.
 * Printing is the batch's Print button or Ctrl+Enter, through useBatchPrint.
 */
import type { SearchHit, SearchResponse } from '@/api/types';
import type { BatchGroup, BatchView } from './batchView';
import { cableNo } from './cableNo';
import { missing, readQuery } from './queryReadback';

/** Above this many labels Add and Print ask once, in place. */
export const REVIEW_OVER = 20;
/** Enter cannot act on rows drawn less than this long ago. */
export const ARM_DELAY_MS = 350;
/** A control that appears under a finger ignores input this long. */
export const CONFIRM_INERT_MS = 600;

export type SearchScope = 'discipline' | 'project' | 'all';

export interface PlanInput {
  /** The text the results on screen were searched with. */
  query: string;
  /** The field still holds that text (otherwise Enter finds). */
  textUnchanged: boolean;
  scope?: SearchScope;
  response: SearchResponse | null;
  searching?: boolean;
  /** The results are a bundle, not a typed query. */
  bundle?: boolean;
  view: Pick<BatchView, 'countByLabel' | 'queued' | 'uncertain'>;
  /** The site has a template and a printer for this station. */
  canPrint?: boolean;
  /** Printing, scanning or sending: the batch is locked. */
  locked?: boolean;
  /** An add is running. */
  adding?: boolean;
  /** When the rows were drawn, and now (ms, same clock). */
  drawnAt: number;
  now: number;
  /** The Enter that ran the search was released. */
  released?: boolean;
  /** KeyboardEvent.repeat of this Enter. */
  repeat?: boolean;
}

export type PlanReason =
  | 'repeat' | 'held' | 'changed' | 'searching' | 'noResults' | 'notArmed' | 'locked' | 'adding' | 'cantPrint'
  | 'scope' | 'text' | 'group' | 'bundle' | 'truncated' | 'partial' | 'unconfirmed' | 'allInBatch';

export interface Plan {
  kind: 'add' | 'pick' | 'blocked';
  /** Labels the add would queue; empty unless kind is 'add'. */
  labelIds: number[];
  reason?: PlanReason;
  /** The right half of the read-back line: what Enter does next, or why not. */
  sentence: string;
  /** Show the sentence on a warning chip. */
  warn?: boolean;
  /** The add is over REVIEW_OVER and asks first, as the bulk button does. */
  review?: boolean;
}

const blocked = (reason: PlanReason, sentence = '', warn = false): Plan => ({ kind: 'blocked', labelIds: [], reason, sentence, warn });
const pick = (reason: PlanReason): Plan => ({ kind: 'pick', labelIds: [], reason, sentence: 'Enter goes to the results' });

const ADDABLE = new Set(['leg', 'trunk', 'list', 'range']);

function inBatch(view: PlanInput['view'], labelId: number): boolean {
  const count = view.countByLabel[labelId];
  return !!count && count.queued + count.printing > 0;
}

/** What Enter in the unchanged search field does. Never a print. */
export function planFor(input: PlanInput): Plan {
  if (input.repeat) return blocked('repeat');
  if (input.released === false) return blocked('held');
  if (!input.textUnchanged) return blocked('changed', 'Enter finds');
  if (input.searching) return blocked('searching', 'Still searching…');
  const response = input.response;
  if (!response) return blocked('noResults', 'Enter finds');
  if (input.now - input.drawnAt < ARM_DELAY_MS) return blocked('notArmed');
  if (!response.hits.length) return blocked('noResults', 'Nothing to add');
  if (input.locked) return blocked('locked', 'Wait: the batch is being sent', true);
  if (input.adding) return blocked('adding', 'Adding…');
  if (input.canPrint === false) return blocked('cantPrint', 'These labels cannot print here', true);

  if (input.scope !== 'discipline') return pick('scope');
  if (input.bundle) return pick('bundle');
  const kind = readQuery(input.query).kind;
  if (kind === 'group') return pick('group');
  if (!ADDABLE.has(kind)) return pick('text');
  if (response.truncated) return pick('truncated');
  if (missing(response).length) return pick('partial');

  const hits: SearchHit[] = response.hits;
  const waiting = hits.find(h => (input.view.countByLabel[h.label_id]?.uncertain ?? 0) > 0);
  if (waiting) {
    const cable = input.view.uncertain.find(u => u.labelId === waiting.label_id)?.cable || cableNo(waiting).text;
    return blocked('unconfirmed', cable ? `Answer for ${cable} first: it may have printed` : 'Answer for the label that may have printed first', true);
  }
  const pending = hits.filter(h => !inBatch(input.view, h.label_id));
  if (!pending.length) return blocked('allInBatch', 'All in the batch · Ctrl+Enter prints the batch');

  let sentence: string;
  if (pending.length === hits.length && hits.length === 1) {
    const cable = cableNo(hits[0]!).text;
    sentence = cable ? `Enter adds ${cable}` : 'Enter adds 1 label';
  } else if (pending.length === hits.length) sentence = `Enter adds all ${hits.length}`;
  else sentence = `Enter adds the ${pending.length} left`;
  if (input.view.queued > 0) sentence += ' · Ctrl+Enter prints the batch';
  return { kind: 'add', labelIds: pending.map(h => h.label_id), reason: undefined, sentence, review: pending.length > REVIEW_OVER };
}

const labels = (n: number) => `${n} ${n === 1 ? 'label' : 'labels'}`;

export interface PrintButtonContext {
  phase?: string;
  /** Kiosk: labels flagged as left by the previous operator, not yet answered. */
  leftover?: { count: number; since: string } | null;
  /** The batch holds what the last print could not send. */
  remaining?: boolean;
}

export interface PrintHold { printer: string; title: string; remedy: string }

export interface PrintButtonState {
  kind: 'print' | 'empty' | 'unconfirmed' | 'held' | 'leftover' | 'checking' | 'sending' | 'blocked';
  title: string;
  sub: string;
  disabled: boolean;
  /** Every destination faulted: the button gives way to these remedies. */
  holds: PrintHold[];
}

const live = (view: BatchView) => view.groups.filter(g => g.printer && !g.held && g.count > 0);
const choosing = (view: BatchView) => view.groups.filter(g => g.needsChoice && g.count > 0);
const faulted = (view: BatchView) => view.groups.filter(g => g.printer && g.held && g.count > 0);

const state = (kind: PrintButtonState['kind'], title: string, sub: string, disabled: boolean, holds: PrintHold[] = []): PrintButtonState =>
  ({ kind, title, sub, disabled, holds });

/** The Print button's two lines: what will print, where, and how many. */
export function printButton(view: BatchView, context: PrintButtonContext = {}): PrintButtonState {
  if (context.phase === 'checking') return state('checking', 'Checking…', 'station, batch and printer', true);
  if (context.phase === 'sending' || view.printing > 0) return state('sending', 'Sending…', '', true);
  if (context.leftover && context.leftover.count > 0) {
    const { count, since } = context.leftover;
    return state('leftover', `Review ${count} leftover ${count === 1 ? 'label' : 'labels'}`, since ? `from ${since}` : '', false);
  }
  if (view.queued === 0) {
    return view.uncertain.length
      ? state('unconfirmed', 'Nothing to send', 'Answer for the labels above first', true)
      : state('empty', 'Nothing to print', 'Find a cable first', true);
  }
  if (view.everyHeld) {
    const holds = faulted(view).map(g => ({ printer: g.printer!.name, title: g.faultTitle, remedy: g.remedy }));
    return state('held', holds[0]!.title, holds[0]!.remedy, true, holds);
  }
  if (view.sendable === 0) return state('blocked', 'Nothing to send', 'These labels cannot print on this station', true);

  const going = live(view);
  const asks = choosing(view);
  const parts = going.length === 1 && !asks.length
    ? [`to ${going[0]!.printer!.name}`]
    : going.map(g => `${g.count} to ${g.printer!.name}`);
  for (const g of asks) parts.push(`${g.count} waits for a printer choice for ${g.needsChoice!.templateName}`);
  for (const g of faulted(view)) parts.push(`${g.count} waits for ${g.printer!.name}`);
  if (view.blocked) parts.push(`${view.blocked} cannot print here`);
  const title = context.remaining ? `Print the ${view.sendable} remaining` : `Print ${labels(view.sendable)}`;
  return state('print', title, parts.join(' · '), false);
}

export type ReviewReason = 'many' | 'otherSite' | 'notReady' | 'leftover';

export interface ReviewQuestion {
  reasons: ReviewReason[];
  title: string;
  detail: string;
  notes: string[];
  confirmLabel: string;
}

function sendableRows(groups: BatchGroup[]) {
  return groups.flatMap(g => g.rows.filter(r => r.status === 'queued' && r.cable));
}

/**
 * The one in-place question before an unusual print: more than REVIEW_OVER
 * labels, rows from another site, a destination that does not read ready, or
 * leftovers. Null for an ordinary batch. (The site is already folded into the
 * view's `otherSite`.)
 */
export function needsReview(view: BatchView, context: { leftover?: { count: number; since: string } | null } = {}): ReviewQuestion | null {
  if (view.sendable === 0) return null;
  const going = live(view);
  const reasons: ReviewReason[] = [];
  const notes: string[] = [];
  if (view.sendable > REVIEW_OVER) reasons.push('many');
  if (view.otherSite.count > 0) {
    reasons.push('otherSite');
    const n = view.otherSite.count;
    notes.push(`${labels(n)} ${n === 1 ? 'is' : 'are'} from ${view.otherSite.names.join(', ')}.`);
  }
  const unready = going.filter(g => !g.ready);
  if (unready.length) {
    reasons.push('notReady');
    for (const g of unready) notes.push(`${g.printer!.name} reads ${g.stateWord}.`);
  }
  if (context.leftover && context.leftover.count > 0) {
    reasons.push('leftover');
    const n = context.leftover.count;
    notes.push(`${labels(n)} ${n === 1 ? 'was' : 'were'} left in the batch${context.leftover.since ? ` at ${context.leftover.since}` : ''}.`);
  }
  if (!reasons.length) return null;

  const parts = [
    ...going.map(g => `${g.count} to ${g.printer!.name}`),
    ...choosing(view).map(g => `${g.count} for ${g.needsChoice!.templateName}`),
  ];
  const rows = sendableRows([...going, ...choosing(view)]);
  let detail = `${parts.join(', ')}.`;
  if (rows.length) {
    const first = rows[0]!.cable;
    const last = rows[rows.length - 1]!.cable;
    detail += first === last ? ` Label ${first}.` : ` First ${first}, last ${last}.`;
  }
  return { reasons, title: `Print ${labels(view.sendable)}?`, detail, notes, confirmLabel: `Print ${view.sendable}` };
}
