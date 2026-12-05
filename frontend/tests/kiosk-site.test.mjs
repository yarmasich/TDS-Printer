/**
 * The kiosk's own decisions (data/kioskSite.ts): whether the saved site
 * (`tds-kiosk-context`) still stands, what KioskPanel shows for it, the rows
 * of the setup lists, the question before changing site with labels in the
 * batch, and the site as the sign-in page's line reads it.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  checkSite, kioskView, setupProjects, setupDisciplines, canStart, changeSiteQuestion, siteLine, barSiteFor,
} from '../src/data/kioskSite.ts';

const projects = [{ id: 1, name: 'Nscale' }, { id: 2, name: 'XAI' }];
const halls = [{ id: 1, project_id: 1, name: '8k&16k' }, { id: 2, project_id: 2, name: 'DH26' }, { id: 3, project_id: 1, name: 'Annex' }];
const d = (over) => ({
  id: 0, name: '', data_hall_id: 1, data_hall_name: '8k&16k', template_id: 1, template_name: 'R150', printer_id: 7,
  printer_ids: [7], printer_name: 'Printer Test 150', color: '', label_count: 0, bundle_mode: false, trunk_discipline_id: null, ...over,
});
const disciplines = [
  d({ id: 7, name: '16K-EW-LS', label_count: 36864, trunk_discipline_id: 6 }),
  d({ id: 6, name: '16K-EW-LS-Trunk', template_id: 3, printer_id: 2, printer_ids: [2], printer_name: 'WS1', label_count: 1025 }),
  d({ id: 1, name: '8K-IBLFSP', label_count: 9574 }),
  d({ id: 9, name: 'No-template', template_id: null, label_count: 3 }),
  d({ id: 10, name: 'Annex-A', data_hall_id: 3, data_hall_name: 'Annex', printer_id: 2, printer_ids: [2], printer_name: 'WS1', label_count: 1 }),
  d({ id: 3, name: 'AS-T1', data_hall_id: 2, data_hall_name: 'DH26', printer_id: 1, printer_ids: [1, 5, 6], printer_name: 'XAI', label_count: 9409 }),
  d({ id: 4, name: 'GPU-MS', data_hall_id: 2, data_hall_name: 'DH26', label_count: 0 }),
];
const station = { id: 14, username: 'k', display_name: 'Plano kiosk', enabled: true, default_printer_id: null,
  allowed_printers: [{ id: 7, name: 'Printer Test 150' }, { id: 5, name: 'Printer XAI Labeling 2' }, { id: 2, name: 'WS1' }, { id: 1, name: 'XAI' }] };

// ── the saved site ──────────────────────────────────────────────────────

test('a saved site that is still there is ok; nothing saved is none', () => {
  assert.equal(checkSite({ projectId: 1, disciplineId: 7 }, projects, disciplines, halls), 'ok');
  assert.equal(checkSite(null, projects, disciplines, halls), 'none');
  assert.equal(checkSite({ projectId: null, disciplineId: null }, projects, disciplines, halls), 'none');
  assert.equal(checkSite({ projectId: 1, disciplineId: null }, projects, disciplines, halls), 'none');
});

test('before the lists have answered the site is unknown, never gone', () => {
  assert.equal(checkSite({ projectId: 1, disciplineId: 7 }, null, null, null), 'unknown');
  assert.equal(checkSite({ projectId: 1, disciplineId: 7 }, projects, null, halls), 'unknown');
  assert.equal(checkSite({ projectId: 1, disciplineId: 7 }, null, disciplines, halls), 'unknown');
});

test('a removed project or discipline, one that moved, or a project the station no longer has is gone', () => {
  // The server leaves out a project the station may not use: it is simply not in the list.
  assert.equal(checkSite({ projectId: 1, disciplineId: 7 }, [{ id: 2, name: 'XAI' }], disciplines, halls), 'gone');
  assert.equal(checkSite({ projectId: 1, disciplineId: 99 }, projects, disciplines, halls), 'gone');
  // AS-T1 is in XAI's hall, not Nscale's.
  assert.equal(checkSite({ projectId: 1, disciplineId: 3 }, projects, disciplines, halls), 'gone');
  assert.equal(checkSite({ projectId: 3, disciplineId: 7 }, projects, disciplines, halls), 'gone');
});

test('what the kiosk shows: setup on a first run, the notice for a gone site, otherwise the running kiosk', () => {
  assert.equal(kioskView({ state: 'none' }), 'setup');
  assert.equal(kioskView({ state: 'gone' }), 'gone');
  assert.equal(kioskView({ state: 'ok' }), 'running');
  // Loading or a failed load with a saved site: the page says so itself (and keeps the batch on screen).
  assert.equal(kioskView({ state: 'unknown' }), 'running');
  assert.equal(kioskView({ state: 'unknown', error: 'Could not load projects: Failed to fetch' }), 'running');
});

test('a first run with no answer from the server is the connection screen, never the setup form with a raw error', () => {
  assert.equal(kioskView({ state: 'none', error: 'Could not load projects: Failed to fetch' }), 'offline');
  assert.equal(kioskView({ state: 'none', error: 'Could not load projects: Request failed (502)' }), 'offline');
  // The server answered with a refusal: the setup says so, with Try again.
  assert.equal(kioskView({ state: 'none', error: 'Could not load projects: Forbidden' }), 'setup');
});

test('the bar reads the site, or "Site unavailable" once it is gone, and nothing while unknown', () => {
  assert.deepEqual(barSiteFor({ projectId: 1, disciplineId: 7 }, projects, disciplines, halls),
    { state: 'chosen', project: 'Nscale', hall: '8k&16k', discipline: '16K-EW-LS' });
  assert.deepEqual(barSiteFor({ projectId: 1, disciplineId: 99 }, projects, disciplines, halls), { state: 'gone' });
  assert.equal(barSiteFor({ projectId: 1, disciplineId: 7 }, null, null, null), undefined);
  assert.equal(barSiteFor(null, projects, disciplines, halls), undefined);
});

test('the site as the sign-in line reads it: project and discipline', () => {
  assert.equal(siteLine({ projectId: 1, disciplineId: 7 }, projects, disciplines, halls), 'Nscale · 16K-EW-LS');
  assert.equal(siteLine({ projectId: 1, disciplineId: 99 }, projects, disciplines, halls), '');
  assert.equal(siteLine(null, projects, disciplines, halls), '');
});

// ── setup lists ─────────────────────────────────────────────────────────

test('projects are listed as rows with how many sites each has for the kiosk', () => {
  assert.deepEqual(setupProjects(projects, halls, disciplines), [
    // The linked trunk discipline (16K-EW-LS-Trunk) is reached through its legs: not a site of its own.
    { id: 1, name: 'Nscale', note: '4 sites' },
    { id: 2, name: 'XAI', note: '2 sites' },
  ]);
  assert.deepEqual(setupProjects([{ id: 5, name: 'Empty' }], halls, disciplines), [{ id: 5, name: 'Empty', note: 'No sites yet' }]);
  assert.deepEqual(setupProjects([{ id: 6, name: 'One' }], [{ id: 8, project_id: 6, name: 'H' }], [d({ id: 50, name: 'X', data_hall_id: 8 })]),
    [{ id: 6, name: 'One', note: '1 site' }]);
});

test('disciplines are grouped by hall, each with its label count and where it prints', () => {
  const groups = setupDisciplines({
    projectId: 1, halls, disciplines, station,
    pings: { 7: { printer_id: 7, ok: true, ms: 4, error: '', device_status: { state: 'ready' } } },
  });
  assert.deepEqual(groups.map((g) => [g.hall, g.rows.map((r) => r.name)]), [
    ['8k&16k', ['16K-EW-LS', '8K-IBLFSP', 'No-template']],
    ['Annex', ['Annex-A']],
  ]);
  const ls = groups[0].rows[0];
  assert.equal(ls.countText, '36,864 labels');
  assert.equal(ls.status, 'ok');
  assert.deepEqual(ls.printer, { id: 7, name: 'Printer Test 150' });
  assert.equal(ls.stateText, 'Printer Test 150 · Ready');
  assert.equal(ls.tone, 'ok');
  assert.equal(ls.disabled, false);
  const annex = groups[1].rows[0];
  assert.equal(annex.countText, '1 label');
  // Not read yet: the word says so, the LED is idle.
  assert.equal(annex.stateText, 'WS1 · Not checked');
  assert.equal(annex.tone, 'idle');
});

test('a discipline that cannot print here says why and cannot be chosen', () => {
  const rows = setupDisciplines({ projectId: 1, halls, disciplines, station, pings: {} }).flatMap((g) => g.rows);
  const none = rows.find((r) => r.id === 9);
  assert.equal(none.status, 'noTemplate');
  assert.equal(none.stateText, 'No template');
  assert.equal(none.tone, 'bad');
  assert.equal(none.disabled, true);

  const narrow = { ...station, allowed_printers: [{ id: 2, name: 'WS1' }] };
  const blocked = setupDisciplines({ projectId: 1, halls, disciplines, station: narrow, pings: {} }).flatMap((g) => g.rows).find((r) => r.id === 7);
  assert.equal(blocked.status, 'noPrinter');
  assert.equal(blocked.stateText, 'No printer for this station');
  assert.equal(blocked.disabled, true);
});

test('several eligible printers and no default: the printer is chosen at print, and the site can be used', () => {
  const rows = setupDisciplines({ projectId: 2, halls, disciplines, station, pings: {} }).flatMap((g) => g.rows);
  const many = rows.find((r) => r.id === 3);
  assert.equal(many.status, 'choose');
  assert.equal(many.stateText, 'Printer chosen at print');
  assert.equal(many.tone, 'warn');
  assert.equal(many.disabled, false);
});

test('the saved discipline stays listed and marked even when it is a linked trunk', () => {
  const rows = setupDisciplines({ projectId: 1, halls, disciplines, station, pings: {}, current: { projectId: 1, disciplineId: 6 } }).flatMap((g) => g.rows);
  assert.ok(rows.some((r) => r.id === 6 && r.current));
  assert.equal(rows.filter((r) => r.current).length, 1);
  // Another project's site is not marked here.
  const other = setupDisciplines({ projectId: 2, halls, disciplines, station, pings: {}, current: { projectId: 1, disciplineId: 7 } }).flatMap((g) => g.rows);
  assert.ok(other.every((r) => !r.current));
});

test('no project chosen: no disciplines', () => {
  assert.deepEqual(setupDisciplines({ projectId: null, halls, disciplines, station, pings: {} }), []);
});

test('Start kiosk needs a project and a discipline of that project that can print', () => {
  const groups = setupDisciplines({ projectId: 1, halls, disciplines, station, pings: {} });
  assert.equal(canStart(1, 7, groups), true);
  assert.equal(canStart(1, null, groups), false);
  assert.equal(canStart(null, 7, groups), false);
  assert.equal(canStart(1, 9, groups), false, 'no template');
  assert.equal(canStart(1, 3, groups), false, 'not in this project');
});

// ── changing site ───────────────────────────────────────────────────────

test('changing site with labels in the batch asks first, in the spec words; an empty batch does not ask', () => {
  assert.deepEqual(changeSiteQuestion(3, '16K-EW-LS'), {
    header: 'Labels are waiting',
    message: '3 labels for 16K-EW-LS are in the batch. Print or clear them before changing site.',
    acceptLabel: 'Clear 3 and change site',
    rejectLabel: 'Stay',
  });
  assert.equal(changeSiteQuestion(1, '16K-EW-LS').message, '1 label for 16K-EW-LS is in the batch. Print or clear them before changing site.');
  assert.equal(changeSiteQuestion(1, '16K-EW-LS').acceptLabel, 'Clear 1 and change site');
  assert.equal(changeSiteQuestion(2, '').message, '2 labels are in the batch. Print or clear them before changing site.');
  assert.equal(changeSiteQuestion(0, '16K-EW-LS'), null);
});
