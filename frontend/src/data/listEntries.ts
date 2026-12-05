/**
 * Operators & reasons: the two pick lists Print and Kiosk offer under
 * "When printing". Everything here is plain data in, plain data out, so the
 * page, its panels and the tests agree on what counts as the same entry, how
 * a pasted column becomes entries and what the page says about each.
 */
import type { AuthName, Reason } from '@/api/types';
import type { AdminTarget } from './adminNav';
import { parseServerTime } from './adminTime';

export type ListKind = 'operators' | 'reasons';

/** One row of either list. A reason keeps its `sort_order`; an operator has none. */
export interface ListEntry {
  id: number;
  text: string;
  order: number;
}

export const fromOperator = (row: AuthName): ListEntry => ({ id: row.id, text: row.name, order: 0 });
export const fromReason = (row: Reason): ListEntry => ({ id: row.id, text: row.text, order: row.sort_order });

// ── copy ────────────────────────────────────────────────────────────────────

/** The words of one list. Kept together so the two panels cannot drift apart. */
export interface ListCopy {
  /** Panel heading. */
  title: string;
  /** "operator" / "reason", for sentences and buttons. */
  one: string;
  many: string;
  /** What a count is a count of: "24 names", "5 reasons". */
  countOne: string;
  countMany: string;
  icon: string;
  /** Accessible name and placeholder of the add field. */
  fieldLabel: string;
  addLabel: string;
  addSeveralLabel: string;
  /** Under the add field while it is empty. */
  addHint: string;
  emptyTitle: string;
  emptyText: string;
  /** The empty state's button: opens "add several". */
  emptyAction: string;
  loadFailed: string;
  /** What a delete takes away, after the entry's own name. */
  deleteImpact: string;
  /** Under the rename field: what a rename does not touch. */
  renameNote: string;
  severalTitle: string;
  /** Label of the box in "add several". */
  severalField: string;
  severalHint: string;
  severalPlaceholder: string;
}

export const LIST_COPY: Record<ListKind, ListCopy> = {
  operators: {
    title: 'Operators',
    one: 'operator',
    many: 'operators',
    countOne: 'name',
    countMany: 'names',
    icon: 'pi pi-users',
    fieldLabel: 'Operator name',
    addLabel: 'Add operator',
    addSeveralLabel: 'Add several',
    addHint: 'Enter adds the name. Paste a column of names to add a whole crew.',
    emptyTitle: 'No operators yet',
    emptyText: 'Add the people who print, so a print can carry a name. Type one above, or paste the whole crew.',
    emptyAction: 'Paste a list of names',
    loadFailed: 'Operators could not be loaded.',
    deleteImpact: 'will no longer be offered on Print and Kiosk. Prints already made keep the name.',
    renameNote: 'Prints already made keep the old name.',
    severalTitle: 'Add several operators',
    severalField: 'Names, one per line',
    severalHint: 'Paste a column from a spreadsheet or a crew list. Names already on the list are skipped.',
    severalPlaceholder: 'Dana Reyes\nMia Chen\nAbe Li',
  },
  reasons: {
    title: 'Reasons',
    one: 'reason',
    many: 'reasons',
    countOne: 'reason',
    countMany: 'reasons',
    icon: 'pi pi-comment',
    fieldLabel: 'New reason',
    addLabel: 'Add reason',
    addSeveralLabel: 'Add several',
    addHint: 'Enter adds the reason. Keep it short: it is picked from a small menu.',
    emptyTitle: 'No reasons yet',
    emptyText: 'Add the usual reasons for printing a label again, such as a damaged label or a replaced cable.',
    emptyAction: 'Paste a list of reasons',
    loadFailed: 'Reasons could not be loaded.',
    deleteImpact: 'will no longer be offered on Print and Kiosk. Prints already made keep the reason.',
    renameNote: 'Prints already made keep the old wording.',
    severalTitle: 'Add several reasons',
    severalField: 'Reasons, one per line',
    severalHint: 'Reasons already on the list are skipped.',
    severalPlaceholder: 'Damaged label\nWrong text\nCable replaced',
  },
};

const count = (n: number) => n.toLocaleString('en-US');

// ── one entry ───────────────────────────────────────────────────────────────

/** The text as it is stored: no spaces around it, single spaces inside. */
export function cleanEntry(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** Two texts with the same key are the same entry to a person reading the list. */
function entryKey(text: string): string {
  return cleanEntry(text).normalize('NFC').toLowerCase();
}

/** The entry with this text, whatever its capitals and spacing; `exceptId` skips the entry being renamed. */
export function findEntry(entries: readonly ListEntry[], text: string, exceptId?: number): ListEntry | null {
  const key = entryKey(text);
  if (!key) return null;
  return entries.find(entry => entry.id !== exceptId && entryKey(entry.text) === key) ?? null;
}

/**
 * The server's order (`ORDER BY sort_order, text`, compared byte by byte, so
 * capitals come first). An entry added or renamed here takes the place it
 * will have on Print without the whole list being read again.
 */
export function compareEntries(a: ListEntry, b: ListEntry): number {
  if (a.order !== b.order) return a.order - b.order;
  return a.text < b.text ? -1 : a.text > b.text ? 1 : 0;
}

/** The entries containing `query`, whatever the capitals; the list itself when there is no query. */
export function filterEntries(entries: readonly ListEntry[], query: string): readonly ListEntry[] {
  const key = entryKey(query);
  if (!key) return entries;
  return entries.filter(entry => entryKey(entry.text).includes(key));
}

// ── adding and renaming ─────────────────────────────────────────────────────

export type EntryVerdict =
  | { state: 'blank'; text: '' }
  | { state: 'ok'; text: string }
  /** Already the entry's own text: nothing to save. */
  | { state: 'same'; text: string }
  /** Another entry has it. */
  | { state: 'listed'; text: string; match: ListEntry };

/** Whether the add field's text can be sent, decided before the request. */
export function addVerdict(draft: string, entries: readonly ListEntry[]): EntryVerdict {
  const text = cleanEntry(draft);
  if (!text) return { state: 'blank', text: '' };
  const match = findEntry(entries, text);
  return match ? { state: 'listed', text, match } : { state: 'ok', text };
}

/** The same for a rename: capitals and spacing of the entry itself may change. */
export function renameVerdict(draft: string, entry: ListEntry, entries: readonly ListEntry[]): EntryVerdict {
  const text = cleanEntry(draft);
  if (!text) return { state: 'blank', text: '' };
  if (text === entry.text) return { state: 'same', text };
  const match = findEntry(entries, text, entry.id);
  return match ? { state: 'listed', text, match } : { state: 'ok', text };
}

// ── several at once ─────────────────────────────────────────────────────────

const lines = (raw: string) => raw.split(/\r\n|\r|\n/).map(cleanEntry).filter(Boolean);

/** True for text that is a column of entries rather than one entry. A comma is part of an entry. */
export function isSeveralLines(raw: string): boolean {
  return lines(raw).length > 1;
}

export interface PlannedLine {
  text: string;
  /** `listed`: already on the list. `repeated`: the same as an earlier line. */
  status: 'new' | 'listed' | 'repeated';
}

export interface EntryPlan {
  lines: PlannedLine[];
  /** What would be sent, in the order given. */
  add: string[];
  listed: number;
  repeated: number;
}

/** Reads a pasted column: one entry per line, each checked against the list and the lines before it. */
export function planEntries(raw: string, entries: readonly ListEntry[]): EntryPlan {
  const seen = new Set<string>();
  const plan: EntryPlan = { lines: [], add: [], listed: 0, repeated: 0 };
  for (const text of lines(raw)) {
    const key = entryKey(text);
    if (seen.has(key)) {
      plan.lines.push({ text, status: 'repeated' });
      plan.repeated += 1;
    } else if (findEntry(entries, text)) {
      plan.lines.push({ text, status: 'listed' });
      plan.listed += 1;
    } else {
      plan.lines.push({ text, status: 'new' });
      plan.add.push(text);
    }
    seen.add(key);
  }
  return plan;
}

export interface BulkResult {
  added: number;
  /** Refused by the server as already there (someone else added it meanwhile). */
  listed: number;
  failed: { text: string; error: string }[];
}

export interface BulkOutcome {
  severity: 'success' | 'info' | 'warn' | 'error';
  summary: string;
  detail: string;
}

/** What to tell the admin after several entries were sent one by one. */
export function bulkOutcome(copy: ListCopy, result: BulkResult): BulkOutcome {
  const noun = (n: number) => `${count(n)} ${n === 1 ? copy.one : copy.many}`;
  const { added, listed, failed } = result;
  if (!failed.length) {
    const detail = listed ? `${count(listed)} ${listed === 1 ? 'was' : 'were'} already on the list.` : '';
    return added
      ? { severity: 'success', summary: `${noun(added)} added`, detail }
      : { severity: 'info', summary: `No ${copy.many} added`, detail };
  }
  const first = failed[0]!;
  const who = failed.length === 1 ? `“${first.text}”` : `“${first.text}” and ${count(failed.length - 1)} more`;
  const why = first.error.trim().replace(/[.!?…]+$/, '');
  const detail = `${who} could not be added: ${why}. ${failed.length === 1 ? 'It is' : 'They are'} still in the box.`;
  return added
    ? { severity: 'warn', summary: `${noun(added)} added, ${count(failed.length)} not added`, detail }
    : { severity: 'error', summary: `${noun(failed.length)} not added`, detail };
}

// ── counts and usage ────────────────────────────────────────────────────────

/** Beside a panel's title: "24 names", or "3 of 24 names match" under a filter. Empty for an empty list. */
export function countLabel(copy: ListCopy, shown: number, total: number, filtered: boolean): string {
  const noun = total === 1 ? copy.countOne : copy.countMany;
  if (filtered) return `${count(shown)} of ${count(total)} ${noun} ${total === 1 ? 'matches' : 'match'}`;
  return total ? `${count(total)} ${noun}` : '';
}

/** One operator row of `GET /api/history/summary`, as far as this page reads it. */
export interface OperatorSummaryRow {
  operator: string;
  attempts: number;
  last_at: string | null;
}

export interface OperatorUsage {
  prints: number;
  lastAt: string | null;
}

/**
 * Prints per operator name. The summary has one row per name and way of
 * recording it (picked by hand, badge, API); Print history filters by the
 * name alone, so the rows of one name are added up to match what its link
 * will show. The match is exact, as it is there.
 */
export function operatorUsage(rows: readonly OperatorSummaryRow[]): Map<string, OperatorUsage> {
  const usage = new Map<string, OperatorUsage>();
  const at = (value: string | null) => (value ? parseServerTime(value) : NaN);
  for (const row of rows) {
    if (!row.operator) continue;
    const known = usage.get(row.operator);
    if (!known) {
      usage.set(row.operator, { prints: row.attempts, lastAt: row.last_at });
      continue;
    }
    known.prints += row.attempts;
    const [mine, theirs] = [at(known.lastAt), at(row.last_at)];
    if (Number.isNaN(mine) || theirs > mine) known.lastAt = row.last_at ?? known.lastAt;
  }
  return usage;
}

/** The line under an operator's name. */
export function usageLabel(usage: OperatorUsage | undefined, days: number): string {
  if (!usage?.prints) return `No prints in the last ${days} days`;
  return `${count(usage.prints)} ${usage.prints === 1 ? 'print' : 'prints'} in the last ${days} days`;
}

// ── addresses ───────────────────────────────────────────────────────────────

/** What an address asks of this page. */
export interface ListRequest {
  /** The list to bring forward; `null` when the address names none. */
  list: ListKind | null;
  /** Put the cursor in that list's add field. */
  add: boolean;
  /** An entry to show, or to offer for adding when it is not on the list. */
  find: string | null;
}

const isListKind = (value: unknown): value is ListKind => value === 'operators' || value === 'reasons';

/**
 * `#lists/operators` and `#lists/reasons` bring one list forward,
 * `#lists?operator=<name>` and `#lists?reason=<text>` find one entry,
 * `#lists/new` (optionally `?list=reasons`) asks for the add field.
 * Anything else is only a visit.
 */
export function listTarget(target: AdminTarget): ListRequest {
  const param = (name: string) => cleanEntry(String(target.params?.[name] ?? ''));
  const operator = param('operator');
  if (operator) return { list: 'operators', add: false, find: operator };
  const reason = param('reason');
  if (reason) return { list: 'reasons', add: false, find: reason };
  if (target.action === 'create') {
    const named = param('list');
    return { list: isListKind(named) ? named : 'operators', add: true, find: null };
  }
  return { list: isListKind(target.id) ? target.id : null, add: false, find: null };
}
