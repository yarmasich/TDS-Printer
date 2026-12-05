/**
 * The upload form of the admin Import page: what is still missing, what the
 * button will do, which files it takes, how a failure reads and what a
 * finished upload reports. No Vue and no DOM, so the tests load it.
 *
 * The rule this module exists for: a discipline's earlier files are removed
 * only after the admin chose that for this upload. There is no default, and
 * the button names the files it will remove.
 */
import { countLabel, fileStamp, PRINT_JOB_ADVICE, sameFiles, type FileStamp } from './importFiles';
import type { ImportStats } from './importResult';

/** `replace` removes the discipline's earlier files; `add` keeps them. */
export type ReplaceMode = 'replace' | 'add';

export interface UploadState {
  projectPicked: boolean;
  /** A discipline is picked and is one of the loaded options of that project. */
  disciplineReady: boolean;
  hasFile: boolean;
  /** How many files the picked discipline already holds. */
  earlier: number;
  /** The admin's decision about those files; `null` until it is made. */
  mode: ReplaceMode | null;
}

/** What has to happen before the upload can be sent; empty when it can. */
export function uploadBlocker(state: UploadState): string {
  if (!state.projectPicked) return 'Choose a project and a discipline.';
  if (!state.disciplineReady) return 'Choose a discipline.';
  if (!state.hasFile) return 'Choose the workbook to upload.';
  if (state.earlier > 0 && state.mode === null) {
    return state.earlier === 1
      ? 'Choose what happens to the file this discipline already holds.'
      : `Choose what happens to the ${countLabel(state.earlier, 'file')} this discipline already holds.`;
  }
  return '';
}

/** The primary button. It is the danger button exactly when the click removes files. */
export function uploadAction(state: UploadState): { label: string; danger: boolean } {
  if (state.earlier > 0 && state.mode === 'replace') {
    return { label: `Replace ${countLabel(state.earlier, 'file')} and upload`, danger: true };
  }
  if (state.earlier > 0 && state.mode === 'add') {
    return { label: `Upload and keep ${countLabel(state.earlier, 'file')}`, danger: false };
  }
  return { label: 'Upload workbook', danger: false };
}

/** Why a chosen file is not taken, or `null`. The server accepts `.xlsx` only. */
export function workbookProblem(name: string): string | null {
  if (/.\.xlsx$/i.test(name)) return null;
  const subject = name ? `“${name}”` : 'This file';
  return `${subject} is not an .xlsx workbook. Save it as .xlsx in Excel and choose it again.`;
}

/** The server's default upload limit (TDS_IMPORT_MAX_FILE_BYTES can change it). */
const DEFAULT_FILE_LIMIT = 25 * 1024 * 1024;

export function formatBytes(bytes: number): string {
  // Never "0 KB" for a file that has something in it.
  if (bytes < 1024 * 1024) return `${bytes > 0 ? Math.max(1, Math.round(bytes / 1024)) : 0} KB`;
  const megabytes = bytes / (1024 * 1024);
  return `${megabytes < 10 ? Math.round(megabytes * 10) / 10 : Math.round(megabytes)} MB`;
}

/** A note for a file over the default limit. The limit is configurable, so it only warns. */
export function sizeWarning(bytes: number): string | null {
  return bytes > DEFAULT_FILE_LIMIT
    ? `Larger than the default server limit of ${formatBytes(DEFAULT_FILE_LIMIT)}. The server may refuse it.`
    : null;
}

const sentence = (text: string) => (/[.!?…]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`);

/** A 409: labels of the discipline sit in a print job that is running or unconfirmed. */
export function blockedByPrintJob(status: number | null): boolean {
  return status === 409;
}

/**
 * No answer from the server itself: the request got none at all (`null`), or
 * the gateway in front of the server gave up on it (502, 503, 504). The
 * server may have imported the file all the same, so nothing is known.
 */
export function noAnswer(status: number | null): boolean {
  return status === null || status === 502 || status === 503 || status === 504;
}

const noAnswerLead = (status: number | null) => `The server did not answer${status === null ? '' : ` (${status})`}`;

/**
 * The message for an upload that did not go through. `status` is the HTTP
 * status, `null` when there was no answer at all; `detail` is the server's
 * own text; `replacing` says the upload was going to remove earlier files.
 * The server imports in one transaction, so a refusal changes nothing.
 */
export function uploadFailure(status: number | null, detail: string, replacing: boolean): string {
  if (noAnswer(status)) {
    return `${noAnswerLead(status)}, so it is not known whether the file arrived. Refresh the list before uploading again.`;
  }
  if (status === 401) {
    return 'Your admin session has ended, so the file was not uploaded. Sign in again, then upload it once more.';
  }
  const unchanged = replacing ? 'Nothing was imported and the earlier files are still in place.' : 'Nothing was imported.';
  if (status === 413) {
    const reason = /^Request failed \(\d+\)\.$/.test(detail.trim()) || !detail.trim()
      ? 'The workbook is too large for the server.'
      : `The workbook is too large: ${sentence(detail)}`;
    return `${reason} ${unchanged}`;
  }
  if (blockedByPrintJob(status)) {
    return `${sentence(detail)} ${unchanged} ${PRINT_JOB_ADVICE}`;
  }
  return `${sentence(detail)} ${unchanged}`;
}

// ── an upload whose answer was lost ─────────────────────────────────────────

/** An upload that got no answer: what was sent where. */
export interface LostUpload {
  filename: string;
  /** "Project › Hall › Discipline"; empty when it was not known. */
  place: string;
  status: number | null;
}

/** What the form says about it: not known yet, or arrived after all. */
export function lostUploadMessage(lost: LostUpload, arrived: boolean): string {
  const where = lost.place ? lost.place : 'the discipline';
  return arrived
    ? `The server did not answer, but “${lost.filename}” is now in ${where}. There is no need to upload it again.`
    : `${noAnswerLead(lost.status)}, so it is not known whether “${lost.filename}” arrived in ${where}. `
      + 'Refresh the list before uploading it again.';
}

/**
 * The file a lost upload stored, found by comparing the discipline's files
 * before the upload with what it holds now: a file of that name that was not
 * there before. Not by id alone: a replace can give the new file the old id.
 */
export function lostUploadArrival<T extends FileStamp>(before: readonly FileStamp[], after: readonly T[], filename: string): T | null {
  const known = new Set(before.map(fileStamp));
  return after.find(file => file.filename === filename && !known.has(fileStamp(file))) ?? null;
}

/**
 * Whether a pressed upload goes out, and as what. `shown` and `decided` are
 * the files and the decision on screen when the button was pressed; `current`
 * is what the server says the discipline holds now; `live` and `liveMode` are
 * the form after that answer came (a list refresh may have landed meanwhile).
 * It goes only when all of them still agree, and `replace` comes from the
 * decision that was pressed, never from whatever the form shows later.
 */
export function decideUpload(state: {
  shown: readonly FileStamp[];
  decided: ReplaceMode | null;
  current: readonly FileStamp[];
  live: readonly FileStamp[];
  liveMode: ReplaceMode | null;
}): { send: true; replace: boolean } | { send: false } {
  const { shown, decided, current, live, liveMode } = state;
  if (!sameFiles(shown, current) || !sameFiles(shown, live)) return { send: false };
  if (shown.length === 0) return { send: true, replace: false };
  if (decided === null || liveMode !== decided) return { send: false };
  return { send: true, replace: decided === 'replace' };
}

export interface ResultFact {
  tone: 'ok' | 'warn' | 'info' | 'muted';
  text: string;
  /** A longer explanation, for a tooltip. */
  title?: string;
}

/** Every count of a finished upload, each as one chip. */
export function resultFacts(stats: ImportStats & { skipped?: number }): ResultFact[] {
  const facts: ResultFact[] = [
    stats.rows > 0
      ? { tone: 'ok', text: `${countLabel(stats.rows, 'row')} imported` }
      : { tone: 'warn', text: 'No rows imported' },
    { tone: 'muted', text: countLabel(stats.sheets, 'sheet') },
  ];
  if (stats.replaced_imports) {
    const removed = stats.labels_removed ? ` · ${countLabel(stats.labels_removed, 'label')} removed` : '';
    facts.push({ tone: 'info', text: `Replaced ${countLabel(stats.replaced_imports, 'earlier file')}${removed}` });
  }
  if (stats.skipped) {
    facts.push({
      tone: 'muted',
      text: `${countLabel(stats.skipped, 'row')} skipped`,
      title: 'Blank rows, header rows, bundle headers and trunk labels in a leg workbook are not imported.',
    });
  }
  if (stats.trunk_rows) facts.push({ tone: 'info', text: `${countLabel(stats.trunk_rows, 'trunk label')} left out` });
  if (stats.duplicate_legs) facts.push({ tone: 'warn', text: countLabel(stats.duplicate_legs, 'duplicate leg') });
  return facts;
}

/** The fields of a discipline that say how its workbook is read. */
export interface DisciplineContext {
  label_count: number;
  bundle_mode: boolean;
  trunk_discipline_id?: number | null;
  trunk_discipline_name?: string | null;
  missing_trunk_count?: number;
}

/** "36,864 labels in 1 file", or "No labels yet". `files` is what the list shows for it. */
export function disciplineSummary(discipline: DisciplineContext, files: number): string {
  if (!discipline.label_count) return 'No labels yet';
  const labels = countLabel(discipline.label_count, 'label');
  return files > 0 ? `${labels} in ${countLabel(files, 'file')}` : labels;
}

/** Discipline settings that change how a workbook is read, and legs that need a new upload. */
export function disciplineNotes(discipline: DisciplineContext): { tone: 'info' | 'warn'; text: string }[] {
  const notes: { tone: 'info' | 'warn'; text: string }[] = [];
  if (discipline.bundle_mode) {
    notes.push({ tone: 'info', text: 'Bundle mode is on: a row with “BUNDLE #N” starts a bundle and is not imported as a label.' });
  }
  if (discipline.trunk_discipline_id != null) {
    const trunks = discipline.trunk_discipline_name ? `trunks in ${discipline.trunk_discipline_name}` : 'a trunk discipline';
    notes.push({ tone: 'info', text: `Legs of ${trunks}: the workbook needs the Trunk# and Leg # columns.` });
  }
  const missing = discipline.missing_trunk_count ?? 0;
  if (missing > 0) {
    notes.push({
      tone: 'warn',
      text: `${countLabel(missing, 'label')} ${missing === 1 ? 'has' : 'have'} no Trunk#, so their trunk label cannot print. `
        + 'Upload the workbook again with the Trunk# column.',
    });
  }
  return notes;
}
