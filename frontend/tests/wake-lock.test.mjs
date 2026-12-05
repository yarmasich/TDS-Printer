/**
 * The kiosk keeps its screen on (composables/useWakeLock.ts): a screen wake
 * lock while the kiosk is open, feature-detected (it needs a secure context:
 * a tablet on plain http gets none and nothing breaks), and taken again when
 * the page is shown after the system released it.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { useWakeLock } from '../src/composables/useWakeLock.ts';

const flush = () => new Promise((r) => setImmediate(r));

function docLike(state = 'visible') {
  const doc = new EventTarget();
  doc.visibilityState = state;
  let listeners = 0;
  const add = doc.addEventListener.bind(doc), remove = doc.removeEventListener.bind(doc);
  doc.addEventListener = (t, f, o) => { listeners++; add(t, f, o); };
  doc.removeEventListener = (t, f, o) => { listeners--; remove(t, f, o); };
  doc.listeners = () => listeners;
  doc.show = (s) => { doc.visibilityState = s; doc.dispatchEvent(new Event('visibilitychange')); };
  return doc;
}

/** navigator.wakeLock with sentinels the test can release, and requests it can hold or refuse. */
function wakeLockApi({ refuse = false, hold = false } = {}) {
  const requests = [];
  const sentinels = [];
  const held = [];
  const api = {
    refuse,
    async request(type) {
      requests.push(type);
      if (api.refuse) throw Object.assign(new Error('not allowed'), { name: 'NotAllowedError' });
      const sentinel = new EventTarget();
      sentinel.released = false;
      sentinel.type = type;
      sentinel.release = async () => {
        if (sentinel.released) return;
        sentinel.released = true;
        sentinel.dispatchEvent(new Event('release'));
      };
      sentinels.push(sentinel);
      if (hold) await new Promise((resolve) => held.push(resolve));
      return sentinel;
    },
  };
  return { nav: { wakeLock: api }, api, requests, sentinels, release: () => held.splice(0).forEach((r) => r()) };
}

test('the screen is kept on while the kiosk is open', async () => {
  const w = wakeLockApi();
  const lock = useWakeLock({ nav: w.nav, doc: docLike() });
  await flush();
  assert.equal(lock.supported, true);
  assert.deepEqual(w.requests, ['screen']);
  assert.equal(lock.active.value, true);
});

test('no wake lock in this browser (plain http on the LAN, an old tablet): nothing happens, nothing breaks', async () => {
  const doc = docLike();
  const lock = useWakeLock({ nav: {}, doc });
  await flush();
  assert.equal(lock.supported, false);
  assert.equal(lock.active.value, false);
  lock.stop();
  const none = useWakeLock({ nav: null, doc });
  assert.equal(none.supported, false);
});

test('a refused request is quiet and tried again when the page is shown', async () => {
  const w = wakeLockApi({ refuse: true });
  const doc = docLike();
  const lock = useWakeLock({ nav: w.nav, doc });
  await flush();
  assert.equal(lock.active.value, false);
  w.api.refuse = false;
  doc.show('hidden');
  doc.show('visible');
  await flush();
  assert.equal(w.requests.length, 2);
  assert.equal(lock.active.value, true);
});

test('released by the system when the tablet sleeps, taken again when it wakes', async () => {
  const w = wakeLockApi();
  const doc = docLike();
  const lock = useWakeLock({ nav: w.nav, doc });
  await flush();
  doc.show('hidden');
  await w.sentinels[0].release();
  assert.equal(lock.active.value, false);
  doc.show('visible');
  await flush();
  assert.equal(w.requests.length, 2);
  assert.equal(lock.active.value, true);
});

test('not asked for while the page is hidden; asked for once it is shown', async () => {
  const w = wakeLockApi();
  const doc = docLike('hidden');
  useWakeLock({ nav: w.nav, doc });
  await flush();
  assert.equal(w.requests.length, 0);
  doc.show('visible');
  await flush();
  assert.equal(w.requests.length, 1);
});

test('shown again while a lock is held or being asked for: no second request', async () => {
  const w = wakeLockApi({ hold: true });
  const doc = docLike();
  useWakeLock({ nav: w.nav, doc });
  doc.show('visible');
  doc.show('visible');
  w.release();
  await flush();
  doc.show('visible');
  await flush();
  assert.equal(w.requests.length, 1);
});

test('leaving the kiosk releases the lock and the listener; a lock granted after that is released at once', async () => {
  const w = wakeLockApi();
  const doc = docLike();
  const lock = useWakeLock({ nav: w.nav, doc });
  await flush();
  assert.equal(doc.listeners(), 1);
  lock.stop();
  await flush();
  assert.equal(w.sentinels[0].released, true);
  assert.equal(lock.active.value, false);
  assert.equal(doc.listeners(), 0);

  const late = wakeLockApi({ hold: true });
  const lock2 = useWakeLock({ nav: late.nav, doc: docLike() });
  await flush();
  lock2.stop();
  late.release();
  await flush();
  assert.equal(late.sentinels[0].released, true);
  assert.equal(lock2.active.value, false);
});
