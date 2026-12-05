/**
 * Print history, without Vue or the DOM: the periods the page offers, the
 * two request queries, what a link may preset, what a row says, the tiles
 * that filter, search over the loaded entries and the operator totals.
 *
 * The words for a result ("Sent", "Not sent", "Unconfirmed", "Refused") are
 * every admin page's (adminResults.ts), through the Overview's `printLine`,
 * so no two pages disagree.
 */
import type { PrintLog } from '@/api/types';
import { printLine, type PrintTone } from './adminOverview';
import { parseServerTime } from './adminTime';
import { refusalReason } from './historyReasons';

/** A history row as the API returns it. */
export type HistoryEntry = PrintLog;

/** The result filters of GET /api/history: uncertain also covers an interrupted "sending". */
export type HistoryStatus = 'sent' | 'errors' | 'uncertain' | 'denied';

export interface HistoryTotals {
  attempts: number;
  sent: number;
  errors: number;
  uncertain: number;
}

/** One row of GET /api/history/summary → operators. */
export interface OperatorSummary extends HistoryTotals {
  operator: string;
  operator_source: string;
  operator_verified: boolean;
  operator_employee_id: string | null;
  last_at: string;
}

// ── periods ─────────────────────────────────────────────────────────────────

export type HistoryPeriod = 'today' | '7d' | '30d' | 'all' | 'custom';

export const HISTORY_PERIODS: readonly { value: HistoryPeriod; label: string }[] = [
  { value: 'today', label: 'Today' },
  { value: '7d', label: '7 days' },
  { value: '30d', label: '30 days' },
  { value: 'all', label: 'All time' },
  { value: 'custom', label: 'Custom' },
];

const DAY_MS = 86_400_000;
const two = (n: number) => String(n).padStart(2, '0');

/** A local date as a `datetime-local` input writes it: "2026-12-05T09:07". */
export function localInput(date: Date): string {
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}T${two(date.getHours())}:${two(date.getMinutes())}`;
}

/**
 * The From value of a preset, counted back from `now`: local midnight for
 * Today, a rolling 7 or 30 days, nothing for All time. `null` for Custom,
 * whose dates are the admin's own and must be left alone.
 */
export function periodSince(period: HistoryPeriod, now: Date = new Date()): string | null {
  switch (period) {
    case 'today': return localInput(new Date(now.getFullYear(), now.getMonth(), now.getDate()));
    case '7d': return localInput(new Date(now.getTime() - 7 * DAY_MS));
    case '30d': return localInput(new Date(now.getTime() - 30 * DAY_MS));
    case 'all': return '';
    default: return null;
  }
}

/** Ends "No print attempts …"; empty for All time, where nothing needs adding. */
export function periodPhrase(period: HistoryPeriod): string {
  switch (period) {
    case 'today': return 'today';
    case '7d': return 'in the last 7 days';
    case '30d': return 'in the last 30 days';
    case 'all': return '';
    default: return 'in this period';
  }
}

// ── the two requests ────────────────────────────────────────────────────────

export interface HistoryFilters {
  projectId: number | null;
  stationId: number | null;
  /** `null` is everyone; an empty string is "no operator recorded". */
  operator: string | null;
  status: HistoryStatus | null;
}

/** The API's period, as `historyDateRange` returns it. */
export interface HistoryRange {
  since?: string;
  until?: string;
}

/** The list starts at 200 entries and grows by as many, up to the API's own limit. */
export const HISTORY_PAGE_LIMIT = 200;
export const HISTORY_MAX_LIMIT = 1000;

function scope(range: HistoryRange, filters: HistoryFilters): URLSearchParams {
  const params = new URLSearchParams();
  if (range.since) params.set('since', range.since);
  if (range.until) params.set('until', range.until);
  if (filters.projectId !== null) params.set('project_id', String(filters.projectId));
  if (filters.stationId !== null) params.set('station_id', String(filters.stationId));
  if (filters.operator !== null) params.set('operator', filters.operator);
  return params;
}

/**
 * Query of GET /api/history/summary. The result filter is left out on
 * purpose: the summary feeds the tiles, and a tile has to keep showing its
 * count while another one is the filter.
 */
export function historyQuery(range: HistoryRange, filters: HistoryFilters): string {
  return scope(range, filters).toString();
}

/** Query of GET /api/history: the same scope, plus the limit and the result filter. */
export function historyEntriesQuery(range: HistoryRange, filters: HistoryFilters, limit: number): string {
  const params = new URLSearchParams({ limit: String(limit) });
  for (const [name, value] of scope(range, filters)) params.set(name, value);
  if (filters.status) params.set('status', filters.status);
  return params.toString();
}

export interface LoadedWindow {
  /** How many attempts match the filters in all. */
  total: number;
  /** How many of them are not in the list. */
  hidden: number;
  /** The limit "Load more" would ask for; `null` when there is nothing more to get. */
  nextLimit: number | null;
}

export function loadedWindow(loaded: number, total: number, limit: number): LoadedWindow {
  // The entries and the totals are two requests; a print between them must not show as "-1 more".
  const all = Math.max(total, loaded);
  const hidden = all - loaded;
  const nextLimit = hidden > 0 && limit < HISTORY_MAX_LIMIT ? Math.min(limit + HISTORY_PAGE_LIMIT, HISTORY_MAX_LIMIT) : null;
  return { total: all, hidden, nextLimit };
}

// ── links into the page ─────────────────────────────────────────────────────

export interface HistoryTargetFilters extends HistoryFilters {
  /** A preset to switch to; `null` keeps the page's default. */
  period: Exclude<HistoryPeriod, 'custom'> | null;
}

/** `#history?status=error` is what the Overview links to; the API's own word is accepted too. */
const TARGET_STATUS: ReadonlyMap<string, HistoryStatus> = new Map([
  ['error', 'errors'], ['errors', 'errors'], ['uncertain', 'uncertain'], ['sent', 'sent'], ['denied', 'denied'],
]);
const TARGET_PERIODS: readonly string[] = ['today', '7d', '30d', 'all'];

function positiveId(value: unknown): number | null {
  const text = typeof value === 'number' ? String(value) : typeof value === 'string' ? value.trim() : '';
  if (!/^\d+$/.test(text)) return null;
  const id = Number(text);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

/**
 * The filters a link asks for (`#history?status=error&project=3&station=10&
 * operator=Alex&period=30d`). A value that is not understood is dropped, so a
 * stale link shows more rather than an error.
 */
export function historyTargetFilters(params: Record<string, unknown> | null | undefined): HistoryTargetFilters {
  const given = params ?? {};
  const operator = typeof given.operator === 'string' ? given.operator.trim() : '';
  const period = typeof given.period === 'string' && TARGET_PERIODS.includes(given.period) ? given.period : null;
  return {
    status: (typeof given.status === 'string' ? TARGET_STATUS.get(given.status) : undefined) ?? null,
    projectId: positiveId(given.project),
    stationId: positiveId(given.station),
    operator: operator || null,
    period: period as HistoryTargetFilters['period'],
  };
}

// ── a row ───────────────────────────────────────────────────────────────────

export interface OperatorIdentity {
  /** How the operator's name is known: "RFID verified", "API key", "Admin", "Typed name", "Not recorded". */
  label: string;
  tone: 'ok' | 'info' | 'accent' | 'muted';
}

const API_OPERATOR = /^api:/i;

export function operatorIdentity(
  who: Pick<PrintLog, 'operator' | 'operator_source' | 'operator_verified'>,
): OperatorIdentity {
  const name = who.operator.trim();
  if (who.operator_verified) return { label: 'RFID verified', tone: 'ok' };
  // Rows older than the source column carry only the "api:" prefix.
  if (who.operator_source === 'api' || API_OPERATOR.test(name)) return { label: 'API key', tone: 'info' };
  if (who.operator_source === 'admin') return { label: 'Admin', tone: 'accent' };
  return name ? { label: 'Typed name', tone: 'muted' } : { label: 'Not recorded', tone: 'muted' };
}

/** A stored operator name for a filter option: "ACT (API key)", "Not recorded". */
export function operatorLabel(operator: string): string {
  const name = operator.trim();
  if (!name) return 'Not recorded';
  return API_OPERATOR.test(name) ? `${name.replace(API_OPERATOR, '').trim()} (API key)` : name;
}

export interface HistoryRow {
  /** The first line of the label; "QR label" or "Cable label" when no text was recorded. */
  title: string;
  /** The rest of the label on one line, or what a QR code holds. */
  detail: string;
  /** "Sent", "Not sent", "Unconfirmed", "Refused". */
  status: string;
  tone: PrintTone;
  /** Why it did not go through, as a sentence when the server logged a code; empty for a print that was sent. */
  problem: string;
  /** The operator's name, or the key's name for an API print; empty when not recorded. */
  operator: string;
  identity: OperatorIdentity;
  qr: boolean;
}

const textLines = (text: string) => text.split('\n').map(line => line.trim()).filter(Boolean);

export function historyRow(entry: HistoryEntry): HistoryRow {
  const line = printLine(entry);
  const qr = entry.label_kind === 'qr';
  const rest = textLines(entry.left_text.trim() || entry.right_text).slice(1).join(' · ');
  return {
    title: line.title,
    detail: rest || (qr ? entry.qr_scan.trim() : ''),
    status: line.status,
    tone: line.tone,
    problem: line.problem && (refusalReason(entry.error) ?? line.problem),
    operator: line.operator,
    identity: operatorIdentity(entry),
    qr,
  };
}

/**
 * What the server stores as the "reason" of an integration's request. It
 * names the kind of request, which the entry's Integration block already
 * says ("Request: Cable labels"), so it is not a reason anyone gave.
 */
const REQUEST_MARKERS: readonly string[] = ['API scoped cable labels', 'Scoped preparation QR'];

/** The reason to show for an entry: the one an operator chose, or the server's note; empty when there is none worth showing. */
export function entryReason(entry: Pick<PrintLog, 'reason' | 'integration_id' | 'print_purpose'>): string {
  const reason = entry.reason.trim();
  const integration = !!entry.integration_id?.trim() || !!entry.print_purpose?.trim();
  return integration && REQUEST_MARKERS.includes(reason) ? '' : reason;
}

/** What a status means for the label on the floor; empty for a status this page does not know. */
export function statusNote(status: string): string {
  switch (status) {
    case 'ok':
      return 'Handed to the printer. The printer does not confirm that the label came out.';
    case 'error':
      return 'The label was not printed.';
    case 'uncertain':
      return 'The connection dropped while the job was being sent, so nobody knows whether the label came out. Check the printer before printing it again.';
    case 'sending':
      return 'The attempt was interrupted before the printer answered, so the outcome is unknown. Check the printer before printing it again.';
    case 'denied':
      return 'An API request that was turned away before anything was sent to a printer.';
    default:
      return '';
  }
}

/** The label's text for the entry sheet: once when both labels match, each when they differ. */
export function labelEnds(entry: Pick<PrintLog, 'left_text' | 'right_text'>): { heading: string; text: string }[] {
  const left = entry.left_text.trim();
  const right = entry.right_text.trim();
  if (left && right && left !== right) {
    return [{ heading: 'Left label', text: left }, { heading: 'Right label', text: right }];
  }
  const text = left || right;
  return text ? [{ heading: 'Label text', text }] : [];
}

// ── tiles ───────────────────────────────────────────────────────────────────

export interface HistoryCounts {
  all: number;
  sent: number;
  errors: number;
  uncertain: number;
  denied: number;
}

/**
 * The five tiles. The summary counts sent, not sent and unconfirmed; a refused
 * API request is the only other thing an attempt can be, so it is the rest.
 */
export function historyCounts(totals: HistoryTotals | null | undefined): HistoryCounts | null {
  if (!totals) return null;
  return {
    all: totals.attempts,
    sent: totals.sent,
    errors: totals.errors,
    uncertain: totals.uncertain,
    denied: Math.max(0, totals.attempts - totals.sent - totals.errors - totals.uncertain),
  };
}

/** How many attempts the list holds in all under a result filter (`null` = no filter). */
export function bucketTotal(totals: HistoryTotals | null | undefined, status: HistoryStatus | null): number | null {
  const counts = historyCounts(totals);
  return counts ? counts[status ?? 'all'] : null;
}

// ── search ──────────────────────────────────────────────────────────────────

function haystack(entry: HistoryEntry): string {
  return [
    entry.id, entry.left_text, entry.right_text, entry.qr_scan, entry.operator, entry.operator_employee_id,
    entry.station_name, entry.printer_name, entry.printer_ip, entry.template_name, entry.project_name,
    entry.error, entry.reason, entry.source_reference,
  ].filter(part => part !== null && part !== undefined && part !== '').join('\n').toLowerCase();
}

/**
 * The loaded entries that hold every word of `query`, in any field. `#514` is
 * the entry with that number, which is how other screens refer to an attempt.
 */
export function searchEntries<T extends HistoryEntry>(entries: readonly T[], query: string): T[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [...entries];
  return entries.filter(entry => {
    const text = haystack(entry);
    return words.every(word => (/^#\d+$/.test(word) ? String(entry.id) === word.slice(1) : text.includes(word)));
  });
}

// ── operators ───────────────────────────────────────────────────────────────

export interface FilterOption<Value> {
  value: Value;
  label: string;
}

/** The operators of the period as filter options: one per stored name, `selected` always among them. */
export function operatorOptions(people: readonly Pick<OperatorSummary, 'operator'>[], selected: string | null): FilterOption<string>[] {
  const names = new Set<string>();
  for (const person of people) names.add(person.operator);
  if (selected !== null) names.add(selected);
  return [...names].map(name => ({ value: name, label: operatorLabel(name) }));
}

export interface OperatorRow {
  /** Unique per row: the same name can appear once per way of being known. */
  key: string;
  /** The name without the key prefix; empty when none was recorded. */
  name: string;
  /** The stored name, which is what the operator filter matches. */
  filter: string;
  identity: OperatorIdentity;
  employeeId: string;
  sent: number;
  errors: number;
  uncertain: number;
  denied: number;
  attempts: number;
  lastAt: string;
}

export function operatorRows(people: readonly OperatorSummary[]): OperatorRow[] {
  return people.map(person => ({
    key: [person.operator_employee_id ?? '', person.operator, person.operator_source, person.operator_verified ? 'v' : 'u'].join('|'),
    name: person.operator.trim().replace(API_OPERATOR, '').trim(),
    filter: person.operator,
    identity: operatorIdentity(person),
    employeeId: person.operator_employee_id ?? '',
    sent: person.sent,
    errors: person.errors,
    uncertain: person.uncertain,
    denied: Math.max(0, person.attempts - person.sent - person.errors - person.uncertain),
    attempts: person.attempts,
    lastAt: person.last_at,
  }));
}

export type OperatorSortField = 'name' | 'sent' | 'errors' | 'uncertain' | 'denied' | 'attempts' | 'lastAt';

/** A sorted copy. Equal values fall back to the name, so the order never jumps between loads. */
export function sortOperatorRows(rows: readonly OperatorRow[], field: OperatorSortField, order: 1 | -1): OperatorRow[] {
  const byName = (a: OperatorRow, b: OperatorRow) =>
    // A row with no name sorts after the named ones.
    Number(!a.name) - Number(!b.name) || a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }) || a.key.localeCompare(b.key);
  const value = (row: OperatorRow): number => (field === 'lastAt' ? parseServerTime(row.lastAt) || 0 : field === 'name' ? 0 : row[field]);
  return [...rows].sort((a, b) => (field === 'name' ? order * byName(a, b) : order * (value(a) - value(b)) || byName(a, b)));
}

// ── project and station filters ─────────────────────────────────────────────

/**
 * Options of the Project or Station filter: what exists now, then whatever
 * the loaded entries still name (a log row keeps the name of a project or
 * station that has since been deleted), then the selected id if nothing else
 * accounts for it, so the control never shows a blank for an applied filter.
 * `current` is `null` when the list could not be loaded; nothing is called
 * deleted then.
 */
export function filterOptions(
  current: readonly { id: number; name: string }[] | null,
  seen: readonly { id: number | null; name: string }[],
  selected: number | null,
  noun: string,
): FilterOption<number>[] {
  const options: FilterOption<number>[] = (current ?? []).map(item => ({ value: item.id, label: item.name || `${noun} #${item.id}` }));
  const known = new Set(options.map(option => option.value));
  for (const item of seen) {
    if (item.id === null || known.has(item.id)) continue;
    known.add(item.id);
    const name = item.name.trim() || `${noun} #${item.id}`;
    options.push({ value: item.id, label: current ? `${name} (deleted)` : name });
  }
  if (selected !== null && !known.has(selected)) options.push({ value: selected, label: `${noun} #${selected}` });
  return options;
}

// ── links out of the page ───────────────────────────────────────────────────

/** What exists now, to decide which names in a log row can be links. */
export interface HistoryLookups {
  /** Ids of the projects and stations that exist; `null` until the lists have loaded. */
  projects: ReadonlySet<number> | null;
  stations: ReadonlySet<number> | null;
  /** Name → id, only for names exactly one printer or template carries (`idsByName`). */
  printers: ReadonlyMap<string, number>;
  templates: ReadonlyMap<string, number>;
}

export interface EntryLinks {
  project: number | null;
  station: number | null;
  printer: number | null;
  template: number | null;
  /** The integration's id (a UUID); the row is the only record of it. */
  integration: string | null;
}

/** What the server stores as the template of a print that had none. */
const NOT_A_TEMPLATE: readonly string[] = ['QR label', '(draft)'];

/**
 * Where an entry's names may link to. A log row outlives what it names: it
 * keeps the project and station by id and the printer and template by name
 * only, so each is a link only while that id or name still leads somewhere.
 */
export function entryLinks(entry: HistoryEntry, lookups: HistoryLookups): EntryLinks {
  const template = entry.template_name.trim();
  return {
    project: entry.project_id !== null && lookups.projects?.has(entry.project_id) ? entry.project_id : null,
    station: entry.station_id !== null && lookups.stations?.has(entry.station_id) ? entry.station_id : null,
    printer: lookups.printers.get(entry.printer_name.trim()) ?? null,
    template: entry.label_kind === 'qr' || NOT_A_TEMPLATE.includes(template) ? null : lookups.templates.get(template) ?? null,
    integration: entry.integration_id?.trim() || null,
  };
}
