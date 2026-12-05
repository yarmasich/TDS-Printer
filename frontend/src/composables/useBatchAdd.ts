/**
 * Adding to the batch from the results.
 *
 * - One request per label at a time: a second tap while the first is running
 *   is dropped, and `adding(labelId)` lets the row read "Adding…".
 * - Add sends `dedupe: true` (server change 1), so two taps that race the
 *   first answer, or two tabs, still give one queued label. An older server
 *   ignores the field; the in-flight lock still holds.
 * - "+" on the stepper is a deliberate copy: the store's own `add`, no dedupe.
 * - Bulk add goes through POST /api/cart/batch (server change 2), one request
 *   and one transaction per 500 labels. A server without the route (405, or
 *   the framework's 404 "Not Found") falls back to the store's `addMany`. A
 *   refusal from the route (a missing trunk, a label out of scope) is reported
 *   and never retried label by label.
 * - "−" removes the newest queued copy of a label, never a row that may have
 *   printed.
 * - Nothing is added or removed while the batch is locked for sending.
 * After each request the cart is re-read, unless the station changed meanwhile
 * (the store's own identity rule).
 */
import { ref, type Ref } from 'vue';
import { api, STATION_TOKEN_KEY } from '@/api/client';
import type { TrunkMode } from '@/data/trunks';
import { isMissingRoute } from '@/data/recentBatches';
import { useSession, type CartScope } from '@/stores/session';

/** The batch route takes at most this many label ids per request. */
export const BATCH_ADD_MAX = 500;

export interface BatchAddCart {
  items: { id: number; label_id: number | null; status: string }[];
  fetch(): Promise<void>;
  add(labelId: number, trunk?: TrunkMode): Promise<void>;
  addMany(labelIds: number[], trunk?: TrunkMode): Promise<void>;
  remove(itemId: number): Promise<void>;
}

export interface BatchAddDeps {
  cart: BatchAddCart;
  /** Cart scope for the session id when `sid` is not given. */
  scope?: CartScope;
  post?: (path: string, body: unknown) => Promise<unknown>;
  sid?: () => string;
  /** The station token the requests are made under. */
  identity?: () => string | null;
  /** The batch is being sent or a badge step is open. */
  locked?: () => boolean;
}

export type AddResult = { ok: true } | { ok: false; dropped: true } | { ok: false; message: string };

export interface AddManyResult {
  ok: boolean;
  added: number;
  skipped: number;
  /** Label ids the server skipped, when it names them. */
  skippedIds: number[];
  message?: string;
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

function countOf(value: unknown, fallback: number): number {
  if (typeof value === 'number') return value;
  if (Array.isArray(value)) return value.length;
  return fallback;
}

export function useBatchAdd(deps: BatchAddDeps) {
  const { cart } = deps;
  const post = deps.post ?? ((path: string, body: unknown) => api.post<unknown>(path, body));
  const sid = deps.sid ?? (() => useSession().ensure(deps.scope ?? 'print'));
  const identity = deps.identity ?? (() => sessionStorage.getItem(STATION_TOKEN_KEY));
  const locked = deps.locked ?? (() => false);

  const inFlight = ref<ReadonlySet<number>>(new Set());
  const busy = ref(false);
  const failures = ref<Record<number, string>>({});
  const failure = ref('');
  let running = 0;

  function lock(ids: number[]) {
    inFlight.value = new Set([...inFlight.value, ...ids]);
    running++;
    busy.value = true;
  }
  function unlock(ids: number[]) {
    const next = new Set(inFlight.value);
    for (const id of ids) next.delete(id);
    inFlight.value = next;
    running--;
    busy.value = running > 0;
  }
  function setFailure(ids: number[], message: string | null) {
    const next = { ...failures.value };
    for (const id of ids) {
      if (message === null) delete next[id];
      else next[id] = message;
    }
    failures.value = next;
  }

  const adding = (labelId: number) => inFlight.value.has(labelId);

  async function refresh(account: string | null) {
    if (account === identity()) await cart.fetch();
  }

  /** Add one label (deduplicated by the server). */
  async function add(labelId: number, trunk: TrunkMode = 'none'): Promise<AddResult> {
    if (adding(labelId) || locked()) return { ok: false, dropped: true };
    lock([labelId]);
    setFailure([labelId], null);
    const account = identity();
    try {
      await post('/api/cart', { sid: sid(), label_id: labelId, trunk, dedupe: true });
      await refresh(account);
      return { ok: true };
    } catch (error) {
      const message = messageOf(error);
      setFailure([labelId], message);
      return { ok: false, message };
    } finally {
      unlock([labelId]);
    }
  }

  /** "+": one more copy of a label already in the batch. */
  async function copy(labelId: number): Promise<AddResult> {
    if (adding(labelId) || locked()) return { ok: false, dropped: true };
    lock([labelId]);
    setFailure([labelId], null);
    try {
      await cart.add(labelId, 'none');
      return { ok: true };
    } catch (error) {
      const message = messageOf(error);
      setFailure([labelId], message);
      return { ok: false, message };
    } finally {
      unlock([labelId]);
    }
  }

  /** Add the given labels in one request per BATCH_ADD_MAX; labels already being added are left out. */
  async function addMany(labelIds: number[], trunk: TrunkMode = 'none'): Promise<AddManyResult> {
    const ids = [...new Set(labelIds)].filter(id => !adding(id));
    if (!ids.length || locked()) return { ok: false, added: 0, skipped: 0, skippedIds: [] };
    lock(ids);
    failure.value = '';
    const account = identity();
    let added = 0;
    let skipped = 0;
    const skippedIds: number[] = [];
    try {
      for (let start = 0; start < ids.length; start += BATCH_ADD_MAX) {
        const chunk = ids.slice(start, start + BATCH_ADD_MAX);
        if (account !== identity()) break;
        let answer: unknown;
        try {
          answer = await post('/api/cart/batch', { sid: sid(), label_ids: chunk, trunk });
        } catch (error) {
          if (!isMissingRoute(error)) throw error;
          // An older server: one add per label, as before.
          await cart.addMany(ids.slice(start), trunk);
          return { ok: true, added: added + ids.length - start, skipped, skippedIds };
        }
        const body = (answer ?? {}) as { added?: unknown; skipped?: unknown };
        added += countOf(body.added, chunk.length);
        skipped += countOf(body.skipped, 0);
        if (Array.isArray(body.skipped)) skippedIds.push(...body.skipped.filter((id): id is number => typeof id === 'number'));
      }
      await refresh(account);
      return { ok: true, added, skipped, skippedIds };
    } catch (error) {
      const message = messageOf(error);
      failure.value = message;
      if (added) await refresh(account).catch(() => {});
      return { ok: false, added, skipped, skippedIds, message };
    } finally {
      unlock(ids);
    }
  }

  /** "−": remove the newest queued copy of a label. */
  async function stepDown(labelId: number): Promise<boolean> {
    if (adding(labelId) || locked()) return false;
    const newest = cart.items
      .filter(i => i.label_id === labelId && i.status === 'queued')
      .reduce<{ id: number } | null>((best, i) => (!best || i.id > best.id ? i : best), null);
    if (!newest) return false;
    lock([labelId]);
    try {
      await cart.remove(newest.id);
      return true;
    } catch (error) {
      setFailure([labelId], messageOf(error));
      return false;
    } finally {
      unlock([labelId]);
    }
  }

  return {
    add, copy, addMany, stepDown, adding,
    busy: busy as Readonly<Ref<boolean>>,
    failures: failures as Readonly<Ref<Record<number, string>>>,
    failure: failure as Readonly<Ref<string>>,
  };
}

export type BatchAdd = ReturnType<typeof useBatchAdd>;
