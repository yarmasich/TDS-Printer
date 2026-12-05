import test from 'node:test';
import assert from 'node:assert/strict';
import {
  emptyStationForm, filterStations, filtersFromParams, generatePassword, keepDefaultPrinter,
  printerLed, projectOptions, saveOutcome, signOutWarning, stationBody, stationCounts, stationForm,
  stationFormChanged, stationFormProblems, toggleOutcome, deleteQuestion, deleteOutcome, deleteFailure, deleteBlocked,
} from '../src/data/stationAdmin.ts';

const station = (over = {}) => ({
  id: 1, username: 'plano1', display_name: 'Plano desk 1', enabled: true,
  allowed_printers: [{ id: 2, name: 'WS1' }, { id: 7, name: 'Printer Test 150' }],
  default_printer_id: null, projects: [], ...over,
});
const stations = [
  station(),
  station({ id: 2, username: 'xai-kiosk', display_name: 'Kiosk XAI', allowed_printers: [{ id: 1, name: 'XAI' }], projects: [{ id: 2, name: 'XAI' }] }),
  station({ id: 3, username: 'old', display_name: 'Old tablet', enabled: false, allowed_printers: [{ id: 2, name: 'WS1' }] }),
];
const ids = rows => rows.map(row => row.id);

// ── finding a station ───────────────────────────────────────────────────────

test('the search reads the name, the username, the printers and the projects', () => {
  assert.deepEqual(ids(filterStations(stations, '', 'all')), [1, 2, 3]);
  assert.deepEqual(ids(filterStations(stations, 'plano', 'all')), [1]);
  assert.deepEqual(ids(filterStations(stations, 'XAI-KIOSK', 'all')), [2]);
  assert.deepEqual(ids(filterStations(stations, 'ws1', 'all')), [1, 3], 'by an allowed printer');
  assert.deepEqual(ids(filterStations(stations, 'xai', 'all')), [2], 'by project or printer name');
  assert.deepEqual(ids(filterStations(stations, '  ws1   old ', 'all')), [3], 'every word has to match');
  assert.deepEqual(ids(filterStations(stations, 'nothing like it', 'all')), []);
});

test('the status filter narrows the search, and the counts ignore both', () => {
  assert.deepEqual(ids(filterStations(stations, '', 'disabled')), [3]);
  assert.deepEqual(ids(filterStations(stations, '', 'limited')), [2]);
  assert.deepEqual(ids(filterStations(stations, 'ws1', 'disabled')), [3]);
  assert.deepEqual(ids(filterStations(stations, 'plano', 'disabled')), []);
  assert.deepEqual(stationCounts(stations), { all: 3, attention: 0, disabled: 1, limited: 1 });
  assert.deepEqual(stationCounts([]), { all: 0, attention: 0, disabled: 0, limited: 0 });
});

test('"needs attention" is whatever the page says it is, by station id', () => {
  const flagged = new Set([1, 3, 99]);
  assert.deepEqual(ids(filterStations(stations, '', 'attention', flagged)), [1, 3]);
  assert.deepEqual(ids(filterStations(stations, 'old', 'attention', flagged)), [3]);
  assert.deepEqual(ids(filterStations(stations, '', 'attention')), [], 'nothing is flagged until the page knows');
  assert.equal(stationCounts(stations, flagged).attention, 2, 'only stations in the list are counted');
  assert.deepEqual(ids(filterStations(stations, '', 'all', flagged)), [1, 2, 3], 'the other filters ignore it');
});

test('a station whose project list is missing counts as open to every project', () => {
  const legacy = station({ projects: undefined });
  assert.deepEqual(filterStations([legacy], '', 'limited'), []);
  assert.equal(stationCounts([legacy]).limited, 0);
});

test('a link into the page becomes a visible filter', () => {
  const printers = [{ id: 2, name: 'WS1' }, { id: 7, name: 'Printer Test 150' }];
  const projects = [{ id: 2, name: 'XAI' }];
  assert.deepEqual(filtersFromParams({ printer: '7' }, printers, projects), { query: 'Printer Test 150' });
  assert.deepEqual(filtersFromParams({ project: '2' }, printers, projects), { query: 'XAI' });
  assert.deepEqual(filtersFromParams({ status: 'disabled' }, printers, projects), { status: 'disabled' });
  assert.deepEqual(filtersFromParams({ q: ' desk ', status: 'limited' }, printers, projects), { query: 'desk', status: 'limited' });
  assert.deepEqual(filtersFromParams({ status: 'attention' }, printers, projects), { status: 'attention' });
  assert.deepEqual(filtersFromParams({ printer: '99', status: 'everything' }, printers, projects), {}, 'unknown values are ignored');
  assert.deepEqual(filtersFromParams(undefined, printers, projects), {});
});

// ── the form and the request it sends ───────────────────────────────────────

test('a new station starts enabled, open to every project and with no printers', () => {
  assert.deepEqual(emptyStationForm(), {
    username: '', display_name: '', password: '', printer_ids: [], project_ids: [], default_printer_id: null, enabled: true });
});

test('editing starts from the station, never from its password', () => {
  assert.deepEqual(stationForm(station({ default_printer_id: 7, projects: [{ id: 2, name: 'XAI' }], enabled: false })), {
    username: 'plano1', display_name: 'Plano desk 1', password: '', printer_ids: [2, 7], project_ids: [2],
    default_printer_id: 7, enabled: false });
  assert.deepEqual(stationForm(station({ projects: undefined })).project_ids, []);
});

test('the request carries exactly the fields the API accepts', () => {
  const form = { ...stationForm(station({ default_printer_id: 7 })), username: '  plano1 ', display_name: ' Plano desk 1  ', password: 'secret-123' };
  const body = stationBody(form);
  assert.deepEqual(body, {
    username: 'plano1', display_name: 'Plano desk 1', printer_ids: [2, 7], project_ids: [],
    default_printer_id: 7, enabled: true, password: 'secret-123' });
  // StationCreate and StationPatch are `extra='forbid'`: one unknown key is a 422.
  assert.deepEqual(Object.keys(body).sort(), ['default_printer_id', 'display_name', 'enabled', 'password', 'printer_ids', 'project_ids', 'username']);
});

test('a blank password is left out, so an edit keeps the current one', () => {
  const body = stationBody(stationForm(station()));
  assert.equal('password' in body, false);
});

test('a default printer that is no longer allowed is sent as none', () => {
  const form = { ...stationForm(station({ default_printer_id: 7 })), printer_ids: [2] };
  assert.equal(stationBody(form).default_printer_id, null);
  assert.equal(stationBody({ ...form, default_printer_id: null }).default_printer_id, null);
  assert.equal(keepDefaultPrinter(7, [2]), null);
  assert.equal(keepDefaultPrinter(7, [2, 7]), 7);
  assert.equal(keepDefaultPrinter(null, [2, 7]), null);
});

test('each missing field gets its own message, next to the field', () => {
  const complete = { ...emptyStationForm(), username: 'desk', display_name: 'Desk', password: 'longenough', printer_ids: [2] };
  assert.deepEqual(stationFormProblems(complete, false), {});
  assert.deepEqual(stationFormProblems({ ...complete, password: '' }, true), {}, 'an edit may keep the current password');
  assert.deepEqual(stationFormProblems(emptyStationForm(), false), {
    display_name: 'Enter a name for the station.',
    username: 'Enter a username.',
    password: 'Enter a password of at least 8 characters.',
    printers: 'Select at least one printer.',
  });
  // `required` lets spaces through; the server would answer 422.
  assert.deepEqual(stationFormProblems({ ...complete, username: '   ', display_name: ' ' }, true), {
    display_name: 'Enter a name for the station.', username: 'Enter a username.' });
  assert.deepEqual(stationFormProblems({ ...complete, password: 'short' }, false), { password: 'Use at least 8 characters.' });
  assert.deepEqual(stationFormProblems({ ...complete, password: 'short' }, true), { password: 'Use at least 8 characters.' });
});

test('the form counts as changed only when a field differs from where it started', () => {
  const start = stationForm(station());
  assert.equal(stationFormChanged(start, stationForm(station())), false);
  assert.equal(stationFormChanged(start, { ...start, password: 'x' }), true);
  assert.equal(stationFormChanged(start, { ...start, printer_ids: [2] }), true);
  assert.equal(stationFormChanged(start, { ...start, enabled: false }), true);
});

// ── what saving does to the workstation ─────────────────────────────────────

test('the form warns before a save that signs the station out', () => {
  const before = station();
  const form = stationForm(before);
  assert.equal(signOutWarning(before, form), '');
  assert.match(signOutWarning(before, { ...form, password: 'new-password' }), /signs .* out/i);
  assert.match(signOutWarning(before, { ...form, password: 'new-password' }), /new password/i);
  assert.match(signOutWarning(before, { ...form, enabled: false }), /signs .* out/i);
  assert.match(signOutWarning(before, { ...form, enabled: false }), /cannot sign in/i);
  assert.equal(signOutWarning(null, { ...form, password: 'new-password' }), '', 'a new station has no session to lose');
  assert.equal(signOutWarning(station({ enabled: false }), { ...form, enabled: false }), '', 'already disabled: nobody is signed in');
});

test('the result names what happened: created', () => {
  const saved = station({ username: 'desk2', display_name: 'Desk 2' });
  const created = saveOutcome({ before: null, saved, passwordChanged: true, first: false });
  assert.equal(created.summary, 'Station created');
  assert.match(created.detail, /desk2/);
  const first = saveOutcome({ before: null, saved, passwordChanged: true, first: true });
  assert.equal(first.summary, 'Station created');
  assert.match(first.detail, /Print and Kiosk now ask/);
  assert.match(first.detail, /desk2/);
  const off = saveOutcome({ before: null, saved: { ...saved, enabled: false }, passwordChanged: true, first: false });
  assert.match(off.detail, /disabled/);
});

test('the result names what happened: saved, disabled, enabled, password changed', () => {
  const before = station();
  assert.deepEqual(saveOutcome({ before, saved: station(), passwordChanged: false, first: false }), {
    summary: 'Station saved', detail: 'Printer and project changes apply to Plano desk 1 on its next request.' });
  assert.deepEqual(saveOutcome({ before, saved: station({ enabled: false }), passwordChanged: false, first: false }), {
    summary: 'Station disabled', detail: 'Plano desk 1 was signed out and cannot sign in until it is enabled again.' });
  assert.deepEqual(saveOutcome({ before, saved: station(), passwordChanged: true, first: false }), {
    summary: 'Password changed', detail: 'Plano desk 1 was signed out. Sign in again on the workstation with the new password.' });
  assert.deepEqual(saveOutcome({ before: station({ enabled: false }), saved: station(), passwordChanged: false, first: false }), {
    summary: 'Station enabled', detail: 'Plano desk 1 can sign in again with its username and password.' });
  assert.deepEqual(saveOutcome({ before: station({ enabled: false }), saved: station(), passwordChanged: true, first: false }), {
    summary: 'Station enabled', detail: 'Plano desk 1 can sign in again with its username and the new password.' });
  // Disabling wins over a password typed in the same save: nobody can sign in with it yet.
  assert.equal(saveOutcome({ before, saved: station({ enabled: false }), passwordChanged: true, first: false }).summary, 'Station disabled');
});

test('the quick switch reports the same outcomes as the form', () => {
  assert.deepEqual(toggleOutcome(station({ enabled: false })), saveOutcome({ before: station(), saved: station({ enabled: false }), passwordChanged: false, first: false }));
  assert.deepEqual(toggleOutcome(station()), saveOutcome({ before: station({ enabled: false }), saved: station(), passwordChanged: false, first: false }));
});

// ── deleting a station ──────────────────────────────────────────────────────

test('the delete question names the station and says what happens to its tablets, history and batches', () => {
  assert.deepEqual(deleteQuestion(station()), {
    header: 'Delete station “Plano desk 1”?',
    message:
      'Tablets signed in as plano1 are signed out at their next action and cannot sign in again.\n\n' +
      'Its print history stays in History under the name Plano desk 1. Any labels waiting in its batches are removed.',
    acceptLabel: 'Delete station',
  });
  // A disabled station is asked about the same way: any station can be deleted.
  assert.equal(deleteQuestion(station({ enabled: false })).acceptLabel, 'Delete station');
});

test('the last station cannot be deleted: its menu item says why', () => {
  const one = station({ id: 1 });
  const two = station({ id: 2, username: 'plano2', display_name: 'Plano desk 2' });
  assert.equal(deleteBlocked([one], one),
    "Can't delete the last station: Print and Kiosk would open without sign-in. Add another station first.");
  assert.equal(deleteBlocked([one, two], one), null);
  assert.equal(deleteBlocked([one, two], two), null);
  // Counted over every station, not only the ones a filter leaves on screen: the page passes them all.
  assert.match(deleteQuestion(one).message, /^Tablets signed in as /);
  assert.doesNotMatch(deleteQuestion(one).message, /last station/);
});

test('the toast after a delete names the station', () => {
  assert.deepEqual(deleteOutcome(station()), {
    summary: 'Station “Plano desk 1” deleted', detail: 'Its print history stays under its name.' });
});

test('a refused delete says why, in the server\'s sentence', () => {
  const busy = Object.assign(new Error('Plano desk 1 is printing right now. Wait for its print job to finish, then delete the station.'), { status: 409 });
  assert.deepEqual(deleteFailure(station(), busy), {
    severity: 'error',
    summary: 'Station “Plano desk 1” was not deleted',
    detail: 'Plano desk 1 is printing right now. Wait for its print job to finish, then delete the station.',
  });
  const plain = Object.assign(new Error('Internal Server Error'), { status: 500 });
  assert.equal(deleteFailure(station(), plain).detail, 'Internal Server Error.', 'a bare reason becomes a sentence');
});

test('a station deleted elsewhere is reported as gone, not as a failure', () => {
  assert.deepEqual(deleteFailure(station(), Object.assign(new Error('Station not found'), { status: 404 })), {
    severity: 'warn',
    summary: 'Station “Plano desk 1” was already deleted',
    detail: 'It was deleted elsewhere, perhaps in another tab. The list is up to date.',
  });
});

test('no answer from the server leaves the outcome open, and the list settles it', () => {
  assert.deepEqual(deleteFailure(station(), new TypeError('Failed to fetch')), {
    severity: 'error',
    summary: 'No answer about station “Plano desk 1”',
    detail: 'The server did not answer. The list is read again: if the station is still in it, it was not deleted.',
  });
});

// ── small helpers ───────────────────────────────────────────────────────────

test('a generated password is typeable: three groups of four from an unambiguous alphabet', () => {
  let n = 0;
  const password = generatePassword(() => (n++ * 37) % 256);
  assert.match(password, /^[a-hjkmnp-z2-9]{4}-[a-hjkmnp-z2-9]{4}-[a-hjkmnp-z2-9]{4}$/);
  assert.ok(password.length >= 8, 'meets the server minimum');
  assert.doesNotMatch(password, /[ilo01]/);
});

test('a generated password follows its random source and skips biased bytes', () => {
  assert.equal(generatePassword(() => 0), 'aaaa-aaaa-aaaa');
  // 248-255 would favour the first letters of the alphabet; they are drawn again.
  const bytes = [255, 250, 248, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
  let i = 0;
  assert.equal(generatePassword(() => bytes[i++]), 'bcde-fghj-kmnp');
});

test('a printer chip shows the state the rest of the admin shows', () => {
  assert.deepEqual(printerLed(undefined), { tone: 'idle', label: 'Not checked', pulse: false });
  assert.deepEqual(printerLed(null), { tone: 'idle', label: 'Checking…', pulse: true });
  assert.deepEqual(printerLed({ printer_id: 1, ok: true, ms: 12, error: '' }), { tone: 'ok', label: 'Online', pulse: false });
  assert.deepEqual(printerLed({ printer_id: 1, ok: true, ms: 12, error: '', device_status: { state: 'ready' } }), { tone: 'ok', label: 'Ready', pulse: false });
  assert.deepEqual(printerLed({ printer_id: 1, ok: false, ms: null, error: 'timed out' }), { tone: 'bad', label: 'Offline', pulse: false });
  assert.deepEqual(printerLed({ printer_id: 1, ok: true, ms: 9, error: '', device_status: { state: 'cover_open' } }), { tone: 'bad', label: 'Cover open', pulse: false });
  assert.deepEqual(printerLed({ printer_id: 1, ok: true, ms: 9, error: '', device_status: { state: 'ready', warnings: ['ribbon_low'] } }),
    { tone: 'warn', label: 'Ready · ribbon low', pulse: false });
  assert.deepEqual(printerLed({ printer_id: 1, ok: true, ms: 9, error: '', device_status: { state: 'busy' } }), { tone: 'ok', label: 'Printing', pulse: true });
});

test('the project picker never loses a project the station already has', () => {
  const catalogue = [{ id: 1, name: 'Nscale', require_rfid: false }, { id: 2, name: 'XAI', require_rfid: false }];
  assert.deepEqual(projectOptions(catalogue, null), [{ id: 1, name: 'Nscale' }, { id: 2, name: 'XAI' }]);
  assert.deepEqual(projectOptions(catalogue, station({ projects: [{ id: 2, name: 'XAI' }, { id: 9, name: 'Archived' }] })),
    [{ id: 1, name: 'Nscale' }, { id: 2, name: 'XAI' }, { id: 9, name: 'Archived' }]);
  assert.deepEqual(projectOptions([], station({ projects: undefined })), []);
});
