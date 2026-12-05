/**
 * Legacy API keys: what the list shows about a key, how it is filtered, what
 * is wrong with a proposed name and which rows of the print history belong to
 * a key. No Vue and no DOM, so the rules are tested on their own
 * (tests/api-keys-list.test.mjs).
 */
import type { ApiKey } from '@/api/types';
import { RESULTS, resultCount } from './adminResults';
import { parseServerTime } from './adminTime';

/** A key nobody has used for this long is a candidate for revoking. */
export const UNUSED_AFTER_DAYS = 30;

const DAY_MS = 86_400_000;

/** `never`: no request yet. `stale`: none for 30 days. `recent`: in use. */
export type KeyUse = 'never' | 'stale' | 'recent';

/**
 * How lately a key was used. The server refreshes `last_used_at` at most
 * every five minutes, which is far finer than this needs. A time that cannot
 * be read is not flagged: "unknown" is not "unused".
 */
export function keyUse(key: Pick<ApiKey, 'last_used_at'>, now: number = Date.now()): KeyUse {
  if (!key.last_used_at) return 'never';
  const at = parseServerTime(key.last_used_at);
  if (Number.isNaN(at)) return 'recent';
  return now - at >= UNUSED_AFTER_DAYS * DAY_MS ? 'stale' : 'recent';
}

/**
 * An active key that has gone unused for 30 days, or was never used and is at
 * least that old: worth asking whether its app still exists. A new key is
 * expected to be unused for a while, and a disabled one cannot be used at all.
 */
export function isDormant(
  key: Pick<ApiKey, 'enabled' | 'created_at' | 'last_used_at'>,
  now: number = Date.now(),
): boolean {
  if (!key.enabled) return false;
  const use = keyUse(key, now);
  if (use !== 'never') return use === 'stale';
  const created = parseServerTime(key.created_at);
  return !Number.isNaN(created) && now - created >= UNUSED_AFTER_DAYS * DAY_MS;
}

export type KeyFilter = 'all' | 'active' | 'disabled' | 'unused';

function matchesFilter(key: ApiKey, filter: KeyFilter, now: number): boolean {
  if (filter === 'active') return key.enabled;
  if (filter === 'disabled') return !key.enabled;
  if (filter === 'unused') return keyUse(key, now) !== 'recent';
  return true;
}

/** How many keys each filter would show. */
export function keyCounts(keys: readonly ApiKey[], now: number = Date.now()): Record<KeyFilter, number> {
  const count = (filter: KeyFilter) => keys.filter(key => matchesFilter(key, filter, now)).length;
  return { all: keys.length, active: count('active'), disabled: count('disabled'), unused: count('unused') };
}

/** The keys a filter and a search leave, in the order they came (newest first). */
export function filterKeys(
  keys: readonly ApiKey[],
  view: { filter: KeyFilter; query: string },
  now: number = Date.now(),
): ApiKey[] {
  const query = view.query.trim().toLowerCase();
  return keys.filter(key =>
    matchesFilter(key, view.filter, now)
    && (!query || key.name.toLowerCase().includes(query) || key.prefix.toLowerCase().includes(query)),
  );
}

export type KeyNameProblem =
  | { kind: 'empty'; message: string }
  | { kind: 'legacy'; message: string; key: ApiKey }
  | { kind: 'scoped'; message: string; key: ApiKey; integrationId: string };

/**
 * What stops a key from being created under `name`, or `null`. `known` is
 * every key the page knows of, legacy and integration alike: the server
 * keeps one set of names for both, so a name can be taken by a key this page
 * does not list. The comparison is the server's: trimmed, case kept.
 */
export function keyNameProblem(name: string, known: readonly ApiKey[]): KeyNameProblem | null {
  const wanted = name.trim();
  if (!wanted) return { kind: 'empty', message: 'Enter a name for the app that will use the key.' };
  const taken = known.find(key => key.name === wanted);
  if (!taken) return null;
  if (taken.integration_id) {
    return {
      kind: 'scoped',
      key: taken,
      integrationId: taken.integration_id,
      message: `An integration key is already named “${wanted}”. Legacy and integration keys share one set of names, so choose another.`,
    };
  }
  return {
    kind: 'legacy',
    key: taken,
    message: `A legacy key named “${wanted}” already exists. Choose another name, or revoke that key first.`,
  };
}

/** The operator a key's cable prints are logged under in the print history. */
export function historyOperator(name: string): string {
  return `api:${name}`;
}

export interface PrintCounts {
  attempts: number;
  sent: number;
  errors: number;
  uncertain: number;
}

/** One row of `operators` in GET /api/history/summary; only what is read here. */
export interface OperatorPrints extends PrintCounts {
  operator: string;
  operator_source: string;
}

export interface KeyPrints {
  /** Cable labels, logged under `api:<name>`. */
  cable: PrintCounts;
  /** Brother QR labels, logged under the key's bare name. */
  qr: PrintCounts;
}

const noPrints = (): PrintCounts => ({ attempts: 0, sent: 0, errors: 0, uncertain: 0 });

function add(total: PrintCounts, row: PrintCounts): void {
  total.attempts += row.attempts;
  total.sent += row.sent;
  total.errors += row.errors;
  total.uncertain += row.uncertain;
}

/**
 * The prints made with the key named `name`, from a history summary. The
 * history stores the operator's name and no key id, so this is a match by
 * name: a key revoked and created again under the same name continues the
 * old count. Cable rows count whatever their source (rows older than the
 * source column say "manual"); a bare name counts only when the API wrote
 * it, since a person at a station may carry the same name.
 */
export function keyPrints(name: string, operators: readonly OperatorPrints[]): KeyPrints {
  const prints: KeyPrints = { cable: noPrints(), qr: noPrints() };
  const cableOperator = historyOperator(name);
  for (const row of operators) {
    if (row.operator === cableOperator) add(prints.cable, row);
    else if (row.operator === name && row.operator_source === 'api') add(prints.qr, row);
  }
  return prints;
}

export interface PrintPart {
  text: string;
  tone: 'plain' | 'muted' | 'danger' | 'warn';
}

/**
 * A print count as short phrases: what was sent, then only what went wrong.
 * Attempts outside the three buckets were refused before anything was sent.
 */
export function printParts(counts: PrintCounts): PrintPart[] {
  if (counts.attempts <= 0) return [{ text: 'None', tone: 'muted' }];
  // The words and tones of every admin page (adminResults.ts); "sent" stays plain ink in a count.
  const parts: PrintPart[] = [{ text: resultCount(counts.sent, 'sent'), tone: 'plain' }];
  if (counts.errors > 0) parts.push({ text: resultCount(counts.errors, 'notSent'), tone: RESULTS.notSent.tone as PrintPart['tone'] });
  if (counts.uncertain > 0) parts.push({ text: resultCount(counts.uncertain, 'unconfirmed'), tone: RESULTS.unconfirmed.tone as PrintPart['tone'] });
  const denied = counts.attempts - counts.sent - counts.errors - counts.uncertain;
  if (denied > 0) parts.push({ text: resultCount(denied, 'refused'), tone: RESULTS.refused.tone as PrintPart['tone'] });
  return parts;
}
