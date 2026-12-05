/**
 * Live progress of a print, read from the cart: the server deletes each row
 * as it is sent (server/app/api/cart.py:372-383), so GET /api/cart is the feed.
 *
 * One poller, never two reads at once:
 * - every PROGRESS_MS while this device's print request is pending or any row
 *   is `printing` (the batch then unlocks by itself when none is);
 * - every RECOVERY_MS after a lost answer, until the submitted rows have all
 *   left `printing` (a row that is gone was sent, a queued row was not, an
 *   uncertain row may have printed), or RECOVERY_MAX_MS has passed, when a row
 *   still printing is settled as unconfirmed;
 * - never while the page is hidden; at once when it is shown again.
 * It only reads. Nothing here sends or adds.
 */
import { computed, ref, shallowRef, watch, type Ref } from 'vue';
import type { CartItem } from '@/api/types';
import type { BatchView } from '@/data/batchView';
import { outcomeFromCart, type Outcome } from '@/data/printOutcome';

export const PROGRESS_MS = 1000;
export const RECOVERY_MS = 3000;
/** The server turns a claim older than this into "uncertain" (api/cart.py:155-167). */
export const RECOVERY_MAX_MS = 300_000;
/** "Still sending. The printer may be busy." after this long without a row leaving. */
export const STALL_MS = 15_000;

type Doc = Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'>;
type Timers = { setTimeout(fn: () => void, ms: number): unknown; clearTimeout(id: unknown): void };

export interface BatchProgressDeps {
  cart: { items: CartItem[]; fetch(): Promise<void> };
  /** What this device is sending right now (the batch just before the request), or null. */
  sending: () => BatchView | null;
  doc?: Doc | null;
  timers?: Timers;
  clock?: { now(): number };
  /** A recovery finished: the final picture of the lost print. */
  onSettled?: (outcome: Outcome) => void;
}

export type ProgressMode = 'idle' | 'sending' | 'recovering';

function submittedIds(view: BatchView): number[] {
  return view.groups.flatMap(g => g.rows.filter(r => r.status === 'queued').flatMap(r => r.ids));
}

export function useBatchProgress(deps: BatchProgressDeps) {
  const { cart } = deps;
  const doc: Doc | null = deps.doc !== undefined ? deps.doc : (typeof document === 'undefined' ? null : document);
  const timers: Timers = deps.timers ?? { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (id) => clearTimeout(id as ReturnType<typeof setTimeout>) };
  const clock = deps.clock ?? { now: () => Date.now() };

  const recovering = ref(false);
  const recovery = shallowRef<Outcome | null>(null);
  const readError = ref('');
  const stalled = ref(false);
  let recoverBefore: BatchView | null = null;
  let recoverStart = 0;
  let tracked: BatchView | null = null;
  let lastDone = 0;
  let lastMoveAt = 0;
  let timer: unknown = null;
  let reading = false;
  let stopped = false;

  const printingRows = () => cart.items.filter(i => i.status === 'printing').length;
  const visible = () => !doc || doc.visibilityState === 'visible';

  const mode = computed<ProgressMode>(() => {
    if (recovering.value) return 'recovering';
    return deps.sending() || printingRows() > 0 ? 'sending' : 'idle';
  });

  const progress = computed(() => {
    const view = deps.sending();
    if (!view) return null;
    const ids = submittedIds(view);
    const left = new Set(cart.items.map(i => i.id));
    return { total: ids.length, done: ids.filter(id => !left.has(id)).length };
  });

  function track() {
    const view = deps.sending();
    if (view !== tracked) {
      tracked = view;
      lastDone = 0;
      lastMoveAt = clock.now();
      stalled.value = false;
    }
  }

  function interval(): number | null {
    if (stopped || !visible()) return null;
    if (recovering.value) return RECOVERY_MS;
    if (deps.sending() || printingRows() > 0) return PROGRESS_MS;
    return null;
  }

  function clearTimer() {
    if (timer !== null) { timers.clearTimeout(timer); timer = null; }
  }

  function schedule() {
    clearTimer();
    track();
    if (reading) return; // the running read schedules the next one
    const ms = interval();
    if (ms !== null) timer = timers.setTimeout(() => { timer = null; void read(); }, ms);
  }

  function finish(outcome: Outcome) {
    const final: Outcome = outcome.settled ? outcome : {
      ...outcome,
      uncertain: [...outcome.uncertain, ...outcome.pending],
      pending: [],
      settled: true,
      kind: outcome.sent > 0 ? 'partly' : 'uncertain',
    };
    recovering.value = false;
    recovery.value = final;
    recoverBefore = null;
    deps.onSettled?.(final);
  }

  function afterRead() {
    track();
    const now = progress.value;
    if (now && tracked) {
      if (now.done > lastDone) { lastDone = now.done; lastMoveAt = clock.now(); }
      stalled.value = clock.now() - lastMoveAt >= STALL_MS;
    } else stalled.value = false;
    if (recovering.value && recoverBefore && !readError.value) {
      const outcome = outcomeFromCart(recoverBefore, cart.items);
      if (outcome.settled || clock.now() - recoverStart >= RECOVERY_MAX_MS) finish(outcome);
      else recovery.value = outcome;
    }
  }

  async function read() {
    if (reading || interval() === null) return;
    reading = true;
    try {
      await cart.fetch();
      readError.value = '';
    } catch (error) {
      readError.value = error instanceof Error ? error.message : String(error);
    } finally {
      reading = false;
    }
    if (stopped) return;
    afterRead();
    schedule();
  }

  /** The print answer was lost: follow the submitted rows from the cart. */
  function recover(before: BatchView) {
    recoverBefore = before;
    recoverStart = clock.now();
    recovery.value = null;
    recovering.value = true;
    schedule();
  }

  function onVisibility() {
    if (!visible()) { clearTimer(); return; }
    if (!reading && interval() !== null) { clearTimer(); void read(); }
  }
  doc?.addEventListener('visibilitychange', onVisibility);

  const stopWatch = watch(() => [deps.sending(), printingRows(), recovering.value], () => schedule(), { flush: 'sync' });

  function stop() {
    stopped = true;
    clearTimer();
    stopWatch();
    doc?.removeEventListener('visibilitychange', onVisibility);
  }

  return {
    mode, progress,
    stalled: stalled as Readonly<Ref<boolean>>,
    recovery: recovery as Readonly<Ref<Outcome | null>>,
    readError: readError as Readonly<Ref<string>>,
    recover, update: schedule, stop,
  };
}

export type BatchProgress = ReturnType<typeof useBatchProgress>;
