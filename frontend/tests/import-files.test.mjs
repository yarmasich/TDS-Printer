/**
 * The list of uploaded workbooks on the Import page (src/data/importFiles.ts):
 * filtering, grouping by discipline, the wording of the delete question and
 * the reading of `#import?project=…&discipline=…`.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  countLabel, deleteBlocked, deleteQuestion, disciplineFilterOptions, filesPerDiscipline, filterImports, groupByDiscipline,
  importPlace, importTargetStep, listSummary, newestFirst, parseImportTarget, projectIdOf, sameFiles, withDisciplineFiles,
} from '../src/data/importFiles.ts';

const file = (id, project, hall, discipline, disciplineId, filename, uploaded, rows = 10, skipped = 0) => ({
  id, discipline_id: disciplineId, discipline_name: discipline, data_hall_name: hall, project_name: project,
  filename, uploaded_at: uploaded, sheets: 1, rows, skipped,
});

const FILES = [
  file(6, 'Nscale', '8k&16k', '16K-EW-LS', 7, '16K-EW-LS Labels (Updated) (2).xlsx', '2026-11-18T17:16:34+00:00', 36864, 1025),
  file(5, 'Nscale', '8k&16k', '16K-EW-LS-Trunk', 6, '16K-EW-LS Labels (Updated) (1).xlsx', '2026-11-18T15:57:44+00:00', 1025),
  file(4, 'Nscale', '8k&16k', '16K-EW-LS', 7, 'extra legs.xlsx', '2026-11-18T15:49:50+00:00', 129),
  file(3, 'XAI', 'DH26', 'AS-T1', 3, 'DH26 AS-T1 Leg Labels v1.0.xlsx', '2026-07-23T14:43:00+00:00', 9409),
  file(1, 'XAI', 'DH23', 'AS-T1', 9, 'DH23 legs.xlsx', '2026-05-21T22:40:21+00:00', 9574),
];
const ids = rows => rows.map(row => row.id);

test('no filter keeps every file in the order the server sent', () => {
  assert.deepEqual(ids(filterImports(FILES, {})), [6, 5, 4, 3, 1]);
  assert.deepEqual(ids(filterImports(FILES, { search: '   ', project: null, disciplineId: null })), [6, 5, 4, 3, 1]);
});

test('search looks in the file, discipline, hall and project names, whatever the case', () => {
  assert.deepEqual(ids(filterImports(FILES, { search: 'UPDATED' })), [6, 5]);
  assert.deepEqual(ids(filterImports(FILES, { search: 'as-t1' })), [3, 1]);
  assert.deepEqual(ids(filterImports(FILES, { search: 'dh23' })), [1]);
  assert.deepEqual(ids(filterImports(FILES, { search: 'xai' })), [3, 1]);
  assert.deepEqual(ids(filterImports(FILES, { search: 'nothing like it' })), []);
});

test('every word of the search must be found, each anywhere in the row', () => {
  assert.deepEqual(ids(filterImports(FILES, { search: 'xai leg' })), [3, 1]);
  assert.deepEqual(ids(filterImports(FILES, { search: 'legs  XAI' })), [1]);
  assert.deepEqual(ids(filterImports(FILES, { search: 'trunk nscale' })), [5]);
  assert.deepEqual(ids(filterImports(FILES, { search: 'trunk xai' })), []);
});

test('project and discipline filters narrow the list and combine with the search', () => {
  assert.deepEqual(ids(filterImports(FILES, { project: 'XAI' })), [3, 1]);
  assert.deepEqual(ids(filterImports(FILES, { disciplineId: 7 })), [6, 4]);
  assert.deepEqual(ids(filterImports(FILES, { project: 'Nscale', disciplineId: 7, search: 'extra' })), [4]);
  // Two disciplines share the name AS-T1; the id tells them apart.
  assert.deepEqual(ids(filterImports(FILES, { disciplineId: 9 })), [1]);
  assert.deepEqual(ids(filterImports(FILES, { project: 'Nscale', disciplineId: 9 })), []);
});

test('groups hold one discipline each, newest file first, in project, hall, discipline order', () => {
  const groups = groupByDiscipline(FILES);
  assert.deepEqual(groups.map(g => `${g.projectName}/${g.hallName}/${g.disciplineName}`), [
    'Nscale/8k&16k/16K-EW-LS', 'Nscale/8k&16k/16K-EW-LS-Trunk', 'XAI/DH23/AS-T1', 'XAI/DH26/AS-T1',
  ]);
  const legs = groups[0];
  assert.equal(legs.disciplineId, 7);
  assert.deepEqual(ids(legs.files), [6, 4]);
  assert.equal(legs.rows, 36864 + 129);
  assert.equal(legs.skipped, 1025);
  assert.equal(legs.latest, '2026-11-18T17:16:34+00:00');
});

test('a group orders its files by time even when the server order is not', () => {
  const shuffled = [FILES[2], FILES[0]];
  assert.deepEqual(ids(groupByDiscipline(shuffled)[0].files), [6, 4]);
  // A naive UTC stamp and one with an offset are compared as instants.
  const mixed = [
    file(1, 'P', 'H', 'D', 1, 'old.xlsx', '2026-11-18T17:00:00+02:00'),
    file(2, 'P', 'H', 'D', 1, 'new.xlsx', '2026-11-18T16:00:00'),
  ];
  assert.deepEqual(ids(groupByDiscipline(mixed)[0].files), [2, 1]);
  assert.equal(groupByDiscipline(mixed)[0].latest, '2026-11-18T16:00:00');
});

test('names sort the way a person reads numbers', () => {
  const halls = [
    file(1, 'P', 'DH10', 'A', 1, 'a.xlsx', '2026-01-01T00:00:00'),
    file(2, 'P', 'DH2', 'A', 2, 'b.xlsx', '2026-01-01T00:00:00'),
  ];
  assert.deepEqual(groupByDiscipline(halls).map(g => g.hallName), ['DH2', 'DH10']);
});

test('files are counted per discipline', () => {
  const counts = filesPerDiscipline(FILES);
  assert.equal(counts.get(7), 2);
  assert.equal(counts.get(6), 1);
  assert.equal(counts.get(99), undefined);
});

test('the discipline filter lists disciplines that have files, named with their hall', () => {
  assert.deepEqual(disciplineFilterOptions(FILES, 'XAI'), [
    { id: 9, label: 'DH23 / AS-T1', files: 1 },
    { id: 3, label: 'DH26 / AS-T1', files: 1 },
  ]);
  // Across projects the project leads, so two "AS-T1" in two projects stay apart.
  assert.deepEqual(disciplineFilterOptions(FILES, null).map(o => o.label), [
    'Nscale · 8k&16k / 16K-EW-LS', 'Nscale · 8k&16k / 16K-EW-LS-Trunk', 'XAI · DH23 / AS-T1', 'XAI · DH26 / AS-T1',
  ]);
  assert.equal(disciplineFilterOptions(FILES, null)[0].files, 2);
  assert.deepEqual(disciplineFilterOptions(FILES, 'Nobody'), []);
});

test('two lists hold the same files when their ids match, whatever the order', () => {
  assert.equal(sameFiles([{ id: 1 }, { id: 2 }], [{ id: 2 }, { id: 1 }]), true);
  assert.equal(sameFiles([], []), true);
  assert.equal(sameFiles([{ id: 1 }], [{ id: 1 }, { id: 2 }]), false);
  assert.equal(sameFiles([{ id: 1 }, { id: 2 }], [{ id: 1 }, { id: 3 }]), false);
  assert.equal(sameFiles([{ id: 1 }], []), false);
});

test('a file replaced under the same id is not the same file', () => {
  const a = { id: 7, filename: 'a.xlsx', uploaded_at: '2026-12-05T06:25:01+00:00' };
  assert.equal(sameFiles([a], [{ ...a }]), true);
  assert.equal(sameFiles([a], [{ ...a, filename: 'b.xlsx', uploaded_at: '2026-12-05T06:25:09+00:00' }]), false);
  assert.equal(sameFiles([a], [{ ...a, uploaded_at: '2026-12-05T06:25:09+00:00' }]), false);
});

test('a file is placed as project, hall, discipline', () => {
  assert.equal(importPlace(FILES[3]), 'XAI › DH26 › AS-T1');
  assert.equal(importPlace({ project_name: 'XAI', data_hall_name: '', discipline_name: 'AS-T1' }), 'XAI › AS-T1');
});

test('counts are grouped and agree with their noun', () => {
  assert.equal(countLabel(1, 'row'), '1 row');
  assert.equal(countLabel(36864, 'row'), '36,864 rows');
  assert.equal(countLabel(0, 'file'), '0 files');
  assert.equal(countLabel(2, 'entry', 'entries'), '2 entries');
});

test('the list says how much it shows', () => {
  assert.equal(listSummary(FILES, FILES.length), '5 files · 57,001 rows');
  assert.equal(listSummary([FILES[1]], 5), '1 of 5 files · 1,025 rows');
  assert.equal(listSummary([], 5), '0 of 5 files');
  assert.equal(listSummary([], 0), '');
});

test('the delete question names the file, its labels and where they are', () => {
  const only = deleteQuestion(FILES[1], 1);
  assert.equal(only.header, 'Delete this file?');
  assert.equal(only.acceptLabel, 'Delete file');
  assert.equal(only.message,
    '“16K-EW-LS Labels (Updated) (1).xlsx” and its 1,025 labels are removed from Nscale › 8k&16k › 16K-EW-LS-Trunk.\n'
    + 'It is the only file of this discipline, so the discipline is left with no labels to print.\n\n'
    + 'Print history is kept.');
});

test('the delete question says what the discipline keeps', () => {
  assert.match(deleteQuestion(FILES[0], 2).message, /\nThe discipline keeps its 1 other file\.\n\nPrint history is kept\.$/);
  assert.match(deleteQuestion(FILES[0], 3).message, /keeps its 2 other files\./);
  assert.match(deleteQuestion(file(9, 'P', 'H', 'D', 1, 'one.xlsx', '2026-01-01T00:00:00', 1), 1).message, /^“one\.xlsx” and its 1 label are removed/);
  assert.match(deleteQuestion(file(9, 'P', 'H', 'D', 1, 'none.xlsx', '2026-01-01T00:00:00', 0), 2).message, /^“none\.xlsx” is removed from P › H › D\. It holds no labels\./);
});

test('a link names the project and discipline by id', () => {
  assert.deepEqual(parseImportTarget({ project: '3', discipline: '41' }), { projectId: 3, disciplineId: 41 });
  assert.deepEqual(parseImportTarget({ discipline: '41' }), { projectId: null, disciplineId: 41 });
  assert.deepEqual(parseImportTarget({ project: 3 }), { projectId: 3, disciplineId: null });
  assert.deepEqual(parseImportTarget(undefined), { projectId: null, disciplineId: null });
});

test('anything that is not a positive whole number is not an id', () => {
  for (const bad of ['', 'abc', '0', '-4', '1.5', '12abc', null, undefined, '9007199254740993']) {
    assert.deepEqual(parseImportTarget({ project: bad, discipline: bad }), { projectId: null, disciplineId: null }, String(bad));
  }
});

test('a file finds its project by name, the only thing the list carries', () => {
  const projects = [{ id: 1, name: 'Nscale' }, { id: 2, name: 'XAI' }];
  assert.equal(projectIdOf(FILES[3], projects), 2);
  assert.equal(projectIdOf(FILES[0], projects), 1);
  assert.equal(projectIdOf(FILES[0], []), null);
});

test('a fresh answer for one discipline replaces only that discipline in the list', () => {
  const fresh = [
    file(8, 'Nscale', '8k&16k', '16K-EW-LS', 7, 'third.xlsx', '2026-12-01T10:00:00+00:00'),
    file(6, 'Nscale', '8k&16k', '16K-EW-LS', 7, '16K-EW-LS Labels (Updated) (2).xlsx', '2026-11-18T17:16:34+00:00', 36864, 1025),
  ];
  // File 4 is gone on the server, file 8 is new; the other disciplines are untouched, newest first overall.
  assert.deepEqual(ids(withDisciplineFiles(FILES, 7, fresh)), [8, 6, 5, 3, 1]);
  assert.deepEqual(ids(withDisciplineFiles(FILES, 7, [])), [5, 3, 1]);
  assert.deepEqual(ids(withDisciplineFiles([], 7, fresh)), [8, 6]);
  assert.deepEqual(ids(FILES), [6, 5, 4, 3, 1], 'the list it was given is not changed');
});

test('newest first orders by the instant, then by id', () => {
  const rows = [
    file(1, 'P', 'H', 'D', 1, 'a.xlsx', '2026-01-01T10:00:00'),
    file(3, 'P', 'H', 'D', 1, 'c.xlsx', '2026-01-02T10:00:00+00:00'),
    file(2, 'P', 'H', 'D', 1, 'b.xlsx', '2026-01-01T10:00:00+00:00'),
  ];
  assert.deepEqual(ids(newestFirst(rows)), [3, 2, 1]);
});

test('a delete stopped by a print job says so and how to clear it', () => {
  assert.equal(
    deleteBlocked('legs.xlsx', 'Labels belong to an active or uncertain print job (2 uncertain).'),
    '“legs.xlsx” was not deleted. Labels belong to an active or uncertain print job (2 uncertain). '
    + 'Wait for the print to finish, or have the operator check the printer and clear the label from the cart on the Print page.');
  assert.match(deleteBlocked('legs.xlsx', 'Busy'), /^“legs\.xlsx” was not deleted\. Busy\. Wait for the print/);
});

// ── a link to one file (#import/<id>) ───────────────────────────────────────

test('a link to one file waits while the list is being read, even for a file the list on screen holds', () => {
  // Arriving by link starts a read; the held list is the last visit's, and the file may have been deleted since.
  assert.deepEqual(importTargetStep(4, FILES, { loaded: true, listPending: true, fresh: false }), { step: 'wait' });
  assert.deepEqual(importTargetStep(4, FILES, { loaded: true, listPending: true, fresh: true }), { step: 'wait' });
  // Nothing has arrived yet: nothing to decide from.
  assert.deepEqual(importTargetStep(4, [], { loaded: false, listPending: false, fresh: false }), { step: 'wait' });
  assert.deepEqual(importTargetStep(null, [], { loaded: false, listPending: true, fresh: false }), { step: 'wait' });
});

test('once the list has answered, the file is opened, or said to be gone', () => {
  assert.deepEqual(importTargetStep(4, FILES, { loaded: true, listPending: false, fresh: true }), { step: 'open', file: FILES[2] });
  // Deleted since: the fresh list no longer has it.
  const after = FILES.filter(f => f.id !== 4);
  assert.deepEqual(importTargetStep(4, after, { loaded: true, listPending: false, fresh: true }), { step: 'missing' });
});

test('on screen with no read on its way, the list shown is used; a file it lacks is read for once before it is called gone', () => {
  assert.deepEqual(importTargetStep(3, FILES, { loaded: true, listPending: false, fresh: false }), { step: 'open', file: FILES[3] });
  assert.deepEqual(importTargetStep(42, FILES, { loaded: true, listPending: false, fresh: false }), { step: 'reread' });
  assert.deepEqual(importTargetStep(42, FILES, { loaded: true, listPending: false, fresh: true }), { step: 'missing' });
});

test('a link without a file (project, discipline, new) applies its filters once the list has answered', () => {
  assert.deepEqual(importTargetStep(null, FILES, { loaded: true, listPending: false, fresh: false }), { step: 'place' });
  assert.deepEqual(importTargetStep(null, FILES, { loaded: true, listPending: true, fresh: false }), { step: 'wait' });
});
