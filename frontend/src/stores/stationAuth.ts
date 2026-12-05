import { defineStore } from "pinia";
import {
  api, ApiError, STATION_TOKEN_KEY, KEPT_STATION_TOKEN_KEY, KEPT_STATION_ID_KEY,
  deviceStorage, forgetKeptStation, keepStation, keptStationToken,
} from "@/api/client";
import { useCart } from "./cart";
import type { Discipline } from "@/api/types";

export interface Station {
  id: number; username: string; display_name: string; enabled: boolean;
  allowed_printers: { id: number; name: string }[];
  default_printer_id: number | null;
  /** Projects this station may use; empty means every project. */
  projects?: { id: number; name: string }[];
}

export function eligiblePrinters(station: Station, printerIds: number[]) {
  return station.allowed_printers.filter(printer => printerIds.includes(printer.id));
}

export function stationPrinter(station: Station | null, discipline: Discipline | null | undefined) {
  if (!discipline?.printer_id) return;
  if (!station) return discipline;
  const eligible = eligiblePrinters(station, discipline.printer_ids?.length ? discipline.printer_ids : [discipline.printer_id]);
  const target = eligible.length === 1 ? eligible[0] : eligible.find(printer => printer.id === station.default_printer_id);
  if (target) return { printer_id: target.id, printer_name: target.name };
}

export function needsPrinterChoice(station: Station | null, discipline: Discipline) {
  return !!station && eligiblePrinters(station, discipline.printer_ids ?? []).length > 1
    && !stationPrinter(station, discipline);
}

/**
 * How long restore() waits for the server before it counts as no answer: a
 * request that never returns must end on the connection screen, not on a
 * blank page (fetch has no timeout of its own).
 */
export const RESTORE_TIMEOUT_MS = 8_000;

/**
 * "Keep this device signed in": a tab with no station session of its own
 * takes the device's kept one (token and station id) into its sessionStorage,
 * where every request and the cart ids read it. True when it did.
 */
function adoptKeptStation(): boolean {
  if (sessionStorage.getItem(STATION_TOKEN_KEY)) return false;
  const token = keptStationToken();
  if (!token) return false;
  sessionStorage.setItem(STATION_TOKEN_KEY, token);
  const id = deviceStorage()?.getItem(KEPT_STATION_ID_KEY);
  if (id) sessionStorage.setItem("tds-station-id", id);
  return true;
}

/** A `storage` event that removed the kept sign-in this tab is using. */
function removedOurKeptSignIn(event: Pick<StorageEvent, "key" | "oldValue" | "newValue">): boolean {
  if (event.key !== KEPT_STATION_TOKEN_KEY || event.newValue !== null || !event.oldValue) return false;
  return sessionStorage.getItem(STATION_TOKEN_KEY) === event.oldValue;
}

export const useStationAuth = defineStore("station-auth", {
  state: () => ({
    station: null as Station | null,
    required: true,
    error: "",
    /**
     * Whether the server answered the last restore(): null before the first,
     * false for no answer (offline, 5xx, a timeout), true for any answer,
     * a 401 included. The sign-in page shows the connection screen on false.
     */
    reachable: null as boolean | null,
  }),
  actions: {
    async restore() {
      try {
        adoptKeptStation();
      } catch {
        /* storage refused: this tab has what it has */
      }
      this.error = "";
      const token = sessionStorage.getItem(STATION_TOKEN_KEY);
      // Settled once the whole check is done: a status answer with /me still
      // pending is no answer about this station yet.
      let settled = false;
      const check = (async () => {
        try {
          const status = await api.get<{ required: boolean }>("/api/station-auth/status");
          if (token !== sessionStorage.getItem(STATION_TOKEN_KEY)) {
            this.reachable = true;
            return;
          }
          this.required = status.required;
          if (sessionStorage.getItem(STATION_TOKEN_KEY)) {
            // Reachable only once the server has spoken about this station:
            // status alone, with /me still pending, would put the sign-in form
            // in front of a device that holds a sign-in. A late answer here
            // also lifts the "no answer" the timeout gave.
            const station = await api.get<Station>("/api/station-auth/me");
            this.reachable = true;
            if (token !== sessionStorage.getItem(STATION_TOKEN_KEY)) return;
            this.station = station;
            sessionStorage.setItem("tds-station-id", String(this.station.id));
            if (token && keptStationToken() === token) keepStation(token, station.id);
          } else {
            this.station = null;
            this.reachable = true;
          }
        } catch (error) {
          const answered = error instanceof ApiError && error.status < 500;
          this.reachable = answered;
          if (token && sessionStorage.getItem(STATION_TOKEN_KEY) && token !== sessionStorage.getItem(STATION_TOKEN_KEY)) return;
          // Offline or 5xx is no answer about station requirements. Claiming one
          // strands the operator on a sign-in form with no credentials to type,
          // because the router redirects on `error` and the form hides its way
          // back. Only a 401 is an answer, and it fails closed.
          if (!(error instanceof ApiError && error.status === 401)) return;
          this.required = true;
          this.logout();
          this.error = error.message;
        } finally {
          settled = true;
        }
      })();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<"late">((resolve) => (timer = setTimeout(() => resolve("late"), RESTORE_TIMEOUT_MS)));
      try {
        // A late answer still lands (the check runs on); the caller goes on.
        if ((await Promise.race([check, late])) === "late" && !settled) this.reachable = false;
      } finally {
        clearTimeout(timer);
      }
    },
    /**
     * `keep` mirrors the sign-in to this device (localStorage) so new windows
     * and relaunches start signed in, up to the token's lifetime. Without it
     * the sign-in is this tab's only, as before, and an older kept sign-in on
     * this device is removed.
     */
    async login(username: string, password: string, keep = false) {
      const result = await api.post<{ access_token: string; station: Station }>("/api/station-auth/login", { username, password });
      this.clearLocalCarts();
      sessionStorage.setItem(STATION_TOKEN_KEY, result.access_token);
      sessionStorage.setItem("tds-station-id", String(result.station.id));
      if (keep) keepStation(result.access_token, result.station.id);
      else forgetKeptStation();
      this.station = result.station;
      this.error = "";
      this.reachable = true;
    },
    /**
     * Another tab signed this device out: the kept sign-in this tab shares was
     * removed (a `storage` event). Signs this tab out too and returns true;
     * any other event returns false and changes nothing.
     */
    signedOutElsewhere(event: Pick<StorageEvent, "key" | "oldValue" | "newValue">): boolean {
      if (!removedOurKeptSignIn(event)) return false;
      this.logout();
      return true;
    },
    clearLocalCarts() {
      for (const scope of ["print", "kiosk"] as const) {
        const cart = useCart(scope);
        cart.revision++;
        // Hand the print flag to this reset so an in-flight printAll cannot
        // release it after the next station starts printing.
        cart.printTicket++;
        cart.items = [];
        cart.loading = false;
        cart.printing = false;
        cart.error = "";
      }
    },
    logout() {
      this.clearLocalCarts();
      // The device's kept copy of this tab's sign-in goes first: its removal
      // is what tells the other tabs (a `storage` event) to sign out as well.
      // A newer one made in another tab stays, and with no token of its own
      // (a 401 already cleared it, and the copy with it) this tab has none.
      forgetKeptStation(sessionStorage.getItem(STATION_TOKEN_KEY));
      sessionStorage.removeItem(STATION_TOKEN_KEY);
      sessionStorage.removeItem("tds-station-id");
      this.station = null;
      // A stale message keeps the router bouncing to /login; callers that still
      // need one (a revoked session) set it after signing out.
      this.error = "";
    },
  },
});
