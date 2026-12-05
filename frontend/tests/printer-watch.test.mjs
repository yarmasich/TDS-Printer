/**
 * One printer watch per print page (composables/usePrinterWatch.ts): one ping
 * loop (PILL_REFRESH_MS, only while the page is visible) for the site's
 * printer and each distinct batch destination, and checkNow(id) for a fresh
 * reading on request. Readings stay on screen while re-read; pings for one
 * printer never overlap.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { effectScope, reactive, ref } from 'vue';
import { usePrinterWatch } from '../src/composables/usePrinterWatch.ts';
import { PILL_REFRESH_MS } from '../src/data/printerPill.ts';

const flush = () => new Promise(r => setImmediate(r));
const ok = (id, ms = 4) => ({ printer_id: id, ok: true, ms, error: '', device_status: { state: 'ready' } });

function page() {
  const doc = new EventTarget();
  doc.visibilityState = 'visible';
  doc.set = state => { doc.visibilityState = state; doc.dispatchEvent(new Event('visibilitychange')); };
  let listeners = 0;
  const add = doc.addEventListener.bind(doc), remove = doc.removeEventListener.bind(doc);
  doc.addEventListener = (t, f) => { listeners++; add(t, f); };
  doc.removeEventListener = (t, f) => { listeners--; remove(t, f); };
  doc.listeners = () => listeners;
  return doc;
}

/** A stand-in for usePrinters(): the same rules for its map, with each ping held until answered. */
function printers(initial = {}) {
  const readings = reactive({ pingByPrinter: { ...initial } });
  const calls = [];
  const pending = [];
  async function ping(id, { quiet = false } = {}) {
    calls.push([id, quiet ? 'quiet' : 'loud']);
    const previous = readings.pingByPrinter[id];
    if (!quiet || previous === undefined) readings.pingByPrinter[id] = null;
    return new Promise((resolve, reject) => pending.push({
      id,
      answer(result = ok(id)) { readings.pingByPrinter[id] = result; resolve(result); },
      fail(error = new Error('Failed to fetch')) {
        if (readings.pingByPrinter[id] === null) { if (previous === undefined) delete readings.pingByPrinter[id]; else readings.pingByPrinter[id] = previous; }
        reject(error);
      },
    }));
  }
  const answerAll = async () => { while (pending.length) pending.shift().answer(); await flush(); };
  return { readings, ping, calls, pending, answerAll };
}

function setup({ ids = [1], initial = {}, interval = PILL_REFRESH_MS } = {}) {
  const p = printers(initial);
  const doc = page();
  const list = ref(ids);
  const clock = { t: 1000, now() { return this.t; } };
  const scope = effectScope();
  const watch = scope.run(() => usePrinterWatch({ ids: () => list.value, ping: p.ping, readings: p.readings, intervalMs: interval, doc, now: () => clock.now() }));
  return { ...p, doc, list, clock, scope, watch };
}

test('each watched printer is pinged once at the start, showing "checking" only when nothing is known', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const s = setup({ ids: [1, 2, 2, null, undefined], initial: { 2: ok(2, 9) } });
  assert.deepEqual(s.calls, [[1, 'loud'], [2, 'quiet']]);
  assert.equal(s.watch.pings.value[1], null, 'printer 1 reads checking');
  assert.deepEqual(s.watch.pings.value[2], ok(2, 9), 'printer 2 keeps its reading while re-read');
  await s.answerAll();
  assert.deepEqual(s.watch.pings.value[1], ok(1));
  assert.equal(s.watch.checkedAt[1], 1000);
  s.scope.stop();
});

test('a new batch destination is pinged at once; printers already watched are not pinged again', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const s = setup({ ids: [1] });
  await s.answerAll();
  s.list.value = [1, 3];
  s.list.value = [3, 1];
  assert.deepEqual(s.calls, [[1, 'loud'], [3, 'loud']]);
  s.scope.stop();
});

test('every PILL_REFRESH_MS while visible, each watched printer is re-read quietly', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const s = setup({ ids: [1, 2] });
  await s.answerAll();
  s.calls.length = 0;
  t.mock.timers.tick(PILL_REFRESH_MS);
  assert.deepEqual(s.calls, [[1, 'quiet'], [2, 'quiet']]);
  assert.deepEqual(s.watch.pings.value[1], ok(1), 'the reading stays on screen while re-read');
  await s.answerAll();
  s.scope.stop();
});

test('a hidden page pings nothing; it reads at once when it is shown again', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const s = setup({ ids: [1] });
  await s.answerAll();
  s.calls.length = 0;
  s.doc.set('hidden');
  t.mock.timers.tick(PILL_REFRESH_MS * 3);
  assert.deepEqual(s.calls, []);
  s.doc.set('visible');
  assert.deepEqual(s.calls, [[1, 'quiet']]);
  await s.answerAll();
  s.scope.stop();
});

test('pings for one printer never overlap: a tick while one is out asks nothing more', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const s = setup({ ids: [1] });
  t.mock.timers.tick(PILL_REFRESH_MS);
  t.mock.timers.tick(PILL_REFRESH_MS);
  assert.deepEqual(s.calls, [[1, 'loud']]);
  assert.equal(s.watch.isChecking(1), true);
  await s.answerAll();
  assert.equal(s.watch.isChecking(1), false);
  s.scope.stop();
});

test('checkNow makes one fresh, visible ping and says when it was checked', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const s = setup({ ids: [1] });
  await s.answerAll();
  s.calls.length = 0;
  s.clock.t = 5000;
  const result = s.watch.checkNow(1);
  assert.equal(s.watch.pings.value[1], null, 'reads "Checking" at once');
  // A second press while it runs is the same check.
  const again = s.watch.checkNow(1);
  assert.deepEqual(s.calls, [[1, 'loud']]);
  s.pending.shift().answer(ok(1, 7));
  assert.deepEqual(await result, ok(1, 7));
  assert.deepEqual(await again, ok(1, 7));
  assert.equal(s.watch.checkedAt[1], 5000);
  s.scope.stop();
});

test('checkNow also works for a printer the page does not watch (the printer sheet lists them all)', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const s = setup({ ids: [1] });
  await s.answerAll();
  s.calls.length = 0;
  const result = s.watch.checkNow(9);
  s.pending.shift().answer(ok(9));
  assert.deepEqual(await result, ok(9));
  t.mock.timers.tick(PILL_REFRESH_MS);
  assert.deepEqual(s.calls, [[9, 'loud'], [1, 'quiet']], 'printer 9 is not added to the loop');
  await s.answerAll();
  s.scope.stop();
});

test('a failed check keeps what was shown, says it failed, and never throws', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const s = setup({ ids: [1] });
  await s.answerAll();
  const result = s.watch.checkNow(1);
  s.pending.shift().fail(new Error('Failed to fetch'));
  assert.equal(await result, null);
  assert.deepEqual(s.watch.pings.value[1], ok(1), 'the last reading is back');
  assert.equal(s.watch.failed[1], 'Failed to fetch');
  // The next answer clears it.
  t.mock.timers.tick(PILL_REFRESH_MS);
  await s.answerAll();
  assert.equal(s.watch.failed[1], undefined);
  s.scope.stop();
});

test('stopping (or leaving the page) removes the timer and the visibility listener', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const s = setup({ ids: [1] });
  await s.answerAll();
  assert.equal(s.doc.listeners(), 1);
  s.scope.stop();
  assert.equal(s.doc.listeners(), 0);
  s.calls.length = 0;
  t.mock.timers.tick(PILL_REFRESH_MS * 2);
  s.list.value = [1, 4];
  assert.deepEqual(s.calls, []);
});
