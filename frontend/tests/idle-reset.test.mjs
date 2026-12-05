/**
 * The kiosk's idle reset (composables/useIdleReset.ts): after KIOSK_IDLE_MS
 * (two minutes) without a touch or a key the next person starts clean. The
 * reset itself is the page's (usePrintSession.idleReset(): query, results,
 * Operator and Reason; never the batch). This pins when it runs: once per
 * idle spell, never in the middle of a send, at once after a long sleep.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { useIdleReset, idleStep, KIOSK_IDLE_MS, IDLE_RETRY_MS, ACTIVITY_EVENTS } from '../src/composables/useIdleReset.ts';

/** A virtual clock with a timer queue. */
function fakeTime() {
  const clock = { t: 1_000_000 };
  let seq = 0;
  let queue = [];
  const timers = {
    setTimeout(fn, ms) { const id = ++seq; queue.push({ id, due: clock.t + Math.max(0, ms), fn }); return id; },
    clearTimeout(id) { queue = queue.filter((q) => q.id !== id); },
  };
  function advance(ms) {
    const end = clock.t + ms;
    for (;;) {
      queue.sort((a, b) => a.due - b.due || a.id - b.id);
      const next = queue[0];
      if (!next || next.due > end) break;
      queue.shift();
      clock.t = next.due;
      next.fn();
    }
    clock.t = end;
  }
  return { clock, timers, advance, pending: () => queue.length, now: () => clock.t };
}

/** A window-like target that records how listeners are registered. */
function windowLike() {
  const target = new EventTarget();
  const added = [];
  const add = target.addEventListener.bind(target);
  const remove = target.removeEventListener.bind(target);
  target.addEventListener = (type, fn, options) => { added.push({ type, options }); add(type, fn, options); };
  target.removeEventListener = (type, fn, options) => { const i = added.findIndex((a) => a.type === type); if (i !== -1) added.splice(i, 1); remove(type, fn, options); };
  target.added = added;
  return target;
}

function docLike() {
  const doc = new EventTarget();
  doc.visibilityState = 'visible';
  let listeners = 0;
  const add = doc.addEventListener.bind(doc), remove = doc.removeEventListener.bind(doc);
  doc.addEventListener = (t, f, o) => { listeners++; add(t, f, o); };
  doc.removeEventListener = (t, f, o) => { listeners--; remove(t, f, o); };
  doc.listeners = () => listeners;
  doc.show = (state) => { doc.visibilityState = state; doc.dispatchEvent(new Event('visibilitychange')); };
  return doc;
}

/** A person's touch or key: marked so the injected `trusted` lets it through. */
const person = (type) => Object.assign(new Event(type), { person: true });

function setup({ step = () => 'reset', trusted = (e) => !!e.person } = {}) {
  const time = fakeTime();
  const target = windowLike();
  const doc = docLike();
  let resets = 0;
  const idle = useIdleReset({ onIdle: () => resets++, step: () => step(), target, doc, timers: time.timers, now: time.now, trusted });
  return { ...time, target, doc, idle, resets: () => resets };
}

test('two minutes, the spec value', () => {
  assert.equal(KIOSK_IDLE_MS, 120_000);
});

test('after two minutes without a touch or a key the page is reset, once', () => {
  const t = setup();
  t.advance(KIOSK_IDLE_MS - 1);
  assert.equal(t.resets(), 0);
  t.advance(1);
  assert.equal(t.resets(), 1);
  t.advance(10 * KIOSK_IDLE_MS);
  assert.equal(t.resets(), 1, 'nothing more until someone touches the kiosk again');
});

test('a touch or a key starts the two minutes again', () => {
  const t = setup();
  t.advance(100_000);
  t.target.dispatchEvent(person('pointerdown'));
  t.advance(100_000);
  assert.equal(t.resets(), 0);
  t.target.dispatchEvent(person('keydown'));
  t.advance(KIOSK_IDLE_MS - 1);
  assert.equal(t.resets(), 0);
  t.advance(1);
  assert.equal(t.resets(), 1);
});

test('after a reset, the next touch arms it again', () => {
  const t = setup();
  t.advance(KIOSK_IDLE_MS);
  assert.equal(t.resets(), 1);
  t.advance(5 * 60_000);
  t.target.dispatchEvent(person('touchstart'));
  t.advance(KIOSK_IDLE_MS);
  assert.equal(t.resets(), 2);
});

test('touches, keys, wheels and pointers all count, heard in the capture phase before anything can stop them', () => {
  assert.deepEqual([...ACTIVITY_EVENTS].sort(), ['keydown', 'pointerdown', 'touchstart', 'wheel']);
  for (const type of ACTIVITY_EVENTS) {
    const t = setup();
    t.advance(KIOSK_IDLE_MS - 10);
    t.target.dispatchEvent(person(type));
    t.advance(20);
    assert.equal(t.resets(), 0, type);
  }
  const t = setup();
  for (const type of ACTIVITY_EVENTS) {
    const entry = t.target.added.find((a) => a.type === type);
    assert.ok(entry, type);
    assert.equal(entry.options?.capture, true, `${type} in the capture phase (a badge scan stops its keys at the document)`);
  }
});

test('events the page makes itself do not count as a person', () => {
  const time = fakeTime();
  const target = windowLike();
  let resets = 0;
  useIdleReset({ onIdle: () => resets++, target, doc: docLike(), timers: time.timers, now: time.now });
  time.advance(KIOSK_IDLE_MS - 10);
  // A script-made event is not trusted (isTrusted false), e.g. the Escape the reset sends to close sheets.
  target.dispatchEvent(new Event('keydown'));
  time.advance(10);
  assert.equal(resets, 1);
});

test('a send or a badge being checked is never interrupted: the reset waits for it, then runs', () => {
  let step = 'wait';
  const t = setup({ step: () => step });
  t.advance(KIOSK_IDLE_MS);
  assert.equal(t.resets(), 0);
  t.advance(3 * IDLE_RETRY_MS);
  assert.equal(t.resets(), 0);
  step = 'reset';
  t.advance(IDLE_RETRY_MS);
  assert.equal(t.resets(), 1);
});

test('someone who touches the kiosk while the reset waits gets the full two minutes again', () => {
  let step = 'wait';
  const t = setup({ step: () => step });
  t.advance(KIOSK_IDLE_MS);
  t.target.dispatchEvent(person('pointerdown'));
  step = 'reset';
  t.advance(KIOSK_IDLE_MS - 1);
  assert.equal(t.resets(), 0);
  t.advance(1 + IDLE_RETRY_MS);
  assert.equal(t.resets(), 1);
});

test('nothing running (first-run setup): no reset, and the next touch arms it again', () => {
  let step = 'skip';
  const t = setup({ step: () => step });
  t.advance(3 * KIOSK_IDLE_MS);
  assert.equal(t.resets(), 0);
  assert.equal(t.pending(), 0, 'no timer left polling');
  step = 'reset';
  t.target.dispatchEvent(person('pointerdown'));
  t.advance(KIOSK_IDLE_MS);
  assert.equal(t.resets(), 1);
});

test('a tablet that wakes after a long sleep resets at once, before anyone uses the last person\'s page', () => {
  const t = setup();
  t.advance(30_000);
  t.doc.show('hidden');
  // Asleep: the browser runs no timers, but the clock moves on.
  t.clock.t += 60 * 60_000;
  t.doc.show('visible');
  t.advance(0);
  assert.equal(t.resets(), 1);
});

test('a kiosk that was reset, then slept, does not reset again on waking (the leftover keeps its time)', () => {
  const t = setup();
  t.advance(KIOSK_IDLE_MS);
  assert.equal(t.resets(), 1);
  t.doc.show('hidden');
  t.clock.t += 60 * 60_000;
  t.doc.show('visible');
  t.advance(KIOSK_IDLE_MS);
  assert.equal(t.resets(), 1);
});

test('shown again before the two minutes are up: the rest of the time is kept', () => {
  const t = setup();
  t.advance(30_000);
  t.doc.show('hidden');
  t.doc.show('visible');
  t.advance(KIOSK_IDLE_MS - 30_000 - 1);
  assert.equal(t.resets(), 0);
  t.advance(1);
  assert.equal(t.resets(), 1);
});

test('stop() removes every listener and the timer', () => {
  const t = setup();
  assert.ok(t.target.added.length >= ACTIVITY_EVENTS.length);
  assert.equal(t.doc.listeners(), 1);
  t.idle.stop();
  assert.equal(t.target.added.length, 0);
  assert.equal(t.doc.listeners(), 0);
  assert.equal(t.pending(), 0);
  t.target.dispatchEvent(person('pointerdown'));
  t.advance(3 * KIOSK_IDLE_MS);
  assert.equal(t.resets(), 0);
});

test('when the reset waits: a send, a badge being checked; when it is skipped: nothing running', () => {
  assert.equal(idleStep({ running: false, phase: 'idle' }), 'skip');
  assert.equal(idleStep({ running: true, phase: 'idle' }), 'reset');
  assert.equal(idleStep({ running: true, phase: 'sending' }), 'wait');
  assert.equal(idleStep({ running: true, phase: 'checking' }), 'wait');
  assert.equal(idleStep({ running: true, phase: 'idle', printing: true }), 'wait', 'a row still printing');
  assert.equal(idleStep({ running: true, phase: 'badge', busy: true }), 'wait', 'a badge being checked');
  // A question, a printer choice or a badge step that only waits: the reset closes them; nothing is sent.
  assert.equal(idleStep({ running: true, phase: 'asking' }), 'reset');
  assert.equal(idleStep({ running: true, phase: 'choosing' }), 'reset');
  assert.equal(idleStep({ running: true, phase: 'badge', busy: false }), 'reset');
});
