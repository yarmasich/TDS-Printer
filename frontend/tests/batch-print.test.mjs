/**
 * The print chain (composables/useBatchPrint.ts), ported guard by guard from
 * components/print/StickyCart.vue. Each "guard N" test fails when that guard is
 * removed. Owner decision: cart.printAll is the only thing that sends.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { reactive } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { useBatchPrint, SIGN_IN_FIRST } from '../src/composables/useBatchPrint.ts';
import { useCart } from '../src/stores/cart.ts';
import { ApiError } from '../src/api/client.ts';
import { CONFIRM_INERT_MS } from '../src/data/printPlan.ts';

const settle = () => new Promise(r => setTimeout(r, 0));
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };

const P150 = { id: 1, name: 'Printer Test 150' };
const WS1 = { id: 2, name: 'WS1' };
const station = (extra = {}) => ({ id: 1, username: 's', display_name: 'Plano1', enabled: true, default_printer_id: null, allowed_printers: [P150, WS1], ...extra });
let nextId = 1;
const row = (labelId, extra = {}) => ({
  id: nextId++, label_id: labelId, status: 'queued', error: '', discipline_name: 'D', project_name: 'P', data_hall_name: 'H',
  left_text: `A\nCBL#7.${labelId}`, right_text: `B\nCBL#7.${labelId}`, template_name: 'R150', template_id: 10, printer_ids: [1],
  added_at: '2026-12-05T10:00:00', ...extra,
});
const ready = id => ({ printer_id: id, ok: true, ms: 4, error: '', device_status: { state: 'ready' } });
const OK = n => ({ ok: n, errors: [], log_ids: [], printers: [{ printer_name: 'Printer Test 150', sent: n, failed: 0 }] });

/** A cart with the store's shape; `server` is what the next fetch returns. */
function fakeCart(items, { policy = { requires_rfid: false, configured: false }, result = null, server } = {}) {
  const log = [];
  const cart = reactive({
    items, printing: false, server: server ?? null, policy, result, log,
    get queuedCount() { return this.items.filter(i => i.status === 'queued').length; },
    get hasPrinting() { return this.printing || this.items.some(i => i.status === 'printing'); },
    async fetch() { log.push('fetch'); if (this.server) this.items = this.server(); },
    async printPolicy() { log.push('policy'); return typeof this.policy === 'function' ? this.policy() : this.policy; },
    async printAll(operator, reason, code, choices) {
      log.push({ print: { operator, reason, code, choices } });
      const answer = typeof this.result === 'function' ? await this.result() : this.result ?? OK(this.queuedCount);
      this.items = this.items.filter(i => i.status !== 'queued');
      return answer;
    },
    async remove(id) { log.push({ remove: id }); this.items = this.items.filter(i => i.id !== id); },
    async clear() { log.push('clear'); this.items = []; },
    async add(labelId, trunk) { log.push({ add: labelId, trunk }); this.items = [...this.items, row(labelId)]; },
  });
  return cart;
}
function fakeStation(value = station(), { required = true, error = '' } = {}) {
  const log = [];
  return reactive({
    station: value, required, error, log,
    async restore() { log.push('restore'); },
  });
}
const prints = cart => cart.log.filter(e => e.print).map(e => e.print);

function setup({ items = [row(1)], cart: cartOptions = {}, station: stationValue = station(), deps = {} } = {}) {
  const cart = fakeCart(items, cartOptions);
  const stationAuth = fakeStation(stationValue);
  let now = 1_000_000;
  const memory = { value: {}, read() { return { ...this.value }; }, write(v) { this.value = { ...v }; } };
  const calls = { clearSearch: 0, focusScan: 0, lost: [], outcomes: [], confirms: [] };
  const flow = useBatchPrint({
    cart, stationAuth, clock: { now: () => now },
    operator: () => 'Casey', reason: () => 'Damaged',
    choiceMemory: memory, pings: () => ({ 1: ready(1), 2: ready(2) }),
    clearSearch: () => calls.clearSearch++, focusScan: () => calls.focusScan++,
    onLost: before => calls.lost.push(before), onOutcome: o => calls.outcomes.push(o),
    confirm: async q => { calls.confirms.push(q); return calls.answer ?? true; },
    ...deps,
  });
  return { cart, stationAuth, flow, memory, calls, tick: ms => { now += ms; } };
}

/* ── Guard 1: entry ──────────────────────────────────────────────────────── */

test('guard 1: nothing queued, a row printing, or a run already active: no request at all', async () => {
  for (const items of [[], [row(1, { status: 'uncertain' })], [row(1), row(2, { status: 'printing' })]]) {
    const { cart, stationAuth, flow } = setup({ items });
    await flow.run();
    assert.deepEqual([stationAuth.log, cart.log], [[], []], JSON.stringify(items.map(i => i.status)));
  }
});

test('guard 1: a triple press is one check, one read, one policy and one print', async () => {
  const { cart, stationAuth, flow } = setup();
  await Promise.all([flow.run(), flow.run(), flow.run()]);
  assert.equal(cart.log.filter(e => e === 'fetch').length, 1);
  assert.equal(cart.log.filter(e => e === 'policy').length, 1);
  assert.equal(prints(cart).length, 1);
  assert.equal(stationAuth.log.length, 2, 'one check on the press, one before the policy');
});

test('guard 1: while a printer is being chosen, or the badge step is open, Print does nothing', async () => {
  const choosing = setup({ items: [row(1, { template_id: 12, printer_ids: [1, 2] })] });
  await choosing.flow.run();
  assert.equal(choosing.flow.phase.value, 'choosing');
  const before = choosing.stationAuth.log.length;
  await choosing.flow.run();
  assert.equal(choosing.stationAuth.log.length, before);
  const badge = setup({ cart: { policy: { requires_rfid: true, configured: true } } });
  await badge.flow.run();
  assert.equal(badge.flow.phase.value, 'badge');
  await badge.flow.run();
  assert.equal(badge.cart.log.filter(e => e === 'policy').length, 1);
});

test('"Checking…" shows at once, before the first request answers', () => {
  const { flow, stationAuth } = setup();
  const gate = deferred();
  stationAuth.restore = async () => { await gate.promise; };
  void flow.run();
  assert.equal(flow.phase.value, 'checking');
  gate.resolve();
});

/* ── Guard 2: station re-check ───────────────────────────────────────────── */

test('guard 2: the station is checked before every print and a lost session stops it', async () => {
  const { cart, stationAuth, flow } = setup();
  stationAuth.restore = async () => { stationAuth.log.push('restore'); cart.log.push('restore'); stationAuth.station = null; };
  await flow.run();
  assert.equal(flow.error.value, SIGN_IN_FIRST);
  assert.equal(SIGN_IN_FIRST, 'Sign in to this station before printing.');
  assert.deepEqual(cart.log, ['restore']);
  assert.equal(flow.phase.value, 'idle');
  const revoked = setup();
  revoked.stationAuth.restore = async () => { revoked.stationAuth.error = 'Station session expired'; };
  await revoked.flow.run();
  assert.equal(revoked.flow.error.value, 'Station session expired');
  assert.deepEqual(prints(revoked.cart), []);
});

test('guard 2: the check runs before the cart read', async () => {
  const { cart, stationAuth, flow } = setup();
  stationAuth.restore = async () => { cart.log.push('restore'); };
  await flow.run();
  assert.deepEqual(cart.log.slice(0, 2), ['restore', 'fetch']);
});

/* ── Guard 3: cart re-read ───────────────────────────────────────────────── */

test('guard 3: the cart is re-read before every print and the fresh snapshot decides', async () => {
  const { cart, flow } = setup({ cart: { server: () => [] } });
  await flow.run();
  assert.deepEqual(prints(cart), []);
  assert.equal(flow.result.value?.kind, 'error');
  assert.equal(flow.result.value?.title, 'Nothing to send');
  const failed = setup();
  failed.cart.fetch = async () => { throw new Error('offline'); };
  await failed.flow.run();
  assert.deepEqual(prints(failed.cart), []);
  assert.equal(failed.flow.error.value, 'offline');
});

/* ── Guard 4: printer choices ────────────────────────────────────────────── */

const twoPrinters = () => row(1, { template_id: 12, template_name: 'R200x150', printer_ids: [1, 2] });

test('guard 4: several eligible printers and no default ask; the answer is sent and remembered', async () => {
  const { cart, flow, memory } = setup({ items: [twoPrinters()] });
  await flow.run();
  assert.equal(flow.phase.value, 'choosing');
  assert.deepEqual(flow.choicesNeeded.value.map(c => [c.templateId, c.printers.map(p => p.id)]), [[12, [1, 2]]]);
  assert.equal(cart.log.includes('policy'), false);
  assert.equal(flow.choose(12, 9), false, 'a printer this station may not use is no answer');
  assert.equal(flow.phase.value, 'choosing');
  assert.deepEqual(memory.value, {}, 'and it is not remembered');
  flow.choose(12, 2);
  await settle();
  assert.deepEqual(prints(cart), [{ operator: 'Casey', reason: 'Damaged', code: undefined, choices: { 12: 2 } }]);
  assert.deepEqual(memory.value, { 12: 2 });
});

test('guard 4: a remembered choice that is still eligible is used without asking', async () => {
  const { cart, flow, memory } = setup({ items: [twoPrinters()] });
  memory.value = { 12: 1 };
  await flow.run();
  assert.deepEqual(prints(cart).map(p => p.choices), [{ 12: 1 }]);
});

test('guard 4: a remembered choice that is no longer eligible is asked again', async () => {
  const { cart, flow, memory } = setup({ items: [twoPrinters()], station: station({ allowed_printers: [P150, WS1, { id: 3, name: 'X' }] }) });
  memory.value = { 12: 3 };
  await flow.run();
  assert.equal(flow.phase.value, 'choosing');
  assert.deepEqual(prints(cart), []);
});

test('guard 4: choices are sent only for templates that need one, and re-validated on the fresh cart', async () => {
  const { cart, flow, memory } = setup({ items: [row(1)], cart: { server: () => [twoPrinters()] } });
  memory.value = { 10: 1 };
  await flow.run();
  assert.equal(flow.phase.value, 'choosing', 'the fresh cart holds a template to choose for');
  flow.choose(12, 1);
  await settle();
  assert.deepEqual(prints(cart).map(p => p.choices), [{ 12: 1 }]);
  const plain = setup({ items: [row(1)] });
  plain.memory.value = { 10: 1, 12: 2 };
  await plain.flow.run();
  assert.deepEqual(prints(plain.cart).map(p => p.choices), [{}]);
});

test('guard 4: the station default settles a template with several printers', async () => {
  const { cart, flow } = setup({ items: [twoPrinters()], station: station({ default_printer_id: 2 }) });
  await flow.run();
  assert.deepEqual(prints(cart).map(p => p.choices), [{}]);
});

/* ── Guard 5: one policy read and one print per press, badge step ────────── */

test('guard 5: without a badge, one policy read then the print', async () => {
  const { cart, flow } = setup();
  await flow.run();
  assert.deepEqual(cart.log.filter(e => e === 'policy' || e.print).map(e => (e === 'policy' ? e : 'print')), ['policy', 'print']);
});

test('guard 5: with a badge, a double submit prints once with the code as scanned', async () => {
  const gate = deferred();
  const { cart, flow } = setup({ cart: { policy: { requires_rfid: true, configured: true }, result: async () => { await gate.promise; return OK(1); } } });
  await flow.run();
  assert.equal(flow.phase.value, 'badge');
  assert.equal(flow.rfid.open.value, true);
  flow.rfid.code.value = '0012345';
  const first = flow.rfid.submit();
  await flow.rfid.submit();
  assert.equal(flow.phase.value, 'sending');
  assert.deepEqual(flow.sending.value?.groups[0].rows.map(r => r.labelId), [1], 'the batch being sent, for live progress');
  gate.resolve();
  await first;
  assert.equal(flow.sending.value, null);
  assert.deepEqual(prints(cart).map(p => p.code), ['0012345']);
  assert.equal(flow.rfid.open.value, false);
  assert.equal(flow.phase.value, 'idle');
});

test('guard 5: the scan field is refocused after each attempt, and the step cannot close while busy', async () => {
  const gate = deferred();
  const { cart, flow, calls } = setup({ cart: { policy: { requires_rfid: true, configured: true } } });
  cart.result = async () => { await gate.promise; throw new ApiError(403, 'No active employee was found for this RFID card.'); };
  await flow.run();
  flow.rfid.code.value = '42';
  const attempt = flow.rfid.submit();
  flow.rfid.close();
  flow.cancel();
  assert.equal(flow.rfid.open.value, true, 'closing is refused while the badge is checked');
  gate.resolve();
  await attempt;
  assert.equal(flow.rfid.open.value, true);
  assert.equal(flow.rfid.error.value, 'No active employee was found for this RFID card.');
  assert.equal(flow.rfid.code.value, '');
  assert.equal(calls.focusScan, 1);
  assert.equal(flow.phase.value, 'badge');
  flow.cancel();
  assert.equal(flow.rfid.open.value, false);
  assert.equal(flow.phase.value, 'idle');
  assert.equal(prints(cart).length, 1, 'never retried');
});

test('guard 5: a badge that is required but not configured sends nothing', async () => {
  const { cart, flow } = setup({ cart: { policy: { requires_rfid: true, configured: false } } });
  await flow.run();
  flow.rfid.code.value = '42';
  await flow.rfid.submit();
  assert.deepEqual(prints(cart), []);
  assert.match(flow.rfid.error.value, /not configured/);
});

test('guard 5: a failed policy read cannot print', async () => {
  const { cart, flow } = setup();
  cart.printPolicy = async () => { throw new Error('Offline'); };
  await flow.run();
  assert.deepEqual(prints(cart), []);
  assert.equal(flow.error.value, 'Offline');
  assert.equal(flow.phase.value, 'idle');
});

/* ── Guard 6: cart.printAll and nothing else sends ───────────────────────── */

test('guard 6: through the real store the only send is POST /api/cart/print with {sid, operator, reason}', async () => {
  setActivePinia(createPinia());
  const map = new Map();
  globalThis.localStorage = globalThis.sessionStorage = { getItem: k => map.get(k) ?? null, setItem: (k, v) => map.set(k, v), removeItem: k => map.delete(k) };
  const requests = [];
  const items = [row(1)];
  globalThis.fetch = async (url, init = {}) => {
    requests.push({ method: init.method, url, body: init.body ? JSON.parse(init.body) : null });
    if (url.includes('print-policy')) return new Response(JSON.stringify({ requires_rfid: false, configured: false }));
    if (init.method === 'POST') return new Response(JSON.stringify(OK(1)));
    return new Response(JSON.stringify(requests.some(r => r.method === 'POST') ? [] : items));
  };
  const cart = useCart('print');
  const flow = useBatchPrint({ cart, stationAuth: fakeStation(station(), { required: false }), operator: () => '', reason: () => '', choiceMemory: null, pings: () => ({ 1: ready(1) }), confirm: async () => true });
  await cart.fetch(); // the page reads the cart on mount
  await flow.run();
  const posts = requests.filter(r => r.method && r.method !== 'GET');
  assert.equal(posts.length, 1);
  assert.match(posts[0].url, /\/api\/cart\/print$/);
  assert.deepEqual(posts[0].body, { sid: localStorage.getItem('tds.sid.print'), operator: '', reason: '' });
  assert.equal(flow.result.value?.kind, 'outcome');
  assert.equal(flow.result.value?.outcome.kind, 'allSent');
});

/* ── Guard 7: the search is cleared only when something was sent ─────────── */

test('guard 7: the search is cleared when at least one label was sent, and only then', async () => {
  const sent = setup();
  await sent.flow.run();
  assert.equal(sent.calls.clearSearch, 1);
  const none = setup({ cart: { result: { ok: 0, errors: [{ item_id: 0, error: 'Printer P cover is open.', uncertain: false }], log_ids: [] } } });
  await none.flow.run();
  assert.equal(none.calls.clearSearch, 0);
  const refused = setup({ cart: { result: async () => { throw new ApiError(400, 'No queued labels. Check any uncertain items before adding them again.'); } } });
  await refused.flow.run();
  assert.equal(refused.calls.clearSearch, 0);
});

/* ── Guard 8: Print, Clear and Remove locked while printing or scanning ──── */

test('guard 8: printing, a badge step or a run in progress locks Print, Clear and Remove', async () => {
  const printing = setup({ items: [row(1), row(2, { status: 'printing' })] });
  assert.equal(printing.flow.locked.value, true);
  assert.equal(printing.flow.canPrint.value, false);
  assert.equal(await printing.flow.removeRow(printing.cart.items[0]), false);
  assert.equal(await printing.flow.clearBatch(), false);
  assert.deepEqual(printing.cart.log, []);
  assert.equal(printing.calls.confirms.length, 0, 'a locked batch does not even ask');
  const badge = setup({ cart: { policy: { requires_rfid: true, configured: true } } });
  assert.equal(badge.flow.canPrint.value, true);
  await badge.flow.run();
  assert.equal(badge.flow.locked.value, true);
  assert.equal(badge.flow.canPrint.value, false);
  assert.equal(await badge.flow.removeRow(badge.cart.items[0]), false);
  assert.equal(await badge.flow.clearBatch(), false);
  assert.equal(badge.cart.log.some(e => e === 'clear' || e.remove), false);
});

/* ── Guard 9: removing what may have printed says so first ───────────────── */

test('guard 9: removing a label that may have printed asks first; Keep keeps it', async () => {
  const unsure = row(5, { status: 'uncertain' });
  const { cart, flow, calls } = setup({ items: [row(1), unsure] });
  calls.answer = false;
  assert.equal(await flow.removeRow(unsure), false);
  assert.equal(calls.confirms.length, 1);
  assert.match(calls.confirms[0].message, /may have printed/);
  assert.equal(calls.confirms[0].acceptLabel, 'Remove record');
  assert.equal(cart.items.length, 2);
  calls.answer = true;
  assert.equal(await flow.removeRow(unsure), true);
  assert.deepEqual(cart.log.filter(e => e.remove).map(e => e.remove), [unsure.id]);
  assert.equal(await flow.removeRow(cart.items[0]), true);
  assert.equal(calls.confirms.length, 2, 'a queued label is removed without a question');
});

test('guard 9: clearing a batch that holds a label that may have printed says so', async () => {
  const { flow, calls } = setup({ items: [row(1), row(2, { status: 'uncertain' })] });
  calls.answer = false;
  assert.equal(await flow.clearBatch(), false);
  assert.match(calls.confirms[0].message, /may have printed/);
  const plain = setup({ items: [row(1)] });
  await plain.flow.clearBatch();
  assert.equal(plain.calls.confirms[0].message, 'Remove all labels from the batch?');
  assert.deepEqual(plain.cart.log, ['clear']);
});

test('guard 9: a caller may ask its own question for a plain clear, never for one that may have printed', async () => {
  const own = { header: 'Labels are waiting', message: '3 labels for 16K-EW-LS are in the batch. Print or clear them before changing site.', acceptLabel: 'Clear 3 and change site', rejectLabel: 'Stay' };
  const plain = setup({ items: [row(1), row(2), row(3)] });
  assert.equal(await plain.flow.clearBatch(own), true);
  assert.deepEqual(plain.calls.confirms, [own], 'asked once, in the caller\'s words');
  assert.deepEqual(plain.cart.log, ['clear']);
  const unsure = setup({ items: [row(1), row(2, { status: 'uncertain' })] });
  unsure.calls.answer = false;
  assert.equal(await unsure.flow.clearBatch(own), false);
  assert.equal(unsure.calls.confirms.length, 1);
  assert.match(unsure.calls.confirms[0].message, /may have printed/, 'guard 9 keeps its sentence');
  assert.deepEqual(unsure.cart.log, []);
});

test('a busy badge directory gives the step its wait from Retry-After; the next scan or a closed step clears it', async () => {
  const { cart, flow, tick } = setup({ cart: { policy: { requires_rfid: true, configured: true } } });
  cart.result = async () => { throw new ApiError(503, 'RFID directory is busy. Wait before scanning again.', 5); };
  await flow.run();
  assert.equal(flow.rfid.retryAt.value, null);
  flow.rfid.code.value = '42';
  await flow.rfid.submit();
  assert.equal(flow.rfid.open.value, true);
  assert.equal(flow.rfid.retryAt.value, 1_000_000 + 5_000, 'five seconds from the refusal, on the session clock');
  tick(6_000);
  cart.result = async () => { throw new ApiError(403, 'No active employee was found for this RFID card.', 5); };
  flow.rfid.code.value = '43';
  await flow.rfid.submit();
  assert.equal(flow.rfid.retryAt.value, null, 'only the busy answer (503) counts down');
  cart.result = async () => { throw new ApiError(503, 'RFID directory is busy. Wait before scanning again.', 3); };
  flow.rfid.code.value = '44';
  await flow.rfid.submit();
  assert.ok(flow.rfid.retryAt.value);
  flow.cancel();
  assert.equal(flow.rfid.retryAt.value, null);
  assert.equal(prints(cart).length, 3, 'one request per scan, never retried');
  // Busy, then a good scan: the countdown goes with the scan that follows it, and the step closes on its own.
  await flow.run();
  cart.result = async () => { throw new ApiError(503, 'RFID directory is busy. Wait before scanning again.', 4); };
  flow.rfid.code.value = '45';
  await flow.rfid.submit();
  assert.ok(flow.rfid.retryAt.value);
  const gate = deferred();
  cart.result = async () => { await gate.promise; return OK(1); };
  flow.rfid.code.value = '46';
  const good = flow.rfid.submit();
  assert.equal(flow.rfid.retryAt.value, null, 'no countdown while the next scan is checked');
  gate.resolve();
  await good;
  assert.equal(flow.rfid.open.value, false);
  assert.equal(flow.rfid.retryAt.value, null);
});

/* ── Guard 10: the store's own rules hold underneath ─────────────────────── */

test('guard 10: when the cart cannot be re-read after a print, queued rows become unconfirmed and nothing is resent', async () => {
  setActivePinia(createPinia());
  const map = new Map();
  globalThis.localStorage = globalThis.sessionStorage = { getItem: k => map.get(k) ?? null, setItem: (k, v) => map.set(k, v), removeItem: k => map.delete(k) };
  let posts = 0;
  let reads = 0;
  globalThis.fetch = async (url, init = {}) => {
    if (url.includes('print-policy')) return new Response(JSON.stringify({ requires_rfid: false, configured: false }));
    if (init.method === 'POST') { posts++; throw new TypeError('Failed to fetch'); }
    reads++;
    return reads <= 2 ? new Response(JSON.stringify([row(1)])) : new Response('{"detail":"offline"}', { status: 503 });
  };
  const cart = useCart('print');
  const lost = [];
  const flow = useBatchPrint({ cart, stationAuth: fakeStation(station(), { required: false }), choiceMemory: null, pings: () => ({ 1: ready(1) }), onLost: b => lost.push(b), confirm: async () => true });
  await cart.fetch(); // the page reads the cart on mount
  await flow.run();
  assert.equal(posts, 1);
  assert.equal(cart.items[0].status, 'uncertain');
  assert.equal(flow.result.value?.kind, 'lost');
  assert.equal(flow.result.value?.unreadable, true);
  assert.equal(lost.length, 1);
  await flow.run();
  assert.equal(posts, 1, 'never retried');
});

/* ── New: soft hold, the in-place question, refusals ─────────────────────── */

test('every destination faulted holds the press; "Send anyway" lets the server judge', async () => {
  const { cart, flow } = setup({ deps: { pings: () => ({ 1: { printer_id: 1, ok: false, ms: null, error: 'timed out' } }) } });
  assert.equal(flow.canPrint.value, false);
  await flow.run();
  assert.deepEqual(cart.log, [], 'a held press makes no request');
  assert.equal(flow.phase.value, 'idle');
  await flow.run({ anyway: true });
  assert.equal(prints(cart).length, 1);
});

test('the hold is decided again on the fresh cart', async () => {
  const offline2 = { 1: ready(1), 2: { printer_id: 2, ok: false, ms: null, error: 'timed out' } };
  const { cart, flow } = setup({ items: [row(1)], cart: { server: () => [row(2, { template_id: 11, printer_ids: [2] })] }, deps: { pings: () => offline2 } });
  await flow.run();
  assert.equal(cart.log.includes('fetch'), true);
  assert.deepEqual(prints(cart), []);
  assert.equal(flow.phase.value, 'idle');
});

test('an unusual batch asks once; confirm is inert for 600 ms; cancel sends nothing', async () => {
  const many = Array.from({ length: 21 }, (_, i) => row(i + 1));
  const { cart, flow, tick } = setup({ items: many });
  await flow.run();
  assert.equal(flow.phase.value, 'asking');
  assert.equal(flow.question.value?.title, 'Print 21 labels?');
  await flow.confirm();
  assert.equal(flow.phase.value, 'asking', 'a tap inside the inert time is ignored');
  tick(CONFIRM_INERT_MS);
  await flow.confirm();
  assert.equal(prints(cart).length, 1);
  const cancelled = setup({ items: Array.from({ length: 21 }, (_, i) => row(i + 1)) });
  await cancelled.flow.run();
  cancelled.flow.cancel();
  assert.equal(cancelled.flow.phase.value, 'idle');
  assert.equal(cancelled.flow.question.value, null);
  assert.deepEqual(prints(cancelled.cart), []);
});

test('the server refusals become states, not raw errors', async () => {
  const busy = setup({ cart: { result: async () => { throw new ApiError(409, 'This cart is already printing.'); } } });
  await busy.flow.run();
  assert.equal(busy.flow.result.value?.kind, 'alreadySending');
  assert.equal(busy.flow.error.value, '');
  const interrupted = setup({ cart: { result: async () => { throw new ApiError(503, 'Printing interrupted while saving progress. Refresh the cart and check uncertain labels.'); } } });
  await interrupted.flow.run();
  assert.equal(interrupted.flow.result.value?.kind, 'lost');
  assert.equal(interrupted.calls.lost.length, 1);
  assert.equal(prints(interrupted.cart).length, 1, 'never retried');
  const dropped = setup({ cart: { result: async () => { throw new TypeError('Failed to fetch'); } } });
  await dropped.flow.run();
  assert.equal(dropped.flow.result.value?.kind, 'lost');
  assert.equal(prints(dropped.cart).length, 1, 'never retried');
  const empty = setup({ items: [row(1), row(2, { status: 'uncertain' })], cart: { result: async () => { throw new ApiError(400, 'No queued labels. Check any uncertain items before adding them again.'); } } });
  await empty.flow.run();
  assert.deepEqual([empty.flow.result.value?.title, empty.flow.result.value?.message], ['Nothing to send', "Answer for the labels marked 'may have printed' first."]);
  const gone = setup({ cart: { result: async () => { throw new ApiError(401, 'Station session expired'); } } });
  await gone.flow.run();
  assert.equal(gone.flow.result.value?.message, SIGN_IN_FIRST);
  const rfidDown = setup({ cart: { result: async () => { throw new ApiError(503, 'RFID directory is busy. Wait before scanning again.'); } } });
  await rfidDown.flow.run();
  assert.equal(rfidDown.flow.result.value?.kind, 'error');
  assert.equal(rfidDown.calls.lost.length, 0);
});

test('the outcome is reported, and a lost answer inside the badge step closes it', async () => {
  const { flow, calls } = setup();
  await flow.run();
  assert.equal(calls.outcomes.length, 1);
  assert.equal(calls.outcomes[0].kind, 'allSent');
  const badge = setup({ cart: { policy: { requires_rfid: true, configured: true }, result: async () => { throw new TypeError('Failed to fetch'); } } });
  await badge.flow.run();
  badge.flow.rfid.code.value = '1';
  await badge.flow.rfid.submit();
  assert.equal(badge.flow.rfid.open.value, false);
  assert.equal(badge.flow.result.value?.kind, 'lost');
  assert.equal(badge.flow.phase.value, 'idle');
});

test('kiosk leftovers must be answered before Print sends', async () => {
  let leftover = { count: 1, since: '10:12' };
  const { cart, flow } = setup({ deps: { leftover: () => leftover } });
  await flow.run();
  assert.deepEqual(cart.log, []);
  leftover = null;
  await flow.run();
  assert.equal(prints(cart).length, 1);
});

test('an unconfirmed label is resolved by the operator, never by the page', async () => {
  const unsure = row(7, { status: 'uncertain' });
  const printed = setup({ items: [unsure] });
  assert.equal(await printed.flow.resolve(unsure.id, 'printed'), true);
  assert.deepEqual(printed.cart.log, [{ remove: unsure.id }]);
  const again = setup({ items: [{ ...unsure }] });
  assert.equal(await again.flow.resolve(unsure.id, 'notPrinted'), true);
  assert.deepEqual(again.cart.log, [{ add: 7, trunk: 'none' }, { remove: unsure.id }]);
  const failing = setup({ items: [{ ...unsure }] });
  failing.cart.add = async () => { throw new Error('No label'); };
  assert.equal(await failing.flow.resolve(unsure.id, 'notPrinted'), false);
  assert.equal(failing.cart.items.length, 1, 'the record stays when the label could not be queued again');
  assert.equal(failing.flow.error.value, 'No label');
});
