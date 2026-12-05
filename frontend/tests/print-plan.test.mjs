/**
 * What a second Enter does (data/printPlan.ts): add, pick or nothing. Owner
 * decision 1: no input ever yields a print. Also the Print button's two lines
 * and the one in-place question for an unusual batch.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { planFor, printButton, needsReview, REVIEW_OVER, ARM_DELAY_MS, CONFIRM_INERT_MS } from '../src/data/printPlan.ts';
import { batchView } from '../src/data/batchView.ts';

const station = { id: 1, username: 's', display_name: 'Plano1', enabled: true, default_printer_id: null,
  allowed_printers: [{ id: 1, name: 'Printer Test 150' }, { id: 2, name: 'WS1' }] };
let nextId = 1;
const item = (labelId, extra = {}) => ({
  id: nextId++, label_id: labelId, status: 'queued', error: '', discipline_name: '16K-EW-LS', project_name: 'Nscale',
  data_hall_name: '8k&16k', left_text: `A\nCBL#7.${labelId}`, right_text: `B\nCBL#7.${labelId}`, template_name: 'R150',
  template_id: 10, printer_ids: [1], added_at: '2026-12-05T10:00:00', ...extra,
});
const ready = id => ({ printer_id: id, ok: true, ms: 4, error: '', device_status: { state: 'ready' } });
const offline = id => ({ printer_id: id, ok: false, ms: null, error: 'timed out' });
const view = (items = [], pings = { 1: ready(1), 2: ready(2) }, options = {}) => batchView(items, station, [], pings, {}, options);

const hit = n => ({ label_id: n, discipline_id: 1, discipline_name: 'D', project_name: 'P', data_hall_name: 'H', sheet_name: 'S',
  row_idx: n, left_text: `CBL#7.${n}`, right_text: `CBL#7.${n}`, matched_left: true, matched_right: true, trunk_no: '7', leg_no: String(n) });
const response = (n, extra = {}) => {
  const expanded = Array.from({ length: n }, (_, i) => `7.${i + 1}`);
  return { query: n === 1 ? '7.1' : `7.1-${n}`, expanded, hits: expanded.map((_, i) => hit(i + 1)), total: n, truncated: false, offset: 0, ...extra };
};
const ok = (extra = {}) => ({
  query: '7.1-12', textUnchanged: true, scope: 'discipline', response: response(12), searching: false, bundle: false,
  view: view(), canPrint: true, locked: false, adding: false, drawnAt: 0, now: ARM_DELAY_MS, released: true, repeat: false, ...extra,
});

test('the constants are the spec values', () => {
  assert.equal(REVIEW_OVER, 20);
  assert.equal(ARM_DELAY_MS, 350);
  assert.equal(CONFIRM_INERT_MS, 600);
});

test('Enter on an unchanged, fully found range in one discipline adds the hits not in the batch', () => {
  const plan = planFor(ok());
  assert.equal(plan.kind, 'add');
  assert.deepEqual(plan.labelIds, Array.from({ length: 12 }, (_, i) => i + 1));
  assert.equal(plan.review, false);
  assert.equal(plan.sentence, 'Enter adds all 12');
  const some = planFor(ok({ view: view([item(1), item(2), item(3)]) }));
  assert.deepEqual(some.labelIds, [4, 5, 6, 7, 8, 9, 10, 11, 12]);
  assert.equal(some.sentence, 'Enter adds the 9 left · Ctrl+Enter prints the batch');
  const one = planFor(ok({ query: '7.1', response: response(1) }));
  assert.deepEqual([one.kind, one.labelIds, one.sentence], ['add', [1], 'Enter adds 7.1']);
});

test('above REVIEW_OVER the add asks first', () => {
  const plan = planFor(ok({ query: '7.1-21', response: response(21) }));
  assert.equal(plan.kind, 'add');
  assert.equal(plan.review, true);
  assert.equal(planFor(ok({ query: '7.1-20', response: response(20) })).review, false);
});

// Every refusal, one by one. Each must give no label ids.
const refusals = [
  ['repeat', { repeat: true }, 'blocked', 'repeat'],
  ['the first Enter still held', { released: false }, 'blocked', 'held'],
  ['changed text', { textUnchanged: false }, 'blocked', 'changed'],
  ['a search running', { searching: true }, 'blocked', 'searching'],
  ['no response', { response: null }, 'blocked', 'noResults'],
  ['too soon after drawing', { now: ARM_DELAY_MS - 1 }, 'blocked', 'notArmed'],
  ['nothing found', { response: response(1, { hits: [], total: 0 }) }, 'blocked', 'noResults'],
  ['the batch is sending', { locked: true }, 'blocked', 'locked'],
  ['an add running', { adding: true }, 'blocked', 'adding'],
  ['the site cannot print', { canPrint: false }, 'blocked', 'cantPrint'],
  ['a wider scope', { scope: 'project' }, 'pick', 'scope'],
  ['everything', { scope: 'all' }, 'pick', 'scope'],
  ['a text query', { query: 'R08' }, 'pick', 'text'],
  ['a group', { query: '7.*' }, 'pick', 'group'],
  ['a bundle', { bundle: true }, 'pick', 'bundle'],
  ['a truncated response', { response: response(12, { truncated: true, total: 600 }) }, 'pick', 'truncated'],
  ['partly found', { response: response(12, { hits: response(12).hits.slice(0, 10) }) }, 'pick', 'partial'],
  ['a hit that may have printed', { view: view([item(4, { status: 'uncertain' })]) }, 'blocked', 'unconfirmed'],
  ['all in the batch', { view: view(Array.from({ length: 12 }, (_, i) => item(i + 1))) }, 'blocked', 'allInBatch'],
];
for (const [name, change, kind, reason] of refusals) {
  test(`Enter does not add: ${name}`, () => {
    const plan = planFor(ok(change));
    assert.equal(plan.kind, kind);
    assert.equal(plan.reason, reason);
    assert.deepEqual(plan.labelIds, []);
  });
}

test('the refusal for a label that may have printed names it', () => {
  const plan = planFor(ok({ view: view([item(12, { status: 'uncertain' })]) }));
  assert.equal(plan.sentence, 'Answer for 7.12 first: it may have printed');
  assert.equal(plan.warn, true);
});

test('no input, however combined, yields a print', () => {
  const pick = (xs) => xs[Math.floor(Math.random() * xs.length)];
  const items = [[], [item(1)], [item(2, { status: 'uncertain' })], [item(3, { status: 'printing' })]];
  for (let i = 0; i < 3000; i++) {
    const plan = planFor({
      query: pick(['', 'a', '7.1', '7.1-12', '7.*', 'R08', '7-3', '1-6000']), textUnchanged: pick([true, false]),
      scope: pick(['discipline', 'project', 'all', undefined]), response: pick([null, response(1), response(12), response(30), response(12, { truncated: true })]),
      searching: pick([true, false]), bundle: pick([true, false]), view: view(pick(items)), canPrint: pick([true, false]),
      locked: pick([true, false]), adding: pick([true, false]), drawnAt: 0, now: pick([0, 349, 350, 10000]),
      released: pick([true, false]), repeat: pick([true, false]),
    });
    assert.ok(['add', 'pick', 'blocked'].includes(plan.kind), plan.kind);
    assert.ok(!('print' in plan) && !('send' in plan));
    if (plan.kind !== 'add') assert.deepEqual(plan.labelIds, []);
  }
});

test('Print button: one printer, two printers, one faulted', () => {
  assert.deepEqual(printButton(view(Array.from({ length: 12 }, (_, i) => item(i + 1)))),
    { kind: 'print', title: 'Print 12 labels', sub: 'to Printer Test 150', disabled: false, holds: [] });
  const two = view([1, 2, 3, 4].map(n => item(n)).concat(item(5, { template_id: 11, printer_ids: [2] })));
  assert.equal(printButton(two).title, 'Print 5 labels');
  assert.equal(printButton(two).sub, '4 to Printer Test 150 · 1 to WS1');
  const faulted = view([item(1), item(2), item(5, { template_id: 11, printer_ids: [2] })], { 1: ready(1), 2: offline(2) });
  assert.deepEqual([printButton(faulted).title, printButton(faulted).sub], ['Print 2 labels', 'to Printer Test 150 · 1 waits for WS1']);
  assert.equal(printButton(view([item(1)])).title, 'Print 1 label');
});

test('Print button: empty, only unconfirmed, every destination faulted, leftovers, checking', () => {
  assert.deepEqual(printButton(view()), { kind: 'empty', title: 'Nothing to print', sub: 'Find a cable first', disabled: true, holds: [] });
  assert.deepEqual(printButton(view([item(1, { status: 'uncertain' })])),
    { kind: 'unconfirmed', title: 'Nothing to send', sub: 'Answer for the labels above first', disabled: true, holds: [] });
  const held = printButton(view([item(1)], { 1: offline(1) }));
  assert.equal(held.kind, 'held');
  assert.equal(held.disabled, true);
  assert.deepEqual(held.holds.map(h => [h.title, h.remedy]), [['Printer Test 150 is not answering', 'Check its power and network, then check again.']]);
  assert.deepEqual(printButton(view([item(1), item(2), item(3)]), { leftover: { count: 3, since: '10:12' } }),
    { kind: 'leftover', title: 'Review 3 leftover labels', sub: 'from 10:12', disabled: false, holds: [] });
  assert.deepEqual(printButton(view([item(1)]), { phase: 'checking' }),
    { kind: 'checking', title: 'Checking…', sub: 'station, batch and printer', disabled: true, holds: [] });
  assert.equal(printButton(view([item(1), item(2)]), { remaining: true }).title, 'Print the 2 remaining');
});

test('Print button: a printer still to choose, and labels that cannot print here', () => {
  const choose = batchView([item(1, { template_id: 12, template_name: 'R200x150', printer_ids: [1, 2] })], station, [], {}, {});
  assert.deepEqual([printButton(choose).title, printButton(choose).sub, printButton(choose).disabled],
    ['Print 1 label', '1 waits for a printer choice for R200x150', false]);
  const none = view([item(1, { template_id: null, printer_ids: [] })]);
  assert.deepEqual([printButton(none).kind, printButton(none).disabled], ['blocked', true]);
});

test('the in-place question starts above REVIEW_OVER: exactly 20 sends without asking, 21 asks', () => {
  const batch = n => view(Array.from({ length: n }, (_, i) => item(i + 1)));
  assert.equal(batch(REVIEW_OVER).sendable, 20);
  assert.equal(needsReview(batch(REVIEW_OVER)), null, '20 labels to a ready printer is an ordinary batch');
  assert.deepEqual(needsReview(batch(REVIEW_OVER + 1))?.reasons, ['many']);
});

test('the in-place question: over 20, another site, not ready, leftovers; never for an ordinary batch', () => {
  assert.equal(needsReview(view([item(1)])), null);
  const many = view(Array.from({ length: 21 }, (_, i) => item(i + 1)));
  const question = needsReview(many);
  assert.deepEqual(question.reasons, ['many']);
  assert.equal(question.title, 'Print 21 labels?');
  assert.equal(question.detail, '21 to Printer Test 150. First 7.1, last 7.21.');
  assert.equal(question.confirmLabel, 'Print 21');
  const site = { project: 'Nscale', places: [{ hall: '8k&16k', discipline: '16K-EW-LS' }] };
  const other = view([item(1), item(2, { discipline_name: '16K-EW-HL' })], undefined, { site });
  assert.deepEqual(needsReview(other).reasons, ['otherSite']);
  assert.deepEqual(needsReview(other).notes, ['1 label is from 16K-EW-HL.']);
  const unknown = view([item(1)], {});
  assert.deepEqual(needsReview(unknown).reasons, ['notReady']);
  assert.deepEqual(needsReview(unknown).notes, ['Printer Test 150 reads Not checked.']);
  assert.deepEqual(needsReview(view([item(1)]), { leftover: { count: 1, since: '10:12' } }).reasons, ['leftover']);
  assert.equal(needsReview(view()), null);
});
