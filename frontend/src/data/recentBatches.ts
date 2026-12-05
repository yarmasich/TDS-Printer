/**
 * Recent batches for the last-batch strip, the Recent drawer and the "Sent
 * today" chips.
 *
 * The server's GET /api/cart/recent (the station's own print log, every
 * tablet of the station) is the source when it answers. A server without the
 * route answers 405 (or the framework's 404 "Not Found"); then this device's
 * memory is used: a ring of RECENT_LIMIT batches per station and mode in
 * localStorage `tds-recent.<mode>.station.<id>`. What is kept is what "Print
 * again" needs: label ids, cable numbers, first lines, printer names, counts
 * and time. Never the badge code: fields are copied one by one.
 */
import { parseServerTime } from './adminTime';
import { cableNo } from './cableNo';
import type { Outcome } from './printOutcome';

export const RECENT_LIMIT = 30;
/** Server rows further apart than this, with no batch key, are separate batches. */
export const BATCH_GAP_MS = 60_000;

export type RecentStatus = 'sent' | 'notSent' | 'uncertain';

export interface RecentLabel {
  labelId: number | null; cable: string; text: string; printer: string; status: RecentStatus;
  /** The label's discipline: Recent names what was printed with it (owner decision 7). */
  discipline?: string;
}

/** The discipline as an optional field: present only when known. */
const disciplineOf = (value: unknown): { discipline?: string } => (typeof value === 'string' && value ? { discipline: value } : {});

export interface RecentBatch {
  id: string;
  /** Epoch ms of the batch (its latest row). */
  at: number;
  labels: RecentLabel[];
  sent: number;
  notSent: number;
  uncertain: number;
  /** Printers that received labels, with how many. */
  printers: { name: string; sent: number }[];
  source: 'device' | 'server';
}

export interface StorageLike { getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem(key: string): void }

/** The server has no such route: an older server. A domain 404 ("No trunk label 7 …") is not one. */
export function isMissingRoute(error: unknown): boolean {
  const status = (error as { status?: unknown } | null)?.status;
  if (status === 405) return true;
  return status === 404 && /^not found\.?$/i.test(String((error as Error).message ?? '').trim());
}

export function recentKey(mode: 'print' | 'kiosk', stationId: number | string | null | undefined): string {
  return stationId == null || stationId === '' ? `tds-recent.${mode}` : `tds-recent.${mode}.station.${stationId}`;
}

const firstLine = (text: unknown) => String(text ?? '').split('\n').find(line => line.trim()) ?? '';

function summarise(labels: RecentLabel[]) {
  const printers = new Map<string, number>();
  for (const label of labels) if (label.status === 'sent' && label.printer) printers.set(label.printer, (printers.get(label.printer) ?? 0) + 1);
  return {
    sent: labels.filter(l => l.status === 'sent').length,
    notSent: labels.filter(l => l.status === 'notSent').length,
    uncertain: labels.filter(l => l.status === 'uncertain').length,
    printers: [...printers].map(([name, sent]) => ({ name, sent })),
  };
}

const STATUSES: RecentStatus[] = ['sent', 'notSent', 'uncertain'];

/** One label, field by field: nothing else from the input survives. */
function cleanLabel(raw: unknown): RecentLabel | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const status = STATUSES.includes(r.status as RecentStatus) ? (r.status as RecentStatus) : null;
  if (!status) return null;
  return {
    labelId: typeof r.labelId === 'number' ? r.labelId : null,
    cable: typeof r.cable === 'string' ? r.cable : '',
    text: typeof r.text === 'string' ? r.text : '',
    printer: typeof r.printer === 'string' ? r.printer : '',
    status,
    ...disciplineOf(r.discipline),
  };
}

function cleanBatch(raw: unknown, source: RecentBatch['source']): RecentBatch | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.at !== 'number' || !Number.isFinite(r.at) || !Array.isArray(r.labels)) return null;
  const labels = r.labels.map(cleanLabel).filter((l): l is RecentLabel => !!l);
  if (!labels.length) return null;
  return { id: typeof r.id === 'string' ? r.id : `${source[0]}-${r.at}`, at: r.at, labels, ...summarise(labels), source };
}

function safeLocalStorage(): StorageLike | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; }
}

/** The latest time `labelId` was sent today (local day of `now`), or null. */
export function sentTodayIn(batches: Pick<RecentBatch, 'at' | 'labels'>[], labelId: number, now: number = Date.now()): number | null {
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  let latest: number | null = null;
  for (const batch of batches) {
    if (batch.at < midnight.getTime() || batch.at > now) continue;
    if (batch.labels.some(l => l.labelId === labelId && l.status === 'sent') && (latest === null || batch.at > latest)) latest = batch.at;
  }
  return latest;
}

/** Label ids "Print again" re-adds: those that were sent, once each. Never one that may have printed. */
export function printAgainIds(batch: Pick<RecentBatch, 'labels'>): number[] {
  return [...new Set(batch.labels.filter(l => l.status === 'sent' && l.labelId != null).map(l => l.labelId as number))];
}

/**
 * Sent labels that can no longer be printed again: the server names no label
 * for them (deleted, or re-imported with other text). "7.12 no longer exists."
 */
export function goneLabels(batch: Pick<RecentBatch, 'labels'>): RecentLabel[] {
  return batch.labels.filter(l => l.status === 'sent' && l.labelId == null);
}

export interface RecentBatchesOptions {
  storage?: StorageLike | null;
  key: string;
  now?: () => number;
}

/** This device's memory of its own batches. */
export function createRecentBatches({ storage = safeLocalStorage(), key, now = Date.now }: RecentBatchesOptions) {
  function list(): RecentBatch[] {
    if (!storage) return [];
    try {
      const raw = JSON.parse(storage.getItem(key) ?? '[]');
      return Array.isArray(raw) ? raw.map(b => cleanBatch(b, 'device')).filter((b): b is RecentBatch => !!b) : [];
    } catch {
      return [];
    }
  }

  function record(outcome: Outcome, at: number = now()): RecentBatch | null {
    const sent = new Set(outcome.sentLabels.map(l => l.itemId));
    const unsure = new Set([...outcome.uncertain, ...outcome.pending].map(l => l.itemId));
    const labels: RecentLabel[] = outcome.submitted.map(l => ({
      labelId: typeof l.labelId === 'number' ? l.labelId : null,
      cable: String(l.cable ?? ''),
      text: String(l.text ?? ''),
      printer: String(l.printer ?? ''),
      status: sent.has(l.itemId) ? 'sent' : unsure.has(l.itemId) ? 'uncertain' : 'notSent',
      ...disciplineOf(l.discipline),
    }));
    if (!labels.length) return null;
    const batch: RecentBatch = { id: `d-${at}`, at, labels, ...summarise(labels), source: 'device' };
    if (storage) {
      try { storage.setItem(key, JSON.stringify([batch, ...list()].slice(0, RECENT_LIMIT))); } catch { /* full or blocked: memory is a convenience */ }
    }
    return batch;
  }

  function clear() {
    try { storage?.removeItem(key); } catch { /* nothing to clear */ }
  }

  return { list, record, clear, sentToday: (labelId: number) => sentTodayIn(list(), labelId, now()) };
}

export type RecentBatches = ReturnType<typeof createRecentBatches>;

const SERVER_STATUS: Record<string, RecentStatus> = {
  ok: 'sent', sent: 'sent', printed: 'sent', error: 'notSent', uncertain: 'uncertain', sending: 'uncertain', printing: 'uncertain',
};

interface ServerRow { at: number; id: unknown; key: string | null; who: string; label: RecentLabel }

function serverRow(raw: unknown): ServerRow | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.label_kind === 'string' && r.label_kind && r.label_kind !== 'cable') return null;
  const status = SERVER_STATUS[String(r.status ?? '')];
  const at = typeof r.ts === 'string' ? parseServerTime(r.ts) : NaN;
  if (!status || Number.isNaN(at)) return null;
  const batchKey = r.batch_id ?? r.job_id ?? r.batch;
  const left = String(r.left_text ?? '');
  const right = String(r.right_text ?? '');
  const trunkNo = typeof r.trunk_no === 'string' ? r.trunk_no : null;
  const legNo = typeof r.leg_no === 'string' ? r.leg_no : null;
  return {
    at, id: r.id, key: batchKey == null || batchKey === '' ? null : String(batchKey),
    // One press of Print sends with one operator and one reason.
    who: `${String(r.operator ?? '')}\u0000${String(r.reason ?? '')}`,
    label: {
      labelId: typeof r.label_id === 'number' ? r.label_id : null,
      cable: cableNo({ left_text: left, right_text: right, trunk_no: trunkNo, leg_no: legNo }).text,
      text: firstLine(left) || firstLine(right),
      printer: String(r.printer_name ?? ''),
      status,
      ...disciplineOf(r.discipline_name),
    },
  };
}

function toBatch(rows: ServerRow[]): RecentBatch {
  const ordered = [...rows].sort((a, b) => a.at - b.at);
  const labels = ordered.map(r => r.label);
  const latest = ordered[ordered.length - 1]!;
  return { id: `s-${String(latest.id ?? latest.at)}`, at: latest.at, labels, ...summarise(labels), source: 'server' };
}

/**
 * Batches from GET /api/cart/recent: the station's print-log rows, newest
 * first (`RecentPrintDTO`: ts in UTC, status ok | error | uncertain, label_id
 * null when the label no longer reads as printed, Trunk#/Leg# columns). Rows
 * carry no batch id, so a batch is a run of rows less than BATCH_GAP_MS apart
 * with one operator and one reason. Also takes an `{items}` / `{rows}`
 * wrapper, a `batch_id`, or rows already grouped with their own `labels`.
 */
export function fromServer(data: unknown): RecentBatch[] {
  const body = data as Record<string, unknown> | unknown[] | null;
  const list: unknown[] = Array.isArray(body) ? body
    : body && typeof body === 'object' ? ((body.items ?? body.rows ?? body.batches ?? []) as unknown[]) : [];
  if (!Array.isArray(list)) return [];
  if (list.some(entry => entry && typeof entry === 'object' && Array.isArray((entry as { labels?: unknown }).labels))) {
    return list.map(b => cleanBatch(b, 'server')).filter((b): b is RecentBatch => !!b).sort((a, b) => b.at - a.at);
  }
  const rows = list.map(serverRow).filter((r): r is ServerRow => !!r).sort((a, b) => b.at - a.at);
  const groups: ServerRow[][] = [];
  if (rows.some(r => r.key)) {
    const byKey = new Map<string, ServerRow[]>();
    for (const row of rows) {
      const key = row.key ?? `row-${String(row.id)}`;
      byKey.set(key, [...(byKey.get(key) ?? []), row]);
    }
    groups.push(...byKey.values());
  } else {
    for (const row of rows) {
      const current = groups[groups.length - 1];
      const newest = current?.[current.length - 1];
      if (current && newest && newest.at - row.at <= BATCH_GAP_MS && newest.who === row.who) current.push(row);
      else groups.push([row]);
    }
  }
  return groups.map(toBatch).slice(0, RECENT_LIMIT);
}

export interface RecentResult { source: 'server' | 'device'; batches: RecentBatch[]; error?: string }

/** The server's recent batches, or this device's when the server cannot say. */
export async function loadRecent(
  get: (path: string) => Promise<unknown>,
  local: Pick<RecentBatches, 'list'>,
  limit: number = RECENT_LIMIT,
): Promise<RecentResult> {
  try {
    return { source: 'server', batches: fromServer(await get(`/api/cart/recent?limit=${limit}`)) };
  } catch (error) {
    if (isMissingRoute(error)) return { source: 'device', batches: local.list() };
    return { source: 'device', batches: local.list(), error: error instanceof Error ? error.message : String(error) };
  }
}
