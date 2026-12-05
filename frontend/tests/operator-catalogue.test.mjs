/**
 * The operator catalogue (composables/useOperatorCatalogue.ts): projects,
 * halls and disciplines, loaded once for Print and the kiosk together. Two
 * callers at once share one load; a fresh catalogue is reused; a station
 * change or a forced reload asks again; a failure keeps what was there.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createCatalogue } from '../src/composables/useOperatorCatalogue.ts';

const flush = () => new Promise(r => setImmediate(r));
function setup({ fail = null } = {}) {
  const calls = [];
  let who = 'station-a';
  const clock = { t: 1000 };
  const pending = [];
  const get = (path) => {
    calls.push(path);
    if (fail && fail(path)) return Promise.reject(new Error('Failed to fetch'));
    return new Promise((resolve) => pending.push(() => resolve(path === '/api/projects' ? [{ id: 1, name: `P-${who}` }] : path === '/api/halls' ? [{ id: 2, project_id: 1, name: 'H' }] : [{ id: 3, name: 'D' }])));
  };
  const catalogue = createCatalogue({ get, identity: () => who, now: () => clock.t, maxAgeMs: 30_000 });
  const answer = async () => { while (pending.length) pending.shift()(); await flush(); };
  return { catalogue, calls, clock, answer, setWho: (w) => { who = w; } };
}

test('two callers at once share one load of the three lists', async () => {
  const { catalogue, calls, answer } = setup();
  const a = catalogue.load();
  const b = catalogue.load();
  assert.equal(catalogue.state.loading, true);
  await answer(); await a; await b;
  assert.deepEqual(calls, ['/api/projects', '/api/halls', '/api/disciplines']);
  assert.equal(catalogue.state.loading, false);
  assert.equal(catalogue.state.projects[0].name, 'P-station-a');
  assert.equal(catalogue.state.halls.length, 1);
  assert.equal(catalogue.state.disciplines.length, 1);
  assert.equal(catalogue.state.ready, true);
});

test('a fresh catalogue is reused; an old one, a forced reload or another station asks again', async () => {
  const { catalogue, calls, clock, answer, setWho } = setup();
  const first = catalogue.load(); await answer(); await first;
  await catalogue.load();
  assert.equal(calls.length, 3);
  clock.t += 31_000;
  const old = catalogue.load(); await answer(); await old;
  assert.equal(calls.length, 6);
  const forced = catalogue.load({ force: true }); await answer(); await forced;
  assert.equal(calls.length, 9);
  setWho('station-b');
  assert.equal(catalogue.state.ready, false, 'the lists belong to the station that loaded them');
  const other = catalogue.load(); await answer(); await other;
  assert.equal(calls.length, 12);
  assert.equal(catalogue.state.projects[0].name, 'P-station-b');
});

test('an answer for a station that has since changed is dropped', async () => {
  const { catalogue, answer, setWho } = setup();
  const running = catalogue.load();
  setWho('station-b');
  await answer(); await running;
  assert.deepEqual(catalogue.state.projects, []);
  assert.equal(catalogue.state.ready, false);
});

test('a failure says what could not be loaded and keeps the lists already there', async () => {
  let failing = false;
  const { catalogue, answer, clock } = setup({ fail: () => failing });
  const first = catalogue.load(); await answer(); await first;
  failing = true;
  clock.t += 60_000;
  await catalogue.load();
  assert.equal(catalogue.state.error, 'Could not load projects: Failed to fetch');
  assert.equal(catalogue.state.projects.length, 1);
  failing = false;
  const again = catalogue.load(); await answer(); await again;
  assert.equal(catalogue.state.error, '');
});
