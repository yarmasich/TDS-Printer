/**
 * How the admin shows a server timestamp.
 *
 * The API returns naive UTC ("2026-11-18T17:18:47.305861", and the database
 * form with a space). Read as written, a browser takes that for local time
 * and every row is off by the viewer's UTC offset, so nothing here hands a
 * raw value to `Date`: parsing goes through `parseServerTime`, the one
 * function that knows a missing offset means UTC.
 */
import { parseServerTime as parseZoned, relativeTime as relativeToNow } from './integrationKeys';

/** Shown where a time is missing or unreadable, so a table cell is never blank. */
const NO_TIME = '—';

export interface WhenOptions {
  /** The clock to compare against, epoch ms. Defaults to now. */
  now?: number;
  /** IANA zone to display in. Defaults to the viewer's zone. */
  timeZone?: string;
}

/**
 * Epoch ms for a server timestamp, `NaN` if it is not one. Accepts the
 * database form too (space separator, microseconds), which not every browser
 * parses on its own.
 */
export function parseServerTime(value: string): number {
  return parseZoned(value.trim().replace(' ', 'T').replace(/(\.\d{3})\d+/, '$1'));
}

function epoch(value: string | null | undefined): number {
  return value ? parseServerTime(value) : NaN;
}

interface Parts { year: number; month: string; day: number; time: string; seconds: string }

function partsIn(at: number, timeZone: string | undefined): Parts {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, year: 'numeric', month: 'short', day: 'numeric',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(at);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find(p => p.type === type)?.value ?? '';
  return {
    year: Number(part('year')), month: part('month'), day: Number(part('day')),
    time: `${part('hour')}:${part('minute')}`, seconds: part('second'),
  };
}

/** Calendar days between two instants as the viewer's zone counts them. */
function calendarDaysApart(at: number, now: number, timeZone: string | undefined): number {
  const day = (value: number) => {
    const [month, date, year] = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: 'numeric', day: 'numeric' })
      .format(value).split('/').map(Number);
    return Date.UTC(year!, month! - 1, date!);
  };
  return Math.round((day(now) - day(at)) / 86_400_000);
}

/**
 * A compact local time for a table cell: "14:32" today, "Yesterday 23:50",
 * "Dec 2, 09:05" this year, "Dec 31, 2025, 23:59" before that. Pair it with
 * `formatExact` in a `title` when the seconds matter.
 */
export function formatWhen(value: string | null | undefined, options: WhenOptions = {}): string {
  const at = epoch(value);
  if (Number.isNaN(at)) return NO_TIME;
  const now = options.now ?? Date.now();
  const when = partsIn(at, options.timeZone);
  const daysAgo = calendarDaysApart(at, now, options.timeZone);
  if (daysAgo === 0) return when.time;
  if (daysAgo === 1) return `Yesterday ${when.time}`;
  const date = `${when.month} ${when.day}`;
  return when.year === partsIn(now, options.timeZone).year ? `${date}, ${when.time}` : `${date}, ${when.year}, ${when.time}`;
}

/** The full local date and time, to the second: "Dec 4, 2026, 14:32:10". */
export function formatExact(value: string | null | undefined, options: Pick<WhenOptions, 'timeZone'> = {}): string {
  const at = epoch(value);
  if (Number.isNaN(at)) return NO_TIME;
  const when = partsIn(at, options.timeZone);
  return `${when.month} ${when.day}, ${when.year}, ${when.time}:${when.seconds}`;
}

/** ISO 8601 with an explicit `Z`, for `<time datetime>`; `undefined` drops the attribute. */
export function serverTimeIso(value: string | null | undefined): string | undefined {
  const at = epoch(value);
  return Number.isNaN(at) ? undefined : new Date(at).toISOString();
}

/** "just now", "5 minutes ago", "2 days ago": the same wording Integrations uses. */
export function relativeTime(value: string | null | undefined, now: number = Date.now()): string {
  return value ? relativeToNow(value.trim().replace(' ', 'T'), now) : NO_TIME;
}
