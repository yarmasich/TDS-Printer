/**
 * The Projects page without its component: what a discipline is missing, how
 * that rolls up to its hall and project, what a search or the "Needs
 * attention" filter leaves on screen, which branches are open, and what a
 * delete takes with it. No Vue and no DOM, so tests/project-tree.test.mjs
 * can drive all of it.
 */
import type { DataHall, Discipline, Project } from '@/api/types';
import { trunkGroups } from './trunks';

export const formatCount = (n: number): string => n.toLocaleString('en-US');

/** "1 hall", "2 halls", "36,864 labels". */
export function plural(n: number, one: string, many = `${one}s`): string {
  return `${formatCount(n)} ${n === 1 ? one : many}`;
}

// ── what a discipline is missing ────────────────────────────────────────────

type DisciplineFacts = Pick<Discipline,
  'id' | 'name' | 'data_hall_id' | 'template_id' | 'template_name' | 'printer_id' | 'printer_ids' | 'printer_name'
  | 'label_count' | 'bundle_mode' | 'trunk_discipline_id' | 'trunk_discipline_name' | 'missing_trunk_count'>;

export type DisciplineIssue = 'no-template' | 'no-printer' | 'no-labels' | 'missing-trunk';

/** What stops or limits the printing of one discipline, worst first. */
export function disciplineIssues(d: DisciplineFacts): DisciplineIssue[] {
  const issues: DisciplineIssue[] = [];
  if (d.template_id == null) issues.push('no-template');
  else if (d.printer_id == null && !d.printer_ids?.length) issues.push('no-printer');
  if (!d.label_count) issues.push('no-labels');
  if (d.missing_trunk_count) issues.push('missing-trunk');
  return issues;
}

export function needsAttention(d: DisciplineFacts): boolean {
  return disciplineIssues(d).length > 0;
}

export type TrunkRole = 'legs' | 'trunks';

/** Who links whom: a discipline with a trunk link holds leg labels, and the
 * discipline it names holds their trunk labels. Unlinked ones are absent. */
export function trunkRoles<T extends Pick<Discipline, 'id' | 'trunk_discipline_id'>>(
  all: T[],
): Map<number, { role: TrunkRole; legs: T[] }> {
  const roles = new Map<number, { role: TrunkRole; legs: T[] }>();
  for (const d of all) {
    if (d.trunk_discipline_id == null) continue;
    roles.set(d.id, { role: 'legs', legs: [] });
    const holder = roles.get(d.trunk_discipline_id);
    if (holder) holder.legs.push(d);
    else roles.set(d.trunk_discipline_id, { role: 'trunks', legs: [d] });
  }
  return roles;
}

/** One status chip. `tone` is a StatusChip tone; `title` says it in a sentence. */
export interface TreeChip {
  key: string;
  tone: 'ok' | 'warn' | 'danger' | 'info' | 'accent' | 'muted';
  label: string;
  title: string;
}

const MISSING_TRUNK_HELP =
  'These leg labels have no Trunk#, so their trunk label cannot print. Re-import the workbook with the Trunk# column.';

/** The chips of a discipline row: its role, then facts, then problems. */
export function disciplineChips(d: DisciplineFacts, role: TrunkRole | null): TreeChip[] {
  const chips: TreeChip[] = [];
  if (role === 'legs') {
    chips.push({
      key: 'legs', tone: 'info', label: 'Legs',
      title: d.trunk_discipline_name ? `Leg labels. Their trunk labels are in ${d.trunk_discipline_name}.` : 'Leg labels, linked to a trunk discipline.',
    });
  } else if (role === 'trunks') {
    chips.push({ key: 'trunks', tone: 'info', label: 'Trunks', title: 'Holds the trunk labels of its leg discipline.' });
  }
  if (d.bundle_mode) {
    chips.push({
      key: 'bundle', tone: 'info', label: 'Bundle',
      title: 'Imports read the BUNDLE #N headers and Print offers a bundle picker.',
    });
  }
  for (const issue of disciplineIssues(d)) {
    if (issue === 'no-template') {
      // Amber, as on the Overview and in Printers: a gap in the setup, not something that went wrong.
      chips.push({ key: issue, tone: 'warn', label: 'No template', title: 'Operators cannot print this discipline until it has a template.' });
    } else if (issue === 'no-printer') {
      chips.push({ key: issue, tone: 'warn', label: 'No printer', title: 'Its template has no printer, so nothing can be sent.' });
    } else if (issue === 'no-labels') {
      chips.push({ key: issue, tone: 'warn', label: 'No labels', title: 'Nothing has been imported for this discipline yet.' });
    } else {
      chips.push({
        key: issue, tone: 'warn', label: `${formatCount(d.missing_trunk_count ?? 0)} without Trunk#`, title: MISSING_TRUNK_HELP,
      });
    }
  }
  return chips;
}

/** What a row control shows while its change is being saved: the picked
 * value, until the server's answer replaces it or takes it back. */
export interface RowDraft {
  template?: number | null;
  trunk?: number | null;
  bundle?: boolean;
  color?: string;
}

/** The New discipline form. `role` says whether it holds leg labels
 * (optionally linked to the discipline holding their trunks) or the trunk
 * labels of an existing leg discipline; `linkId` is that other discipline. */
export interface NewDisciplineForm {
  hallId: number;
  name: string;
  template_id: number | null;
  color: string;
  role: TrunkRole;
  linkId: number | null;
}

/** What the Projects page reads of GET /api/stations: who is limited to which projects. */
export interface StationProjects {
  id: number;
  display_name: string;
  projects: { id: number; name: string }[];
}

// ── roll-ups ────────────────────────────────────────────────────────────────

export interface IssueTotals {
  /** Disciplines with no template. */
  noTemplate: number;
  /** Disciplines whose template has no printer. */
  noPrinter: number;
  /** Disciplines with nothing imported. */
  noLabels: number;
  /** Leg disciplines with labels that lack a Trunk#… */
  missingTrunk: number;
  /** …and how many such labels there are. */
  missingTrunkLabels: number;
  /** Disciplines with at least one of the above. */
  attention: number;
}

export function issueTotals(list: DisciplineFacts[]): IssueTotals {
  const totals: IssueTotals = { noTemplate: 0, noPrinter: 0, noLabels: 0, missingTrunk: 0, missingTrunkLabels: 0, attention: 0 };
  for (const d of list) {
    const issues = disciplineIssues(d);
    if (issues.length) totals.attention += 1;
    if (issues.includes('no-template')) totals.noTemplate += 1;
    if (issues.includes('no-printer')) totals.noPrinter += 1;
    if (issues.includes('no-labels')) totals.noLabels += 1;
    if (issues.includes('missing-trunk')) {
      totals.missingTrunk += 1;
      totals.missingTrunkLabels += d.missing_trunk_count ?? 0;
    }
  }
  return totals;
}

/** What a hall or project header says about the disciplines under it. */
export function rollUpChips(totals: IssueTotals): TreeChip[] {
  const chips: TreeChip[] = [];
  if (totals.noTemplate) {
    chips.push({
      key: 'no-template', tone: 'warn', label: `${formatCount(totals.noTemplate)} without template`,
      title: `${plural(totals.noTemplate, 'discipline')} cannot be printed until a template is chosen.`,
    });
  }
  if (totals.noPrinter) {
    chips.push({
      key: 'no-printer', tone: 'warn', label: `${formatCount(totals.noPrinter)} without printer`,
      title: `The template of ${plural(totals.noPrinter, 'discipline')} has no printer.`,
    });
  }
  if (totals.noLabels) {
    chips.push({
      key: 'no-labels', tone: 'warn', label: `${formatCount(totals.noLabels)} without labels`,
      title: `Nothing has been imported for ${plural(totals.noLabels, 'discipline')} yet.`,
    });
  }
  if (totals.missingTrunkLabels) {
    chips.push({
      key: 'missing-trunk', tone: 'warn', label: `${plural(totals.missingTrunkLabels, 'label')} without Trunk#`,
      title: MISSING_TRUNK_HELP,
    });
  }
  return chips;
}

// ── the tree ────────────────────────────────────────────────────────────────

export interface HallNode<D> {
  hall: DataHall;
  /** The disciplines on screen: all of them, or what a filter left. */
  disciplines: D[];
  /** How many disciplines the hall has, filtered or not. */
  total: number;
  labels: number;
  totals: IssueTotals;
}

export interface ProjectNode<D> {
  project: Project;
  halls: HallNode<D>[];
  /** How many halls and disciplines the project has, filtered or not. */
  hallTotal: number;
  total: number;
  labels: number;
  totals: IssueTotals;
}

const sumLabels = (list: DisciplineFacts[]) => list.reduce((sum, d) => sum + (d.label_count ?? 0), 0);

/** Projects › halls › disciplines, each in the order the server sent it. */
export function buildTree<D extends DisciplineFacts>(projects: Project[], halls: DataHall[], disciplines: D[]): ProjectNode<D>[] {
  const byHall = new Map<number, D[]>();
  for (const d of disciplines) {
    const list = byHall.get(d.data_hall_id);
    if (list) list.push(d);
    else byHall.set(d.data_hall_id, [d]);
  }
  return projects.map((project) => {
    const nodes = halls.filter((hall) => hall.project_id === project.id).map((hall): HallNode<D> => {
      const list = byHall.get(hall.id) ?? [];
      return { hall, disciplines: list, total: list.length, labels: sumLabels(list), totals: issueTotals(list) };
    });
    const everything = nodes.flatMap((node) => node.disciplines);
    return {
      project, halls: nodes, hallTotal: nodes.length, total: everything.length,
      labels: sumLabels(everything), totals: issueTotals(everything),
    };
  });
}

export interface TreeFilter {
  /** Words that must all appear along project › hall › discipline (or its template or printer). */
  query: string;
  attentionOnly: boolean;
}

export const isFiltering = (filter: TreeFilter): boolean => filter.attentionOnly || filter.query.trim() !== '';

const has = (words: string[], ...texts: (string | null | undefined)[]) => {
  const haystack = texts.filter(Boolean).join('\n').toLowerCase();
  return words.every((word) => haystack.includes(word));
};

/** Keeps the rest of a legs-and-trunk frame beside any member that stays. */
function withPartners<D extends DisciplineFacts>(all: D[], keep: (d: D) => boolean): D[] {
  const kept = new Set<number>();
  for (const group of trunkGroups(all)) {
    const members = group.trunk ? [...group.rows, group.trunk] : group.rows;
    if (members.some(keep)) for (const member of members) kept.add(member.id);
  }
  return all.filter((d) => kept.has(d.id));
}

/**
 * What a search and the "Needs attention" filter leave of the tree. A project
 * or hall whose own name matches is shown whole; otherwise only the matching
 * disciplines are, with the branches above them. Counts on the nodes stay
 * those of the whole branch, so a header can say "1 of 4 disciplines".
 */
export function filterTree<D extends DisciplineFacts>(tree: ProjectNode<D>[], filter: TreeFilter): ProjectNode<D>[] {
  if (!isFiltering(filter)) return tree;
  const words = filter.query.toLowerCase().split(/\s+/).filter(Boolean);
  const out: ProjectNode<D>[] = [];
  for (const node of tree) {
    const projectHit = has(words, node.project.name);
    const shownHalls: HallNode<D>[] = [];
    for (const hall of node.halls) {
      const hallHit = projectHit || has(words, node.project.name, hall.hall.name);
      const matches = (d: D) =>
        (hallHit || has(words, node.project.name, hall.hall.name, d.name, d.template_name, d.printer_name))
        && (!filter.attentionOnly || needsAttention(d));
      const shown = withPartners(hall.disciplines, matches);
      // An empty hall is worth showing for its name, never for "attention".
      if (shown.length || (hallHit && !filter.attentionOnly)) shownHalls.push({ ...hall, disciplines: shown });
    }
    if (shownHalls.length || (projectHit && !filter.attentionOnly)) out.push({ ...node, halls: shownHalls });
  }
  return out;
}

/** The hall and project a discipline hangs under; `null` when it is not in the tree. */
export function locateDiscipline(
  id: number,
  halls: Pick<DataHall, 'id' | 'project_id'>[],
  disciplines: Pick<Discipline, 'id' | 'data_hall_id'>[],
): { projectId: number; hallId: number } | null {
  const discipline = disciplines.find((d) => d.id === id);
  const hall = discipline && halls.find((h) => h.id === discipline.data_hall_id);
  return hall ? { projectId: hall.project_id, hallId: hall.id } : null;
}

// ── which branches are open ─────────────────────────────────────────────────

/** Only what the admin chose is stored: `true` open, `false` closed. */
export interface TreeExpansion {
  projects: Record<number, boolean>;
  halls: Record<number, boolean>;
}

/** Up to this many disciplines, every hall starts open; a longer tree starts as an outline. */
export const SMALL_TREE = 40;

export function isProjectOpen(state: TreeExpansion, id: number): boolean {
  return state.projects[id] ?? true;
}

export function isHallOpen(state: TreeExpansion, id: number, disciplineTotal: number): boolean {
  return state.halls[id] ?? disciplineTotal <= SMALL_TREE;
}

function choices(value: unknown): Record<number, boolean> {
  const out: Record<number, boolean> = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const [key, open] of Object.entries(value)) {
    if (/^\d+$/.test(key) && typeof open === 'boolean') out[Number(key)] = open;
  }
  return out;
}

/** Reads what `serializeExpansion` wrote; anything else is "no choices yet". */
export function parseExpansion(raw: string | null | undefined): TreeExpansion {
  let stored: unknown = null;
  try {
    stored = raw ? JSON.parse(raw) : null;
  } catch {
    stored = null;
  }
  const record = stored && typeof stored === 'object' && !Array.isArray(stored) ? (stored as Record<string, unknown>) : {};
  return { projects: choices(record.projects), halls: choices(record.halls) };
}

export function serializeExpansion(state: TreeExpansion): string {
  return JSON.stringify({ projects: state.projects, halls: state.halls });
}

/** Drops the choices made for projects and halls that no longer exist. */
export function pruneExpansion(state: TreeExpansion, projectIds: number[], hallIds: number[]): TreeExpansion {
  const keep = (choicesOf: Record<number, boolean>, ids: number[]) =>
    Object.fromEntries(ids.filter((id) => id in choicesOf).map((id) => [id, choicesOf[id]!]));
  return { projects: keep(state.projects, projectIds), halls: keep(state.halls, hallIds) };
}

// ── deleting ────────────────────────────────────────────────────────────────

export type TreeKind = 'project' | 'hall' | 'discipline';

export interface DeletionImpact {
  halls: number;
  disciplines: number;
  labels: number;
  /** Leg disciplines that stay but lose the trunk discipline they link. */
  unlinked: string[];
}

export function deletionImpact(
  kind: TreeKind,
  id: number,
  halls: Pick<DataHall, 'id' | 'project_id'>[],
  disciplines: Pick<Discipline, 'id' | 'name' | 'data_hall_id' | 'label_count' | 'trunk_discipline_id'>[],
): DeletionImpact {
  const goneHalls = kind === 'project' ? halls.filter((h) => h.project_id === id) : kind === 'hall' ? halls.filter((h) => h.id === id) : [];
  const hallIds = new Set(goneHalls.map((h) => h.id));
  const gone = kind === 'discipline' ? disciplines.filter((d) => d.id === id) : disciplines.filter((d) => hallIds.has(d.data_hall_id));
  const goneIds = new Set(gone.map((d) => d.id));
  return {
    halls: goneHalls.length,
    disciplines: gone.length,
    labels: gone.reduce((sum, d) => sum + (d.label_count ?? 0), 0),
    unlinked: disciplines
      .filter((d) => !goneIds.has(d.id) && d.trunk_discipline_id != null && goneIds.has(d.trunk_discipline_id))
      .map((d) => d.name),
  };
}

export interface DeletionQuestion {
  header: string;
  message: string;
  acceptLabel: string;
}

/** The confirmation for a delete: what it is, what goes with it, what stays. */
export function deletionQuestion(kind: TreeKind, name: string, impact: DeletionImpact): DeletionQuestion {
  const goes: string[] = [];
  if (kind === 'project' && impact.halls) goes.push(plural(impact.halls, 'hall'));
  if (kind !== 'discipline' && impact.disciplines) goes.push(plural(impact.disciplines, 'discipline'));
  if (impact.labels) goes.push(`${plural(impact.labels, 'label')} and their imported files`);
  const changes = impact.unlinked.length
    ? [`${impact.unlinked.join(', ')} ${impact.unlinked.length === 1 ? 'loses its' : 'lose their'} trunk labels; the leg labels stay`]
    : [];
  const nothing = kind === 'project' ? 'has no halls, disciplines or labels' : kind === 'hall' ? 'has no disciplines or labels' : 'has no labels';
  const lead = goes.length
    ? `“${name}” is deleted for good, together with:`
    : `“${name}” ${nothing}${changes.length ? ', but deleting it changes:' : '.'}`;
  const list = [...goes, ...changes].map((line) => `\n· ${line}`).join('');
  return {
    header: `Delete ${kind}?`,
    message: `${lead}${list}\n\nPrint history is kept. This cannot be undone.`,
    acceptLabel: `Delete ${kind}`,
  };
}

/** A station that lists projects may print only those: deleting one of them
 * is refused by the server, so the page says so before asking. */
export function stationsLimitedTo<S extends { projects: { id: number }[] }>(projectId: number, stations: S[]): S[] {
  return stations.filter((station) => station.projects.some((project) => project.id === projectId));
}

/**
 * What to tell the admin when a delete came back refused. Only a discipline
 * can discard records stuck in a tablet's cart (ProjectsTree.vue offers that
 * itself), so a hall or project held by a print job is pointed there; every
 * other refusal is the server's own sentence.
 */
export function blockedDeleteAdvice(kind: TreeKind, detail: string): string {
  // The same parenthesised counts ProjectsTree.vue's `blockerSummary` reads.
  const blockers = /\(([^()]*\b(?:printing|uncertain)\b[^()]*)\)/.exec(detail)?.[1]?.trim();
  if (kind === 'discipline' || !blockers) return detail;
  return `Some of its labels are held in a print job (${blockers}), inside a tablet’s cart. `
    + 'Delete its disciplines one at a time: a discipline can discard the records that are no longer in flight.';
}
