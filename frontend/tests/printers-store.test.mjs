/**
 * The shared printers store (src/stores/printers.ts). Print and Kiosk use
 * `loadAll` and `pingOne`; the admin adds a check of every printer that reads
 * the device state too, and one status per printer that a later TCP-only
 * bulk check cannot flatten back to "online".
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {createPinia, setActivePinia} from 'pinia';
import {usePrinters} from '../src/stores/printers.ts';
import {DEVICE_READING_MAX_AGE_MS} from '../src/data/printerStatus.ts';

function setup({station = false} = {}) {
  setActivePinia(createPinia());
  const map = new Map();
  globalThis.sessionStorage = globalThis.localStorage = {
    getItem: k => map.get(k) ?? null, setItem: (k, v) => map.set(k, v), removeItem: k => map.delete(k),
  };
  sessionStorage.setItem('tds-admin-token', 'admin');
  if (station) sessionStorage.setItem('tds-station-token', 'station-a');
}
const json = (body, status = 200) => new Response(JSON.stringify(body), {status});
const deferred = () => { let resolve; return {promise: new Promise(r => { resolve = r; }), resolve}; };
const tick = () => new Promise(resolve => setTimeout(resolve, 0));

const printer = id => ({id, name: `P${id}`, ip: '10.0.0.' + id, port: 9100, notes: '', protocol: 'jscript', dpi: 300, model: 'DP4300H'});
const online = (id, state) => ({printer_id: id, ok: true, ms: 4, error: '', device_status: state ? {state} : null});
const offline = id => ({printer_id: id, ok: false, ms: null, error: 'timed out', device_status: null});
const idOf = url => Number(/\/api\/printers\/(\d+)\//.exec(url)[1]);

// ── what Print and Kiosk rely on ────────────────────────────────────────────

test('pingOne marks the printer as checking, stores the answer and returns it', async () => {
  setup();
  const gate = deferred();
  globalThis.fetch = async () => { await gate.promise; return json(online(1, 'ready')); };
  const store = usePrinters();
  const pending = store.pingOne(1);
  assert.equal(store.pingByPrinter[1], null);
  gate.resolve();
  const result = await pending;
  assert.equal(result.device_status.state, 'ready');
  assert.deepEqual(store.pingByPrinter[1], result);
});

test('pingOne keeps its token routing: the station token when a tablet holds one, the admin token on request', async () => {
  setup({station: true});
  const calls = [];
  globalThis.fetch = async (url, init) => { calls.push([url, init.headers.Authorization]); return json(online(1)); };
  const store = usePrinters();
  await store.pingOne(1);
  await store.pingOne(1, {auth: 'admin'});
  assert.deepEqual(calls, [['/api/printers/1/ping', 'Bearer station-a'], ['/api/printers/1/ping', 'Bearer admin']]);
});

test('a ping that fails still rejects, and the pill goes back to what it showed instead of spinning forever', async () => {
  setup();
  globalThis.fetch = async () => json({detail: 'boom'}, 500);
  const store = usePrinters();
  store.pingByPrinter = {1: online(1, 'ready')};
  await assert.rejects(store.pingOne(1), /boom/);
  assert.equal(store.pingByPrinter[1].device_status.state, 'ready', 'the last known state is back');
  await assert.rejects(store.pingOne(2), /boom/);
  assert.equal(2 in store.pingByPrinter, false, 'a printer never checked reads as not checked again');
});

test('pingOne can re-read quietly: the last state stays on screen until the answer arrives', async () => {
  setup();
  const gate = deferred();
  globalThis.fetch = async () => { await gate.promise; return json(offline(1)); };
  const store = usePrinters();
  store.pingByPrinter = {1: online(1, 'ready')};
  const pending = store.pingOne(1, {quiet: true});
  assert.equal(store.pingByPrinter[1].ok, true);
  gate.resolve();
  await pending;
  assert.equal(store.pingByPrinter[1].ok, false);
});

test('pingAll restores every pill when the bulk check fails', async () => {
  setup();
  globalThis.fetch = async () => json({detail: 'boom'}, 500);
  const store = usePrinters();
  store.printers = [printer(1), printer(2)];
  store.pingByPrinter = {1: offline(1)};
  await assert.rejects(store.pingAll(), /boom/);
  assert.equal(store.pingByPrinter[1].ok, false);
  assert.equal(2 in store.pingByPrinter, false);
});

// ── the admin's check of every printer ──────────────────────────────────────

test('checkAll asks each printer for its own state with the admin token, a few at a time', async () => {
  setup({station: true});
  const calls = [];
  let running = 0;
  let peak = 0;
  globalThis.fetch = async (url, init) => {
    calls.push([url, init.headers.Authorization]);
    running++;
    peak = Math.max(peak, running);
    await tick();
    running--;
    return json(online(idOf(url), 'ready'));
  };
  const store = usePrinters();
  store.printers = [1, 2, 3, 4, 5, 6, 7].map(printer);
  const outcome = await store.checkAll();
  assert.deepEqual(outcome, {total: 7, failed: 0, error: '', missing: []});
  assert.deepEqual(calls.map(c => c[0]).sort(), [1, 2, 3, 4, 5, 6, 7].map(id => `/api/printers/${id}/ping`));
  assert.ok(calls.every(c => c[1] === 'Bearer admin'), 'never the station token: an admin sees every printer');
  assert.ok(peak <= 4, `at most 4 at once, saw ${peak}`);
  assert.equal(store.pingByPrinter[7].device_status.state, 'ready');
  assert.ok(store.checkedAt > 0);
});

test('checkAll shows "checking" on a button press and keeps the last state on a quiet re-check', async () => {
  setup();
  const gate = deferred();
  globalThis.fetch = async url => { await gate.promise; return json(offline(idOf(url))); };
  const store = usePrinters();
  store.printers = [printer(1), printer(2)];
  store.pingByPrinter = {1: online(1, 'ready')};

  const quiet = store.checkAll({quiet: true});
  assert.equal(store.checking, true);
  assert.equal(store.pingByPrinter[1].ok, true, 'known state stays');
  assert.equal(store.pingByPrinter[2], null, 'a printer never checked reads as checking');
  // A second call while one is running shares it instead of asking twice.
  const second = store.checkAll();
  gate.resolve();
  await Promise.all([quiet, second]);
  assert.equal(store.checking, false);
  assert.equal(store.pingByPrinter[1].ok, false);

  const gate2 = deferred();
  globalThis.fetch = async url => { await gate2.promise; return json(online(idOf(url))); };
  const loud = store.checkAll();
  assert.equal(store.pingByPrinter[1], null);
  gate2.resolve();
  await loud;
  assert.equal(store.pingByPrinter[1].ok, true);
});

test('a button press marks every printer as checking at once, not only the few being asked', async () => {
  setup();
  const gate = deferred();
  let asked = 0;
  globalThis.fetch = async url => { asked++; await gate.promise; return idOf(url) === 6 ? json({detail: 'boom'}, 500) : json(online(idOf(url), 'ready')); };
  const store = usePrinters();
  store.printers = [1, 2, 3, 4, 5, 6, 7].map(printer);
  store.pingByPrinter = {5: online(5, 'cover_open'), 6: offline(6)};
  const loud = store.checkAll();
  await tick();
  assert.ok(asked <= 4, 'only a few are on the wire');
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7].map(id => store.pingByPrinter[id]), [null, null, null, null, null, null, null], 'but every row says it is being checked');
  gate.resolve();
  await loud;
  assert.equal(store.pingByPrinter[5].device_status.state, 'ready');
  assert.equal(store.pingByPrinter[6].ok, false, 'the one whose check failed is back on what it showed');
  assert.equal(store.pingByPrinter[6].error, 'timed out');

  // Quietly: known states stay, and a printer never checked reads as checking from the start.
  const gate2 = deferred();
  globalThis.fetch = async url => { await gate2.promise; return json(online(idOf(url), 'ready')); };
  store.printers = [...store.printers, printer(8)];
  const quiet = store.checkAll({quiet: true});
  await tick();
  assert.equal(store.pingByPrinter[8], null);
  assert.equal(store.pingByPrinter[5].device_status.state, 'ready');
  gate2.resolve();
  await quiet;
  assert.equal(store.pingByPrinter[8].ok, true);
});

test('checkAll never throws: a printer whose check fails keeps its last state, and the outcome says how many', async () => {
  setup();
  globalThis.fetch = async url => idOf(url) === 2 ? json({detail: 'Database is locked'}, 503) : json(online(idOf(url), 'ready'));
  const store = usePrinters();
  store.printers = [printer(1), printer(2), printer(3)];
  store.pingByPrinter = {2: offline(2)};
  const outcome = await store.checkAll();
  assert.deepEqual(outcome, {total: 3, failed: 1, error: 'Database is locked', missing: []});
  assert.equal(store.pingByPrinter[2].ok, false, 'not left on "checking"');
  assert.equal(store.pingByPrinter[1].ok, true);

  globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
  const none = await store.checkAll();
  assert.deepEqual([none.total, none.failed], [3, 3]);
  assert.match(none.error, /Failed to fetch/);
  assert.equal(store.pingByPrinter[1].ok, true);
});

test('checkAll names the printers the server no longer knows, so the caller can re-read the list', async () => {
  setup();
  globalThis.fetch = async url => idOf(url) === 2 ? json({detail: 'Printer not found'}, 404) : json(online(idOf(url), 'ready'));
  const store = usePrinters();
  store.printers = [printer(1), printer(2), printer(3)];
  const outcome = await store.checkAll({quiet: true});
  assert.deepEqual(outcome, {total: 3, failed: 1, error: 'Printer not found', missing: [2]});
  assert.equal(2 in store.pingByPrinter, false, 'never checked, not left on "checking"');
});

// ── one status per printer ──────────────────────────────────────────────────

test('statusByPrinter keeps the device state through a TCP-only bulk check', async () => {
  setup();
  globalThis.fetch = async url => json(online(idOf(url), 'cover_open'));
  const store = usePrinters();
  store.printers = [printer(1), printer(2)];
  await store.checkAll();
  assert.equal(store.statusByPrinter[1].device_status.state, 'cover_open');

  // The shell's minute tick: ping-all knows only that the printer answers.
  store.pingByPrinter[1] = online(1);
  store.pingByPrinter[2] = offline(2);
  assert.equal(store.pingByPrinter[1].device_status, null, 'the raw ping is what the server sent');
  assert.equal(store.statusByPrinter[1].device_status.state, 'cover_open', 'the list still shows the open cover');
  assert.equal(store.statusByPrinter[2].ok, false, 'an offline printer is offline');
  assert.equal(store.statusByPrinter[2].device_status, null);
});

test('a reading is dropped when the printer stops reporting, and when it is too old', async () => {
  setup();
  let state = 'no_media';
  globalThis.fetch = async url => json(online(idOf(url), state));
  const store = usePrinters();
  store.printers = [printer(1)];
  await store.pingOne(1, {auth: 'admin'});
  assert.equal(store.deviceByPrinter[1].status.state, 'no_media');

  store.deviceByPrinter[1].at -= DEVICE_READING_MAX_AGE_MS + 1_000;
  store.pingByPrinter[1] = online(1);
  assert.equal(store.statusByPrinter[1].device_status, null, 'three minutes on, nobody knows');

  state = null; // SNMP was switched off, or the model has none
  await store.pingOne(1, {auth: 'admin'});
  assert.equal(1 in store.deviceByPrinter, false);
});

test('recordStatus puts a status check from the settings dialog where the list reads it', () => {
  setup();
  const store = usePrinters();
  store.pingByPrinter = {7: {printer_id: 7, ok: true, ms: 11, error: '', device_status: null}};
  store.recordStatus({
    printer_id: 7, online: true, connection_state: 'reachable',
    device_status: {state: 'cover_open', media_width_mm: 103, media_type: 'continuous', checked_at: '2026-12-05T08:22:47+00:00', warnings: [], counter: 3},
    snmp_enabled: true, snmp_port: 161, snmp_version: '2c', snmp_source: 'inherited',
    qr_defaults: {media_id: 'DK-2246', label_length_mm: 60},
  });
  assert.equal(store.pingByPrinter[7].ok, true);
  assert.equal(store.pingByPrinter[7].ms, 11);
  assert.equal(store.statusByPrinter[7].device_status.state, 'cover_open');
  assert.equal(store.deviceByPrinter[7].status.media_width_mm, 103);
});

test('forget drops what was known about a printer that no longer exists', () => {
  setup();
  const store = usePrinters();
  store.pingByPrinter = {1: online(1, 'ready'), 2: online(2)};
  store.deviceByPrinter = {1: {status: {state: 'ready'}, at: Date.now()}};
  store.forget(1);
  assert.deepEqual(Object.keys(store.pingByPrinter), ['2']);
  assert.deepEqual(Object.keys(store.deviceByPrinter), []);
});

// ── a session that expired, met by a read nobody pressed for ───────────────

/** The admin page as the API client sees it; returns where the page was sent. */
function onAdminPage(t, hash = '#qr-labels') {
  const sent = [];
  globalThis.window = {location: {pathname: '/admin', search: '', hash, assign: url => sent.push(url)}};
  t.after(() => { delete globalThis.window; });
  return sent;
}
const expired = () => json({detail: 'Invalid or expired session'}, 401);

test('a background check answered 401 leaves the admin where they are: no sign-in page, the session kept', async t => {
  setup({station: true});
  const sent = onAdminPage(t);
  const calls = [];
  globalThis.fetch = async (url, init) => { calls.push([url, init.method, init.headers.Authorization]); return expired(); };
  const store = usePrinters();
  store.printers = [printer(1), printer(2)];
  store.pingByPrinter = {1: online(1, 'ready')};
  const outcome = await store.checkAll({quiet: true, background: true});
  assert.deepEqual(sent, [], 'nobody pressed anything: the page stays');
  assert.equal(sessionStorage.getItem('tds-admin-token'), 'admin', 'the next action the admin takes still meets the expired session');
  assert.deepEqual(calls.map(c => c[2]), ['Bearer admin', 'Bearer admin'], 'the admin token, as the check always sent');
  assert.ok(calls.every(c => c[1] === 'GET'));
  assert.equal(outcome.failed, 2);
  assert.match(outcome.error, /session has expired/);
  assert.equal(store.pingByPrinter[1].device_status.state, 'ready', 'what was shown stays');
  assert.equal(2 in store.pingByPrinter, false);
});

test('one printer re-read in the background answered 401 rejects without leaving the page', async t => {
  setup();
  const sent = onAdminPage(t);
  globalThis.fetch = async () => expired();
  const store = usePrinters();
  await assert.rejects(store.pingOne(1, {auth: 'admin', quiet: true, background: true}), err => err.status === 401);
  assert.deepEqual(sent, []);
  assert.equal(sessionStorage.getItem('tds-admin-token'), 'admin');
});

test('the printer list read in the background answered 401 does not leave the page either', async t => {
  setup();
  const sent = onAdminPage(t);
  globalThis.fetch = async () => expired();
  const store = usePrinters();
  await assert.rejects(store.loadAll({background: true}), err => err.status === 401);
  assert.deepEqual(sent, []);
  assert.equal(sessionStorage.getItem('tds-admin-token'), 'admin');
});

test('a check the admin pressed for still goes to sign-in on a 401, as before', async t => {
  setup();
  const sent = onAdminPage(t, '#printers');
  globalThis.fetch = async () => expired();
  const store = usePrinters();
  store.printers = [printer(1)];
  await store.checkAll();
  assert.deepEqual(sent, ['/admin/login?redirect=%2Fadmin%23printers']);
  assert.equal(sessionStorage.getItem('tds-admin-token'), null);
  setup();
  const again = onAdminPage(t, '#printers');
  globalThis.fetch = async () => expired();
  await assert.rejects(usePrinters().pingOne(1, {auth: 'admin'}), /expired/);
  assert.deepEqual(again, ['/admin/login?redirect=%2Fadmin%23printers'], 'one printer, from its row menu');
});

// ── what Print and Kiosk download ───────────────────────────────────────────

test('the store Print and Kiosk load does not pull in the admin\'s printer wording', async () => {
  // data/printerStatus.ts is how the admin words a printer's state ("Not checked", "It did not answer
  // on the network…"). Imported here, it lands in the chunk every operator tablet downloads.
  const {readFile} = await import('node:fs/promises');
  const source = await readFile(new URL('../src/stores/printers.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /from ["']@\/data\/printerStatus["']/);
  assert.doesNotMatch(source, /from ["']\.\.?\/.*printerStatus["']/);
});
