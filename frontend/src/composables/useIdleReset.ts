/**
 * The kiosk's idle reset: after KIOSK_IDLE_MS (two minutes) without a touch or
 * a key, the kiosk is made ready for the next person. What a reset clears is
 * the page's business (`usePrintSession().idleReset()`: query, results,
 * Operator and Reason, a waiting badge step; never the batch, which is
 * flagged as leftover). This decides when:
 *
 *   const idle = useIdleReset({ onIdle: reset, step: () => idleStep({...}) });
 *
 * - Once per idle spell: after a reset nothing happens until someone touches
 *   the kiosk again (so a leftover flag keeps the time the labels were left).
 * - Never in the middle of a send or a badge check (`step` says "wait"): the
 *   reset is tried again every IDLE_RETRY_MS and runs once it can.
 * - A tablet that wakes after a long sleep (its timers did not run) resets
 *   at once when the page is shown, before the next person sees the last
 *   person's page.
 * - Activity is heard on `window` in the capture phase, before anything can
 *   stop it (the badge step stops its keys at the document). Events a script
 *   makes (isTrusted false) are not a person.
 */
import { getCurrentScope, onScopeDispose } from "vue";

export const KIOSK_IDLE_MS = 120_000;
/** While a reset has to wait (a send, a badge check), how often it is tried again. */
export const IDLE_RETRY_MS = 5_000;
/** What counts as someone using the kiosk. */
export const ACTIVITY_EVENTS = ["pointerdown", "keydown", "touchstart", "wheel"] as const;

export type IdleStep = "reset" | "wait" | "skip";

/**
 * What the time being up means now: `skip` when nothing is running to reset
 * (first-run setup), `wait` while labels are being sent or a badge is being
 * checked, otherwise `reset`. A printer choice, an in-place question or a
 * badge step that only waits for a scan is closed by the reset; nothing is
 * sent.
 */
export function idleStep({ running, phase, busy = false, printing = false }: {
  running: boolean;
  /** useBatchPrint's phase. */
  phase?: string;
  /** The badge flow is checking or sending. */
  busy?: boolean;
  /** A row of the batch is printing. */
  printing?: boolean;
}): IdleStep {
  if (!running) return "skip";
  if (busy || printing || phase === "checking" || phase === "sending") return "wait";
  return "reset";
}

type Listen = Pick<EventTarget, "addEventListener" | "removeEventListener">;
type Doc = Listen & Pick<Document, "visibilityState">;
type Timers = { setTimeout(fn: () => void, ms: number): unknown; clearTimeout(id: unknown): void };

export interface IdleResetDeps {
  /** The reset. */
  onIdle: () => void;
  /** Whether the reset can run when the time is up (default: always). */
  step?: () => IdleStep;
  ms?: number;
  retryMs?: number;
  /** Where activity is heard (window). */
  target?: Listen | null;
  doc?: Doc | null;
  timers?: Timers;
  now?: () => number;
  /** Whether an event comes from a person (default: `isTrusted`). */
  trusted?: (event: Event) => boolean;
}

export function useIdleReset(deps: IdleResetDeps) {
  const ms = deps.ms ?? KIOSK_IDLE_MS;
  const retryMs = deps.retryMs ?? IDLE_RETRY_MS;
  const step = deps.step ?? (() => "reset" as IdleStep);
  const target = deps.target === undefined ? (typeof window === "undefined" ? null : window) : deps.target;
  const doc = deps.doc === undefined ? (typeof document === "undefined" ? null : document) : deps.doc;
  const timers: Timers = deps.timers ?? {
    setTimeout: (fn, delay) => setTimeout(fn, delay),
    clearTimeout: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
  };
  const now = deps.now ?? (() => Date.now());
  const trusted = deps.trusted ?? ((event: Event) => event.isTrusted !== false);

  let last = now();
  /** Someone has used the kiosk since the last reset. */
  let armed = true;
  let timer: unknown = null;
  let stopped = false;

  function clear() {
    if (timer !== null) timers.clearTimeout(timer);
    timer = null;
  }
  function schedule(delay: number) {
    clear();
    timer = timers.setTimeout(fire, Math.max(0, delay));
  }

  function fire() {
    timer = null;
    if (stopped || !armed) return;
    const left = ms - (now() - last);
    if (left > 0) {
      schedule(left);
      return;
    }
    const next = step();
    if (next === "wait") {
      schedule(retryMs);
      return;
    }
    armed = false;
    if (next === "reset") deps.onIdle();
  }

  /** Someone used the kiosk: the two minutes start again. */
  function poke() {
    if (stopped) return;
    last = now();
    armed = true;
    // A running timer re-reads `last` when it fires; one is started only when none runs.
    if (timer === null) schedule(ms);
  }

  const onActivity = (event: Event) => {
    if (trusted(event)) poke();
  };
  const onVisibility = () => {
    if (stopped || !armed || doc?.visibilityState !== "visible") return;
    schedule(ms - (now() - last));
  };

  const options = { capture: true, passive: true } as AddEventListenerOptions;
  for (const type of ACTIVITY_EVENTS) target?.addEventListener(type, onActivity, options);
  doc?.addEventListener("visibilitychange", onVisibility);
  schedule(ms);

  function stop() {
    if (stopped) return;
    stopped = true;
    clear();
    for (const type of ACTIVITY_EVENTS) target?.removeEventListener(type, onActivity, { capture: true });
    doc?.removeEventListener("visibilitychange", onVisibility);
  }
  if (getCurrentScope()) onScopeDispose(stop);

  return { poke, stop };
}
