/**
 * Badge capture (composables/useBadgeCapture.ts): while the badge step is
 * open, a keyboard-wedge scan lands in the code wherever the focus is, and its
 * Enter submits. Enter never closes the step; Escape does, except while busy.
 * The code lives only in useRfidPrint's ref.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { useRfidPrint } from '../src/composables/useRfidPrint.ts';
import { useBadgeCapture } from '../src/composables/useBadgeCapture.ts';

const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const key = (doc, k, extra = {}) => {
  const event = Object.assign(new Event('keydown', { cancelable: true, bubbles: true }), { key: k, ...extra });
  doc.dispatchEvent(event);
  return event;
};
const scan = (doc, text) => [...text].map(k => key(doc, k));

function setup({ print = async () => {} } = {}) {
  const doc = new EventTarget();
  doc.listeners = 0;
  const add = doc.addEventListener.bind(doc), remove = doc.removeEventListener.bind(doc);
  doc.addEventListener = (...args) => { doc.listeners++; add(...args); };
  doc.removeEventListener = (...args) => { doc.listeners--; remove(...args); };
  const prints = [];
  const flow = useRfidPrint(async () => ({ requires_rfid: true, configured: true }), async code => { prints.push(code); await print(code); });
  const capture = useBadgeCapture(flow, { doc });
  return { doc, flow, prints, capture };
}

test('closed: keys pass through untouched', () => {
  const { doc, flow } = setup();
  const event = key(doc, '7');
  assert.equal(event.defaultPrevented, false);
  assert.equal(flow.code.value, '');
});

test('open: a scan typed with the focus anywhere becomes the code, leading zeros kept', async () => {
  const { doc, flow } = setup();
  await flow.start();
  const events = scan(doc, '0012345678');
  assert.equal(flow.code.value, '0012345678');
  assert.ok(events.every(e => e.defaultPrevented), 'the focused element does not also get the keys');
});

test('Enter submits once; the step closes after the print', async () => {
  const gate = deferred();
  const { doc, flow, prints } = setup({ print: () => gate.promise });
  await flow.start();
  scan(doc, '0042');
  key(doc, 'Enter');
  key(doc, 'Enter');
  assert.deepEqual(prints, ['0042']);
  gate.resolve();
  await new Promise(r => setImmediate(r));
  assert.equal(flow.open.value, false);
  assert.equal(key(doc, '5').defaultPrevented, false, 'released when the step closes');
  assert.equal(doc.listeners, 0);
});

test('Enter on an empty code does nothing and never closes the step', async () => {
  const { doc, flow, prints } = setup();
  await flow.start();
  const event = key(doc, 'Enter');
  assert.equal(event.defaultPrevented, true);
  assert.equal(flow.open.value, true);
  assert.deepEqual(prints, []);
});

test('Escape closes, but not while the badge is being checked', async () => {
  const gate = deferred();
  const { doc, flow } = setup({ print: () => gate.promise });
  await flow.start();
  scan(doc, '1');
  key(doc, 'Enter');
  key(doc, 'Escape');
  assert.equal(flow.open.value, true);
  gate.resolve();
  await new Promise(r => setImmediate(r));
  const again = setup();
  await again.flow.start();
  key(again.doc, 'Escape');
  assert.equal(again.flow.open.value, false);
});

test('keys typed while busy are dropped; Backspace edits; shortcuts are left alone', async () => {
  const gate = deferred();
  const { doc, flow } = setup({ print: () => gate.promise });
  await flow.start();
  scan(doc, '123');
  key(doc, 'Backspace');
  assert.equal(flow.code.value, '12');
  assert.equal(key(doc, 'r', { ctrlKey: true }).defaultPrevented, false);
  assert.equal(key(doc, 'v', { metaKey: true }).defaultPrevented, false);
  assert.equal(key(doc, 'Tab').defaultPrevented, false);
  key(doc, 'Enter');
  scan(doc, '99');
  assert.equal(flow.code.value, '');
  gate.resolve();
});

test('the code is never written to storage', async () => {
  const writes = [];
  globalThis.localStorage = globalThis.sessionStorage = { getItem: () => null, setItem: (k, v) => writes.push([k, v]), removeItem: () => {} };
  const { doc, flow } = setup();
  await flow.start();
  scan(doc, '0099887766');
  key(doc, 'Enter');
  await new Promise(r => setImmediate(r));
  assert.deepEqual(writes, []);
});

test('stop releases the document', async () => {
  const { doc, flow, capture } = setup();
  await flow.start();
  capture.stop();
  assert.equal(key(doc, '1').defaultPrevented, false);
  assert.equal(flow.code.value, '');
});
