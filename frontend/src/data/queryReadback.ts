/**
 * How the search text will be read, with no request: the left half of the
 * read-back line. The rules mirror the server's grammar
 * (server/app/search.py: parse_batch_query, _expand_list, validate_query), so
 * "7-3" is announced as text before the search, not explained after it.
 * After the search the server's `expanded` list is the truth: `foundSentence`
 * and `missing` read the response.
 */
import type { SearchHit, SearchResponse } from '@/api/types';
import { cableNumbers } from './cableNo';

export const MAX_QUERY_ITEMS = 5000;
export const MAX_QUERY_LENGTH = 20000;

export type QueryKind =
  | 'empty' | 'leg' | 'trunk' | 'group' | 'list' | 'range' | 'text' | 'short' | 'tooMany' | 'notRange';

export interface QueryReading {
  kind: QueryKind;
  /** Cables the text names (leg, trunk, list, range, tooMany). */
  count?: number;
  first?: string;
  last?: string;
  sentence: string;
}

const formatCount = (n: number) => n.toLocaleString('en-US');
const cables = (n: number) => `${formatCount(n)} ${n === 1 ? 'cable' : 'cables'}`;

type Expansion = { items: string[] } | { tooMany: number } | null;

/** `_expand_list`: the expanded cables, the full count past the ceiling, or null when it is not a list. */
function expandList(query: string): Expansion {
  const out: string[] = [];
  let count = 0;
  let over = false;
  let base: string | null = null;
  for (const raw of query.split(',')) {
    const token = raw.replace(/\s+/g, '');
    const match = /^(\d+(?:\.\d+)?)(?:-(\d+(?:\.\d+)?))?$/.exec(token);
    // The server has already raised on the ceiling; what follows is never read.
    if (!match) return over ? { tooMany: count } : null;
    let start = match[1]!;
    let end = match[2];
    let minor: string;
    if (start.includes('.')) [base, minor] = start.split('.') as [string, string];
    else if (base !== null) { minor = start; start = `${base}.${minor}`; }
    else minor = start;
    if (end === undefined) {
      count += 1;
      if (count > MAX_QUERY_ITEMS) over = true;
      else out.push(start);
      continue;
    }
    if (end.includes('.')) {
      const [endBase, endMinor] = end.split('.') as [string, string];
      if (base !== endBase) return over ? { tooMany: count } : null;
      end = endMinor;
    }
    const lo = Number.parseInt(minor, 10);
    const hi = Number.parseInt(end, 10);
    const span = hi - lo + 1;
    if (span <= 0) return over ? { tooMany: count } : null;
    count += span;
    if (count > MAX_QUERY_ITEMS) { over = true; continue; }
    for (let i = lo; i <= hi; i++) out.push(base !== null ? `${base}.${i}` : String(i));
  }
  return over ? { tooMany: count } : { items: out };
}

type Single = { kind: 'leg' | 'trunk' | 'group' | 'text' | 'short'; token: string };

/** `validate_query`: one token, normalised the way the server searches it. */
function single(text: string): Single {
  let query = text.trim();
  const compact = query.replace(/\s+/g, '');
  if (/^#?\d+(?:\.\d+|\.\*?)?$/.test(compact)) query = compact.replace(/^#+/, '');
  if (/^\d+\.\d+$/.test(query)) return { kind: 'leg', token: query };
  if (/^\d+$/.test(query)) return { kind: 'trunk', token: query };
  if (/^\d+\.\*?$/.test(query)) return { kind: 'group', token: query };
  if (query.length >= 2) return { kind: 'text', token: query };
  return { kind: 'short', token: query };
}

function readSingle(text: string): QueryReading {
  const one = single(text);
  switch (one.kind) {
    case 'leg': return { kind: 'leg', count: 1, first: one.token, last: one.token, sentence: `Leg ${one.token}` };
    case 'trunk': return { kind: 'trunk', count: 1, first: one.token, last: one.token, sentence: `Trunk ${one.token}` };
    case 'group': return { kind: 'group', sentence: `Whole trunk ${one.token.replace(/\.\*?$/, '')} with its legs` };
    case 'text': return { kind: 'text', sentence: 'Text search' };
    default: return { kind: 'short', sentence: 'Type at least 2 characters' };
  }
}

function listSentence(items: string[]): string {
  const shown = items.length <= 5 ? items.join(', ') : `${items.slice(0, 4).join(', ')} … ${items[items.length - 1]}`;
  return `List of ${cables(items.length)}: ${shown}`;
}

/** How `text` will be searched, before any request. */
export function readQuery(text: string): QueryReading {
  const query = text.trim();
  if (!query) return { kind: 'empty', sentence: '' };
  if (query.length > MAX_QUERY_LENGTH) {
    return { kind: 'tooMany', sentence: `The search is too long: the limit is ${formatCount(MAX_QUERY_LENGTH)} characters.` };
  }
  if (!/^[\d\s.,-]+$/.test(query) || !/[,-]/.test(query)) return readSingle(query);
  const expanded = expandList(query);
  if (expanded === null) {
    return single(query).kind === 'short'
      ? { kind: 'short', sentence: 'Type at least 2 characters' }
      : { kind: 'notRange', sentence: `${query} is not a range: it will be searched as text` };
  }
  if ('tooMany' in expanded) {
    return {
      kind: 'tooMany', count: expanded.tooMany,
      sentence: `${formatCount(expanded.tooMany)} cables: the limit is ${formatCount(MAX_QUERY_ITEMS)}. Narrow the range.`,
    };
  }
  const items = expanded.items;
  if (items.length === 1) return readSingle(items[0]!);
  const first = items[0]!;
  const last = items[items.length - 1]!;
  const isRange = !query.includes(',');
  if (isRange) {
    const noun = first.includes('.') ? 'Legs' : 'Trunks';
    return { kind: 'range', count: items.length, first, last, sentence: `${noun} ${first} to ${last} · ${cables(items.length)}` };
  }
  return { kind: 'list', count: items.length, first, last, sentence: listSentence(items) };
}

/** "7.012" and "7.12" name the same cable (the server compares Trunk#/Leg# as integers). */
function sameNumber(no: string): string {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(no);
  if (!match) return no;
  return match[2] === undefined ? String(Number(match[1])) : `${Number(match[1])}.${Number(match[2])}`;
}

/** Every cable number a hit answers: its columns and every marker on either side. */
function hitNumbers(hit: Pick<SearchHit, 'left_text' | 'right_text' | 'trunk_no' | 'leg_no'>): Set<string> {
  const numbers = new Set<string>();
  const trunk = hit.trunk_no?.trim();
  if (trunk) numbers.add(sameNumber(hit.leg_no?.trim() ? `${trunk}.${hit.leg_no.trim()}` : trunk));
  for (const no of [...cableNumbers(hit.left_text), ...cableNumbers(hit.right_text)]) numbers.add(sameNumber(no));
  return numbers;
}

const isBundle = (response: Pick<SearchResponse, 'query' | 'expanded'>) =>
  !response.expanded.length && /^BUNDLE #/.test(response.query);

/**
 * The asked-for cables with no hit. Empty when it cannot be known (a
 * truncated response) or does not apply (a bundle). A single query is missing
 * only when nothing came back.
 */
export function missing(response: SearchResponse): string[] {
  if (response.truncated || isBundle(response)) return [];
  const tokens = response.expanded.length ? response.expanded : [response.query];
  if (tokens.length <= 1) return response.hits.length ? [] : [single(tokens[0] ?? '').token];
  const found = new Set<string>();
  for (const hit of response.hits) for (const no of hitNumbers(hit)) found.add(no);
  return tokens.filter((token) => !found.has(sameNumber(single(token).token)));
}

function shortList(items: string[]): string {
  return items.length <= 5 ? items.join(', ') : `${items.slice(0, 5).join(', ')} and ${formatCount(items.length - 5)} more`;
}

/**
 * The read-back line after the search: "12 of 12 found in 16K-EW-LS",
 * "10 of 12 found · missing 7.11, 7.12" (show it on a warning chip when
 * `missing(response)` is not empty), "No label 7.99 in 16K-EW-LS".
 */
export function foundSentence(response: SearchResponse, scopeName?: string | null): string {
  const where = scopeName ? ` in ${scopeName}` : '';
  if (isBundle(response)) return `${formatCount(response.total)} labels in ${response.query.replace(/^BUNDLE /, 'bundle ')}`;
  if (response.truncated) return `Showing ${formatCount(response.hits.length)} of ${formatCount(response.total)}${where}`;
  const tokens = response.expanded.length ? response.expanded : [response.query];
  if (tokens.length > 1) {
    const gone = missing(response);
    const asked = tokens.length;
    if (gone.length) return `${formatCount(asked - gone.length)} of ${formatCount(asked)} found · missing ${shortList(gone)}`;
    return `${formatCount(asked)} of ${formatCount(asked)} found${where}`;
  }
  if (!response.hits.length) {
    const one = single(tokens[0] ?? '');
    if (one.kind === 'text' || one.kind === 'short') return `Nothing matches "${one.token}"${where}`;
    return scopeName ? `No label ${one.token} in ${scopeName}` : `No label ${one.token} found`;
  }
  return `${formatCount(response.total)} found${where}`;
}
