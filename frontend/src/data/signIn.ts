/**
 * The sign-in pages' decisions, kept out of the .vue files so node can test
 * them: why the page opened (`?why=`), where it leads after sign-in, what a
 * refusal says, the 429 countdown, the connection gate's retry loop, and the
 * small memories the operator pages keep on this device.
 *
 * Nothing here imports the API client: api/client.ts reads `whyFor` and
 * `retryAfterSeconds` from this module.
 */

// ── why the page opened ─────────────────────────────────────────────────

/** `?why=` on /login. `expired` and `revoked` come from a 401, `signed-out` from the station menu. */
export type SignInWhy = "expired" | "revoked" | "signed-out";

const REASONS: Record<SignInWhy, string> = {
  expired: "This station's session ended. Sign in again.",
  revoked: "This station was signed out by an administrator, or its password changed. Ask an administrator.",
  "signed-out": "You signed out of this station on this device.",
};

const first = (value: unknown): unknown => (Array.isArray(value) ? value[0] : value);

/** The reason from the address, only when it is one of the three. */
export function readWhy(value: unknown): SignInWhy | null {
  const v = first(value);
  return typeof v === "string" && Object.prototype.hasOwnProperty.call(REASONS, v) ? (v as SignInWhy) : null;
}

/** The notice's first line; empty for no reason (and then there is no notice). */
export function reasonText(why: unknown): string {
  const known = readWhy(why);
  return known ? REASONS[known] : "";
}

/**
 * A 401 on a station request, read from the server's own sentence
 * (server/app/auth_station.py): "Station session revoked; log in again" is an
 * administrator's doing (disabled, password changed, removed); anything else
 * ("Invalid or expired session") is a session that ended.
 */
export function whyFor(message: unknown): "expired" | "revoked" {
  return typeof message === "string" && /revoked/i.test(message) ? "revoked" : "expired";
}

/**
 * Where a tab goes when another tab on this device signed it out (the kept
 * sign-in they shared was removed): sign-in, back to its own mode, with the
 * reason the other tab left (a 401 there says expired or revoked; a sign-out
 * says signed-out, as does anything unreadable).
 */
export function elsewhereTarget(path: string, why: unknown): { path: "/login"; query: { redirect: OperatorPath; why: SignInWhy } } {
  return { path: "/login", query: { redirect: path === "/kiosk" ? "/kiosk" : "/", why: readWhy(why) ?? "signed-out" } };
}

// ── where it leads ──────────────────────────────────────────────────────

export type OperatorPath = "/" | "/kiosk";
export type OperatorMode = "print" | "kiosk";

export function modeOf(path: OperatorPath): OperatorMode {
  return path === "/kiosk" ? "kiosk" : "print";
}

/**
 * After sign-in: the redirect when it is exactly Print or Kiosk (never another
 * page or origin), otherwise the mode last used on this device, else Print.
 * One of the three places that know the operator paths, with the router guard
 * and the 401 handler in api/client.ts.
 */
export function destination(redirect: unknown, lastMode: unknown): OperatorPath {
  const r = first(redirect);
  if (r === "/" || r === "/kiosk") return r;
  return lastMode === "kiosk" ? "/kiosk" : "/";
}

/** "After sign-in: Kiosk · Nscale · 16K-EW-LS. The 3 labels in the batch are kept." */
export function targetLine(to: OperatorPath, site?: string | null, batchCount?: number | null): string {
  const where = [to === "/kiosk" ? "Kiosk" : "Print", (site ?? "").trim()].filter(Boolean).join(" · ");
  const n = Number.isFinite(batchCount) && (batchCount as number) > 0 ? Math.floor(batchCount as number) : 0;
  const kept = n === 1 ? " The 1 label in the batch is kept." : n > 1 ? ` The ${n} labels in the batch are kept.` : "";
  return `After sign-in: ${where}.${kept}`;
}

// ── refusals ────────────────────────────────────────────────────────────

/** "0:42" from seconds, rounded up; never below zero. */
export function countdown(seconds: number): string {
  const s = Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds) : 0;
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/**
 * Retry-After as whole seconds: a non-negative integer, or an HTTP date
 * (counted from `now`). Anything else is no answer (null).
 */
export function retryAfterSeconds(header: string | null | undefined, now: number = Date.now()): number | null {
  if (typeof header !== "string") return null;
  const text = header.trim();
  if (!text) return null;
  if (/^\d+$/.test(text)) return Number(text);
  if (!/[a-z]/i.test(text)) return null;
  const at = Date.parse(text);
  return Number.isNaN(at) ? null : Math.max(0, Math.ceil((at - now) / 1000));
}

export interface SignInErrorView {
  /** wrong: credentials; wait: 429 (count down `wait` seconds); server: the server's sentence; offline: no answer. */
  kind: "wrong" | "wait" | "server" | "offline";
  text: string;
  /** Seconds to wait before the button works again (429 only). */
  wait: number;
}

const OFFLINE_TEXT = "Can't reach the print server. Check the connection, then try again.";
/** The sign-in limiter's window (server/app/login_limits.py), used when the header is missing. */
const LIMIT_WINDOW_S = 60;

/** The 429 line for `seconds` left. */
export function waitText(seconds: number): string {
  return `Too many attempts. Try again in ${countdown(seconds)}.`;
}

/**
 * What a failed sign-in says. Takes the ApiError duck-typed (status, message,
 * retryAfter), so this module does not import the client.
 */
export function signInError(error: unknown): SignInErrorView {
  const e = (error && typeof error === "object" ? error : {}) as { status?: unknown; message?: unknown; retryAfter?: unknown };
  const status = typeof e.status === "number" ? e.status : null;
  const message = typeof e.message === "string" ? e.message.trim() : "";
  if (status === null || status === 502 || status === 504) return { kind: "offline", text: OFFLINE_TEXT, wait: 0 };
  if (status === 401) return { kind: "wrong", text: "Wrong username or password. Usernames are case-sensitive.", wait: 0 };
  if (status === 429) {
    const wait = typeof e.retryAfter === "number" && e.retryAfter > 0 ? e.retryAfter : LIMIT_WINDOW_S;
    return { kind: "wait", text: waitText(wait), wait };
  }
  const own = message && !/^Request failed \(\d+\)\.$/.test(message) ? message : "";
  return { kind: "server", text: own || "The print server could not sign in this station. Try again.", wait: 0 };
}

// ── what the page shows ────────────────────────────────────────────────

/**
 * checking: nothing known yet (a hard load), so no form flashes;
 * offline: no answer from the server: the connection screen, never the form;
 * go: signed in (or, back from the connection screen, nothing to sign in to): leave;
 * form: the server asks for a station and this device has none;
 * not-used: this server has no stations.
 */
export type LoginStep = "checking" | "offline" | "go" | "form" | "not-used";

export function loginStep(s: {
  /** The page's own check (restore() on mount) has settled. */
  checked: boolean;
  reachable: boolean | null;
  required: boolean;
  signedIn: boolean;
  /** The connection screen was shown and the server has answered since. */
  recovered?: boolean;
}): LoginStep {
  if (!s.checked) {
    if (s.reachable === false) return "offline";
    if (s.reachable === null || s.signedIn) return "checking";
  }
  if (s.signedIn) return "go";
  if (s.reachable === false) return "offline";
  if (!s.required) return s.recovered ? "go" : "not-used";
  return "form";
}

// ── the connection gate ─────────────────────────────────────────────────

/** "Trying again in 5 s." */
export const RETRY_SECONDS = 5;

export interface RetryState {
  /** Seconds until the next try. */
  seconds: number;
  /** A try is running. */
  trying: boolean;
  /** The server answered: the gate lifts and tries no more. */
  done: boolean;
}

export interface Retry {
  readonly state: RetryState;
  /** Call once a second. Counts down while visible and tries at zero. */
  tick(): void;
  /** Tries now (Try now, `online`, a tab becoming visible). Joins a running try. */
  tryNow(): Promise<boolean>;
  stop(): void;
}

/**
 * The gate's loop without timers, so node can drive it: the component calls
 * `tick()` every second and `tryNow()` on its button and events. `attempt`
 * resolves true once the server has answered; a throw is no answer.
 */
export function createRetry(
  attempt: () => Promise<boolean | void> | boolean | void,
  { every = RETRY_SECONDS, onChange = () => {}, hidden = () => false }: {
    every?: number;
    onChange?: (state: RetryState) => void;
    hidden?: () => boolean;
  } = {},
): Retry {
  const state: RetryState = { seconds: every, trying: false, done: false };
  let running: Promise<boolean> | null = null;
  let stopped = false;
  const changed = () => onChange({ ...state });

  function tryNow(): Promise<boolean> {
    if (stopped) return Promise.resolve(state.done);
    if (state.done) return Promise.resolve(true);
    if (running) return running;
    state.trying = true;
    changed();
    running = (async () => {
      let ok = false;
      try {
        ok = (await attempt()) === true;
      } catch {
        ok = false;
      }
      running = null;
      state.trying = false;
      state.seconds = every;
      if (ok) state.done = true;
      changed();
      return ok;
    })();
    return running;
  }

  return {
    state,
    tick() {
      if (stopped || state.done || state.trying || hidden()) return;
      state.seconds -= 1;
      if (state.seconds <= 0) void tryNow();
      else changed();
    },
    tryNow,
    stop() {
      stopped = true;
    },
  };
}

export function gateLine(state: Pick<RetryState, "seconds" | "trying">): string {
  return state.trying ? "Trying again…" : `Trying again in ${Math.max(1, state.seconds)} s.`;
}

// ── memories on this device ─────────────────────────────────────────────

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function read(storage: StorageLike | null | undefined, key: string): string | null {
  try {
    return storage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}
function write(storage: StorageLike | null | undefined, key: string, value: string | null) {
  try {
    if (value === null) storage?.removeItem(key);
    else storage?.setItem(key, value);
  } catch {
    /* private window or blocked storage: no memory, never an error */
  }
}

/** localStorage: the mode last opened on this device, for a sign-in with no redirect. */
export const LAST_MODE_KEY = "tds-last-mode";

export function readLastMode(storage: StorageLike | null | undefined): OperatorMode | null {
  const v = read(storage, LAST_MODE_KEY);
  return v === "print" || v === "kiosk" ? v : null;
}

/** Called with the route name after each navigation; only Print and Kiosk are remembered. */
export function writeLastMode(storage: StorageLike | null | undefined, routeName: unknown) {
  if (routeName === "print" || routeName === "kiosk") write(storage, LAST_MODE_KEY, routeName);
}

/** localStorage: the station username last signed in on this device, to pre-fill the form. */
export const LAST_USER_KEY = "tds-station-user";

export function readLastUser(storage: StorageLike | null | undefined): string {
  return (read(storage, LAST_USER_KEY) ?? "").trim();
}

export function writeLastUser(storage: StorageLike | null | undefined, username: string) {
  const v = username.trim();
  write(storage, LAST_USER_KEY, v || null);
}

/**
 * sessionStorage `tds-op-return`: where the operator was, written by the Print
 * and Kiosk pages as it changes, read by the sign-in page (the target line)
 * and by the page again after sign-in (the typed query). The batch itself is
 * on the server; `batch` is only its count, for the sentence.
 */
export const OP_RETURN_KEY = "tds-op-return";
/** Older than this it is not where anyone left off. */
const RETURN_MAX_AGE_MS = 12 * 3600_000;

export interface OpReturn {
  mode: OperatorMode;
  /** The search text as typed. */
  query: string;
  /** The site as the line shows it: "Nscale · 16K-EW-LS". */
  site: string;
  /** Labels in the batch. */
  batch: number;
  stationId: number | null;
  /** When it was written (ms). */
  at: number;
}

export function saveReturn(
  storage: StorageLike | null | undefined,
  value: (Partial<Omit<OpReturn, "at">> & { mode: OperatorMode }) | null,
  now: number = Date.now(),
) {
  if (!value) return write(storage, OP_RETURN_KEY, null);
  const record: OpReturn = {
    mode: value.mode,
    query: value.query ?? "",
    site: value.site ?? "",
    batch: value.batch ?? 0,
    stationId: value.stationId ?? null,
    at: now,
  };
  write(storage, OP_RETURN_KEY, JSON.stringify(record));
}

export function readReturn(storage: StorageLike | null | undefined, now: number = Date.now()): OpReturn | null {
  const raw = read(storage, OP_RETURN_KEY);
  if (!raw) return null;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  if (o.mode !== "print" && o.mode !== "kiosk") return null;
  if (typeof o.at !== "number" || !Number.isFinite(o.at) || now - o.at > RETURN_MAX_AGE_MS) return null;
  return {
    mode: o.mode,
    query: typeof o.query === "string" ? o.query : "",
    site: typeof o.site === "string" ? o.site : "",
    batch: typeof o.batch === "number" && Number.isFinite(o.batch) && o.batch > 0 ? Math.floor(o.batch) : 0,
    stationId: typeof o.stationId === "number" && Number.isFinite(o.stationId) ? o.stationId : null,
    at: o.at,
  };
}
