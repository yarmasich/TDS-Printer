/**
 * What an operator device remembers, and how a remembered site is checked.
 *
 *   localStorage   tds-print-context.station.<id>   the Print site, {projectId, disciplineId}
 *                                                    (null ids for a wider scope; no key = none)
 *                  tds-printer-choice.station.<id>  {templateId: printerId}
 *   sessionStorage tds-op-pick.<mode>.station.<id>  {operator, reason}
 *
 * Without a signed-in station (an install that does not use station sign-in)
 * the keys drop the `.station.<id>` part, as the cart ids do (stores/session.ts).
 * Every read and write survives blocked or full storage: the device then
 * simply remembers nothing. The kiosk's own site stays in `tds-kiosk-context`
 * (stores/kiosk.ts) and is not handled here.
 */
import type { DataHall, Discipline, Project } from "@/api/types";
import type { ChoiceMemory } from "@/composables/useBatchPrint";
import type { PickerMemory, SessionSite } from "@/composables/usePrintSession";
import { operatorDisciplines } from "@/data/trunks";
import type { BarSite } from "@/data/operatorShell";
import { needsPrinterChoice, stationPrinter, type Station } from "@/stores/stationAuth";

export type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;
export type OperatorMode = "print" | "kiosk";

/** A remembered Print site. `{projectId, null}` is a whole project, `{null, null}` everything. */
export interface SiteChoice {
  projectId: number | null;
  disciplineId: number | null;
}

const suffix = (stationId: number | null | undefined) => (stationId == null ? "" : `.station.${stationId}`);
export const siteKey = (stationId: number | null | undefined) => `tds-print-context${suffix(stationId)}`;
export const choiceKey = (stationId: number | null | undefined) => `tds-printer-choice${suffix(stationId)}`;
export const pickerKey = (mode: OperatorMode, stationId: number | null | undefined) => `tds-op-pick.${mode}${suffix(stationId)}`;

/** The browser's storage, or null where it cannot even be reached (node, a locked-down frame). */
function browserStorage(kind: "localStorage" | "sessionStorage"): StorageLike | null {
  try {
    return (globalThis as unknown as Record<string, StorageLike | undefined>)[kind] ?? null;
  } catch {
    return null;
  }
}

function readJson(storage: StorageLike | null, key: string): unknown {
  if (!storage) return undefined;
  try {
    const raw = storage.getItem(key);
    return raw == null ? undefined : JSON.parse(raw);
  } catch {
    return undefined;
  }
}

function writeJson(storage: StorageLike | null, key: string, value: unknown | null) {
  if (!storage) return;
  try {
    if (value == null) storage.removeItem(key);
    else storage.setItem(key, JSON.stringify(value));
  } catch {
    /* full or blocked: this device just does not remember it */
  }
}

const isId = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v > 0;
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

// ── the Print site ──────────────────────────────────────────────────────

/** The remembered site, or null when none is saved or what is saved makes no sense. */
export function readSite(stationId: number | null, storage: StorageLike | null = browserStorage("localStorage")): SiteChoice | null {
  const value = readJson(storage, siteKey(stationId));
  if (!isObject(value) || !("projectId" in value) || !("disciplineId" in value)) return null;
  const { projectId, disciplineId } = value;
  if (projectId !== null && !isId(projectId)) return null;
  if (disciplineId !== null && !isId(disciplineId)) return null;
  // A discipline always belongs to a project.
  if (disciplineId !== null && projectId === null) return null;
  return { projectId, disciplineId };
}

/** Saves the site for this station; null forgets it. */
export function writeSite(stationId: number | null, choice: SiteChoice | null, storage: StorageLike | null = browserStorage("localStorage")) {
  writeJson(storage, siteKey(stationId), choice ? { projectId: choice.projectId, disciplineId: choice.disciplineId } : null);
}

// ── printer choice per template ─────────────────────────────────────────

/** The `choiceMemory` that usePrintSession and useBatchPrint take. */
export function choiceMemory(stationId: number | null, storage: StorageLike | null = browserStorage("localStorage")): ChoiceMemory {
  const key = choiceKey(stationId);
  const clean = (value: unknown): Record<number, number> => {
    const out: Record<number, number> = {};
    if (!isObject(value)) return out;
    for (const [template, printer] of Object.entries(value)) {
      const templateId = Number(template);
      if (isId(templateId) && /^\d+$/.test(template) && isId(printer)) out[templateId] = printer;
    }
    return out;
  };
  return {
    read: () => clean(readJson(storage, key)),
    write: (choices) => {
      const kept = clean(choices);
      writeJson(storage, key, Object.keys(kept).length ? kept : null);
    },
  };
}

// ── Operator and Reason for the browser session ─────────────────────────

/** The `pickerMemory` that usePrintSession takes. Only the two names are ever stored. */
export function pickerMemory(mode: OperatorMode, stationId: number | null, storage: StorageLike | null = browserStorage("sessionStorage")): PickerMemory {
  const key = pickerKey(mode, stationId);
  return {
    read: () => {
      const value = readJson(storage, key);
      const out: { operator?: string; reason?: string } = {};
      if (!isObject(value)) return out;
      if (typeof value.operator === "string") out.operator = value.operator;
      if (typeof value.reason === "string") out.reason = value.reason;
      return out;
    },
    write: ({ operator, reason }) => {
      const op = typeof operator === "string" ? operator : "";
      const why = typeof reason === "string" ? reason : "";
      writeJson(storage, key, op || why ? { operator: op, reason: why } : null);
    },
  };
}

// ── checking a remembered site ──────────────────────────────────────────

export type SiteState = "chosen" | "wide" | "none" | "gone";

export interface SiteCheck {
  state: SiteState;
  choice: SiteChoice | null;
  project: Project | null;
  discipline: Discipline | null;
  projectName: string;
  hallName: string;
  disciplineName: string;
}

export interface SiteCatalogue {
  /** GET /api/projects: with a station token, only that station's projects. */
  projects: readonly Project[];
  /** GET /api/disciplines. */
  disciplines: readonly Discipline[];
  /** GET /api/halls. Without it a discipline's project is not checked: pass it
   *  unless `disciplines` was loaded for the saved project only. */
  halls?: readonly Pick<DataHall, "id" | "project_id">[];
}

/**
 * Whether a remembered site is still there. `gone` covers a removed project
 * or discipline, a discipline that moved to another project and a project
 * this station no longer has (the server leaves it out of the list).
 * On load, a gone site is best dropped (`writeSite(id, null)`) so the chip
 * reads "Choose site"; one that disappears while the page is open reads
 * "Site unavailable".
 */
export function checkSite(saved: SiteChoice | null, catalogue: SiteCatalogue): SiteCheck {
  const empty = { project: null, discipline: null, projectName: "", hallName: "", disciplineName: "" };
  if (!saved) return { state: "none", choice: null, ...empty };
  if (saved.projectId == null) return { state: "wide", choice: saved, ...empty };
  const project = catalogue.projects.find((p) => p.id === saved.projectId) ?? null;
  if (!project) return { state: "gone", choice: saved, ...empty };
  if (saved.disciplineId == null) return { state: "wide", choice: saved, ...empty, project, projectName: project.name };
  const discipline = catalogue.disciplines.find((d) => d.id === saved.disciplineId) ?? null;
  const hallProject = catalogue.halls?.find((h) => h.id === discipline?.data_hall_id)?.project_id;
  if (!discipline || (catalogue.halls && hallProject !== project.id)) return { state: "gone", choice: saved, ...empty };
  return {
    state: "chosen", choice: saved, project, discipline,
    projectName: project.name, hallName: discipline.data_hall_name, disciplineName: discipline.name,
  };
}

/** What the bar's site chip shows for a checked site. */
export function barSite(check: SiteCheck): BarSite {
  switch (check.state) {
    case "chosen":
      return { state: "chosen", project: check.projectName, hall: check.hallName, discipline: check.disciplineName };
    case "wide":
      return { state: "wide", label: check.project ? `All of ${check.projectName}` : "All projects" };
    default:
      return { state: check.state };
  }
}

/** Whether a station can print a discipline's labels: a template and a printer it may use (or a choice of them). */
function disciplineCanPrint(station: Station | null, discipline: Discipline): boolean {
  if (discipline.template_id == null) return false;
  return !!stationPrinter(station, discipline) || needsPrinterChoice(station, discipline);
}

/**
 * The site the print session searches in (`session.setSite(...)`), or null
 * when there is none to search: no site chosen, or the saved one is gone.
 * A discipline's linked trunk discipline counts as the same site for the batch.
 */
export function sessionSite(
  check: SiteCheck,
  { disciplines, station }: { disciplines: readonly Discipline[]; station: Station | null },
): SessionSite | null {
  if (check.state === "chosen" && check.discipline && check.project) {
    const d = check.discipline;
    const places = [{ hall: d.data_hall_name, discipline: d.name }];
    if (d.trunk_discipline_id != null) {
      const trunk = disciplines.find((x) => x.id === d.trunk_discipline_id);
      const name = trunk?.name ?? d.trunk_discipline_name;
      if (name) places.push({ hall: trunk?.data_hall_name ?? d.data_hall_name, discipline: name });
    }
    return {
      scope: "discipline", projectId: check.project.id, disciplineId: d.id, name: d.name,
      canPrint: disciplineCanPrint(station, d), batchSite: { project: check.project.name, places },
    };
  }
  if (check.state === "wide" && check.project) {
    return {
      scope: "project", projectId: check.project.id, disciplineId: null, name: check.project.name,
      canPrint: true, batchSite: { project: check.project.name },
    };
  }
  if (check.state === "wide") {
    return { scope: "all", projectId: null, disciplineId: null, name: "", canPrint: true, batchSite: null };
  }
  return null;
}

// ── rows of the site switcher ───────────────────────────────────────────

/** How a discipline prints on this station. */
export type SiteRowStatus = "ok" | "choose" | "noPrinter" | "noTemplate";

export type SiteRow =
  | { kind: "project"; key: string; projectId: number; name: string }
  | {
      kind: "site";
      key: string;
      /** What choosing this row saves. */
      choice: SiteChoice;
      /** "Hall / Discipline", "All of Nscale" or "Everything this station can see". */
      title: string;
      /** For a discipline row: its parts, its label count and how it prints. */
      hall?: string;
      discipline?: string;
      count?: number;
      status?: SiteRowStatus;
      /** The printer this station prints the discipline on; null when there is none or a choice is asked. */
      printer?: { id: number; name: string } | null;
      current: boolean;
    };

export const EVERYTHING_TITLE = "Everything this station can see";

function rowStatus(station: Station | null, d: Discipline): { status: SiteRowStatus; printer: { id: number; name: string } | null } {
  if (d.template_id == null) return { status: "noTemplate", printer: null };
  const target = stationPrinter(station, d);
  if (target) {
    const id = "printer_id" in target ? target.printer_id : null;
    const name = "printer_name" in target ? target.printer_name : null;
    if (id != null) return { status: "ok", printer: { id, name: name ?? "" } };
  }
  if (needsPrinterChoice(station, d)) return { status: "choose", printer: null };
  return { status: "noPrinter", printer: null };
}

function matches(haystack: string, words: string[]): boolean {
  const text = haystack.toLowerCase();
  return words.every((w) => text.includes(w));
}

/**
 * The switcher's list: each project as a header with its disciplines as
 * "Hall / Discipline" rows and an "All of <project>" row, then one row for
 * everything this station can see. Linked trunk disciplines stay hidden
 * (`operatorDisciplines`). The filter keeps rows whose project, hall and
 * discipline names hold every word typed; a project header is listed only
 * with a row under it.
 */
export function siteRows({
  projects, halls, disciplines, station, filter = "", current = null,
}: {
  projects: readonly Project[];
  halls: readonly Pick<DataHall, "id" | "project_id">[];
  disciplines: readonly Discipline[];
  station: Station | null;
  filter?: string;
  current?: SiteChoice | null;
}): SiteRow[] {
  const words = filter.toLowerCase().split(/\s+/).filter(Boolean);
  const hallProject = new Map(halls.map((h) => [h.id, h.project_id]));
  const visible = operatorDisciplines([...disciplines], current?.disciplineId ?? null);
  const isCurrent = (c: SiteChoice) => !!current && current.projectId === c.projectId && current.disciplineId === c.disciplineId;
  const rows: SiteRow[] = [];
  for (const project of projects) {
    const group: SiteRow[] = [];
    for (const d of visible) {
      if (hallProject.get(d.data_hall_id) !== project.id) continue;
      if (!matches(`${project.name} ${d.data_hall_name} ${d.name}`, words)) continue;
      const choice = { projectId: project.id, disciplineId: d.id };
      group.push({
        kind: "site", key: `d:${d.id}`, choice, title: `${d.data_hall_name} / ${d.name}`,
        hall: d.data_hall_name, discipline: d.name, count: d.label_count, ...rowStatus(station, d), current: isCurrent(choice),
      });
    }
    const all = { projectId: project.id, disciplineId: null };
    if (matches(`all of ${project.name}`, words)) {
      group.push({ kind: "site", key: `p:${project.id}`, choice: all, title: `All of ${project.name}`, current: isCurrent(all) });
    }
    if (group.length) rows.push({ kind: "project", key: `h:${project.id}`, projectId: project.id, name: project.name }, ...group);
  }
  const everything = { projectId: null, disciplineId: null };
  if (matches(`${EVERYTHING_TITLE} all projects`, words)) {
    rows.push({ kind: "site", key: "all", choice: everything, title: EVERYTHING_TITLE, current: isCurrent(everything) });
  }
  return rows;
}
