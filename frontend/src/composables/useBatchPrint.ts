/**
 * The print chain of the batch pane, ported guard by guard from
 * components/print/StickyCart.vue, removed since (line numbers below are of
 * that file; tests/batch-print.test.mjs pins each guard):
 *
 *  1. Entry: nothing queued, a row printing, a run active (checking, choosing,
 *     asking, badge, sending) or the badge flow busy → return.
 *  2. The station is re-checked before every print (StickyCart.vue:70-71).
 *  3. The cart is re-read before every print and the fresh snapshot decides (:72).
 *  4. Printer choices are explicit (templatesToChoose / choicesComplete, :34-49):
 *     prefilled from the remembered choice when it is still eligible in the
 *     fresh cart, otherwise asked; sent as `printer_choices` only for templates
 *     that need one.
 *  5. One policy read and one print per press through useRfidPrint (:51-58,
 *     :83-89); the scan field is refocused after each attempt (:60-64); the
 *     badge step cannot close while busy.
 *  6. `cart.printAll(operator, reason, rfidCode, printerChoices)` and nothing
 *     else sends (:93).
 *  7. The search is cleared only when at least one label was sent (:105, :115).
 *  8. Print, Clear and Remove are refused while printing or scanning (`locked`).
 *  9. Removing a label that may have printed, or clearing a batch that holds
 *     one, says so first (:127-143).
 * 10. The store's own rules stay underneath (stores/cart.ts:82-112).
 *
 * The page never retries a print and never re-adds without a tap.
 * Dependencies are injected so node can run it without a DOM.
 */
import { computed, ref, shallowRef, watch, type Ref } from 'vue';
import type { CartItem, PingResult, PrintPolicy } from '@/api/types';
import type { TrunkMode } from '@/data/trunks';
import { eligiblePrinters, type Station } from '@/stores/stationAuth';
import { useRfidPrint } from './useRfidPrint';
import { confirmDanger, type DangerConfirmation } from './adminConfirm';
import { batchView, type BatchSite, type BatchView, type ChoiceNeeded, type PrinterRef } from '@/data/batchView';
import { CONFIRM_INERT_MS, needsReview, type ReviewQuestion } from '@/data/printPlan';
import { outcomeOf, STORE_UNREAD_MARK, type Outcome, type PrintResultLike } from '@/data/printOutcome';

export const SIGN_IN_FIRST = 'Sign in to this station before printing.';
/** The store's own marker for rows it could not re-read after a print (stores/cart.ts:102). */
const UNREAD_MARK = STORE_UNREAD_MARK;

export interface BatchPrintCart {
  items: CartItem[];
  readonly queuedCount: number;
  readonly hasPrinting: boolean;
  fetch(): Promise<void>;
  printPolicy(): Promise<PrintPolicy>;
  printAll(operator?: string, reason?: string, rfidCode?: string, printerChoices?: Record<number, number>): Promise<PrintResultLike>;
  remove(itemId: number): Promise<void>;
  clear(): Promise<void>;
  add(labelId: number, trunk?: TrunkMode): Promise<void>;
}

export interface BatchPrintStation {
  station: Station | null;
  required: boolean;
  error: string;
  restore(): Promise<void>;
}

/** Printer choice per template, remembered per station (operatorContext). */
export interface ChoiceMemory {
  read(): Record<number, number>;
  write(choices: Record<number, number>): void;
}

export interface BatchPrintDeps {
  cart: BatchPrintCart;
  stationAuth: BatchPrintStation;
  clock?: { now(): number };
  operator?: () => string;
  reason?: () => string;
  /** null or absent: choices are remembered for the life of this composable. */
  choiceMemory?: ChoiceMemory | null;
  printers?: () => PrinterRef[];
  pings?: () => Record<number, PingResult | null | undefined>;
  site?: () => BatchSite | null;
  templatePrinter?: () => Record<number, number>;
  /** Kiosk: labels left by the previous operator and not yet answered. */
  leftover?: () => { count: number; since: string } | null;
  confirm?: (question: DangerConfirmation) => Promise<boolean>;
  /** Called after each badge attempt that leaves the step open. */
  focusScan?: () => void;
  /** Called when at least one label was sent. */
  clearSearch?: () => void;
  onOutcome?: (outcome: Outcome) => void;
  /** The answer was lost or the cart is unreadable: follow the batch from the cart. */
  onLost?: (before: BatchView) => void;
}

export type PrintPhase = 'idle' | 'checking' | 'choosing' | 'asking' | 'badge' | 'sending';

export type PrintResultState =
  | { kind: 'outcome'; outcome: Outcome; unreadable: boolean }
  | { kind: 'lost'; before: BatchView; unreadable: boolean }
  | { kind: 'alreadySending' }
  | { kind: 'error'; title: string; message: string };

type Failure = { kind: 'lost' } | { kind: 'alreadySending' } | { kind: 'error'; title: string; message: string };

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

function inMemory(): ChoiceMemory {
  let saved: Record<number, number> = {};
  return { read: () => ({ ...saved }), write: (choices) => { saved = { ...choices }; } };
}

export function useBatchPrint(deps: BatchPrintDeps) {
  const { cart, stationAuth } = deps;
  const clock = deps.clock ?? { now: () => Date.now() };
  const memory = deps.choiceMemory ?? inMemory();
  const confirm = deps.confirm ?? confirmDanger;

  const phase = ref<PrintPhase>('idle');
  const error = ref('');
  const result = shallowRef<PrintResultState | null>(null);
  const question = shallowRef<ReviewQuestion | null>(null);
  const choices = ref<Record<number, number>>({});
  /** The batch as it was when this device's print request went out; null when none is pending. */
  const sending = shallowRef<BatchView | null>(null);
  let askedAt = 0;
  let anyway = false;
  let before: BatchView | null = null;
  let sendChoices: Record<number, number> = {};

  const viewWith = (picked: Record<number, number>) => batchView(
    cart.items, stationAuth.station, deps.printers?.() ?? [], deps.pings?.() ?? {}, picked,
    { site: deps.site?.() ?? null, templatePrinter: deps.templatePrinter?.() },
  );
  const view = computed(() => viewWith(choices.value));
  const choicesNeeded = computed<ChoiceNeeded[]>(() => view.value.choicesNeeded);

  const flow = useRfidPrint(async () => {
    await stationAuth.restore();
    if (stationAuth.error || (stationAuth.required && !stationAuth.station)) throw new Error(stationAuth.error || SIGN_IN_FIRST);
    return cart.printPolicy();
  }, execute);

  const locked = computed(() => cart.hasPrinting || flow.busy.value || flow.open.value || phase.value !== 'idle');
  const canPrint = computed(() => !locked.value && cart.queuedCount > 0 && !view.value.everyHeld && !deps.leftover?.());

  // Guard 5: after each badge attempt that leaves the step open, the field takes the focus back.
  watch(flow.submitting, (active) => { if (!active && flow.open.value) deps.focusScan?.(); }, { flush: 'sync' });

  function classify(failure: unknown): Failure {
    const message = messageOf(failure);
    const status = typeof (failure as { status?: unknown })?.status === 'number' ? (failure as { status: number }).status : undefined;
    if (/already printing|printing is already active/i.test(message)) return { kind: 'alreadySending' };
    if (/no queued labels/i.test(message)) {
      const unsure = cart.items.some(i => i.status === 'uncertain');
      return { kind: 'error', title: 'Nothing to send', message: unsure ? "Answer for the labels marked 'may have printed' first." : 'The batch is empty.' };
    }
    if (status === 401) return { kind: 'error', title: 'Not sent', message: SIGN_IN_FIRST };
    if (status === 503 && /printing interrupted/i.test(message)) return { kind: 'lost' };
    if (status === 503 || (status !== undefined && status < 500)) return { kind: 'error', title: 'Not sent', message };
    // No answer, or a gateway gave up: the server may still be sending.
    return { kind: 'lost' };
  }

  const unreadable = () => cart.items.some(i => i.status === 'uncertain' && i.error.startsWith(UNREAD_MARK));

  /**
   * When the badge directory said it is busy (503 with Retry-After), the
   * moment a fresh scan is worth trying, on the session clock (epoch ms).
   * The badge step counts down to it. Cleared by the next scan and when the
   * step closes.
   */
  const retryAt = ref<number | null>(null);

  // Guard 6: the one place that sends.
  async function execute(code?: string) {
    phase.value = 'sending';
    const snapshot = before ?? view.value;
    sending.value = snapshot;
    try {
      const answer = await cart.printAll(deps.operator?.() ?? '', deps.reason?.() ?? '', code, sendChoices);
      const outcome = outcomeOf(snapshot, answer, cart.items);
      const stale = unreadable();
      result.value = { kind: 'outcome', outcome, unreadable: stale };
      deps.onOutcome?.(outcome);
      if (stale) deps.onLost?.(snapshot);
      // Guard 7: a fresh search only after something was actually sent.
      if (answer.ok > 0) deps.clearSearch?.();
    } catch (failure) {
      const kind = classify(failure);
      if (kind.kind === 'alreadySending') { result.value = { kind: 'alreadySending' }; return; }
      if (kind.kind === 'lost') {
        result.value = { kind: 'lost', before: snapshot, unreadable: unreadable() };
        deps.onLost?.(snapshot);
        return; // nothing to scan again: the step closes, the print is never retried
      }
      // A badge refusal stays inside the badge step; elsewhere it is the result.
      if (code === undefined) result.value = kind;
      else {
        const wait = (failure as { status?: number; retryAfter?: number | null } | null)?.status === 503
          ? (failure as { retryAfter?: number | null }).retryAfter ?? null
          : null;
        retryAt.value = wait != null && wait > 0 ? clock.now() + wait * 1000 : null;
      }
      throw new Error(kind.message);
    } finally {
      sending.value = null;
    }
  }

  function settle() {
    // An ignored second submit returns at once; the first is still sending.
    if (flow.busy.value) return;
    if (flow.open.value) { phase.value = 'badge'; return; }
    phase.value = 'idle';
    if (flow.error.value && !result.value) error.value = flow.error.value;
  }

  async function startPolicy() {
    phase.value = 'checking';
    before = view.value;
    sendChoices = Object.fromEntries(viewWith({}).choicesNeeded
      .filter(t => choices.value[t.templateId] !== undefined)
      .map(t => [t.templateId, choices.value[t.templateId]!]));
    await flow.start();
    settle();
  }

  async function afterChoices() {
    const current = view.value;
    if (current.everyHeld && !anyway) { phase.value = 'idle'; return; }
    const unusual = needsReview(current, { leftover: deps.leftover?.() ?? null });
    if (unusual) {
      question.value = unusual;
      askedAt = clock.now();
      phase.value = 'asking';
      return;
    }
    await startPolicy();
  }

  /** Guard 4: choices rebuilt on every run from memory, kept only where still eligible. */
  function prefill(): ChoiceNeeded[] {
    const needed = viewWith({}).choicesNeeded;
    const remembered = memory.read();
    const next: Record<number, number> = {};
    for (const template of needed) {
      const id = remembered[template.templateId];
      if (id !== undefined && template.printers.some(p => p.id === id)) next[template.templateId] = id;
    }
    choices.value = next;
    return needed.filter(t => next[t.templateId] === undefined);
  }

  /** Print: the whole chain from one press. */
  async function run(options: { anyway?: boolean } = {}) {
    // Guard 1.
    if (!cart.queuedCount || cart.hasPrinting || flow.busy.value || flow.open.value || phase.value !== 'idle') return;
    if (deps.leftover?.()) return;
    if (view.value.everyHeld && !options.anyway) return;
    phase.value = 'checking';
    anyway = !!options.anyway;
    error.value = '';
    result.value = null;
    question.value = null;
    try {
      // Guard 2.
      await stationAuth.restore();
      if (stationAuth.error || (stationAuth.required && !stationAuth.station)) throw new Error(stationAuth.error || SIGN_IN_FIRST);
      // Guard 3.
      await cart.fetch();
      if (cart.hasPrinting) { result.value = { kind: 'alreadySending' }; phase.value = 'idle'; return; }
      if (!cart.queuedCount) {
        const unsure = cart.items.some(i => i.status === 'uncertain');
        result.value = { kind: 'error', title: 'Nothing to send', message: unsure ? "Answer for the labels marked 'may have printed' first." : 'The batch is empty.' };
        phase.value = 'idle';
        return;
      }
      // Guard 4.
      if (prefill().length) { phase.value = 'choosing'; return; }
      await afterChoices();
    } catch (failure) {
      error.value = messageOf(failure);
      phase.value = 'idle';
    }
  }

  /** Picks the printer for a template; continues a run that was waiting for it. */
  function choose(templateId: number, printerId: number): boolean {
    const station = stationAuth.station;
    if (!station) return false;
    const item = cart.items.find(i => i.template_id === templateId);
    const eligible = item ? eligiblePrinters(station, item.printer_ids ?? []) : station.allowed_printers;
    if (!eligible.some(p => p.id === printerId)) return false;
    choices.value = { ...choices.value, [templateId]: printerId };
    memory.write({ ...memory.read(), [templateId]: printerId });
    if (phase.value === 'choosing' && !view.value.choicesNeeded.length) {
      void afterChoices().catch((failure) => { error.value = messageOf(failure); phase.value = 'idle'; });
    }
    return true;
  }

  /** Answers the in-place question; ignored for CONFIRM_INERT_MS after it appeared. */
  async function confirmReview() {
    if (phase.value !== 'asking' || clock.now() - askedAt < CONFIRM_INERT_MS) return;
    question.value = null;
    await startPolicy();
  }

  function closeBadge() {
    flow.close();
    if (!flow.open.value) retryAt.value = null;
    if (!flow.open.value && phase.value === 'badge') phase.value = 'idle';
  }

  function cancel() {
    if (phase.value === 'choosing' || phase.value === 'asking') {
      question.value = null;
      phase.value = 'idle';
    } else if (phase.value === 'badge') closeBadge();
  }

  async function submitBadge() {
    if (!flow.open.value) return;
    if (!flow.busy.value && flow.code.value) retryAt.value = null;
    await flow.submit();
    settle();
  }

  // Guards 8 and 9.
  async function removeRow(target: CartItem | number): Promise<boolean> {
    const item = typeof target === 'number' ? cart.items.find(i => i.id === target) : target;
    if (!item || locked.value || item.status === 'printing') return false;
    if (item.status === 'uncertain') {
      const sure = await confirm({
        header: 'Remove this record?',
        message: 'This label may have printed. Check the printer before removing this record or adding it again.',
        acceptLabel: 'Remove record', rejectLabel: 'Keep',
      });
      if (!sure || locked.value) return false;
    }
    try { await cart.remove(item.id); return true; } catch (failure) { error.value = messageOf(failure); return false; }
  }

  /**
   * Clear, behind one question. `question` replaces the plain "Clear the
   * batch?" for a caller that already asks in its own words (the kiosk's
   * "Labels are waiting"), so the operator is asked once; a batch that holds
   * a label that may have printed always gets guard 9's sentence instead.
   */
  async function clearBatch(question?: DangerConfirmation): Promise<boolean> {
    if (locked.value || !cart.items.length) return false;
    const unsure = cart.items.some(i => i.status === 'uncertain');
    const sure = await confirm(unsure
      ? {
          header: 'Clear the batch?',
          message: 'Some labels may have printed. Check the printer before removing their records. Remove all labels from the batch?',
          acceptLabel: 'Clear', rejectLabel: 'Cancel',
        }
      : question ?? { header: 'Clear the batch?', message: 'Remove all labels from the batch?', acceptLabel: 'Clear', rejectLabel: 'Cancel' });
    if (!sure || locked.value) return false;
    try { await cart.clear(); return true; } catch (failure) { error.value = messageOf(failure); return false; }
  }

  /** "It printed" removes the record; "It did not print" queues the label again, then removes it. */
  async function resolve(itemId: number, answer: 'printed' | 'notPrinted'): Promise<boolean> {
    if (locked.value) return false;
    const item = cart.items.find(i => i.id === itemId && i.status === 'uncertain');
    if (!item) return false;
    try {
      if (answer === 'notPrinted') {
        if (item.label_id == null) return false;
        await cart.add(item.label_id, 'none');
      }
      await cart.remove(item.id);
      return true;
    } catch (failure) {
      error.value = messageOf(failure);
      return false;
    }
  }

  const rfid = {
    open: flow.open, code: flow.code, error: flow.error, checking: flow.checking,
    submitting: flow.submitting, ready: flow.ready, busy: flow.busy,
    retryAt: retryAt as Readonly<Ref<number | null>>,
    submit: submitBadge, close: closeBadge,
  };

  return {
    phase: phase as Readonly<Ref<PrintPhase>>,
    error, result, question, choices, choicesNeeded, view, locked, canPrint, rfid,
    sending: sending as Readonly<Ref<BatchView | null>>,
    run, choose, confirm: confirmReview, cancel, removeRow, clearBatch, resolve,
  };
}

export type BatchPrint = ReturnType<typeof useBatchPrint>;
