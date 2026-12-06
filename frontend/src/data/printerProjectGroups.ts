/**
 * The Printers list grouped by project, as data: which section each row goes
 * into, the "also in" note of a printer that prints for several projects,
 * which copy of such a printer shows its details, the remembered choice and
 * the address that says it (`#printers?group=project`).
 *
 * The project of a cable printer is the project of the disciplines it prints
 * for (`usage.disciplines[].project`); a printer in several projects is in
 * each of their sections. QR printers belong to integrations, not to a
 * project, and keep a section of their own (`groupPrinters`' `qr` kind, which
 * the row already carries). Without the usage nothing can be said about a
 * project, so the list stays flat and says why: never a wrong grouping.
 */
import type { AdminTarget } from './adminNav';
import type { PrinterRow } from './printerList';

export type PrinterGrouping = 'none' | 'project';

/** The "Group by" switch. */
export const GROUPING_OPTIONS: readonly { value: PrinterGrouping; label: string }[] = [
  { value: 'none', label: 'None' },
  { value: 'project', label: 'Project' },
];

/** Where the choice is kept, per browser. */
export const GROUPING_STORAGE_KEY = 'tds-admin-printers-group';

/** The grouping a link asks for (`#printers?group=project`); `null` for anything that is not one. */
export function groupingFromParam(value: unknown): PrinterGrouping | null {
  return value === 'none' || value === 'project' ? value : null;
}

export interface PrinterSectionEntry {
  row: PrinterRow;
  /** The printer's other projects, by name; empty outside a project section. */
  alsoIn: string[];
}

export interface PrinterSection {
  /** Stable while the list changes: `all`, `qr`, `unused`, `unknown` or `project:<name>`. */
  key: string;
  kind: 'all' | 'project' | 'qr' | 'unused' | 'unknown';
  /** The header; empty for the flat list, which has none. */
  title: string;
  count: number;
  /** "3 printers": the count as it is read out. */
  countLabel: string;
  entries: PrinterSectionEntry[];
}

export interface PrinterLayout {
  /** True when the sections have headers. */
  grouped: boolean;
  /** Why a grouping that was asked for is not shown yet; empty otherwise. */
  note: string;
  sections: PrinterSection[];
}

export type UsageState = 'loading' | 'ready' | 'failed';

const UNNAMED = 'Unnamed project';
const plural = (n: number, word: string) => `${n.toLocaleString('en-US')} ${word}${n === 1 ? '' : 's'}`;
const byName = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true, sensitivity: 'base' }) || (a < b ? -1 : a > b ? 1 : 0);

const NOTES: Record<Exclude<UsageState, 'ready'>, string> = {
  loading: 'Reading the projects… the list is grouped once they are in.',
  failed: 'The projects could not be read, so the list is not grouped.',
};

function section(key: string, kind: PrinterSection['kind'], title: string, entries: PrinterSectionEntry[]): PrinterSection {
  return { key, kind, title, count: entries.length, countLabel: plural(entries.length, 'printer'), entries };
}

/** The projects a row prints for, each once, by name. */
function projectsOf(row: PrinterRow): string[] {
  return [...new Set(row.usage?.disciplines.map(discipline => discipline.project) ?? [])].sort(byName);
}

/**
 * The list as sections. `rows` are the rows the filters left, in their order;
 * each section keeps that order and a section nothing is left in is not made.
 */
export function printerLayout(rows: readonly PrinterRow[], grouping: PrinterGrouping, usage: UsageState): PrinterLayout {
  const flat = (note: string): PrinterLayout => ({
    grouped: false,
    note,
    sections: [section('all', 'all', '', rows.map(row => ({ row, alsoIn: [] })))],
  });
  if (grouping === 'none') return flat('');
  if (usage !== 'ready') return flat(NOTES[usage]);

  const projects = new Map<string, PrinterSectionEntry[]>();
  const qr: PrinterSectionEntry[] = [];
  const unused: PrinterSectionEntry[] = [];
  const unknown: PrinterSectionEntry[] = [];
  for (const row of rows) {
    if (row.group === 'qr') {
      qr.push({ row, alsoIn: [] });
      continue;
    }
    // Added since the usage was read: its projects are not known, so it is not put in one.
    if (!row.usage) {
      unknown.push({ row, alsoIn: [] });
      continue;
    }
    const names = projectsOf(row);
    if (!names.length) unused.push({ row, alsoIn: [] });
    for (const name of names) {
      const entries = projects.get(name) ?? [];
      entries.push({ row, alsoIn: names.filter(other => other !== name).map(other => other || UNNAMED) });
      projects.set(name, entries);
    }
  }

  const sections = [...projects.keys()].sort(byName).map(name =>
    section(`project:${name}`, 'project', name || UNNAMED, projects.get(name)!));
  if (qr.length) sections.push(section('qr', 'qr', 'QR labels', qr));
  if (unused.length) sections.push(section('unused', 'unused', 'Not used yet', unused));
  if (unknown.length) sections.push(section('unknown', 'unknown', 'Not read yet', unknown));
  return { grouped: true, note: '', sections };
}

/**
 * Whether showing a printer a link points at (`#printers/7`: open its details,
 * scroll to it, flash it) has to wait. Grouped, the rows are drawn again in
 * sections once the projects are in: a row flashed before that is replaced,
 * and the highlight is lost with it.
 */
export function revealWaits(grouping: PrinterGrouping, usage: UsageState): boolean {
  return grouping === 'project' && usage === 'loading';
}

/** The note beside the name of a printer that prints for other projects too. */
export function alsoInText(others: readonly string[]): string {
  if (!others.length) return '';
  return `also in ${others.length <= 2 ? others.join(', ') : plural(others.length, 'other project')}`;
}

// ── details: one copy of a printer shows them ───────────────────────────────

/** Which printers' details are open, and the section each was opened in. */
export interface DetailsState {
  expanded: ReadonlySet<number>;
  openedIn: ReadonlyMap<number, string>;
}

/**
 * For each section, the printers whose details it shows. A printer in two
 * sections shows them once: in the section they were opened in, or under its
 * first copy when that section is not on screen (opened in the flat list, by
 * a link, or in a section the filters have emptied since).
 */
export function openDetails(
  sections: readonly PrinterSection[], expanded: ReadonlySet<number>, openedIn: ReadonlyMap<number, string>,
): Map<string, Set<number>> {
  const open = new Map(sections.map(entry => [entry.key, new Set<number>()]));
  for (const id of expanded) {
    const holding = sections.filter(entry => entry.entries.some(item => item.row.printer.id === id));
    const where = holding.find(entry => entry.key === openedIn.get(id)) ?? holding[0];
    if (where) open.get(where.key)!.add(id);
  }
  return open;
}

/**
 * The name of a printer was pressed in `sectionKey`: its details close if
 * they are open there, and otherwise open there (moving from another copy, so
 * the page never grows above the row that was pressed).
 */
export function toggleDetails(
  state: DetailsState, sections: readonly PrinterSection[], id: number, sectionKey: string,
): DetailsState {
  const expanded = new Set(state.expanded);
  const openedIn = new Map(state.openedIn);
  if (openDetails(sections, state.expanded, state.openedIn).get(sectionKey)?.has(id)) {
    expanded.delete(id);
    openedIn.delete(id);
  } else {
    expanded.add(id);
    openedIn.set(id, sectionKey);
  }
  return { expanded, openedIn };
}

// ── remembered per browser ──────────────────────────────────────────────────

type ChoiceStorage = Pick<Storage, 'getItem' | 'setItem'>;

/**
 * The choice this browser made last; `None` when there is none or the
 * storage cannot be read (a private window, blocked site data). `storage` is
 * a function because reaching `localStorage` can itself throw.
 */
export function storedGrouping(storage: () => ChoiceStorage | undefined | null): PrinterGrouping {
  try {
    return groupingFromParam(storage()?.getItem(GROUPING_STORAGE_KEY)) ?? 'none';
  } catch {
    return 'none';
  }
}

/** Keeps the choice for the next visit, when this browser lets us. */
export function rememberGrouping(storage: () => ChoiceStorage | undefined | null, grouping: PrinterGrouping): void {
  try {
    storage()?.setItem(GROUPING_STORAGE_KEY, grouping);
  } catch {
    // Private mode or full storage: the choice lasts for this visit.
  }
}

// ── the address says it ─────────────────────────────────────────────────────

/**
 * The address the Printers page should have to say how it is grouped, or
 * `null` when it already does (or is not the Printers page). Grouped, it
 * carries `group=project`; not grouped, no `group` (or the `group=none` a
 * link asked for). The rest of the address stays as it is.
 */
export function groupingAddress(current: AdminTarget, grouping: PrinterGrouping): AdminTarget | null {
  if (current.section !== 'printers' || current.action === 'create') return null;
  const asked = current.params?.group;
  const says = asked === undefined || asked === null || asked === '' ? 'none' : groupingFromParam(asked);
  if (says === grouping) return null;
  const { group: _replaced, ...rest } = current.params ?? {};
  const params = grouping === 'project' ? { ...rest, group: 'project' } : rest;
  const place: AdminTarget = { section: current.section };
  if (current.id !== undefined) place.id = current.id;
  if (Object.keys(params).length) place.params = params;
  return place;
}
