/**
 * What an operator device remembers (data/operatorContext.ts): the Print
 * site per station, the printer chosen per template, and the Operator and
 * Reason pickers for the browser session. Plus the checks that keep a
 * remembered site honest, and the rows of the site switcher.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  siteKey, choiceKey, pickerKey, readSite, writeSite, choiceMemory, pickerMemory,
  checkSite, barSite, sessionSite, siteRows,
} from '../src/data/operatorContext.ts';

function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}
const broken = {
  getItem() { throw new Error('SecurityError'); },
  setItem() { throw new Error('QuotaExceededError'); },
  removeItem() { throw new Error('SecurityError'); },
};

// ── keys ────────────────────────────────────────────────────────────────

test('the keys are the spec names, per station, with a plain key when no station is signed in', () => {
  assert.equal(siteKey(7), 'tds-print-context.station.7');
  assert.equal(choiceKey(7), 'tds-printer-choice.station.7');
  assert.equal(pickerKey('print', 7), 'tds-op-pick.print.station.7');
  assert.equal(pickerKey('kiosk', 7), 'tds-op-pick.kiosk.station.7');
  assert.equal(siteKey(null), 'tds-print-context');
  assert.equal(choiceKey(null), 'tds-printer-choice');
  assert.equal(pickerKey('print', null), 'tds-op-pick.print');
});

test('none of the new keys touches a key tablets already hold', () => {
  const kept = ['tds-kiosk-context', 'tds.sid.print', 'tds.sid.kiosk', 'tds.sid', 'tds-theme',
    'tds-station-token', 'tds-station-id', 'tds-admin-token'];
  for (const key of [siteKey(1), choiceKey(1), pickerKey('print', 1), pickerKey('kiosk', 1), siteKey(null), choiceKey(null)]) {
    assert.ok(!kept.includes(key), key);
  }
});

// ── the Print site ──────────────────────────────────────────────────────

test('a site is saved as {projectId, disciplineId} and read back', () => {
  const s = memoryStorage();
  writeSite(3, { projectId: 1, disciplineId: 12 }, s);
  assert.equal(s.map.get('tds-print-context.station.3'), '{"projectId":1,"disciplineId":12}');
  assert.deepEqual(readSite(3, s), { projectId: 1, disciplineId: 12 });
  // Another station on the same tablet has its own.
  assert.equal(readSite(4, s), null);
});

test('a wider scope is saved with null ids, and is not the same as nothing chosen', () => {
  const s = memoryStorage();
  writeSite(3, { projectId: 1, disciplineId: null }, s);
  assert.deepEqual(readSite(3, s), { projectId: 1, disciplineId: null });
  writeSite(3, { projectId: null, disciplineId: null }, s);
  assert.deepEqual(readSite(3, s), { projectId: null, disciplineId: null });
  writeSite(3, null, s);
  assert.equal(readSite(3, s), null);
  assert.equal(s.map.has('tds-print-context.station.3'), false);
});

test('a corrupt or impossible saved site reads as nothing chosen', () => {
  for (const raw of ['not json', '[]', '{}', '"x"', 'null', '{"projectId":"1","disciplineId":2}',
    '{"projectId":null,"disciplineId":5}', '{"projectId":1.5,"disciplineId":null}', '{"projectId":1}']) {
    const s = memoryStorage({ 'tds-print-context.station.3': raw });
    assert.equal(readSite(3, s), null, raw);
  }
});

test('blocked storage never throws: nothing is remembered and nothing breaks', () => {
  assert.equal(readSite(3, broken), null);
  assert.doesNotThrow(() => writeSite(3, { projectId: 1, disciplineId: 2 }, broken));
  assert.doesNotThrow(() => writeSite(3, null, broken));
  assert.deepEqual(choiceMemory(3, broken).read(), {});
  assert.doesNotThrow(() => choiceMemory(3, broken).write({ 1: 2 }));
  assert.deepEqual(pickerMemory('print', 3, broken).read(), {});
  assert.doesNotThrow(() => pickerMemory('print', 3, broken).write({ operator: 'A', reason: 'B' }));
});

// ── printer choice per template ─────────────────────────────────────────

test('the printer choice is remembered per station as {templateId: printerId}', () => {
  const s = memoryStorage();
  const memory = choiceMemory(3, s);
  assert.deepEqual(memory.read(), {});
  memory.write({ 10: 2, 11: 5 });
  assert.equal(s.map.get('tds-printer-choice.station.3'), '{"10":2,"11":5}');
  assert.deepEqual(choiceMemory(3, s).read(), { 10: 2, 11: 5 });
  assert.deepEqual(choiceMemory(4, s).read(), {});
});

test('only whole positive ids survive a round trip', () => {
  const s = memoryStorage({ 'tds-printer-choice.station.3': '{"10":2,"x":3,"11":"5","12":-1,"13":2.5,"14":null}' });
  assert.deepEqual(choiceMemory(3, s).read(), { 10: 2 });
  choiceMemory(3, s).write({ 10: 2, 11: 0, 12: Number.NaN });
  assert.deepEqual(choiceMemory(3, s).read(), { 10: 2 });
  for (const raw of ['nope', '[1,2]', 'null', '7']) {
    assert.deepEqual(choiceMemory(3, memoryStorage({ 'tds-printer-choice.station.3': raw })).read(), {}, raw);
  }
});

test('writing an empty choice removes the key', () => {
  const s = memoryStorage();
  choiceMemory(3, s).write({ 10: 2 });
  choiceMemory(3, s).write({});
  assert.equal(s.map.has('tds-printer-choice.station.3'), false);
});

// ── Operator and Reason for the browser session ─────────────────────────

test('the pickers are kept per mode and station, and both empty removes the key', () => {
  const s = memoryStorage();
  const print = pickerMemory('print', 3, s);
  print.write({ operator: 'Casey Night', reason: 'Damaged' });
  assert.deepEqual(pickerMemory('print', 3, s).read(), { operator: 'Casey Night', reason: 'Damaged' });
  assert.deepEqual(pickerMemory('kiosk', 3, s).read(), {});
  print.write({ operator: '', reason: '' });
  assert.equal(s.map.has('tds-op-pick.print.station.3'), false);
});

test('only text survives in the pickers', () => {
  const s = memoryStorage({ 'tds-op-pick.kiosk.station.3': '{"operator":42,"reason":"Spare","rfid_code":"0042"}' });
  assert.deepEqual(pickerMemory('kiosk', 3, s).read(), { reason: 'Spare' });
  assert.deepEqual(pickerMemory('kiosk', 3, memoryStorage({ 'tds-op-pick.kiosk.station.3': '{' })).read(), {});
});

test('a picker write never stores anything but the two names', () => {
  const s = memoryStorage();
  pickerMemory('print', 3, s).write({ operator: 'A', reason: '', rfid_code: '0001' });
  assert.equal(s.map.get('tds-op-pick.print.station.3'), '{"operator":"A","reason":""}');
});

// ── checking a remembered site ──────────────────────────────────────────

const projects = [{ id: 1, name: 'Nscale', require_rfid: false }, { id: 2, name: 'Plano', require_rfid: true }];
const halls = [{ id: 10, project_id: 1, name: '8k&16k' }, { id: 11, project_id: 1, name: '4k' }, { id: 20, project_id: 2, name: 'Main' }];
const disc = (id, hall, name, extra = {}) => ({
  id, data_hall_id: hall, data_hall_name: halls.find(h => h.id === hall)?.name ?? '', name,
  template_id: 5, template_name: 'R200X150', printer_id: 1, printer_ids: [1], printer_name: 'Printer Test 150',
  color: '', label_count: 120, bundle_mode: false, trunk_discipline_id: null, ...extra,
});
const disciplines = [
  disc(100, 10, '16K-EW-LS', { trunk_discipline_id: 101 }),
  disc(101, 10, '16K-EW-LS-Trunk'),
  disc(102, 11, '4K-NS', { template_id: null, template_name: null, printer_id: null, printer_ids: [], printer_name: null }),
  disc(200, 20, 'MDF', { printer_id: 2, printer_ids: [2, 3], printer_name: 'WS1' }),
];
const catalogue = { projects, halls, disciplines };

test('nothing saved reads as no site', () => {
  assert.equal(checkSite(null, catalogue).state, 'none');
});

test('a saved discipline that still exists in its project is the site, with its names', () => {
  const c = checkSite({ projectId: 1, disciplineId: 100 }, catalogue);
  assert.equal(c.state, 'chosen');
  assert.deepEqual([c.projectName, c.hallName, c.disciplineName], ['Nscale', '8k&16k', '16K-EW-LS']);
  assert.equal(c.discipline.id, 100);
});

test('a saved site that is gone, moved or outside this station reads as gone', () => {
  assert.equal(checkSite({ projectId: 1, disciplineId: 999 }, catalogue).state, 'gone');
  assert.equal(checkSite({ projectId: 9, disciplineId: null }, catalogue).state, 'gone');
  // The discipline exists but belongs to the other project.
  assert.equal(checkSite({ projectId: 1, disciplineId: 200 }, catalogue).state, 'gone');
  // The station no longer has project 2: the server lists only project 1.
  assert.equal(checkSite({ projectId: 2, disciplineId: 200 }, { ...catalogue, projects: [projects[0]] }).state, 'gone');
});

test('without halls the project of a discipline is not checked (the caller loaded that project only)', () => {
  assert.equal(checkSite({ projectId: 1, disciplineId: 100 }, { projects, disciplines }).state, 'chosen');
});

test('a wider scope is kept as wide: a whole project or everything', () => {
  const project = checkSite({ projectId: 1, disciplineId: null }, catalogue);
  assert.deepEqual([project.state, project.projectName], ['wide', 'Nscale']);
  assert.equal(checkSite({ projectId: null, disciplineId: null }, catalogue).state, 'wide');
});

test('the bar chip is described from the check', () => {
  assert.deepEqual(barSite(checkSite({ projectId: 1, disciplineId: 100 }, catalogue)),
    { state: 'chosen', project: 'Nscale', hall: '8k&16k', discipline: '16K-EW-LS' });
  assert.deepEqual(barSite(checkSite({ projectId: 1, disciplineId: null }, catalogue)), { state: 'wide', label: 'All of Nscale' });
  assert.deepEqual(barSite(checkSite({ projectId: null, disciplineId: null }, catalogue)), { state: 'wide', label: 'All projects' });
  assert.deepEqual(barSite(checkSite(null, catalogue)), { state: 'none' });
  assert.deepEqual(barSite(checkSite({ projectId: 1, disciplineId: 999 }, catalogue)), { state: 'gone' });
});

// ── the site the print session searches in ──────────────────────────────

const station = { id: 3, username: 'plano1', display_name: 'Plano1', enabled: true, default_printer_id: null,
  allowed_printers: [{ id: 1, name: 'Printer Test 150' }, { id: 2, name: 'WS1' }, { id: 3, name: 'WS2' }] };

test('a discipline site searches that discipline and counts its linked trunk discipline as the same site', () => {
  const s = sessionSite(checkSite({ projectId: 1, disciplineId: 100 }, catalogue), { disciplines, station });
  assert.deepEqual(s, {
    scope: 'discipline', projectId: 1, disciplineId: 100, name: '16K-EW-LS', canPrint: true,
    batchSite: { project: 'Nscale', places: [{ hall: '8k&16k', discipline: '16K-EW-LS' }, { hall: '8k&16k', discipline: '16K-EW-LS-Trunk' }] },
  });
});

test('a discipline without a template, or with no printer for this station, cannot print', () => {
  assert.equal(sessionSite(checkSite({ projectId: 1, disciplineId: 102 }, catalogue), { disciplines, station }).canPrint, false);
  const noPrinter = { ...station, allowed_printers: [{ id: 9, name: 'Elsewhere' }] };
  assert.equal(sessionSite(checkSite({ projectId: 1, disciplineId: 100 }, catalogue), { disciplines, station: noPrinter }).canPrint, false);
  // Two eligible printers and no default: printing asks which one, so it can print.
  assert.equal(sessionSite(checkSite({ projectId: 2, disciplineId: 200 }, catalogue), { disciplines, station }).canPrint, true);
  // Without station sign-in the discipline's own printer is used.
  assert.equal(sessionSite(checkSite({ projectId: 1, disciplineId: 100 }, catalogue), { disciplines, station: null }).canPrint, true);
});

test('wider scopes search the project or everything; no site or a gone site gives no session site', () => {
  assert.deepEqual(sessionSite(checkSite({ projectId: 1, disciplineId: null }, catalogue), { disciplines, station }),
    { scope: 'project', projectId: 1, disciplineId: null, name: 'Nscale', canPrint: true, batchSite: { project: 'Nscale' } });
  assert.deepEqual(sessionSite(checkSite({ projectId: null, disciplineId: null }, catalogue), { disciplines, station }),
    { scope: 'all', projectId: null, disciplineId: null, name: '', canPrint: true, batchSite: null });
  assert.equal(sessionSite(checkSite(null, catalogue), { disciplines, station }), null);
  assert.equal(sessionSite(checkSite({ projectId: 1, disciplineId: 999 }, catalogue), { disciplines, station }), null);
});

// ── rows of the site switcher ───────────────────────────────────────────

const sites = (rows) => rows.filter(r => r.kind === 'site').map(r => r.title);

test('the switcher lists each project, its disciplines as Hall / Discipline, "All of" it, then everything', () => {
  const rows = siteRows({ ...catalogue, station });
  assert.deepEqual(rows.map(r => (r.kind === 'project' ? `# ${r.name}` : r.title)), [
    '# Nscale', '8k&16k / 16K-EW-LS', '4k / 4K-NS', 'All of Nscale',
    '# Plano', 'Main / MDF', 'All of Plano',
    'Everything this station can see',
  ]);
});

test('a linked trunk discipline stays hidden (its legs reach it), unless it is the current site', () => {
  assert.ok(!sites(siteRows({ ...catalogue, station })).includes('8k&16k / 16K-EW-LS-Trunk'));
  const rows = siteRows({ ...catalogue, station, current: { projectId: 1, disciplineId: 101 } });
  assert.ok(sites(rows).includes('8k&16k / 16K-EW-LS-Trunk'));
});

test('each discipline row says how it prints: printer, a choice at print, no printer or no template', () => {
  const rows = siteRows({ ...catalogue, station }).filter(r => r.kind === 'site' && r.choice.disciplineId != null);
  const by = Object.fromEntries(rows.map(r => [r.discipline, r]));
  assert.deepEqual([by['16K-EW-LS'].status, by['16K-EW-LS'].printer], ['ok', { id: 1, name: 'Printer Test 150' }]);
  assert.equal(by['16K-EW-LS'].count, 120);
  assert.deepEqual([by['4K-NS'].status, by['4K-NS'].printer], ['noTemplate', null]);
  assert.deepEqual([by['MDF'].status, by['MDF'].printer], ['choose', null]);
  const onlyWs9 = { ...station, allowed_printers: [{ id: 9, name: 'Elsewhere' }] };
  assert.equal(siteRows({ ...catalogue, station: onlyWs9 }).find(r => r.discipline === '16K-EW-LS').status, 'noPrinter');
});

test('every site row carries the choice it saves, and the current one is marked', () => {
  const rows = siteRows({ ...catalogue, station, current: { projectId: 1, disciplineId: null } });
  const choices = rows.filter(r => r.kind === 'site').map(r => [r.title, r.choice, r.current]);
  assert.deepEqual(choices.find(c => c[0] === 'All of Nscale'), ['All of Nscale', { projectId: 1, disciplineId: null }, true]);
  assert.deepEqual(choices.find(c => c[0] === '8k&16k / 16K-EW-LS'), ['8k&16k / 16K-EW-LS', { projectId: 1, disciplineId: 100 }, false]);
  assert.deepEqual(choices.at(-1), ['Everything this station can see', { projectId: null, disciplineId: null }, false]);
  assert.equal(new Set(rows.map(r => r.key)).size, rows.length, 'keys are unique');
});

test('the filter matches project, hall and discipline words, in any order, ignoring case', () => {
  assert.deepEqual(sites(siteRows({ ...catalogue, station, filter: 'ew ls' })), ['8k&16k / 16K-EW-LS']);
  assert.deepEqual(sites(siteRows({ ...catalogue, station, filter: '16K-EW 8k' })), ['8k&16k / 16K-EW-LS']);
  // A project name keeps that whole project in the list.
  assert.deepEqual(sites(siteRows({ ...catalogue, station, filter: 'plano' })), ['Main / MDF', 'All of Plano']);
  assert.deepEqual(sites(siteRows({ ...catalogue, station, filter: 'everything' })), ['Everything this station can see']);
  assert.deepEqual(siteRows({ ...catalogue, station, filter: 'zzz' }), []);
  // A project header is only listed with a row under it.
  assert.deepEqual(siteRows({ ...catalogue, station, filter: 'mdf' }).map(r => r.kind), ['project', 'site']);
});

test('disciplines whose hall is not in the list are left out rather than put under a wrong project', () => {
  const rows = siteRows({ projects, halls: halls.filter(h => h.id !== 11), disciplines, station });
  assert.ok(!sites(rows).includes('4k / 4K-NS'));
});
