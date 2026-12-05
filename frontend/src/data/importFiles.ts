/**
 * The list of uploaded workbooks on the admin Import page: filtering,
 * grouping by discipline, the delete question and the reading of
 * `#import?project=…&discipline=…`. No Vue and no DOM, so the tests load it.
 *
 * A row is what `GET /api/imports` sends. It names its project, hall and
 * discipline but carries an id only for the discipline; a project is found
 * again by its name, which the database keeps unique.
 */
import { parseServerTime } from './adminTime';

export interface ImportFile {
  id: number;
  discipline_id: number;
  discipline_name: string;
  data_hall_name: string;
  project_name: string;
  filename: string;
  uploaded_at: string;
  sheets: number;
  rows: number;
  skipped: number;
}

export interface ImportFilters {
  /** Free text. Every word must be found in the file, discipline, hall or project name. */
  search?: string;
  /** A project name; `null` for every project. */
  project?: string | null;
  disciplineId?: number | null;
}

const group = (n: number) => n.toLocaleString('en-US');

/** "1 row", "36,864 rows": the number grouped, the noun agreeing with it. */
export function countLabel(n: number, one: string, many: string = `${one}s`): string {
  return `${group(n)} ${n === 1 ? one : many}`;
}

/** Names as a person orders them: "DH2" before "DH10", case ignored. */
const byName = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

export function filterImports<T extends ImportFile>(imports: readonly T[], filters: ImportFilters): T[] {
  const words = (filters.search ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  const project = filters.project ?? null;
  const disciplineId = filters.disciplineId ?? null;
  return imports.filter(file => {
    if (project !== null && file.project_name !== project) return false;
    if (disciplineId !== null && file.discipline_id !== disciplineId) return false;
    if (!words.length) return true;
    const text = `${file.filename}\n${file.discipline_name}\n${file.data_hall_name}\n${file.project_name}`.toLowerCase();
    return words.every(word => text.includes(word));
  });
}

export interface DisciplineGroup<T extends ImportFile = ImportFile> {
  disciplineId: number;
  disciplineName: string;
  hallName: string;
  projectName: string;
  /** Newest first. */
  files: T[];
  rows: number;
  skipped: number;
  /** `uploaded_at` of the newest file. */
  latest: string;
}

/** An unreadable time sorts as the oldest. */
const instant = (file: ImportFile) => {
  const at = parseServerTime(file.uploaded_at ?? '');
  return Number.isNaN(at) ? -Infinity : at;
};

/** The same files, newest upload first (the order the server lists them in). */
export function newestFirst<T extends ImportFile>(imports: readonly T[]): T[] {
  return [...imports].sort((a, b) => instant(b) - instant(a) || b.id - a.id);
}

/**
 * The list with one discipline's files swapped for a fresh answer about that
 * discipline (`GET /api/imports?discipline_id=…`), newest first.
 */
export function withDisciplineFiles<T extends ImportFile>(imports: readonly T[], disciplineId: number, files: readonly T[]): T[] {
  return newestFirst([...imports.filter(file => file.discipline_id !== disciplineId), ...files]);
}

/** One group per discipline, in project, hall, discipline order. */
export function groupByDiscipline<T extends ImportFile>(imports: readonly T[]): DisciplineGroup<T>[] {
  const groups = new Map<number, DisciplineGroup<T>>();
  for (const file of imports) {
    let entry = groups.get(file.discipline_id);
    if (!entry) {
      entry = {
        disciplineId: file.discipline_id,
        disciplineName: file.discipline_name,
        hallName: file.data_hall_name,
        projectName: file.project_name,
        files: [],
        rows: 0,
        skipped: 0,
        latest: file.uploaded_at,
      };
      groups.set(file.discipline_id, entry);
    }
    entry.files.push(file);
    entry.rows += file.rows;
    entry.skipped += file.skipped;
  }
  for (const entry of groups.values()) {
    entry.files = newestFirst(entry.files);
    entry.latest = entry.files[0]!.uploaded_at;
  }
  return [...groups.values()].sort((a, b) =>
    byName.compare(a.projectName, b.projectName)
    || byName.compare(a.hallName, b.hallName)
    || byName.compare(a.disciplineName, b.disciplineName)
    || a.disciplineId - b.disciplineId);
}

/** How many files each discipline holds. More than one can mean doubled labels. */
export function filesPerDiscipline(imports: readonly ImportFile[]): Map<number, number> {
  const counts = new Map<number, number>();
  for (const file of imports) counts.set(file.discipline_id, (counts.get(file.discipline_id) ?? 0) + 1);
  return counts;
}

export interface DisciplineOption {
  id: number;
  /** "Hall / Discipline": the same discipline name exists in several halls. */
  label: string;
  files: number;
}

/**
 * The disciplines that have files, for the list's discipline filter. Within
 * one project they are named "Hall / Discipline"; across projects the project
 * leads, so two disciplines of the same name stay apart.
 */
export function disciplineFilterOptions(imports: readonly ImportFile[], project: string | null): DisciplineOption[] {
  const within = project === null ? imports : imports.filter(file => file.project_name === project);
  return groupByDiscipline(within).map(entry => {
    const place = entry.hallName ? `${entry.hallName} / ${entry.disciplineName}` : entry.disciplineName;
    return {
      id: entry.disciplineId,
      label: project === null ? `${entry.projectName} · ${place}` : place,
      files: entry.files.length,
    };
  });
}

/** What tells one stored file from another: SQLite reuses the newest id after a replace, so the id alone does not. */
export type FileStamp = { id: number; filename?: string; uploaded_at?: string };
export const fileStamp = (file: FileStamp): string => `${file.id}|${file.uploaded_at ?? ''}|${file.filename ?? ''}`;

/** True when both lists hold exactly the same files. */
export function sameFiles(a: readonly FileStamp[], b: readonly FileStamp[]): boolean {
  if (a.length !== b.length) return false;
  const stamps = new Set(a.map(fileStamp));
  return stamps.size === a.length && b.every(file => stamps.has(fileStamp(file)));
}

/** "Project › Hall › Discipline". */
export function importPlace(file: Pick<ImportFile, 'project_name' | 'data_hall_name' | 'discipline_name'>): string {
  return [file.project_name, file.data_hall_name, file.discipline_name].filter(Boolean).join(' › ');
}

/** The note beside the list: "5 files · 57,001 rows", or "2 of 5 files · …" under a filter. */
export function listSummary(shown: readonly ImportFile[], total: number): string {
  if (!total) return '';
  const rows = shown.reduce((sum, file) => sum + file.rows, 0);
  const files = shown.length === total ? countLabel(total, 'file') : `${group(shown.length)} of ${countLabel(total, 'file')}`;
  return shown.length ? `${files} · ${countLabel(rows, 'row')}` : files;
}

/**
 * What deleting one file removes, for the confirmation: the file by name, its
 * labels, where they are and what the discipline is left with.
 * `filesInDiscipline` counts this file too.
 */
export function deleteQuestion(
  file: ImportFile,
  filesInDiscipline: number,
): { header: string; message: string; acceptLabel: string } {
  const place = importPlace(file);
  const removed = file.rows > 0
    ? `“${file.filename}” and its ${countLabel(file.rows, 'label')} are removed from ${place}.`
    : `“${file.filename}” is removed from ${place}. It holds no labels.`;
  const others = filesInDiscipline - 1;
  const left = others > 0
    ? `The discipline keeps its ${countLabel(others, 'other file')}.`
    : 'It is the only file of this discipline, so the discipline is left with no labels to print.';
  return {
    header: 'Delete this file?',
    message: `${removed}\n${left}\n\nPrint history is kept.`,
    acceptLabel: 'Delete file',
  };
}

const sentence = (text: string) => (/[.!?…]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`);

/** What to do when labels are held by a print job (a 409 on delete or on a replacing upload). */
export const PRINT_JOB_ADVICE =
  'Wait for the print to finish, or have the operator check the printer and clear the label from the cart on the Print page.';

/** The notice for a delete the server refused because a print job holds the labels. */
export function deleteBlocked(filename: string, detail: string): string {
  return `“${filename}” was not deleted. ${sentence(detail)} ${PRINT_JOB_ADVICE}`;
}

function positiveId(value: unknown): number | null {
  const text = typeof value === 'number' ? String(value) : typeof value === 'string' ? value : '';
  if (!/^\d+$/.test(text)) return null;
  const id = Number(text);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

/** Reads the `project` and `discipline` parameters of a link to this page. */
export function parseImportTarget(
  params: Record<string, string | number | null | undefined> | null | undefined,
): { projectId: number | null; disciplineId: number | null } {
  return { projectId: positiveId(params?.project), disciplineId: positiveId(params?.discipline) };
}

/** The id of the project a file belongs to, found by its (unique) name. */
export function projectIdOf(
  file: Pick<ImportFile, 'project_name'>,
  projects: readonly { id: number; name: string }[],
): number | null {
  return projects.find(project => project.name === file.project_name)?.id ?? null;
}

/** What a link to this page (`#import/<file id>`, `#import?project=…&discipline=…`) does next. */
export type ImportTargetStep<T extends ImportFile = ImportFile> =
  /** No list has arrived yet, or a read of it is on its way: act when it answers. */
  | { step: 'wait' }
  /** Narrow the list to this file's discipline and mark it. */
  | { step: 'open'; file: T }
  /** Not in the list on screen, which was read before the link: read it again before saying so. */
  | { step: 'reread' }
  /** Not in a list read after the link: it was deleted. */
  | { step: 'missing' }
  /** No file asked for: apply the link's project and discipline. */
  | { step: 'place' };

/**
 * `importId` is the file the link names (`null` for none), `held` the list
 * on screen, `loaded` whether a list has arrived at all, `listPending`
 * whether a read of it is on its way, `fresh` whether `held` was read after
 * the link arrived.
 *
 * The rule of `templateTargetStep`: while a read is on its way the link
 * waits, even for a file the list holds. Coming back to the page by link
 * starts that read, and the held list is the last visit's; acting on it would
 * narrow the list to the discipline of a file deleted since, show it empty
 * and say nothing.
 */
export function importTargetStep<T extends ImportFile>(
  importId: number | null,
  held: readonly T[],
  state: { loaded: boolean; listPending: boolean; fresh: boolean },
): ImportTargetStep<T> {
  if (!state.loaded || state.listPending) return { step: 'wait' };
  if (importId === null) return { step: 'place' };
  const file = held.find(f => f.id === importId);
  if (file) return { step: 'open', file };
  return state.fresh ? { step: 'missing' } : { step: 'reread' };
}
