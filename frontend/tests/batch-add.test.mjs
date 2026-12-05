/**
 * Adding to the batch (composables/useBatchAdd.ts): one request per label at a
 * time, `dedupe: true` so two taps that race the first answer still give one
 * label, the batch route for bulk adds with a clean fall back to one add per
 * label on an older server, and "−" removing the newest queued copy.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { reactive } from 'vue';
import { useBatchAdd, BATCH_ADD_MAX } from '../src/composables/useBatchAdd.ts';
import { ApiError } from '../src/api/client.ts';

const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
let nextId = 1;
const row = (labelId, status = 'queued') => ({ id: nextId++, label_id: labelId, status });

function setup({ items = [], post, locked = false } = {}) {
  const log = [];
  const cart = reactive({
    items,
    async fetch() { log.push('fetch'); },
    async add(labelId, trunk) { log.push({ storeAdd: labelId, trunk }); },
    async addMany(ids, trunk) { log.push({ storeAddMany: ids, trunk }); },
    async remove(id) { log.push({ remove: id }); this.items = this.items.filter(i => i.id !== id); },
  });
  const posts = [];
  let token = 'station-a';
  const adder = useBatchAdd({
    cart, sid: () => 'sid-1', identity: () => token, locked: () => locked,
    post: async (path, body) => { posts.push({ path, body }); return post ? post(path, body) : {}; },
  });
  return { cart, log, posts, adder, switchStation: () => { token = 'station-b'; } };
}

test('a double tap on Add sends one request, marked dedupe, then reads the batch', async () => {
  const gate = deferred();
  const { adder, posts, log } = setup({ post: () => gate.promise });
  const first = adder.add(7);
  const second = await adder.add(7);
  assert.equal(adder.adding(7), true);
  assert.deepEqual(second, { ok: false, dropped: true });
  gate.resolve({ id: 1 });
  assert.deepEqual(await first, { ok: true });
  assert.deepEqual(posts, [{ path: '/api/cart', body: { sid: 'sid-1', label_id: 7, trunk: 'none', dedupe: true } }]);
  assert.deepEqual(log, ['fetch']);
  assert.equal(adder.adding(7), false);
});

test('different labels add side by side; the trunk choice is sent', async () => {
  const { adder, posts } = setup();
  await Promise.all([adder.add(1), adder.add(2, 'with')]);
  assert.deepEqual(posts.map(p => [p.body.label_id, p.body.trunk]), [[1, 'none'], [2, 'with']]);
});

test('a refused add is reported for that label and nothing else is tried', async () => {
  let refusals = 1;
  const { adder, posts, log } = setup({ post: async () => { if (refusals-- > 0) throw new ApiError(404, 'No trunk label 7 in 16K-EW-LS-Trunk'); return {}; } });
  const result = await adder.add(7, 'with');
  assert.deepEqual(result, { ok: false, message: 'No trunk label 7 in 16K-EW-LS-Trunk' });
  assert.equal(adder.failures.value[7], 'No trunk label 7 in 16K-EW-LS-Trunk');
  assert.equal(posts.length, 1);
  assert.deepEqual(log, []);
  assert.deepEqual(await adder.add(7), { ok: true });
  assert.equal(adder.failures.value[7], undefined, 'a new attempt clears the old failure');
});

test('a late answer for the previous station does not repaint the batch', async () => {
  const gate = deferred();
  const { adder, log, switchStation } = setup({ post: () => gate.promise });
  const pending = adder.add(1);
  switchStation();
  gate.resolve({});
  await pending;
  assert.deepEqual(log, []);
});

test('"+" is a deliberate copy through the store, without dedupe', async () => {
  const { adder, posts, log } = setup();
  await adder.copy(3);
  assert.deepEqual(posts, []);
  assert.deepEqual(log, [{ storeAdd: 3, trunk: 'none' }]);
});

test('bulk add is one request to the batch route', async () => {
  const { adder, posts, log } = setup({ post: async () => ({ added: 2, skipped: 1, items: [] }) });
  const result = await adder.addMany([1, 2, 3], 'with');
  assert.deepEqual(posts, [{ path: '/api/cart/batch', body: { sid: 'sid-1', label_ids: [1, 2, 3], trunk: 'with' } }]);
  assert.deepEqual(result, { ok: true, added: 2, skipped: 1, skippedIds: [] });
  assert.deepEqual(log, ['fetch']);
  const lists = setup({ post: async () => ({ added: [{ id: 1 }], skipped: [3], items: [] }) });
  assert.deepEqual(await lists.adder.addMany([1, 3]), { ok: true, added: 1, skipped: 1, skippedIds: [3] });
});

test('an older server without the batch route falls back to one add per label', async () => {
  for (const missing of [new ApiError(405, 'Method Not Allowed'), new ApiError(404, 'Not Found')]) {
    const { adder, posts, log } = setup({ post: async () => { throw missing; } });
    const result = await adder.addMany([1, 2], 'none');
    assert.equal(posts.length, 1);
    assert.deepEqual(log, [{ storeAddMany: [1, 2], trunk: 'none' }]);
    assert.equal(result.ok, true);
  }
});

test('a refused bulk add is not retried label by label', async () => {
  const { adder, log } = setup({ post: async () => { throw new ApiError(404, 'No trunk label 7 in 16K-EW-LS-Trunk'); } });
  const result = await adder.addMany([1, 2], 'with');
  assert.deepEqual(result, { ok: false, added: 0, skipped: 0, skippedIds: [], message: 'No trunk label 7 in 16K-EW-LS-Trunk' });
  assert.deepEqual(log, []);
  assert.equal(adder.failure.value, 'No trunk label 7 in 16K-EW-LS-Trunk');
});

test('more than the route takes goes in chunks, in order', async () => {
  const { adder, posts } = setup({ post: async (_, body) => ({ added: body.label_ids.length, skipped: 0, items: [] }) });
  const ids = Array.from({ length: BATCH_ADD_MAX + 100 }, (_, i) => i + 1);
  const result = await adder.addMany(ids);
  assert.deepEqual(posts.map(p => p.body.label_ids.length), [BATCH_ADD_MAX, 100]);
  assert.equal(result.added, BATCH_ADD_MAX + 100);
});

test('bulk add skips labels already being added and locks the ones it sends', async () => {
  const gate = deferred();
  const { adder, posts } = setup({ post: (path) => (path === '/api/cart' ? gate.promise : Promise.resolve({ added: 1, skipped: 0 })) });
  const single = adder.add(1);
  const bulk = adder.addMany([1, 2]);
  assert.equal(adder.adding(2), true);
  await bulk;
  assert.deepEqual(posts.find(p => p.path === '/api/cart/batch').body.label_ids, [2]);
  gate.resolve({});
  await single;
  assert.equal(adder.busy.value, false);
});

test('"−" removes the newest queued copy of that label, never one that may have printed', async () => {
  const items = [row(5), row(5), row(5, 'uncertain'), row(6)];
  const newest = items[1].id;
  const { adder, log } = setup({ items });
  assert.equal(await adder.stepDown(5), true);
  assert.deepEqual(log, [{ remove: newest }]);
  const only = setup({ items: [row(8, 'uncertain')] });
  assert.equal(await only.adder.stepDown(8), false);
  assert.deepEqual(only.log, []);
});

test('nothing is added or removed while the batch is locked for sending', async () => {
  const { adder, posts, log } = setup({ items: [row(1)], locked: true });
  assert.deepEqual(await adder.add(2), { ok: false, dropped: true });
  assert.equal((await adder.addMany([3])).ok, false);
  assert.equal(await adder.stepDown(1), false);
  assert.deepEqual([posts, log], [[], []]);
});
