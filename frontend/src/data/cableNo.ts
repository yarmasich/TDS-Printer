/**
 * The cable number a result row or batch row leads with.
 *
 * Source, in order: the workbook's Trunk# / Leg # columns of a search hit;
 * otherwise the number after a cable marker in the label text, with the
 * server's own marker rule (server/app/search.py:22), and only when both ends
 * of the label give the same number. Anything else gives no number, so the row
 * leads with its first text line instead of a guess.
 */

export type CableSource = 'columns' | 'marker' | 'none';
export interface CableNo { text: string; source: CableSource }

export interface CableSourceRow {
  left_text?: string | null;
  right_text?: string | null;
  trunk_no?: string | null;
  leg_no?: string | null;
}

/**
 * The server's marker, `(?<!\w)(?:CBL|CAT6|LC|MPO)\s*` or a `#` that starts the
 * text or a field, then `#`, an optional `|`, and the number, which must not run
 * on into a letter, digit, `.`, `-` or `_`. The lookbehind is written as a
 * consumed non-word character: older iPad Safari cannot parse lookbehind.
 */
const MARKER = /(?:(?:^|[^A-Za-z0-9_])(?:CBL|CAT6|LC|MPO)\s*|(?:^|[|\n])\s*)#\s*\|?\s*(\d+(?:\.\d+)?)(?![A-Za-z0-9_.-])/gi;

interface Found { no: string; start: number; end: number }

function scan(text: string): Found[] {
  const found: Found[] = [];
  for (const match of text.matchAll(MARKER)) {
    const no = match[1]!;
    const end = match.index! + match[0].length;
    found.push({ no, start: end - no.length, end });
  }
  return found;
}

/** Every cable number a text carries after a marker, in order. */
export function cableNumbers(text: string | null | undefined): string[] {
  return text ? scan(text).map((f) => f.no) : [];
}

function sideNumber(text: string | null | undefined): string | null | undefined {
  if (!text?.trim()) return undefined; // nothing printed on this side
  const distinct = [...new Set(cableNumbers(text))];
  return distinct.length === 1 ? distinct[0]! : null; // null: none, or ambiguous
}

export function cableNo(row: CableSourceRow): CableNo {
  const trunk = row.trunk_no?.trim();
  if (trunk) {
    const leg = row.leg_no?.trim();
    return { text: leg ? `${trunk}.${leg}` : trunk, source: 'columns' };
  }
  const left = sideNumber(row.left_text);
  const right = sideNumber(row.right_text);
  const sides = [left, right].filter((side) => side !== undefined);
  if (sides.length && sides.every((side) => side !== null && side === sides[0])) {
    return { text: sides[0] as string, source: 'marker' };
  }
  return { text: '', source: 'none' };
}

export interface MarkedPart { text: string; mark: boolean }

/** A line split so the cable number `no`, where it follows a marker, can be tinted. */
export function markCable(line: string, no: string): MarkedPart[] {
  if (!line) return [];
  if (!no) return [{ text: line, mark: false }];
  const parts: MarkedPart[] = [];
  let at = 0;
  for (const found of scan(line)) {
    if (found.no !== no) continue;
    if (found.start > at) parts.push({ text: line.slice(at, found.start), mark: false });
    parts.push({ text: found.no, mark: true });
    at = found.end;
  }
  if (at < line.length) parts.push({ text: line.slice(at), mark: false });
  return parts;
}

/** Order cable numbers as numbers: 7.2 before 7.10, 7 before 7.1. */
export function compareCable(a: string, b: string): number {
  const pa = a.split('.');
  const pb = b.split('.');
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if (pa[i] === undefined) return -1;
    if (pb[i] === undefined) return 1;
    const na = Number(pa[i]);
    const nb = Number(pb[i]);
    if (Number.isFinite(na) && Number.isFinite(nb)) {
      if (na !== nb) return na - nb;
    } else if (pa[i] !== pb[i]) {
      return pa[i]!.localeCompare(pb[i]!);
    }
  }
  return 0;
}

/** `7.12` → [7, 12]; null when the text is not a cable number. */
export function cableParts(no: string): [number, number | null] | null {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(no);
  if (!match) return null;
  return [Number(match[1]), match[2] === undefined ? null : Number(match[2])];
}
