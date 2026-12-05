/**
 * The printers store Print and Kiosk load (src/stores/printerPings.ts) and how
 * the admin's store (src/stores/printers.ts) stands on it. The operator side
 * only lists printers and pings them; the admin's check of every printer, its
 * kept device readings and its quiet background reads live in the admin's
 * store, which no operator file imports, so a tablet never downloads them.
 * Both read and write one map of pings.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { createPinia, setActivePinia } from 'pinia';
import { usePrinterPings } from '../src/stores/printerPings.ts';
import { usePrinters } from '../src/stores/printers.ts';

function setup({ station = false } = {}) {
  setActivePinia(createPinia());
  const map = new Map();
  globalThis.sessionStorage = globalThis.localStorage = {
    getItem: k => map.get(k) ?? null, setItem: (k, v) => map.set(k, v), removeItem: k => map.delete(k),
  };
  sessionStorage.setItem('tds-admin-token', 'admin');
  if (station) sessionStorage.setItem('tds-station-token', 'station-a');
}
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
const deferred = () => { let resolve; return { promise: new Promise(r => { resolve = r; }), resolve }; };
const online = (id, state) => ({ printer_id: id, ok: true, ms: 4, error: '', device_status: state ? { state } : null });

test('pingOne marks the printer as checking, keeps the answer and returns it; a failure puts back what was shown', async () => {
  setup({ station: true });
  const gate = deferred();
  const calls = [];
  globalThis.fetch = async (url, init) => { calls.push([url, init.headers.Authorization]); await gate.promise; return json(online(7, 'ready')); };
  const pings = usePrinterPings();
  const pending = pings.pingOne(7);
  assert.equal(pings.pingByPrinter[7], null);
  gate.resolve();
  assert.equal((await pending).device_status.state, 'ready');
  assert.deepEqual(pings.pingByPrinter[7], online(7, 'ready'));
  assert.deepEqual(calls, [['/api/printers/7/ping', 'Bearer station-a']], 'the station token on a tablet');

  globalThis.fetch = async () => json({ detail: 'boom' }, 500);
  await assert.rejects(pings.pingOne(7));
  assert.deepEqual(pings.pingByPrinter[7], online(7, 'ready'), 'not left spinning');
  await assert.rejects(pings.pingOne(8));
  assert.equal(pings.pingByPrinter[8], undefined);
});

test('a quiet ping keeps the last state on screen while it re-reads', async () => {
  setup();
  const gate = deferred();
  globalThis.fetch = async () => { await gate.promise; return json(online(7, 'cover_open')); };
  const pings = usePrinterPings();
  pings.pingByPrinter = { 7: online(7, 'ready') };
  const pending = pings.pingOne(7, { quiet: true });
  assert.equal(pings.pingByPrinter[7].device_status.state, 'ready');
  gate.resolve();
  await pending;
  assert.equal(pings.pingByPrinter[7].device_status.state, 'cover_open');
});

test('the admin\'s store and the operator\'s share one map: a ping from Print shows in the admin, with its reading kept', async () => {
  setup();
  globalThis.fetch = async (url) => (url.endsWith('/ping-all') ? json([online(7)]) : json(online(7, 'cover_open')));
  const pings = usePrinterPings();
  const admin = usePrinters();
  await pings.pingOne(7);
  assert.equal(admin.pingByPrinter[7].device_status.state, 'cover_open');
  assert.equal(admin.deviceByPrinter[7].status.state, 'cover_open', 'the admin notes what the printer said');
  await admin.pingAll();
  assert.equal(admin.pingByPrinter[7].device_status, null, 'the bulk check is TCP only');
  assert.equal(admin.statusByPrinter[7].device_status.state, 'cover_open', 'and the reading is kept for the admin');
  admin.pingByPrinter = { 7: online(7, 'ready') };
  assert.equal(pings.pingByPrinter[7].device_status.state, 'ready', 'one map, written from either side');
  admin.forget(7);
  assert.equal(pings.pingByPrinter[7], undefined);
});

// ── what Print and Kiosk download ───────────────────────────────────────────

const SRC = new URL('../src/', import.meta.url);
async function files(dir) {
  const out = [];
  for (const entry of await readdir(new URL(dir, SRC), { withFileTypes: true })) {
    const rel = dir + entry.name;
    if (entry.isDirectory()) out.push(...await files(rel + '/'));
    else if (/\.(ts|vue)$/.test(entry.name)) out.push(rel);
  }
  return out;
}

test('the operator store holds no admin code: no check of every printer, no kept readings, no quiet reads', async () => {
  const source = await readFile(new URL('stores/printerPings.ts', SRC), 'utf8');
  for (const name of ['printerReading', 'quietRead', 'printerStatus']) assert.doesNotMatch(source, new RegExp(`from ["'][^"']*${name}["']`), name);
  for (const word of ['checkAll', 'recordStatus', 'deviceByPrinter', 'checkedAt', 'statusByPrinter']) assert.doesNotMatch(source, new RegExp(word), word);
});

test('no operator file imports the admin\'s printers store', async () => {
  const operator = [
    'App.vue', 'pages/PrintPanel.vue', 'pages/KioskPanel.vue', 'pages/StationLogin.vue', 'pages/AdminLogin.vue',
    ...await files('components/print/'), ...await files('components/operator/'), ...await files('components/kiosk/'),
    ...await files('composables/'),
  ];
  const offenders = [];
  for (const file of operator) {
    const source = await readFile(new URL(file, SRC), 'utf8');
    if (/from ["']@\/stores\/printers["']|from ["']\.\.?\/(\.\.\/)*stores\/printers["']/.test(source)) offenders.push(file);
  }
  assert.deepEqual(offenders, []);
});
