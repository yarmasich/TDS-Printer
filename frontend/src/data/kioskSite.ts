/**
 * The kiosk's own decisions, kept out of KioskPanel.vue so node can test them:
 * whether the site saved on this tablet (`tds-kiosk-context`, stores/kiosk.ts,
 * shape unchanged) still stands, what the kiosk shows for it, the rows of the
 * setup lists, and the question before the site changes under a batch.
 *
 * The site check itself is operatorContext's checkSite (the Print site uses
 * it too): a removed project or discipline, one that moved to another
 * project, or a project this station no longer has (the server leaves it out
 * of GET /api/projects) is gone. Before the lists have answered nothing is
 * known, and nothing is called gone.
 */
import type { DangerConfirmation } from "@/composables/adminConfirm";
import type { DataHall, Discipline, PingResult, Project } from "@/api/types";
import { barSite, checkSite as checkSaved, type SiteCheck } from "@/data/operatorContext";
import { ledFor, type BarSite, type LedTone } from "@/data/operatorShell";
import { looksOffline } from "@/data/findPane";
import { pillFor, stateWord } from "@/data/printerPill";
import { operatorDisciplines } from "@/data/trunks";
import { needsPrinterChoice, stationPrinter, type Station } from "@/stores/stationAuth";

/** What `tds-kiosk-context` holds (both ids, or nothing usable). */
export interface KioskSaved {
  projectId: number | null;
  disciplineId: number | null;
}

type Hall = Pick<DataHall, "id" | "project_id">;
type Lists = [projects: readonly Project[] | null, disciplines: readonly Discipline[] | null, halls?: readonly Hall[] | null];

export type KioskSiteState = "ok" | "gone" | "none" | "unknown";

function check(saved: KioskSaved | null, [projects, disciplines, halls]: Lists): SiteCheck | null {
  if (!saved || saved.projectId == null || saved.disciplineId == null) return null;
  if (!projects || !disciplines) return null;
  return checkSaved(saved, { projects, disciplines, halls: halls ?? undefined });
}

/**
 * The saved site against the lists this station sees: `ok`, `gone`, `none`
 * (nothing saved: the first run) or `unknown` (the lists have not answered).
 */
export function checkSite(saved: KioskSaved | null, ...lists: Lists): KioskSiteState {
  if (!saved || saved.projectId == null || saved.disciplineId == null) return "none";
  const result = check(saved, lists);
  if (!result) return "unknown";
  return result.state === "chosen" ? "ok" : "gone";
}

/**
 * What KioskPanel shows: the first-run setup, the connection screen when a
 * first run gets no answer, the "no longer available" notice, or the running
 * kiosk (which says itself when its lists are loading or failed, and keeps
 * the batch on screen meanwhile).
 */
export function kioskView({ state, error }: { state: KioskSiteState; error?: string | null }): "setup" | "offline" | "gone" | "running" {
  if (state === "none") return error && looksOffline(error) ? "offline" : "setup";
  if (state === "gone") return "gone";
  return "running";
}

/** The bar's site chip (plain text with a lock on the kiosk); undefined while nothing is known. */
export function barSiteFor(saved: KioskSaved | null, ...lists: Lists): BarSite | undefined {
  const result = check(saved, lists);
  if (!result) return undefined;
  return result.state === "chosen" ? barSite(result) : { state: "gone" };
}

/** The site as the sign-in page's line reads it ("Nscale · 16K-EW-LS"); '' when there is none. */
export function siteLine(saved: KioskSaved | null, ...lists: Lists): string {
  const result = check(saved, lists);
  if (!result || result.state !== "chosen") return "";
  return [result.projectName, result.disciplineName].filter(Boolean).join(" · ");
}

// ── the setup lists ─────────────────────────────────────────────────────

const plural = (n: number, one: string, many: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/** Disciplines an operator chooses from in a project (linked trunks are reached through their legs). */
function projectDisciplines(projectId: number, halls: readonly Hall[], disciplines: readonly Discipline[], keepId: number | null = null) {
  const inProject = new Set(halls.filter((h) => h.project_id === projectId).map((h) => h.id));
  return operatorDisciplines([...disciplines], keepId).filter((d) => inProject.has(d.data_hall_id));
}

export interface SetupProjectRow {
  id: number;
  name: string;
  /** "4 sites", "1 site", "No sites yet". */
  note: string;
}

/** Step 1: one row per project this station sees. */
export function setupProjects(projects: readonly Project[], halls: readonly Hall[], disciplines: readonly Discipline[]): SetupProjectRow[] {
  return projects.map((p) => {
    const n = projectDisciplines(p.id, halls, disciplines).length;
    return { id: p.id, name: p.name, note: n ? plural(n, "site", "sites") : "No sites yet" };
  });
}

export type SetupStatus = "ok" | "choose" | "noPrinter" | "noTemplate";

export interface SetupDisciplineRow {
  id: number;
  name: string;
  hall: string;
  /** "36,864 labels". */
  countText: string;
  status: SetupStatus;
  /** The printer this station prints it on; null when there is none or it is chosen at print. */
  printer: { id: number; name: string } | null;
  tone: LedTone;
  pulse: boolean;
  /** "Printer Test 150 · Ready", "Printer chosen at print", "No template". */
  stateText: string;
  /** It cannot print on this station: shown with the reason, not chosen. */
  disabled: boolean;
  /** The kiosk's site now. */
  current: boolean;
}

export interface SetupHall {
  hallId: number;
  hall: string;
  rows: SetupDisciplineRow[];
}

function rowFor(d: Discipline, station: Station | null, pings: Record<number, PingResult | null | undefined>, current: boolean): SetupDisciplineRow {
  const base = { id: d.id, name: d.name, hall: d.data_hall_name, countText: plural(d.label_count ?? 0, "label", "labels"), current };
  if (d.template_id == null) return { ...base, status: "noTemplate", printer: null, tone: "bad", pulse: false, stateText: "No template", disabled: true };
  const target = stationPrinter(station, d);
  const id = target && "printer_id" in target ? target.printer_id : null;
  if (target && id != null) {
    const name = ("printer_name" in target ? target.printer_name : null) ?? "";
    const pill = pillFor(pings[id]);
    const led = ledFor(pill);
    return { ...base, status: "ok", printer: { id, name }, tone: led.tone, pulse: led.pulse, stateText: `${name} · ${stateWord(pill)}`, disabled: false };
  }
  if (needsPrinterChoice(station, d)) return { ...base, status: "choose", printer: null, tone: "warn", pulse: false, stateText: "Printer chosen at print", disabled: false };
  return { ...base, status: "noPrinter", printer: null, tone: "bad", pulse: false, stateText: "No printer for this station", disabled: true };
}

/**
 * Step 2: the chosen project's disciplines grouped by hall, in the order the
 * server lists them, each with its label count and the printer it comes out
 * of (with its LED) or the reason it cannot print here.
 */
export function setupDisciplines({
  projectId, halls, disciplines, station, pings, current = null,
}: {
  projectId: number | null;
  halls: readonly (Hall & { name?: string })[];
  disciplines: readonly Discipline[];
  station: Station | null;
  pings: Record<number, PingResult | null | undefined>;
  current?: KioskSaved | null;
}): SetupHall[] {
  if (projectId == null) return [];
  const keep = current?.projectId === projectId ? current.disciplineId : null;
  const groups = new Map<number, SetupHall>();
  for (const d of projectDisciplines(projectId, halls, disciplines, keep)) {
    let group = groups.get(d.data_hall_id);
    if (!group) {
      group = { hallId: d.data_hall_id, hall: d.data_hall_name, rows: [] };
      groups.set(d.data_hall_id, group);
    }
    group.rows.push(rowFor(d, station, pings, keep != null && d.id === keep));
  }
  return [...groups.values()];
}

/** Start kiosk: a project, and a discipline of it that can print on this station. */
export function canStart(projectId: number | null, disciplineId: number | null, groups: readonly SetupHall[]): boolean {
  if (projectId == null || disciplineId == null) return false;
  const row = groups.flatMap((g) => g.rows).find((r) => r.id === disciplineId);
  return !!row && !row.disabled;
}

// ── changing site ───────────────────────────────────────────────────────

/**
 * Asked before the site changes while the batch holds labels (they would
 * otherwise print the previous site's labels without a word). null for an
 * empty batch: then the setup sheet itself, with its Cancel, is the step.
 */
export function changeSiteQuestion(count: number, siteName: string): DangerConfirmation | null {
  if (count <= 0) return null;
  const what = plural(count, "label", "labels");
  const where = siteName ? ` for ${siteName}` : "";
  return {
    header: "Labels are waiting",
    message: `${what}${where} ${count === 1 ? "is" : "are"} in the batch. Print or clear them before changing site.`,
    acceptLabel: `Clear ${count} and change site`,
    rejectLabel: "Stay",
  };
}
