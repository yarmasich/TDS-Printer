import { defineStore, storeToRefs } from "pinia";
import { computed, ref } from "vue";
import { api, ApiError, type RequestOptions } from "@/api/client";
import type { PingResult, Printer, PrinterStatus } from "@/api/types";
// Not data/printerStatus: that is the admin's wording.
import { pingFromStatus, runLimited, withDeviceReading, type DeviceReading } from "@/data/printerReading";
import { readQuietly } from "@/data/quietRead";
import { usePrinterPings, type PingOptions as OperatorPingOptions } from "@/stores/printerPings";

/**
 * The admin's printers store. Print and Kiosk do not import it: they use
 * stores/printerPings.ts, which this store stands on, so a tablet never
 * downloads the check of every printer, the kept device readings or the
 * quiet background reads. Both stores read and write one map of pings
 * (`pingByPrinter`): a ping from either side shows on the other, and every
 * answer's device reading is noted here, whoever asked.
 */

/**
 * How a read is asked for. `background` (admin only): nobody pressed for it
 * (the shell's minute check, a page being entered). It goes with the admin
 * token, and a 401 is a failed read instead of a trip to the sign-in page,
 * so what the admin was doing stays on screen (data/quietRead.ts).
 */
export interface BackgroundOptions {
  background?: boolean;
}

/** How a ping is asked for. `quiet` keeps the last state on screen while re-reading. */
export interface PingOptions extends OperatorPingOptions, BackgroundOptions {}

/** What a check of every printer came to; `error` is the first failure's reason. */
export interface CheckOutcome {
  total: number;
  failed: number;
  error: string;
  /** Printers the server no longer knows (deleted elsewhere): the list is out of date. Counted in `failed`. */
  missing: number[];
}

/** Printers asked at once by `checkAll`: each ask is a TCP connect plus an SNMP read on the server. */
const CHECK_CONCURRENCY = 4;

const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));

export const usePrinters = defineStore("printers", () => {
  const pings = usePrinterPings();
  /** printer_id → last ping result (null while loading): the operator store's map, shared. */
  const { pingByPrinter } = storeToRefs(pings);
  const printers = ref<Printer[]>([]);
  /** printer_id → what the printer last reported over SNMP, and when. Fed
   * by every `/ping` answer (`pingOne` here or on Print, `checkAll`) and by
   * `recordStatus`, never by the TCP-only `pingAll`. */
  const deviceByPrinter = ref<Record<number, DeviceReading>>({});
  /** True while `checkAll` is asking the printers. */
  const checking = ref(false);
  /** Epoch ms of the last `checkAll` that finished. */
  const checkedAt = ref<number | null>(null);
  /** The check of every printer that is running: overlapping calls share it. */
  let running: Promise<CheckOutcome> | null = null;

  /**
   * The status the admin shows for each printer: its latest ping, with the
   * last SNMP reading kept (for three minutes at most) when a later
   * TCP-only answer (`pingAll`) has nothing to say about the device. The
   * admin itself asks with `checkAll`, whose answers carry the reading: the
   * shell runs it every minute (stores/adminOverview.ts), so the reading is
   * renewed rather than kept. Print and Kiosk keep reading what `pingOne`
   * returns.
   */
  const statusByPrinter = computed<Record<number, PingResult | null>>(() => {
    const now = Date.now();
    const merged: Record<number, PingResult | null> = {};
    for (const [key, ping] of Object.entries(pingByPrinter.value)) {
      const id = Number(key);
      merged[id] = withDeviceReading(ping, deviceByPrinter.value[id], now) ?? null;
    }
    return merged;
  });

  /** Remembers what the printer itself said; a ping without a reading clears it. */
  function noteReading(result: PingResult) {
    if (result.device_status) deviceByPrinter.value[result.printer_id] = { status: result.device_status, at: Date.now() };
    else delete deviceByPrinter.value[result.printer_id];
  }

  // A ping answered through the operator store (Print's printer watch, or
  // this store's own pings) leaves its reading here too.
  pings.$onAction(({ name, after }) => {
    if (name === "readPing") after((result) => noteReading(result as PingResult));
  });

  async function loadAll(options: BackgroundOptions = {}) {
    printers.value = options.background
      ? await readQuietly<Printer[]>("/api/printers")
      : await api.get<Printer[]>("/api/printers");
  }

  /** Puts back what was shown before a check that did not get an answer. */
  function restorePing(printerId: number, previous: PingResult | null | undefined) {
    pings.restorePing(printerId, previous);
  }

  /**
   * TCP connect plus the printer's own state. Rejects when the request
   * fails (callers show their own error); the stored state then goes back
   * to what it was instead of staying on "checking".
   */
  async function pingOne(printerId: number, options: PingOptions = {}): Promise<PingResult> {
    const previous = pingByPrinter.value[printerId];
    if (!options.quiet || previous === undefined) pingByPrinter.value[printerId] = null;
    return readPing(printerId, options, previous);
  }

  /** The request behind `pingOne`. `previous` is what the printer showed before it was marked as checking. */
  async function readPing(printerId: number, options: RequestOptions & BackgroundOptions, previous: PingResult | null | undefined): Promise<PingResult> {
    if (!options.background) return pings.readPing(printerId, options.auth ? { auth: options.auth } : {}, previous);
    try {
      const res = await readQuietly<PingResult>(`/api/printers/${printerId}/ping`);
      pingByPrinter.value[printerId] = res;
      noteReading(res);
      return res;
    } catch (error) {
      if (pingByPrinter.value[printerId] === null) restorePing(printerId, previous);
      throw error;
    }
  }

  async function pingAll(): Promise<PingResult[]> {
    // mark all checking
    const previous = { ...pingByPrinter.value };
    const marked = printers.value.map((p) => p.id);
    for (const id of marked) pingByPrinter.value[id] = null;
    try {
      const arr = await api.get<PingResult[]>("/api/printers/ping-all");
      for (const r of arr) pingByPrinter.value[r.printer_id] = r;
      return arr;
    } catch (error) {
      for (const id of marked) if (pingByPrinter.value[id] === null) restorePing(id, previous[id]);
      throw error;
    }
  }

  /**
   * Admin: asks every printer for its connection and its own state, a few
   * at a time, with the admin token. This is the check behind the Printers
   * list, so it reads what Print and Kiosk read (`/ping`, TCP plus SNMP),
   * not the TCP-only bulk endpoint. Never throws: a printer whose check
   * fails keeps the state it had, and the outcome counts the failures.
   * `quiet` keeps known states on screen instead of flipping every row to
   * "checking". Overlapping calls share one check. `background`: nobody
   * pressed for it (see `BackgroundOptions`); a check from the button is
   * not, and a 401 there goes to sign-in as any request does.
   */
  function checkAll(options: { quiet?: boolean } & BackgroundOptions = {}): Promise<CheckOutcome> {
    if (running) return running;
    const check = (async (): Promise<CheckOutcome> => {
      const ids = printers.value.map((p) => p.id);
      const outcome: CheckOutcome = { total: ids.length, failed: 0, error: "", missing: [] };
      checking.value = true;
      // Every row answers the button at once, although only a few printers
      // are on the wire at a time; a quiet check marks only those never asked.
      const before = { ...pingByPrinter.value };
      for (const id of ids) {
        if (!options.quiet || before[id] === undefined) pingByPrinter.value[id] = null;
      }
      try {
        await runLimited(ids, CHECK_CONCURRENCY, async (id) => {
          try {
            await readPing(id, { auth: "admin", background: options.background }, before[id]);
          } catch (error) {
            outcome.failed++;
            outcome.error ||= reason(error);
            if (error instanceof ApiError && error.status === 404) outcome.missing.push(id);
          }
        });
        outcome.missing.sort((x, y) => x - y);
        checkedAt.value = Date.now();
      } finally {
        checking.value = false;
        running = null;
      }
      return outcome;
    })();
    running = check;
    return check;
  }

  /** A status check from the settings dialog (`GET /status`), stored as the printer's ping. */
  function recordStatus(status: PrinterStatus) {
    const ping = pingFromStatus(status, pingByPrinter.value[status.printer_id]);
    pingByPrinter.value[status.printer_id] = ping;
    noteReading(ping);
  }

  /** Drops what was known about a printer that was deleted. */
  function forget(printerId: number) {
    delete pingByPrinter.value[printerId];
    delete deviceByPrinter.value[printerId];
  }

  return {
    printers, pingByPrinter, deviceByPrinter, checking, checkedAt, statusByPrinter,
    loadAll, noteReading, restorePing, pingOne, readPing, pingAll, checkAll, recordStatus, forget,
  };
});
