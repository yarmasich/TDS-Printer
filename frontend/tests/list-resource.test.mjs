/**
 * One pick list as the page holds it (src/data/listResource.ts): its load
 * states, and the rule that a list read from the server never undoes a change
 * the admin made while that read was on its way.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createListResource } from '../src/data/listResource.ts';
import { compareEntries } from '../src/data/listEntries.ts';

const entry = (id, text, order = 0) => ({ id, text, order });
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
/** A fetch whose answers the test hands out one call at a time. */
function server() {
  const calls = [];
  const fetch = () => {
    const call = deferred();
    calls.push(call);
    return call.promise;
  };
  return { fetch, calls };
}
const texts = resource => resource.items.map(item => item.text);

test('before the first answer a list is loading, not empty', async () => {
  const { fetch, calls } = server();
  const list = createListResource(fetch, compareEntries);
  assert.deepEqual([list.loaded, list.loading, list.error, list.items.length], [false, false, '', 0]);

  const load = list.load();
  assert.deepEqual([list.loaded, list.loading], [false, true]);
  calls[0].resolve([entry(2, 'Mia'), entry(1, 'Abe')]);
  assert.equal(await load, true);
  assert.deepEqual([list.loaded, list.loading, list.error], [true, false, '']);
  assert.deepEqual(texts(list), ['Abe', 'Mia'], 'kept in the list\'s own order');
});

test('a load that fails before any answer leaves the list unloaded, with the reason', async () => {
  const { fetch, calls } = server();
  const list = createListResource(fetch, compareEntries);
  const load = list.load();
  calls[0].reject(new Error('Failed to fetch'));
  assert.equal(await load, false);
  assert.deepEqual([list.loaded, list.loading, list.error, list.items.length], [false, false, 'Failed to fetch', 0]);
});

test('a refresh that fails keeps the last good list; the next good one clears the error', async () => {
  const { fetch, calls } = server();
  const list = createListResource(fetch, compareEntries);
  const first = list.load();
  calls[0].resolve([entry(1, 'Abe')]);
  await first;

  const second = list.load();
  assert.deepEqual([list.loaded, list.loading], [true, true]);
  calls[1].reject(new Error('Request failed (502).'));
  assert.equal(await second, false);
  assert.deepEqual([list.loaded, list.error, texts(list)], [true, 'Request failed (502).', ['Abe']]);

  const third = list.load();
  assert.equal(list.error, 'Request failed (502).', 'the error stays until an answer replaces it');
  calls[2].resolve([entry(1, 'Abe'), entry(2, 'Mia')]);
  assert.equal(await third, true);
  assert.deepEqual([list.error, texts(list)], ['', ['Abe', 'Mia']]);
});

test('asking again while a load is on its way joins it instead of starting another', async () => {
  const { fetch, calls } = server();
  const list = createListResource(fetch, compareEntries);
  const [a, b] = [list.load(), list.load()];
  assert.equal(calls.length, 1);
  calls[0].resolve([]);
  assert.deepEqual(await Promise.all([a, b]), [true, true]);
  assert.deepEqual([list.loaded, list.items.length], [true, 0]);
});

test('an entry added while a load is on its way is not lost to the older answer', async () => {
  const { fetch, calls } = server();
  const list = createListResource(fetch, compareEntries);
  const first = list.load();
  calls[0].resolve([entry(1, 'Abe')]);
  await first;

  const refresh = list.load();          // asked before the add reached the server
  list.insert(entry(2, 'Mia'));         // the add came back first
  assert.deepEqual(texts(list), ['Abe', 'Mia']);
  calls[0 + 1].resolve([entry(1, 'Abe')]); // the older picture of the list
  await Promise.resolve(); await Promise.resolve();
  assert.deepEqual(texts(list), ['Abe', 'Mia'], 'the stale answer is not shown');
  assert.equal(list.loading, true, 'the list is read again instead');
  assert.equal(calls.length, 3);
  calls[2].resolve([entry(1, 'Abe'), entry(2, 'Mia'), entry(3, 'Zoe')]);
  assert.equal(await refresh, true);
  assert.deepEqual(texts(list), ['Abe', 'Mia', 'Zoe']);
});

test('a list that keeps changing under its load stops re-reading and keeps what the admin did', async () => {
  const { fetch, calls } = server();
  const list = createListResource(fetch, compareEntries);
  const load = list.load();
  for (let round = 0; round < 3; round += 1) {
    list.insert(entry(10 + round, `New ${round}`));
    calls[round].resolve([]);
    await Promise.resolve(); await Promise.resolve();
  }
  assert.equal(await load, true);
  assert.equal(calls.length, 3, 'three reads at most');
  assert.deepEqual(texts(list), ['New 0', 'New 1', 'New 2']);
  assert.deepEqual([list.loaded, list.loading, list.error], [true, false, '']);
});

test('local changes keep the order: insert, rename, delete', () => {
  const list = createListResource(async () => [], compareEntries);
  list.insert(entry(1, 'Mia'));
  list.insert(entry(2, 'Abe'));
  list.insert(entry(3, 'Rework', 1));
  assert.deepEqual(texts(list), ['Abe', 'Mia', 'Rework']);
  list.replace(entry(2, 'Zed'));
  assert.deepEqual(texts(list), ['Mia', 'Zed', 'Rework']);
  list.insert(entry(1, 'Mia Chen'));
  assert.deepEqual(texts(list), ['Mia Chen', 'Zed', 'Rework'], 'an id is in the list once');
  list.remove(1);
  list.remove(99);
  assert.deepEqual(texts(list), ['Zed', 'Rework']);
  list.replace(entry(50, 'Ghost'));
  assert.deepEqual(texts(list), ['Zed', 'Rework'], 'renaming a row that is gone adds nothing');
});
