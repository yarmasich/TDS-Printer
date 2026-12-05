/**
 * The operator shell's decisions, kept out of the .vue files so node can test
 * them: which routes wear the operator skin, the layout queries the CSS and
 * the script share, and what the bar's chips, the notice row and the station
 * menu's questions say.
 */
import type { Discipline, PingResult } from "@/api/types";
import type { DangerConfirmation } from "@/composables/adminConfirm";
import { pillFor, stateWord, warningSentences, type Pill } from "@/data/printerPill";
import { needsPrinterChoice, stationPrinter, type Station } from "@/stores/stationAuth";

// ── classes on <html> ───────────────────────────────────────────────────

/**
 * `tds-admin` is on <html> on every route (index.html and public/boot.js).
 * `tds-operator` adds the operator sizes on Print, Kiosk and both sign-in
 * pages, `tds-kiosk` the kiosk's on Kiosk. boot.js sets them from the path
 * before first paint; App.vue keeps them in step by route name.
 */
export interface ShellClasses {
  operator: boolean;
  kiosk: boolean;
}

const OPERATOR_ROUTES = new Set(["print", "kiosk", "station-login", "admin-login"]);
/** Mirrored by public/boot.js: keep the two in step. */
const OPERATOR_PATHS = new Set(["/", "/kiosk", "/login", "/admin/login"]);

export function routeClasses(name: string | symbol | null | undefined): ShellClasses {
  const key = typeof name === "string" ? name : "";
  return { operator: OPERATOR_ROUTES.has(key), kiosk: key === "kiosk" };
}

/** The same decision from the address, as boot.js makes it before the router runs. */
export function pathClasses(pathname: string): ShellClasses {
  const path = pathname.replace(/\/+$/, "") || "/";
  return { operator: OPERATOR_PATHS.has(path), kiosk: path === "/kiosk" };
}

// ── layout ──────────────────────────────────────────────────────────────

/**
 * Layout is decided by the viewport, sizing by pointer and width. The CSS in
 * the operator block of style.css uses these exact strings
 * (tests/operator-shell.test.mjs checks it), and useOperatorLayout() reads
 * them with matchMedia.
 */
export const MEDIA = {
  /** Find and This batch side by side; otherwise one column with a batch bar. */
  twoPanes: "(min-width: 1000px) and (orientation: landscape), (min-width: 1200px)",
  /** Floating chrome (16 px gutters, rounded bar and batch pane), unless kiosk. */
  floating: "(min-width: 1200px) and (pointer: fine)",
  /** Touch sizes and no blur: a finger, or a narrow window whatever the pointer. */
  touch: "(pointer: coarse), (max-width: 1099.98px)",
  /** Phone sizes. */
  phone: "(max-width: 599.98px)",
  /** The bar keeps the mark, the discipline, the LED with its word and a "…" menu. */
  narrow: "(max-width: 699.98px)",
  /** The batch pane is 408 px wide from here, 360 px below. */
  wideBatch: "(min-width: 1280px)",
  /** Admin link and theme button in the bar (never on the kiosk). */
  desk: "(min-width: 1200px) and (pointer: fine)",
} as const;

/** Whether App.vue draws the bar: Print always, Kiosk once its page has said what the bar shows. */
export function barShown(routeName: string | symbol | null | undefined, context: { registered: boolean; hidden?: boolean }): boolean {
  if (context.hidden) return false;
  if (routeName === "print") return true;
  if (routeName === "kiosk") return context.registered;
  return false;
}

// ── the site chip ───────────────────────────────────────────────────────

/** What a page tells the bar about its site. `wide` is a whole project or everything. */
export type BarSite =
  | { state: "chosen"; project: string; hall: string; discipline: string }
  | { state: "wide"; label: string }
  | { state: "none" }
  | { state: "gone" };

export interface SiteChipView {
  /** site: orange tape edge; action: a filled "Choose site"; warn and danger: chips. */
  tone: "site" | "action" | "warn" | "danger";
  /** The part that truncates first ("Nscale · 8k&16k ·"); empty when there is none. */
  lead: string;
  /** The part that stays ("16K-EW-LS"). */
  main: string;
  /** What a narrow bar shows. */
  short: string;
  /** The accessible name. */
  label: string;
}

export function siteChip(site: BarSite): SiteChipView {
  switch (site.state) {
    case "chosen": {
      const lead = [site.project, site.hall].filter(Boolean).join(" · ");
      return {
        tone: "site", lead: lead ? `${lead} ·` : "", main: site.discipline, short: site.discipline,
        label: `Site: ${[site.project, site.hall, site.discipline].filter(Boolean).join(" · ")}`,
      };
    }
    case "wide":
      return { tone: "warn", lead: "", main: site.label, short: site.label, label: `Site: ${site.label}` };
    case "gone":
      return { tone: "danger", lead: "", main: "Site unavailable", short: "Site unavailable", label: "Site unavailable" };
    default:
      return { tone: "action", lead: "", main: "Choose site", short: "Choose site", label: "Choose site" };
  }
}

// ── the destination chip ────────────────────────────────────────────────

export type LedTone = "ok" | "warn" | "bad" | "idle";

/** What a page tells the bar about where its site prints. */
export type BarDestination =
  | { kind: "printer"; printerId: number; name: string; ping: PingResult | null | undefined }
  | { kind: "choose" }
  | { kind: "noPrinter" }
  | { kind: "noTemplate" };

/**
 * On a desk the bar shows every printer the station may use: the destination
 * chip shows the site's printer, and small status pills after it show the
 * rest. This is that rest, in the station's order.
 */
export function otherPrinters<P extends { id: number }>(
  allowed: readonly P[] | null | undefined,
  destination: BarDestination | null | undefined,
): P[] {
  const shown = destination?.kind === "printer" ? destination.printerId : null;
  return (allowed ?? []).filter((p) => p.id !== shown);
}

/**
 * The station's other printers in the bar: up to BAR_PRINTERS each as a named
 * pill; more than that become one "N printers" pill with the worst LED, which
 * opens the printer details (names would crowd out the site and printer chip).
 */
export const BAR_PRINTERS = 2;

export function barPrinters<P>(others: readonly P[], limit: number = BAR_PRINTERS): { shown: P[]; more: P[] } {
  return others.length <= limit ? { shown: [...others], more: [] } : { shown: [], more: [...others] };
}

const LED_RANK: Record<LedTone, number> = { ok: 0, idle: 1, warn: 2, bad: 3 };

/** The LED that speaks for several printers: the worst of theirs; idle when there are none. */
export function worstLed(tones: readonly LedTone[]): LedTone {
  if (!tones.length) return "idle";
  return tones.reduce((worst, tone) => (LED_RANK[tone] > LED_RANK[worst] ? tone : worst), "ok" as LedTone);
}

export interface DestinationChipView {
  led: LedTone;
  /** A slow ring while the printer is being checked. */
  pulse: boolean;
  /** The printer's name; empty when there is no printer. */
  name: string;
  /** The state in words ("Ready", "Cover open", "Choose printer"). */
  word: string;
  label: string;
  /** What to do about it (the pill's title): a fault's remedy, or what a warning means. */
  remedy: string;
}

/** A pill's tone as an LED (StatusLed `tone`), with the ring while checking. */
/**
 * The LED of a pill. Printing, and busy with this server's own job, are the
 * printer doing its work: green, as in the admin (data/printerStatus.ts), and
 * the LED blinks while it prints (StatusLed `pulse` on a lit LED); only low
 * supplies turn it amber ("Printing · ribbon low" blinks amber). The pill
 * keeps its own tone for the words.
 */
export function ledFor(pill: Pick<Pill, "tone"> & { label?: string }): { tone: LedTone; pulse: boolean } {
  const label = (pill.label ?? "").toLowerCase();
  if (label === "busy" || label === "printing") return { tone: "ok", pulse: true };
  if (label.startsWith("printing")) return { tone: pill.tone === "danger" ? "bad" : "warn", pulse: true };
  switch (pill.tone) {
    case "ok": return { tone: "ok", pulse: false };
    case "warn": return { tone: "warn", pulse: false };
    case "danger": return { tone: "bad", pulse: false };
    case "checking": return { tone: "idle", pulse: true };
    default: return { tone: "idle", pulse: false };
  }
}

export function destinationChip(dest: BarDestination): DestinationChipView {
  if (dest.kind === "printer") {
    const pill = pillFor(dest.ping);
    const word = stateWord(pill);
    // An offline pill's title is the technical error, not something to do.
    const remedy = pill.label === "offline" ? "Check its power and network, then check again." : pill.title ?? "";
    const led = ledFor(pill);
    return { led: led.tone, pulse: led.pulse, name: dest.name, word, label: `${dest.name}: ${word}`, remedy };
  }
  const word = dest.kind === "choose" ? "Choose printer" : dest.kind === "noPrinter" ? "No printer for this station" : "No template";
  return { led: dest.kind === "choose" ? "warn" : "bad", pulse: false, name: "", word, label: word, remedy: "" };
}

/**
 * Where a discipline prints on this station, for the chip: the one eligible
 * printer or the station's default; a choice when several are eligible; no
 * printer for this station; or no template. undefined without a discipline.
 */
export function destinationFor(
  station: Station | null,
  discipline: Discipline | null | undefined,
  pings: Record<number, PingResult | null | undefined>,
): BarDestination | undefined {
  if (!discipline) return undefined;
  if (discipline.template_id == null) return { kind: "noTemplate" };
  const target = stationPrinter(station, discipline);
  const id = target && "printer_id" in target ? target.printer_id : null;
  if (target && id != null) {
    const name = ("printer_name" in target ? target.printer_name : null) ?? "";
    return { kind: "printer", printerId: id, name, ping: pings[id] };
  }
  if (needsPrinterChoice(station, discipline)) return { kind: "choose" };
  return { kind: "noPrinter" };
}

/** A template that needs a printer chosen on this station (PrinterSheet's `choices`). */
export interface PrinterChoiceOption {
  templateId: number;
  templateName: string;
  options: readonly { id: number; name: string }[];
  /** The printer chosen for it, if any. */
  chosen: number | null;
}

// ── the notice row ──────────────────────────────────────────────────────

export interface NoticeView {
  kind: "connection" | "fault" | "supply";
  /** On an opaque soft tint of this tone. */
  tone: "danger" | "warn";
  text: string;
  /** Try now (connection), Check again (fault), Dismiss (supply, for this session). */
  actionLabel: string;
  /** Identifies what is said; a supply warning is dismissed by this key. */
  key: string;
  printerId?: number;
}

const FAULT_LABELS = new Set(["cover open", "no labels", "printer error", "offline"]);
const firstSentence = (text: string) => {
  const end = text.indexOf(". ");
  return end === -1 ? text : text.slice(0, end + 1);
};

/**
 * Where an OpSheet opens. "menu" is for what drops from a button in the bar
 * (the station menu, the site and printer chips): a popup under that button,
 * except on a phone-width window, where a bottom sheet is in thumb reach. With
 * no button on screen to drop from, it opens as "auto" does: a side panel
 * beside two panes, a bottom sheet in one column.
 */
export type SheetPlacement = "auto" | "side" | "bottom" | "menu";

export function sheetPlacement(
  placement: SheetPlacement,
  layout: { narrow: boolean; twoPanes: boolean },
  hasAnchor: boolean,
): "menu" | "side" | "bottom" {
  if (placement === "menu" && hasAnchor && !layout.narrow) return "menu";
  if (placement === "side" || placement === "bottom") return placement;
  if (placement === "menu" && layout.narrow) return "bottom";
  return layout.twoPanes ? "side" : "bottom";
}

/**
 * The one message under the bar while something is wrong with the place, by
 * priority: no connection to the print server, the site's printer faulted,
 * then a supply warning (dismissable for the session). null when all is well.
 */
export function noticeFor({
  connected, printer, ping, dismissed,
}: {
  connected: boolean;
  printer: { id: number; name: string } | null;
  ping: PingResult | null | undefined;
  dismissed?: ReadonlySet<string>;
}): NoticeView | null {
  if (!connected) {
    return { kind: "connection", tone: "danger", text: "No connection to the print server. Retrying…", actionLabel: "Try now", key: "connection" };
  }
  if (!printer || !ping) return null;
  const pill = pillFor(ping);
  if (FAULT_LABELS.has(pill.label)) {
    const remedy = pill.label === "offline" ? "Check its power and network." : firstSentence(pill.title ?? "");
    return {
      kind: "fault", tone: "danger", text: `${printer.name}: ${pill.label}. ${remedy}`.trim(),
      actionLabel: "Check again", key: `fault:${printer.id}:${pill.label}`, printerId: printer.id,
    };
  }
  const warnings = ping.ok ? ping.device_status?.warnings ?? [] : [];
  const sentences = warningSentences(warnings);
  if (!sentences) return null;
  const key = `supply:${printer.id}:${[...warnings].sort().join(",")}`;
  if (dismissed?.has(key)) return null;
  const said = sentences.charAt(0).toLowerCase() + sentences.slice(1);
  return { kind: "supply", tone: "warn", text: `${printer.name}: ${said} Printing works.`, actionLabel: "Dismiss", key, printerId: printer.id };
}

// ── the station menu ────────────────────────────────────────────────────

/** Asked before signing this device out of its station. Focus starts on "Stay signed in". */
export function signOutQuestion(batchCount: number): DangerConfirmation {
  const kept = batchCount === 1 ? " The 1 label in the batch is kept." : batchCount > 1 ? ` The ${batchCount} labels in the batch are kept.` : "";
  return {
    header: "Sign out of this station?",
    message: `Printing stops on this device until someone signs in with the station password.${kept}`,
    acceptLabel: "Sign out",
    rejectLabel: "Stay signed in",
  };
}

export const LEAVE_KIOSK_QUESTION: DangerConfirmation = {
  header: "Leave kiosk mode?",
  message: "Opens the full Print page. This tablet keeps its site and the kiosk keeps its batch.",
  acceptLabel: "Leave kiosk",
  rejectLabel: "Stay",
};

/** Where sign-out leads: the sign-in page, which says why and returns to this mode. */
export function signOutTarget(path: string): { path: "/login"; query: { redirect: string; why: "signed-out" } } {
  return { path: "/login", query: { redirect: path === "/kiosk" ? "/kiosk" : "/", why: "signed-out" } };
}

/** "Checked 14:32" for the printer sheet. */
export function checkedLabel(at: number | null | undefined): string {
  if (at == null) return "Not checked yet";
  const d = new Date(at);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `Checked ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
