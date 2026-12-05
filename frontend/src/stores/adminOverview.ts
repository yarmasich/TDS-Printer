/**
 * What the admin shell and the Overview page know about the system as a
 * whole: the server's overview (one database-only read) and, next to it, the
 * live printer state that the attention rows and the rail badge also need.
 *
 * The shell refreshes both when it mounts and every minute while the admin is
 * open and visible; the Overview page refreshes them when it is returned to.
 * That minute's printer check is the only one the admin runs in the
 * background, for every screen that shows a printer's state (Overview, the
 * rail badge, Printers and its settings dialog, Stations, QR labels).
 * Neither call ever throws: when the overview cannot be loaded the rail shows
 * no counts and no badge, and the last good data stays on screen. Both are
 * background reads unless a Retry asks for them (`asked`): a 401 then is a
 * failed read, not a trip to the sign-in page, so whatever the admin was
 * doing on another page (an open QR label, a form) stays (data/quietRead.ts).
 *
 * No `.vue` import and no `window` access at module level: the store loads in
 * Node for the tests.
 */
import { defineStore } from "pinia";
import { computed, ref } from "vue";
import { api } from "@/api/client";
import type { AdminOverview } from "@/api/types";
import type { AdminSectionKey } from "@/data/adminNav";
import { attentionBadge, attentionRows, type AttentionRow } from "@/data/adminOverview";
import { readQuietly } from "@/data/quietRead";
import { usePrinters, type CheckOutcome } from "@/stores/printers";

/**
 * `asked`: the admin pressed for this read (a Retry). Otherwise it is a
 * background read (the shell's minute, a page being entered, a count after
 * a save elsewhere), and a 401 on it leaves the admin where they are instead
 * of taking them to the sign-in page (data/quietRead.ts).
 */
export interface RefreshOptions {
  asked?: boolean;
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

export const useAdminOverview = defineStore("adminOverview", () => {
  const printers = usePrinters();

  /** The last overview that loaded; `null` until the first one does. */
  const data = ref<AdminOverview | null>(null);
  const loading = ref(false);
  /** Why the latest refresh failed; empty after one that worked. */
  const error = ref("");
  /** Epoch ms of the read that produced `data`. */
  const loadedAt = ref<number | null>(null);
  /** Epoch ms of the last printer check that got an answer. */
  const pingedAt = ref<number | null>(null);
  const pinging = ref(false);
  /** What the last printer check came to (Printers reports a check that failed); `null` before the first. */
  const printerCheck = ref<CheckOutcome | null>(null);

  let overviewRequest: Promise<void> | null = null;
  let printerRequest: Promise<void> | null = null;

  /** Reloads the overview. Overlapping calls share one request. Never throws. */
  function refresh(options: RefreshOptions = {}): Promise<void> {
    if (overviewRequest) return overviewRequest;
    loading.value = true;
    overviewRequest = (async () => {
      try {
        data.value = options.asked
          ? await api.get<AdminOverview>("/api/admin/overview", { auth: "admin" })
          : await readQuietly<AdminOverview>("/api/admin/overview");
        loadedAt.value = Date.now();
        error.value = "";
      } catch (reason) {
        error.value = message(reason) || "The overview could not be loaded.";
      } finally {
        loading.value = false;
        overviewRequest = null;
      }
    })();
    return overviewRequest;
  }

  /**
   * Asks every printer for its connection and its own state (the store's
   * `checkAll`: `/api/printers/{id}/ping`, TCP plus SNMP, a few at a time),
   * so a printer with its cover open or out of labels is a fault on every
   * screen and stays one for as long as it reports it. Not the bulk
   * `/api/printers/ping-all`: that is TCP only, and a printer with its head
   * open still answers on TCP. Quiet on purpose: a printer whose state is
   * already known keeps it until the new answer arrives, and a failure
   * changes nothing.
   *
   * The printer list is read the first time, and again only when it is out
   * of date (a printer was added or deleted elsewhere): when the server says
   * it no longer knows a printer, or the overview counts a different number.
   * A printer that appears that way is asked at once. Replacing the list
   * every minute would re-render every screen that shows it for nothing.
   * Overlapping calls share one check, and share it with a check the Printers
   * page is running. Never throws.
   */
  function refreshPrinters(options: RefreshOptions = {}): Promise<void> {
    if (printerRequest) return printerRequest;
    pinging.value = true;
    const background = !options.asked;
    printerRequest = (async () => {
      try {
        if (!printers.printers.length) await printers.loadAll({ background });
        const outcome = await printers.checkAll({ quiet: true, background });
        printerCheck.value = outcome;
        if (outcome.total === 0 || outcome.failed < outcome.total) pingedAt.value = Date.now();
        const counted = data.value?.printers.total;
        if (outcome.missing.length || (counted !== undefined && counted !== printers.printers.length)) {
          await printers.loadAll({ background });
          for (const id of outcome.missing) printers.forget(id);
          const unasked = printers.printers.filter(printer => printers.pingByPrinter[printer.id] === undefined);
          await Promise.all(unasked.map(printer =>
            printers.pingOne(printer.id, { auth: "admin", quiet: true, background }).catch(() => undefined)));
        }
      } catch {
        // The rail and the wall keep what they had; Printers reports its own errors.
      } finally {
        pinging.value = false;
        printerRequest = null;
      }
    })();
    return printerRequest;
  }

  /**
   * For a page that is being entered: reloads the overview and re-checks the
   * printers, each only if its last answer is older than `maxAgeMs`. Entering
   * Overview right after the shell has loaded everything asks for nothing.
   */
  function ensureFresh(maxAgeMs: number): Promise<void> {
    const stale = (at: number | null) => at === null || Date.now() - at > maxAgeMs;
    return Promise.all([
      stale(loadedAt.value) ? refresh() : undefined,
      stale(pingedAt.value) ? refreshPrinters() : undefined,
    ]).then(() => undefined);
  }

  /**
   * Everything that needs someone: offline and faulted printers, then the
   * server's findings. Printer state is `statusByPrinter`, the one the
   * Printers page shows.
   */
  const attention = computed<AttentionRow[]>(() => attentionRows(data.value, printers.printers, printers.statusByPrinter));
  /** The number on the rail's Overview item; 0 shows no badge. */
  const badge = computed(() => attentionBadge(attention.value));
  /** Rail counts by section; empty until an overview has loaded. */
  const counts = computed<Partial<Record<AdminSectionKey, number>>>(() => {
    const overview = data.value;
    if (!overview) return {};
    return {
      printers: overview.printers.total,
      templates: overview.templates.total,
      projects: overview.projects.total,
      stations: overview.stations.total,
    };
  });

  return {
    data, loading, error, loadedAt, pingedAt, pinging, printerCheck, attention, badge, counts, refresh, refreshPrinters, ensureFresh,
  };
});
