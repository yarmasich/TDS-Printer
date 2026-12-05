/**
 * The one printer watch of a print page (Print, and Kiosk through its
 * PrintPanel): one ping loop for the site's printer and one ping per distinct
 * batch destination, every PILL_REFRESH_MS while the page is visible and at
 * once when it is shown again; `checkNow(id)` for "Check now" and
 * "Check again". Today Print and Kiosk each ran a loop of their own.
 *
 * Readings live in the printers store (stores/printerPings.ts, `pingByPrinter`, shared with the
 * station menu): `null` while a printer is being checked, absent when nothing
 * is known. A re-read is quiet (the last reading stays on screen), a check the
 * operator asked for is not. Pings for one printer never overlap. A failed
 * check never throws: the last reading stays and `failed[id]` says why.
 *
 *   const watch = usePrinterWatch({ ids: () => [sitePrinterId, ...destinationIds] });
 *   watch.pings.value[id]      // for pillFor(), the chips, batchView
 *   watch.checkedAt[id]        // epoch ms of the last answer ("Checked 14:32")
 *   await watch.checkNow(id)   // one fresh ping, shown as "Checking"
 *
 * Stops by itself with the component (or effect scope) that created it.
 */
import { computed, getCurrentScope, onScopeDispose, reactive, watch, type ComputedRef } from "vue";
import type { PingResult } from "@/api/types";
import { PILL_REFRESH_MS } from "@/data/printerPill";
import { startVisibleInterval } from "@/data/visibleInterval";
import { usePrinterPings } from "@/stores/printerPings";

type Doc = Pick<Document, "visibilityState" | "addEventListener" | "removeEventListener">;

export interface PrinterWatchDeps {
  /** The printers to watch; null, undefined and repeats are ignored. */
  ids: () => readonly (number | null | undefined)[];
  /** One ping. Default: the printers store's `pingOne` (the station token on a tablet). */
  ping?: (id: number, options: { quiet?: boolean }) => Promise<PingResult>;
  /** Where readings are kept. Default: the printers store. */
  readings?: { pingByPrinter: Record<number, PingResult | null> };
  intervalMs?: number;
  doc?: Doc;
  now?: () => number;
}

export interface PrinterWatch {
  /** Every reading the page knows: null while checking, absent when unknown. */
  pings: ComputedRef<Record<number, PingResult | null | undefined>>;
  /** Epoch ms of each printer's last answer. */
  checkedAt: Record<number, number>;
  /** Why the last check of a printer failed; cleared by its next answer. */
  failed: Record<number, string>;
  isChecking(id: number): boolean;
  /** One fresh ping, shown as checking. Resolves null when it failed. */
  checkNow(id: number): Promise<PingResult | null>;
  /** A quiet re-read of every watched printer (what the loop does). */
  refresh(): Promise<void>;
  stop(): void;
}

export function usePrinterWatch(deps: PrinterWatchDeps): PrinterWatch {
  const store = deps.ping && deps.readings ? null : usePrinterPings();
  const ping = deps.ping ?? ((id: number, options: { quiet?: boolean }) => store!.pingOne(id, options));
  const readings = deps.readings ?? store!;
  const now = deps.now ?? (() => Date.now());

  const checkedAt = reactive<Record<number, number>>({});
  const failed = reactive<Record<number, string>>({});
  const busy = reactive<Record<number, boolean>>({});
  const inFlight = new Map<number, Promise<PingResult | null>>();
  let watched = new Set<number>();
  let stopped = false;

  function run(id: number, quiet: boolean): Promise<PingResult | null> {
    const running = inFlight.get(id);
    if (running) return running;
    busy[id] = true;
    const request = ping(id, { quiet })
      .then((result) => {
        if (!stopped) {
          checkedAt[id] = now();
          delete failed[id];
        }
        return result;
      })
      .catch((error: unknown) => {
        if (!stopped) failed[id] = error instanceof Error ? error.message : String(error);
        return null;
      })
      .finally(() => {
        inFlight.delete(id);
        delete busy[id];
      });
    inFlight.set(id, request);
    return request;
  }

  const known = (id: number) => readings.pingByPrinter[id] != null;

  function idsNow(): Set<number> {
    const out = new Set<number>();
    for (const id of deps.ids()) if (typeof id === "number" && Number.isFinite(id)) out.add(id);
    return out;
  }

  const stopIds = watch(
    () => [...idsNow()].sort((a, b) => a - b).join(","),
    () => {
      if (stopped) return;
      const next = idsNow();
      for (const id of next) if (!watched.has(id)) void run(id, known(id));
      watched = next;
    },
    { immediate: true, flush: "sync" },
  );

  async function refresh() {
    if (stopped) return;
    await Promise.all([...watched].map((id) => run(id, true)));
  }

  const stopLoop = startVisibleInterval(() => void refresh(), deps.intervalMs ?? PILL_REFRESH_MS, deps.doc);

  function stop() {
    if (stopped) return;
    stopped = true;
    stopIds();
    stopLoop();
  }
  if (getCurrentScope()) onScopeDispose(stop);

  return {
    pings: computed(() => readings.pingByPrinter),
    checkedAt,
    failed,
    isChecking: (id) => !!busy[id],
    checkNow: (id) => (stopped ? Promise.resolve(null) : run(id, false)),
    refresh,
    stop,
  };
}
