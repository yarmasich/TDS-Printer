/**
 * The print session (composables/usePrintSession.ts): the one object the Find
 * pane and the batch pane share. Pins guard 11 (results belong to what is on
 * screen), guard 12 (add-all adds only displayed hits not in the batch), the
 * Enter path that can add but never print, and the wiring of outcome, lost
 * answer, recent batches and the kiosk idle reset.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { reactive } from 'vue';
import { usePrintSession } from '../src/composables/usePrintSession.ts';
import { ARM_DELAY_MS, CONFIRM_INERT_MS } from '../src/data/printPlan.ts';
import { ApiError } from '../src/api/client.ts';

const flush = () => new Promise(r => setImmediate(r));
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const station = { id: 4, username: 'zz', display_name: 'Plano1', enabled: true, default_printer_id: null, allowed_printers: [{ id: 1, name: 'Printer Test 150' }] };
let nextId = 1000;
const row = (labelId, status = 'queued') => ({ id: nextId++, label_id: labelId, status, error: '', discipline_name: '16K-EW-LS', project_name: 'Nscale',
  data_hall_name: '8k&16k', left_text: `A\nCBL#7.${labelId}`, right_text: `B\nCBL#7.${labelId}`, template_name: 'R150', template_id: 10, printer_ids: [1], added_at: '' });
const hit = n => ({ label_id: n, discipline_id: 1, discipline_name: '16K-EW-LS', project_name: 'Nscale', data_hall_name: '8k&16k', sheet_name: 'S',
  row_idx: n, left_text: `CBL#7.${n}`, right_text: `CBL#7.${n}`, matched_left: true, matched_right: true, trunk_no: '7', leg_no: String(n) });
const answer = (q, n, extra = {}) => {
  const expanded = n === 1 ? [q] : Array.from({ length: n }, (_, i) => `7.${i + 1}`);
  return { query: q, expanded, hits: Array.from({ length: n }, (_, i) => hit(i + 1)), total: n, truncated: false, offset: 0, ...extra };
};
const site = { scope: 'discipline', projectId: 1, disciplineId: 2, name: '16K-EW-LS', canPrint: true,
  batchSite: { project: 'Nscale', places: [{ hall: '8k&16k', discipline: '16K-EW-LS' }] } };

function setup({ items = [], search = (url) => answer('7.1-12', 12), recent = async () => { throw new ApiError(405, 'Method Not Allowed'); }, kiosk = false } = {}) {
  const log = [];
  const cart = reactive({
    items, printing: false,
    get queuedCount() { return this.items.filter(i => i.status === 'queued').length; },
    get hasPrinting() { return this.printing || this.items.some(i => i.status === 'printing'); },
    async fetch() { log.push('fetch'); },
    async printPolicy() { log.push('policy'); return { requires_rfid: false, configured: false }; },
    async printAll(operator, reason) { log.push({ print: { operator, reason } }); const n = this.queuedCount; this.items = this.items.filter(i => i.status !== 'queued'); return { ok: n, errors: [], log_ids: [], printers: [{ printer_name: 'Printer Test 150', sent: n, failed: 0 }] }; },
    async add(labelId) { log.push({ add: labelId }); },
    async addMany(ids) { log.push({ addMany: ids }); },
    async remove(id) { log.push({ remove: id }); this.items = this.items.filter(i => i.id !== id); },
    async clear() { log.push('clear'); this.items = []; },
  });
  const gets = [];
  const posts = [];
  const storage = new Map();
  const memoryStore = { getItem: k => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, v), removeItem: k => storage.delete(k) };
  const clock = { t: 10_000, now() { return this.t; } };
  const focus = { search: 0, rows: 0 };
  let pickers = { operator: 'Casey', reason: 'Damaged label' };
  const session = usePrintSession({
    kiosk, cart, stationAuth: reactive({ station, required: true, error: '', async restore() {} }),
    get: async (url) => { gets.push(url); if (url.startsWith('/api/cart/recent')) return recent(url); return search(url); },
    post: async (path, body) => { posts.push({ path, body }); return { added: body.label_ids?.length ?? 1, skipped: 0, items: [] }; },
    sid: () => 'sid', identity: () => 'token', clock, doc: null,
    timers: { setTimeout: () => 0, clearTimeout: () => {} },
    pings: () => ({ 1: { printer_id: 1, ok: true, ms: 3, error: '', device_status: { state: 'ready' } } }),
    choiceMemory: null, recentStorage: memoryStore, stationId: () => 4,
    pickerMemory: { read: () => pickers, write: v => { pickers = v; } },
    confirm: async () => true,
    focusSearch: () => focus.search++, focusRows: () => focus.rows++,
  });
  session.setSite(site);
  return { session, cart, log, gets, posts, clock, focus, storage, pickers: () => pickers };
}

/* ── Guard 11 ────────────────────────────────────────────────────────────── */

test('guard 11: editing the text or changing the site clears the results at once', async () => {
  const { session } = setup();
  session.setQuery('7.1-12');
  await session.search();
  assert.equal(session.results.data.value?.hits.length, 12);
  session.setQuery('7.1-1');
  assert.equal(session.results.data.value, null);
  session.setQuery('7.1-12');
  await session.search();
  session.setSite({ ...site, disciplineId: 3, name: 'Other' });
  assert.equal(session.results.data.value, null);
});

test('guard 11: a search answer that arrives after the text changed is dropped', async () => {
  const gate = deferred();
  const { session } = setup({ search: () => gate.promise });
  session.setQuery('7.1-12');
  const pending = session.search();
  session.setQuery('7.2');
  gate.resolve(answer('7.1-12', 12));
  await pending;
  assert.equal(session.results.data.value, null);
});

test('the search carries the site; a one-character or oversized query makes no request', async () => {
  const { session, gets } = setup();
  session.setQuery('a');
  await session.search();
  session.setQuery('1-6000');
  await session.search();
  assert.deepEqual(gets, []);
  assert.equal(session.readback.value.sentence, '6,000 cables: the limit is 5,000. Narrow the range.');
  session.setQuery('7.1-12');
  await session.search();
  assert.deepEqual(gets, ['/api/labels/search?q=7.1-12&project_id=1&discipline_id=2']);
  assert.equal(session.found.value?.sentence, '12 of 12 found in 16K-EW-LS');
});

/* ── Enter: add, pick or nothing; never a print ──────────────────────────── */

test('Enter finds; Enter again (released, armed) adds the hits not in the batch; nothing ever prints', async () => {
  const { session, posts, log, clock } = setup({ items: [row(2)] });
  session.setQuery('7.1-12');
  assert.equal(session.enter({}), 'search');
  await flush();
  assert.equal(session.enter({}).reason, 'held', 'the first Enter is still down');
  session.enterReleased();
  assert.equal(session.enter({}).reason, 'notArmed');
  clock.t += ARM_DELAY_MS;
  assert.equal(session.enter({ repeat: true }).reason, 'repeat');
  const plan = session.enter({});
  assert.equal(plan.kind, 'add');
  await flush();
  assert.deepEqual(posts.map(p => [p.path, p.body.label_ids]), [['/api/cart/batch', [1, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]]]);
  assert.equal(log.some(e => e.print || e === 'policy'), false);
});

test('Enter on a text search moves to the rows and adds nothing', async () => {
  const { session, posts, clock, focus } = setup({ search: () => answer('R08', 3) });
  session.setQuery('R08');
  session.enter({});
  await flush();
  session.enterReleased();
  clock.t += ARM_DELAY_MS;
  assert.equal(session.enter({}).kind, 'pick');
  assert.equal(focus.rows, 1);
  assert.deepEqual(posts, []);
});

test('Ctrl+Enter prints the batch through the guarded chain, once', async () => {
  const { session, log } = setup({ items: [row(1)] });
  await Promise.all([session.printShortcut({}), session.printShortcut({}), session.printShortcut({ repeat: true })]);
  assert.equal(log.filter(e => e.print).length, 1);
  assert.deepEqual(log.find(e => e.print).print, { operator: 'Casey', reason: 'Damaged label' });
});

test('a Ctrl+Enter still held after a print that left labels queued does not print them', async () => {
  const { session, log, cart } = setup({ items: [row(1)] });
  cart.printAll = async function () {
    log.push({ print: {} });
    return { ok: 0, errors: [{ item_id: this.items[0].id, error: 'Printer Printer Test 150 cover is open. Close it, then print again.', uncertain: false }], log_ids: [] };
  };
  await session.printShortcut({});
  assert.equal(cart.queuedCount, 1, 'the label is still queued');
  await session.printShortcut({ repeat: true });
  assert.equal(log.filter(e => e.print).length, 1);
});

/* ── Guard 12 ────────────────────────────────────────────────────────────── */

test('guard 12: add-all adds only the displayed hits that are not in the batch', async () => {
  const { session, posts } = setup({ items: [row(2), row(3), row(4, 'uncertain')], search: () => answer('7.1-5', 5) });
  session.setQuery('7.1-5');
  await session.search();
  assert.deepEqual(session.pendingIds('none'), [1, 5], 'in the batch, or waiting for an answer, is left out');
  await session.addAll('none');
  assert.deepEqual(posts.map(p => p.body.label_ids), [[1, 5]]);
});

test('guard 12: over twenty asks in place; the answer is inert at first; Cancel adds nothing', async () => {
  const { session, posts, clock } = setup({ search: () => answer('7.1-21', 21) });
  session.setQuery('7.1-21');
  await session.search();
  await session.addAll('none');
  assert.deepEqual(posts, []);
  assert.equal(session.addQuestion.value?.title, 'Add 21 labels to the batch?');
  assert.equal(session.addQuestion.value?.confirmLabel, 'Add 21');
  await session.confirmAdd();
  assert.deepEqual(posts, [], 'ignored inside the inert time');
  clock.t += CONFIRM_INERT_MS;
  await session.confirmAdd();
  assert.equal(posts.length, 1);
  await session.addAll('none');
  session.cancelAdd();
  assert.equal(session.addQuestion.value, null);
});

/* ── Wiring ──────────────────────────────────────────────────────────────── */

test('a print that sent something clears the search, refocuses it and is remembered on this device', async () => {
  const { session, focus, storage } = setup({ items: [row(1), row(2)] });
  session.setQuery('7.1-2');
  await session.search();
  await session.print.run();
  assert.equal(session.query.value, '');
  assert.equal(session.results.data.value, null);
  assert.equal(focus.search, 1);
  await flush();
  assert.equal(session.recent.value.source, 'device');
  assert.equal(session.lastBatch.value?.sent, 2);
  assert.ok(storage.has('tds-recent.print.station.4'));
  assert.equal(session.sentToday(1), 10_000);
});

test('the server\'s recent prints are used when it has them', async () => {
  const rows = [{ id: 1, ts: '2026-12-05T10:42:20+00:00', status: 'ok', label_id: 5, trunk_no: '7', leg_no: '5', left_text: 'A', right_text: 'B', printer_name: 'P', operator: '', reason: '', error: '' }];
  const { session, gets } = setup({ recent: async () => rows });
  await session.refreshRecent();
  assert.ok(gets.includes('/api/cart/recent?limit=30'));
  assert.equal(session.recent.value.source, 'server');
  assert.equal(session.lastBatch.value?.labels[0].cable, '7.5');
});

test('Print again re-adds the sent labels and says which no longer exist; it never prints', async () => {
  const { session, posts, log } = setup();
  const batch = { at: 1, labels: [
    { labelId: 1, cable: '7.1', text: 'A', printer: 'P', status: 'sent' },
    { labelId: null, cable: '7.2', text: 'B', printer: 'P', status: 'sent' },
    { labelId: 3, cable: '7.3', text: 'C', printer: 'P', status: 'uncertain' },
  ] };
  const result = await session.printAgain(batch);
  assert.deepEqual(posts.map(p => p.body.label_ids), [[1]]);
  assert.equal(result.note, '7.2 no longer exists.');
  assert.equal(log.some(e => e.print), false);
});

test('the kiosk idle reset clears the person, keeps the batch and flags it as leftover', async () => {
  const { session, log, clock, pickers } = setup({ items: [row(1), row(2), row(3)], kiosk: true });
  session.setQuery('7.1');
  await session.search();
  clock.t = new Date(2026, 11, 5, 10, 12).getTime();
  session.idleReset();
  assert.equal(session.query.value, '');
  assert.equal(session.results.data.value, null);
  assert.deepEqual([session.operator.value, session.reason.value], ['', '']);
  assert.deepEqual(pickers(), { operator: '', reason: '' });
  assert.deepEqual(session.leftover.value, { count: 3, since: '10:12' });
  assert.equal(session.printButton.value.title, 'Review 3 leftover labels');
  assert.deepEqual(log, [], 'nothing printed, nothing cleared');
  await session.print.run();
  assert.equal(log.some(e => e.print), false, 'Print waits for an answer about the leftovers');
  session.keepLeftover();
  assert.equal(session.leftover.value, null);
  assert.equal(session.printButton.value.title, 'Print 3 labels');
});

test('a second idle reset with the leftovers unanswered keeps their time and refreshes the count', async () => {
  const { session, cart, clock } = setup({ items: [row(1), row(2), row(3)], kiosk: true });
  clock.t = new Date(2026, 11, 5, 10, 12).getTime();
  session.idleReset();
  assert.deepEqual(session.leftover.value, { count: 3, since: '10:12' });
  // Someone taps the kiosk, adds a label, does not answer, and walks away.
  cart.items = [...cart.items, row(4)];
  clock.t = new Date(2026, 11, 5, 10, 31).getTime();
  session.idleReset();
  assert.deepEqual(session.leftover.value, { count: 4, since: '10:12' }, 'the batch was left at 10:12, not at 10:31');
  session.keepLeftover();
  clock.t = new Date(2026, 11, 5, 10, 40).getTime();
  session.idleReset();
  assert.deepEqual(session.leftover.value, { count: 4, since: '10:40' }, 'once answered, a new spell starts a new flag');
});

test('a lost answer is followed to the end and recorded once', async () => {
  const { session, cart } = setup({ items: [row(1)] });
  cart.printAll = async function () { throw new TypeError('Failed to fetch'); };
  await session.print.run();
  assert.equal(session.print.result.value?.kind, 'lost');
  assert.equal(session.progress.mode.value, 'recovering');
});

test('operator and reason come back from the picker memory and are written back', () => {
  const { session, pickers } = setup();
  assert.deepEqual([session.operator.value, session.reason.value], ['Casey', 'Damaged label']);
  session.operator.value = 'Dana';
  assert.deepEqual(pickers(), { operator: 'Dana', reason: 'Damaged label' });
});
