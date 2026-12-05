/**
 * The upload form of the Import page (src/data/importUpload.ts): what is
 * still missing, what the button will do, which files it accepts, how a
 * failure reads and what a finished upload reports.
 *
 * The rule under test above all: earlier files of a discipline are only
 * removed after the admin chose that, and the button says so.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { PRINT_JOB_ADVICE } from '../src/data/importFiles.ts';
import {
  blockedByPrintJob, decideUpload, disciplineNotes, disciplineSummary, formatBytes, lostUploadArrival, lostUploadMessage,
  noAnswer, resultFacts, sizeWarning, uploadAction, uploadBlocker, uploadFailure, workbookProblem,
} from '../src/data/importUpload.ts';

const ready = { projectPicked: true, disciplineReady: true, hasFile: true, earlier: 0, mode: null };

test('the form says what is missing, one step at a time', () => {
  assert.equal(uploadBlocker({ ...ready, projectPicked: false, disciplineReady: false, hasFile: false }), 'Choose a project and a discipline.');
  assert.equal(uploadBlocker({ ...ready, disciplineReady: false, hasFile: false }), 'Choose a discipline.');
  assert.equal(uploadBlocker({ ...ready, hasFile: false }), 'Choose the workbook to upload.');
  assert.equal(uploadBlocker(ready), '');
});

test('a discipline that already holds files needs a decision before anything is sent', () => {
  assert.equal(uploadBlocker({ ...ready, earlier: 2 }), 'Choose what happens to the 2 files this discipline already holds.');
  assert.equal(uploadBlocker({ ...ready, earlier: 1 }), 'Choose what happens to the file this discipline already holds.');
  assert.equal(uploadBlocker({ ...ready, earlier: 2, mode: 'replace' }), '');
  assert.equal(uploadBlocker({ ...ready, earlier: 2, mode: 'add' }), '');
  // The file comes first: the decision is about that file.
  assert.equal(uploadBlocker({ ...ready, earlier: 2, hasFile: false }), 'Choose the workbook to upload.');
});

test('a decision made for another discipline does not count once there is nothing to decide', () => {
  assert.equal(uploadBlocker({ ...ready, earlier: 0, mode: 'replace' }), '');
  assert.deepEqual(uploadAction({ ...ready, earlier: 0, mode: 'replace' }), { label: 'Upload workbook', danger: false });
});

test('the button names what the click removes', () => {
  assert.deepEqual(uploadAction({ ...ready, earlier: 2, mode: 'replace' }), { label: 'Replace 2 files and upload', danger: true });
  assert.deepEqual(uploadAction({ ...ready, earlier: 1, mode: 'replace' }), { label: 'Replace 1 file and upload', danger: true });
  assert.deepEqual(uploadAction({ ...ready, earlier: 2, mode: 'add' }), { label: 'Upload and keep 2 files', danger: false });
  assert.deepEqual(uploadAction({ ...ready, earlier: 1, mode: 'add' }), { label: 'Upload and keep 1 file', danger: false });
});

test('without a decision the button promises nothing destructive', () => {
  assert.deepEqual(uploadAction({ ...ready, earlier: 3 }), { label: 'Upload workbook', danger: false });
  assert.deepEqual(uploadAction(ready), { label: 'Upload workbook', danger: false });
});

test('only .xlsx workbooks are accepted, as on the server', () => {
  assert.equal(workbookProblem('Labels v2.xlsx'), null);
  assert.equal(workbookProblem('LABELS.XLSX'), null);
  assert.equal(workbookProblem('labels.xls'), '“labels.xls” is not an .xlsx workbook. Save it as .xlsx in Excel and choose it again.');
  assert.match(workbookProblem('labels.csv'), /^“labels\.csv” is not an \.xlsx workbook\./);
  assert.match(workbookProblem('xlsx'), /is not an \.xlsx workbook/);
  assert.match(workbookProblem(''), /^This file is not an \.xlsx workbook\./);
});

test('file sizes read in the unit a person would use', () => {
  assert.equal(formatBytes(0), '0 KB');
  assert.equal(formatBytes(900), '1 KB');
  assert.equal(formatBytes(48_300), '47 KB');
  assert.equal(formatBytes(1_572_864), '1.5 MB');
  assert.equal(formatBytes(26 * 1024 * 1024), '26 MB');
});

test('a file over the default server limit is flagged, not refused', () => {
  assert.equal(sizeWarning(25 * 1024 * 1024), null);
  assert.equal(sizeWarning(1024), null);
  assert.equal(sizeWarning(25 * 1024 * 1024 + 1),
    'Larger than the default server limit of 25 MB. The server may refuse it.');
});

test('a failed upload says what happened and that nothing changed', () => {
  assert.equal(uploadFailure(400, 'Invalid XLSX workbook', false), 'Invalid XLSX workbook. Nothing was imported.');
  assert.equal(uploadFailure(400, 'Invalid XLSX workbook', true),
    'Invalid XLSX workbook. Nothing was imported and the earlier files are still in place.');
  assert.equal(uploadFailure(404, 'Discipline not found', false), 'Discipline not found. Nothing was imported.');
  assert.equal(uploadFailure(500, 'Request failed (500).', false), 'Request failed (500). Nothing was imported.');
});

test('a workbook over a limit is named as too large', () => {
  assert.equal(uploadFailure(413, 'XLSX rows exceed 100000 (including blank/header rows)', true),
    'The workbook is too large: XLSX rows exceed 100000 (including blank/header rows). '
    + 'Nothing was imported and the earlier files are still in place.');
  // A proxy that answers without a reason.
  assert.equal(uploadFailure(413, 'Request failed (413).', false), 'The workbook is too large for the server. Nothing was imported.');
});

test('an ended session and a silent server are told apart from a refused file', () => {
  assert.equal(uploadFailure(401, 'Not authenticated', false),
    'Your admin session has ended, so the file was not uploaded. Sign in again, then upload it once more.');
  assert.equal(uploadFailure(null, 'Failed to fetch', true),
    'The server did not answer, so it is not known whether the file arrived. Refresh the list before uploading again.');
});

test('a gateway that gave up is no answer: the file may have arrived behind it', () => {
  assert.equal(noAnswer(null), true);
  for (const status of [502, 503, 504]) assert.equal(noAnswer(status), true, String(status));
  for (const status of [400, 401, 404, 409, 413, 500]) assert.equal(noAnswer(status), false, String(status));
  // Nothing claims the earlier files are in place: a gateway cannot know that.
  assert.equal(uploadFailure(504, 'Request failed (504).', true),
    'The server did not answer (504), so it is not known whether the file arrived. Refresh the list before uploading again.');
  assert.equal(uploadFailure(502, 'Bad Gateway', false),
    'The server did not answer (502), so it is not known whether the file arrived. Refresh the list before uploading again.');
});

test('a lost answer names the file and where it was going, until the list tells', () => {
  const lost = { filename: 'zz-first.xlsx', place: 'Nscale › 8k&16k › test_t', status: null };
  assert.equal(lostUploadMessage(lost, false),
    'The server did not answer, so it is not known whether “zz-first.xlsx” arrived in Nscale › 8k&16k › test_t. '
    + 'Refresh the list before uploading it again.');
  assert.equal(lostUploadMessage({ ...lost, status: 504 }, false),
    'The server did not answer (504), so it is not known whether “zz-first.xlsx” arrived in Nscale › 8k&16k › test_t. '
    + 'Refresh the list before uploading it again.');
  assert.equal(lostUploadMessage(lost, true),
    'The server did not answer, but “zz-first.xlsx” is now in Nscale › 8k&16k › test_t. There is no need to upload it again.');
  assert.equal(lostUploadMessage({ ...lost, place: '' }, true),
    'The server did not answer, but “zz-first.xlsx” is now in the discipline. There is no need to upload it again.');
});

const stamp = (id, filename, uploaded_at) => ({ id, filename, uploaded_at });

test('a lost upload has arrived when the discipline now holds that file and did not before', () => {
  const before = [stamp(7, 'a.xlsx', '2026-12-05T06:25:01+00:00')];
  assert.equal(lostUploadArrival(before, [...before, stamp(8, 'b.xlsx', '2026-12-05T06:25:09+00:00')], 'b.xlsx')?.id, 8);
  // Replacing the newest file: SQLite gives the new one the same id.
  assert.equal(lostUploadArrival(before, [stamp(7, 'b.xlsx', '2026-12-05T06:25:09+00:00')], 'b.xlsx')?.id, 7);
  // The same workbook again, replacing itself under the same id: only the time differs.
  assert.equal(lostUploadArrival(before, [stamp(7, 'a.xlsx', '2026-12-05T06:25:09+00:00')], 'a.xlsx')?.id, 7);
  // Nothing new, or something new that is another file.
  assert.equal(lostUploadArrival(before, before, 'a.xlsx'), null);
  assert.equal(lostUploadArrival(before, [...before, stamp(9, 'other.xlsx', '2026-12-05T06:25:09+00:00')], 'b.xlsx'), null);
  assert.equal(lostUploadArrival([], [], 'b.xlsx'), null);
});

test('an upload goes out only as decided, and only about the files that were shown', () => {
  const A = stamp(1, 'a.xlsx', 't1');
  const B = stamp(2, 'b.xlsx', 't2');
  assert.deepEqual(decideUpload({ shown: [A], decided: 'replace', current: [A], live: [A], liveMode: 'replace' }), { send: true, replace: true });
  assert.deepEqual(decideUpload({ shown: [A], decided: 'add', current: [A], live: [A], liveMode: 'add' }), { send: true, replace: false });
  assert.deepEqual(decideUpload({ shown: [], decided: null, current: [], live: [], liveMode: null }), { send: true, replace: false });
  // A decision left over from another discipline removes nothing in an empty one.
  assert.deepEqual(decideUpload({ shown: [], decided: 'replace', current: [], live: [], liveMode: 'replace' }), { send: true, replace: false });

  // A list refresh landed while the check was out: the form now shows B and no decision.
  // Replace was chosen for A alone, so nothing goes, and certainly not as replace=false.
  assert.deepEqual(decideUpload({ shown: [A], decided: 'replace', current: [A, B], live: [A, B], liveMode: null }), { send: false });
  // The server holds more than was shown, before the list on screen caught up.
  assert.deepEqual(decideUpload({ shown: [A], decided: 'replace', current: [A, B], live: [A], liveMode: 'replace' }), { send: false });
  // The decision on screen is no longer the one the button was pressed for.
  assert.deepEqual(decideUpload({ shown: [A], decided: 'replace', current: [A], live: [A], liveMode: 'add' }), { send: false });
  // Replaced elsewhere under the same id: not the file the admin was shown.
  assert.deepEqual(decideUpload({ shown: [A], decided: 'replace', current: [stamp(1, 'c.xlsx', 't3')], live: [A], liveMode: 'replace' }), { send: false });
  // Files and no decision.
  assert.deepEqual(decideUpload({ shown: [A], decided: null, current: [A], live: [A], liveMode: null }), { send: false });
});

test('labels held by a print job block the change, and the message says how to clear it', () => {
  const detail = 'Labels belong to an active or uncertain print job (1 printing, 2 uncertain).';
  assert.equal(blockedByPrintJob(409), true);
  assert.equal(blockedByPrintJob(400), false);
  assert.equal(blockedByPrintJob(null), false);
  assert.equal(uploadFailure(409, detail, true),
    'Labels belong to an active or uncertain print job (1 printing, 2 uncertain). '
    + 'Nothing was imported and the earlier files are still in place. '
    + 'Wait for the print to finish, or have the operator check the printer and clear the label from the cart on the Print page.');
  assert.ok(uploadFailure(409, detail, false).endsWith(PRINT_JOB_ADVICE), 'the same advice as a blocked delete');
});

test('a finished upload reports every count the server sent', () => {
  assert.deepEqual(resultFacts({ rows: 12, sheets: 1 }), [
    { tone: 'ok', text: '12 rows imported' },
    { tone: 'muted', text: '1 sheet' },
  ]);
  assert.deepEqual(resultFacts({
    rows: 36864, sheets: 3, skipped: 1030, trunk_rows: 5, duplicate_legs: 1, replaced_imports: 2, labels_removed: 10599,
  }), [
    { tone: 'ok', text: '36,864 rows imported' },
    { tone: 'muted', text: '3 sheets' },
    { tone: 'info', text: 'Replaced 2 earlier files · 10,599 labels removed' },
    { tone: 'muted', text: '1,030 rows skipped', title: 'Blank rows, header rows, bundle headers and trunk labels in a leg workbook are not imported.' },
    { tone: 'info', text: '5 trunk labels left out' },
    { tone: 'warn', text: '1 duplicate leg' },
  ]);
});

test('an upload that brought no rows is a warning, not a success', () => {
  assert.deepEqual(resultFacts({ rows: 0, sheets: 1, skipped: 4 })[0], { tone: 'warn', text: 'No rows imported' });
  assert.equal(resultFacts({ rows: 1, sheets: 1, replaced_imports: 1, labels_removed: 1 })[2].text,
    'Replaced 1 earlier file · 1 label removed');
  assert.equal(resultFacts({ rows: 1, sheets: 1, replaced_imports: 1 })[2].text, 'Replaced 1 earlier file');
});

const discipline = { label_count: 0, bundle_mode: false, trunk_discipline_id: null, trunk_discipline_name: null, missing_trunk_count: 0 };

test('the discipline summary says what it holds now', () => {
  assert.equal(disciplineSummary(discipline, 0), 'No labels yet');
  assert.equal(disciplineSummary({ ...discipline, label_count: 36864 }, 1), '36,864 labels in 1 file');
  assert.equal(disciplineSummary({ ...discipline, label_count: 1 }, 2), '1 label in 2 files');
  // Labels without a listed file: the list is behind, or they came from a server scan.
  assert.equal(disciplineSummary({ ...discipline, label_count: 12 }, 0), '12 labels');
});

test('settings that change how a workbook is read are spelled out', () => {
  assert.deepEqual(disciplineNotes(discipline), []);
  assert.deepEqual(disciplineNotes({ ...discipline, bundle_mode: true }), [
    { tone: 'info', text: 'Bundle mode is on: a row with “BUNDLE #N” starts a bundle and is not imported as a label.' },
  ]);
  assert.deepEqual(disciplineNotes({ ...discipline, trunk_discipline_id: 6, trunk_discipline_name: '16K-EW-LS-Trunk' }), [
    { tone: 'info', text: 'Legs of trunks in 16K-EW-LS-Trunk: the workbook needs the Trunk# and Leg # columns.' },
  ]);
});

test('legs that lost their trunk are a warning with the way to fix it', () => {
  const notes = disciplineNotes({ ...discipline, label_count: 900, trunk_discipline_id: 6, trunk_discipline_name: 'T', missing_trunk_count: 896 });
  assert.equal(notes.length, 2);
  assert.deepEqual(notes[1], {
    tone: 'warn',
    text: '896 labels have no Trunk#, so their trunk label cannot print. Upload the workbook again with the Trunk# column.',
  });
  assert.match(disciplineNotes({ ...discipline, trunk_discipline_id: 6, missing_trunk_count: 1 })[1].text, /^1 label has no Trunk#/);
  // An older server sends neither field.
  assert.deepEqual(disciplineNotes({ label_count: 3, bundle_mode: false }), []);
});
