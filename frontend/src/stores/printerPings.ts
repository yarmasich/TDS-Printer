import { defineStore } from "pinia";
import { api, type RequestOptions } from "@/api/client";
import type { PingResult } from "@/api/types";

/**
 * Printer readings, as Print and Kiosk need them: one ping at a time (TCP
 * connect plus the printer's own state, `GET /api/printers/{id}/ping`) and
 * the latest answer per printer. That is all an operator tablet downloads.
 *
 * The admin's store (stores/printers.ts) stands on this one: it reads and
 * writes the same map and adds what only the admin uses (the printer list,
 * the check of every printer, the kept device readings, quiet background
 * reads). No operator file imports it.
 */

/** How a ping is asked for. `quiet` keeps the last state on screen while re-reading. */
export interface PingOptions extends RequestOptions {
  quiet?: boolean;
}

export const usePrinterPings = defineStore("printer-pings", {
  state: () => ({
    /** printer_id → last ping result (null while checking) */
    pingByPrinter: {} as Record<number, PingResult | null>,
  }),
  actions: {
    /** Puts back what was shown before a check that did not get an answer. */
    restorePing(printerId: number, previous: PingResult | null | undefined) {
      if (previous === undefined || previous === null) delete this.pingByPrinter[printerId];
      else this.pingByPrinter[printerId] = previous;
    },
    /**
     * One ping. Rejects when the request fails (callers show their own
     * error); the stored state then goes back to what it was instead of
     * staying on "checking".
     */
    async pingOne(printerId: number, options: PingOptions = {}): Promise<PingResult> {
      const previous = this.pingByPrinter[printerId];
      if (!options.quiet || previous === undefined) this.pingByPrinter[printerId] = null;
      return this.readPing(printerId, options, previous);
    },
    /** The request behind `pingOne`. `previous` is what the printer showed before it was marked as checking. */
    async readPing(printerId: number, options: RequestOptions, previous: PingResult | null | undefined): Promise<PingResult> {
      try {
        const res = await api.get<PingResult>(`/api/printers/${printerId}/ping`, options.auth ? { auth: options.auth } : undefined);
        this.pingByPrinter[printerId] = res;
        return res;
      } catch (error) {
        if (this.pingByPrinter[printerId] === null) this.restorePing(printerId, previous);
        throw error;
      }
    },
  },
});
