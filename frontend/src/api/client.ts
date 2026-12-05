import { readApiError } from "./errors";
import { readWhy, retryAfterSeconds, whyFor, type SignInWhy } from "@/data/signIn";
/**
 * Tiny typed fetch wrapper. Used by stores and components.
 *
 * Once ``npm run gen:api`` is run against a live backend the project can
 * migrate to ``openapi-fetch`` for end-to-end typing — for now we use the
 * hand-written DTOs in ``./types.ts``.
 */

/**
 * Base URL for the FastAPI server. Empty string → same-origin (works in dev
 * via Vite proxy and in prod when the SPA is served behind a reverse proxy
 * that forwards ``/api``). Set ``VITE_API_BASE_URL`` at build time when the
 * SPA is on a different host than the API, e.g. ``http://10.0.0.5:8000``.
 */
const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? "").replace(/\/$/, "");

const TOKEN_KEY = "tds-admin-token";
export const STATION_TOKEN_KEY = "tds-station-token";

/**
 * "Keep this device signed in": the station sign-in mirrored to localStorage,
 * so a new window or a relaunched home-screen app starts signed in. Every
 * request still reads the sessionStorage keys above; restore() copies these
 * back into a tab that has none (stores/stationAuth.ts). Sign-out and a 401
 * remove them, and the `storage` event that removal fires signs out the other
 * tabs that share it (router/index.ts).
 */
export const KEPT_STATION_TOKEN_KEY = "tds-station-token.keep";
export const KEPT_STATION_ID_KEY = "tds-station-id.keep";
/**
 * Why the kept sign-in was last removed ("expired", "revoked", "signed-out"),
 * written just before the removal so the other tabs it signs out can say why.
 */
export const KEPT_STATION_WHY_KEY = "tds-station-token.why";

/** The device's localStorage, or null where there is none or it refuses access. */
export function deviceStorage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/** The kept station token, if any. */
export function keptStationToken(): string | null {
  try {
    return deviceStorage()?.getItem(KEPT_STATION_TOKEN_KEY) ?? null;
  } catch {
    return null;
  }
}

/** Mirrors a sign-in to the device (both keys); an old sign-out reason goes. */
export function keepStation(token: string, stationId: number | string) {
  try {
    const device = deviceStorage();
    device?.setItem(KEPT_STATION_TOKEN_KEY, token);
    device?.setItem(KEPT_STATION_ID_KEY, String(stationId));
    if (device?.getItem(KEPT_STATION_WHY_KEY) !== null) device?.removeItem(KEPT_STATION_WHY_KEY);
  } catch {
    /* blocked storage: this tab stays signed in, the device does not */
  }
}

/**
 * Removes the kept copy: always without a token, or only when it is still
 * `token` (a 401 must not remove a newer sign-in made in another tab). The
 * reason is written first, because the token's removal is what the other
 * tabs act on (router/index.ts).
 */
export function forgetKeptStation(token?: string | null, why: SignInWhy = "signed-out") {
  try {
    const device = deviceStorage();
    if (!device) return;
    const kept = device.getItem(KEPT_STATION_TOKEN_KEY);
    if (token !== undefined && kept !== token) return;
    if (kept !== null) device.setItem(KEPT_STATION_WHY_KEY, why);
    device.removeItem(KEPT_STATION_TOKEN_KEY);
    device.removeItem(KEPT_STATION_ID_KEY);
  } catch {
    /* nothing kept that can be reached */
  }
}

/** The reason the kept sign-in was last removed; "signed-out" when none can be read. */
export function keptSignOutWhy(): SignInWhy {
  try {
    return readWhy(deviceStorage()?.getItem(KEPT_STATION_WHY_KEY)) ?? "signed-out";
  } catch {
    return "signed-out";
  }
}

export function stationAuthHeader(): Record<string, string> {
  const token = sessionStorage.getItem(STATION_TOKEN_KEY);
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export function isStationRequest(path: string): boolean {
  return /^\/api\/(cart(?:[/?]|$)|print(?:[?]|$)|station-auth\/me(?:[?]|$)|labels\/\d+\/preview(?:[?]|$))/.test(path);
}

/**
 * Catalogue reads the backend gates with ``require_reader``: a station token
 * and an admin token are both accepted. The kiosk browser holds only the
 * former and the admin browser only the latter, so send whichever exists and
 * prefer the station token when a tablet happens to hold both.
 */
export function isSharedReadRequest(path: string): boolean {
  return /^\/api\/(projects|halls|disciplines|labels|reasons|auth-names)(?:[/?]|$)|^\/api\/printers\/\d+\/ping(?:[?]|$)/.test(
    path,
  );
}

/**
 * Per-call routing override. `auth: 'admin'` sends the admin token whatever
 * the path: an admin screen reading a shared catalogue (projects, halls,
 * disciplines, …) must see the whole catalogue, not what the station that
 * happens to be signed in on the same tablet may see. Without it the routing
 * below decides, as it always has.
 */
export interface RequestOptions {
  auth?: "admin";
}

function requestTokenKey(path: string, method: string, options?: RequestOptions): string | null {
  if (options?.auth === "admin") return TOKEN_KEY;
  if (isStationRequest(path)) return STATION_TOKEN_KEY;
  if (path.startsWith("/api/station-auth/")) return null;
  if ((method === "GET" || method === "HEAD") && isSharedReadRequest(path)
    && sessionStorage.getItem(STATION_TOKEN_KEY)) return STATION_TOKEN_KEY;
  return TOKEN_KEY;
}

export function requestAuthHeader(path: string, method = "GET", options?: RequestOptions): Record<string, string> {
  const key = requestTokenKey(path, method, options);
  return key === STATION_TOKEN_KEY ? stationAuthHeader() : key ? adminAuthHeader() : {};
}

/** Bearer token for admin-only routes (multipart / image fetch). */
export function adminAuthHeader(): Record<string, string> {
  const token = sessionStorage.getItem(TOKEN_KEY);
  if (!token) return {};
  return { Authorization: `Bearer ${token}` };
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    /** Seconds from the response's Retry-After header (429, 503), or null. */
    public retryAfter: number | null = null,
  ) {
    super(message);
  }
}

/** Resolve a relative API path against ``API_BASE`` — for callers that
 * need to drive ``fetch`` directly (e.g. multipart uploads). */
export const apiUrl = (path: string): string => API_BASE + path;

async function request<T>(
  method: string,
  path: string,
  body?: unknown,
  options?: RequestOptions,
): Promise<T> {
  const tokenKey = requestTokenKey(path, method, options);
  const token = tokenKey ? sessionStorage.getItem(tokenKey) : null;
  const authHeader: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
  const init: RequestInit = { method, headers: { ...authHeader } };
  if (body !== undefined) {
    if (body instanceof FormData) {
      init.body = body;
    } else {
      (init.headers as Record<string, string>)["Content-Type"] =
        "application/json";
      init.body = JSON.stringify(body);
    }
  }
  const res = await fetch(API_BASE + path, init);
  // The body is read once, for the redirect's reason and for the error.
  let detail: string | undefined;
  const readDetail = async () => (detail ??= await readApiError(res));
  // A station 401 says why (the session ended, or an administrator revoked
  // it). The reason is read before anything is removed, and the token checked
  // again after, so a sign-in made meanwhile is never the one removed.
  const stale = () => res.status === 401 && tokenKey && token && sessionStorage.getItem(tokenKey) === token && !path.startsWith("/api/auth/");
  const why = stale() && tokenKey === STATION_TOKEN_KEY ? whyFor(await readDetail()) : null;
  if (stale() && tokenKey) {
    sessionStorage.removeItem(tokenKey);
    // The kept copy of this same sign-in is just as dead (both copies go).
    if (tokenKey === STATION_TOKEN_KEY) forgetKeptStation(token, why ?? "expired");
    if (tokenKey === STATION_TOKEN_KEY && typeof window !== "undefined" && ["/", "/kiosk"].includes(window.location.pathname)) {
      window.location.assign(`/login?redirect=${encodeURIComponent(window.location.pathname)}&why=${why ?? "expired"}`);
    }
    if (tokenKey === TOKEN_KEY && (
      typeof window !== "undefined" &&
      window.location.pathname.startsWith("/admin") &&
      !window.location.pathname.includes("/admin/login")
    )) {
      // The hash is the admin section (and entity) the user was on, so
      // signing in again lands on the same screen.
      const redirect = encodeURIComponent(
        window.location.pathname + window.location.search + (window.location.hash ?? ""),
      );
      window.location.assign(`/admin/login?redirect=${redirect}`);
    }
  }
  if (!res.ok) {
    throw new ApiError(res.status, await readDetail(), retryAfterSeconds(res.headers?.get?.("Retry-After")));
  }
  if (res.status === 204) return undefined as T;
  // Some endpoints (preview) return non-JSON; callers that need binary should
  // not use this helper.
  return (await res.json()) as T;
}

export const api = {
  get: <T>(path: string, options?: RequestOptions) => request<T>("GET", path, undefined, options),
  post: <T>(path: string, body?: unknown) => request<T>("POST", path, body),
  patch: <T>(path: string, body?: unknown) => request<T>("PATCH", path, body),
  put: <T>(path: string, body?: unknown) => request<T>("PUT", path, body),
  delete: <T>(path: string) => request<T>("DELETE", path),
};
