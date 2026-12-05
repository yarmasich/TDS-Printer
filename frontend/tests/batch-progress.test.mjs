/**
 * Live progress (composables/useBatchProgress.ts): one poller reading
 * GET /api/cart once a second while this device sends or a row is printing,
 * every 3 s while a lost answer is being recovered, never while the page is
 * hidden. Reads never overlap and nothing is ever resent.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { reactive, ref } from 'vue';
import { useBatchProgress, PROGRESS_MS, RECOVERY_MS, RECOVERY_MAX_MS, STALL_MS } from '../src/composables/useBatchProgress.ts';
import { batchView } from '../src/data/batchView.ts';

const flush = () => new Promise(r => setImmediate(r));
const station = { id: 1, username: 's', display_name: 'S', enabled: true, default_printer_id: null, allowed_printers: [{ id: 1, name: 'Printer Test 150' }] };
const row = (id, status = 'queued', extra = {}) => ({ id, label_id: id, status, error: '', discipline_name: 'D', project_name: 'P', data_hall_name: 'H',
  left_text: `CBL#7.${id}`, right_text: `CBL#7.${id}`, template_name: 'T', template_id: 1, printer_ids: [1], added_at: '', ...extra });

function timers() {
  let next = 1;
  const pending = new Map();
  return {
    pending,
    setTimeout(fn, ms) { const id = next++; pending.set(id, { fn, ms }); return id; },
    clearTimeout(id) { pending.delete(id); },
    delays() { return [...pending.values()].map(p => p.ms); },
    async fire() { const [id, entry] = [...pending][0] ?? []; if (!entry) return false; pending.delete(id); entry.fn(); await flush(); return true; },
  };
}
function page() {
  const doc = new EventTarget();
  doc.visibilityState = 'visible';
  doc.set = state => { doc.visibilityState = state; doc.dispatchEvent(new Event('visibilitychange')); };
  doc.listeners = 0;
  const add = doc.addEventListener.bind(doc), remove = doc.removeEventListener.bind(doc);
  doc.addEventListener = (type, fn) => { doc.listeners++; add(type, fn); };
  doc.removeEventListener = (type, fn) => { doc.listeners--; remove(type, fn); };
  return doc;
}
function setup({ items = [], server = null } = {}) {
  const reads = { count: 0, fail: false, gate: null };
  const cart = reactive({
    items,
    async fetch() {
      reads.count++;
      if (reads.gate) await reads.gate;
      if (reads.fail) throw new Error('offline');
      if (server) this.items = server(reads.count);
    },
  });
  const sending = ref(null);
  const clock = { t: 0, now() { return this.t; } };
  const t = timers();
  const doc = page();
  const settled = [];
  const progress = useBatchProgress({ cart, sending: () => sending.value, doc, timers: t, clock, onSettled: o => settled.push(o) });
  return { cart, sending, clock, t, doc, reads, progress, settled };
}

test('the constants are the spec values', () => {
  assert.deepEqual([PROGRESS_MS, RECOVERY_MS, RECOVERY_MAX_MS, STALL_MS], [1000, 3000, 300000, 15000]);
});

test('nothing is read while nothing is being sent', () => {
  const { t, progress } = setup({ items: [row(1)] });
  progress.update();
  assert.deepEqual(t.delays(), []);
  assert.equal(progress.mode.value, 'idle');
});

test('while this device sends, the cart is read once a second by one timer', async () => {
  const before = batchView([row(1), row(2), row(3)], station, [], {}, {});
  const { t, sending, reads, progress, cart } = setup({ items: [row(1), row(2), row(3)] });
  sending.value = before;
  progress.update();
  progress.update();
  assert.deepEqual(t.delays(), [PROGRESS_MS], 'one timer, however often it is asked');
  assert.equal(progress.mode.value, 'sending');
  cart.items = [row(2), row(3)];
  await t.fire();
  assert.equal(reads.count, 1);
  assert.deepEqual(t.delays(), [PROGRESS_MS]);
  assert.deepEqual(progress.progress.value, { total: 3, done: 1 });
  sending.value = null;
  progress.update();
  assert.deepEqual(t.delays(), []);
});

test('a row printing elsewhere is followed until it leaves; then the batch unlocks by itself', async () => {
  let printing = true;
  const { t, reads, progress } = setup({ items: [row(1, 'printing')], server: () => (printing ? [row(1, 'printing')] : []) });
  progress.update();
  assert.deepEqual(t.delays(), [PROGRESS_MS]);
  await t.fire();
  assert.deepEqual(t.delays(), [PROGRESS_MS]);
  printing = false;
  await t.fire();
  assert.equal(reads.count, 2);
  assert.deepEqual(t.delays(), []);
  assert.equal(progress.mode.value, 'idle');
});

test('a hidden page reads nothing; coming back reads at once', async () => {
  const { t, doc, reads, progress } = setup({ items: [row(1, 'printing')], server: () => [row(1, 'printing')] });
  progress.update();
  doc.set('hidden');
  assert.deepEqual(t.delays(), []);
  progress.update();
  assert.deepEqual(t.delays(), []);
  doc.set('visible');
  await flush();
  assert.equal(reads.count, 1);
  assert.deepEqual(t.delays(), [PROGRESS_MS]);
});

test('reads never overlap: a slow read holds the next one', async () => {
  let release;
  const { t, reads, progress } = setup({ items: [row(1, 'printing')], server: () => [row(1, 'printing')] });
  reads.gate = new Promise(r => { release = r; });
  progress.update();
  const first = t.fire();
  progress.update();
  assert.deepEqual(t.delays(), [], 'no timer while a read is running');
  reads.gate = null;
  release();
  await first;
  await flush();
  assert.equal(reads.count, 1);
  assert.deepEqual(t.delays(), [PROGRESS_MS]);
});

test('fifteen seconds without a row leaving reads as stalled', async () => {
  const before = batchView([row(1), row(2)], station, [], {}, {});
  const { t, sending, clock, progress, cart } = setup({ items: [row(1), row(2)] });
  sending.value = before;
  progress.update();
  clock.t = STALL_MS - 1;
  await t.fire();
  assert.equal(progress.stalled.value, false);
  clock.t = STALL_MS;
  await t.fire();
  assert.equal(progress.stalled.value, true);
  cart.items = [row(2)];
  clock.t = STALL_MS + 1000;
  await t.fire();
  assert.equal(progress.stalled.value, false);
});

test('a lost answer is recovered from the cart every 3 s and settles once', async () => {
  const before = batchView([row(1), row(2), row(3)], station, [], {}, {});
  let step = 0;
  const { t, reads, progress, settled } = setup({
    items: before.groups[0].rows.map(r => row(r.ids[0], 'printing')),
    server: () => (step === 0 ? [row(2, 'printing'), row(3, 'printing')] : [row(3, 'queued', { error: 'connect to x failed' })]),
  });
  progress.recover(before);
  assert.equal(progress.mode.value, 'recovering');
  assert.deepEqual(t.delays(), [RECOVERY_MS]);
  await t.fire();
  assert.equal(progress.recovery.value?.sent, 1);
  assert.equal(progress.recovery.value?.settled, false);
  assert.deepEqual(t.delays(), [RECOVERY_MS]);
  step = 1;
  await t.fire();
  assert.equal(settled.length, 1);
  assert.equal(settled[0].sent, 2);
  assert.deepEqual(settled[0].notSent.map(n => n.items.map(i => i.itemId)), [[3]]);
  assert.equal(progress.mode.value, 'idle');
  assert.deepEqual(t.delays(), []);
  assert.equal(reads.count, 2);
});

test('an unreadable cart keeps being retried and says so', async () => {
  const before = batchView([row(1)], station, [], {}, {});
  const { t, reads, progress } = setup({ items: [row(1, 'uncertain')] });
  reads.fail = true;
  progress.recover(before);
  await t.fire();
  assert.equal(progress.readError.value, 'offline');
  assert.deepEqual(t.delays(), [RECOVERY_MS]);
  reads.fail = false;
  await t.fire();
  assert.equal(progress.readError.value, '');
});

test('rows still printing after five minutes are settled as unconfirmed', async () => {
  const before = batchView([row(1)], station, [], {}, {});
  const { t, clock, progress, settled } = setup({ items: [row(1, 'printing')], server: () => [row(1, 'printing')] });
  progress.recover(before);
  clock.t = RECOVERY_MAX_MS;
  await t.fire();
  assert.equal(settled.length, 1);
  assert.deepEqual(settled[0].uncertain.map(u => u.itemId), [1]);
  assert.deepEqual(settled[0].pending, []);
});

test('stop removes the timer and the visibility listener', async () => {
  const { t, doc, reads, progress } = setup({ items: [row(1, 'printing')] });
  progress.update();
  assert.equal(doc.listeners, 1);
  progress.stop();
  assert.equal(doc.listeners, 0);
  assert.deepEqual(t.delays(), []);
  doc.set('hidden');
  doc.set('visible');
  await flush();
  assert.equal(reads.count, 0);
});
