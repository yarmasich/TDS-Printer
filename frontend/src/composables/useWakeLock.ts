/**
 * Keeps the screen on while the kiosk is open: a screen wake lock
 * (`navigator.wakeLock.request("screen")`), feature-detected. It exists only
 * in a secure context (https or localhost), so a tablet on plain http on the
 * LAN gets none and nothing breaks. The system releases the lock when the page
 * is hidden; it is taken again when the page is shown. Refusals are quiet.
 *
 *   const wake = useWakeLock();   // released with the component
 */
import { getCurrentScope, onScopeDispose, ref } from "vue";

interface Sentinel extends Pick<EventTarget, "addEventListener" | "removeEventListener"> {
  release(): Promise<void>;
}
interface WakeLockApi {
  request(type: "screen"): Promise<Sentinel>;
}
type Doc = Pick<Document, "visibilityState" | "addEventListener" | "removeEventListener">;

export interface WakeLockDeps {
  nav?: { wakeLock?: WakeLockApi } | null;
  doc?: Doc | null;
}

export function useWakeLock(deps: WakeLockDeps = {}) {
  const nav = deps.nav === undefined ? (typeof navigator === "undefined" ? null : (navigator as unknown as { wakeLock?: WakeLockApi })) : deps.nav;
  const doc = deps.doc === undefined ? (typeof document === "undefined" ? null : document) : deps.doc;
  const api = nav?.wakeLock && typeof nav.wakeLock.request === "function" ? nav.wakeLock : null;

  const active = ref(false);
  let sentinel: Sentinel | null = null;
  let asking = false;
  let stopped = false;

  const onRelease = () => {
    sentinel = null;
    active.value = false;
  };

  async function acquire() {
    if (!api || stopped || asking || sentinel || doc?.visibilityState !== "visible") return;
    asking = true;
    try {
      const lock = await api.request("screen");
      if (stopped) {
        await lock.release().catch(() => undefined);
        return;
      }
      sentinel = lock;
      lock.addEventListener("release", onRelease);
      active.value = true;
    } catch {
      /* refused (battery saver, not visible, a policy): the screen may sleep */
      active.value = false;
    } finally {
      asking = false;
    }
  }

  const onVisibility = () => {
    if (doc?.visibilityState === "visible") void acquire();
  };

  if (api) {
    doc?.addEventListener("visibilitychange", onVisibility);
    void acquire();
  }

  function stop() {
    if (stopped) return;
    stopped = true;
    doc?.removeEventListener("visibilitychange", onVisibility);
    const lock = sentinel;
    sentinel = null;
    active.value = false;
    if (lock) {
      lock.removeEventListener("release", onRelease);
      void lock.release().catch(() => undefined);
    }
  }
  if (getCurrentScope()) onScopeDispose(stop);

  return { supported: !!api, active, stop };
}
