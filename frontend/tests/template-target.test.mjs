import test from 'node:test';
import assert from 'node:assert/strict';
import { templateTargetStep } from '../src/data/templateList.ts';

// Two reads of the same template: the one held since the last visit, and the
// server's current one, saved from another session in between.
const row = (over = {}) => ({ id: 5, name: 'zz-R150x150', left_pt: 6, right_pt: 6, left_offset: 0, ...over });
const old = [row({ id: 1, name: 'R150x150' }), row()];
const settled = { listPending: false, editingId: null };
const reading = { listPending: true, editingId: null };

test('a link waits for the read of the list in flight even when it holds the row from an earlier read', () => {
  // Arriving by link re-reads the list; the held row may be older than the
  // server's, and opening it would save those old values back.
  assert.deepEqual(templateTargetStep(5, old, reading), { step: 'wait' });
});

test('a link waits for the read in flight when the row is not held yet', () => {
  assert.deepEqual(templateTargetStep(5, [], reading), { step: 'wait' });
  assert.deepEqual(templateTargetStep(Number('x'), [], reading), { step: 'wait' });
});

test('once the list has answered, the link opens the row it holds', () => {
  const fresh = row({ left_pt: 9, right_pt: 9, left_offset: 2 });
  const step = templateTargetStep(5, [row({ id: 1 }), fresh], settled);
  assert.equal(step.step, 'open');
  assert.equal(step.template, fresh);
});

test('a link to the template the editor already shows changes nothing', () => {
  assert.deepEqual(templateTargetStep(5, old, { listPending: false, editingId: 5 }), { step: 'skip' });
  // A new draft is not that template.
  assert.equal(templateTargetStep(5, old, { listPending: false, editingId: null }).step, 'open');
});

test('a template missing from the answered list is asked for by id; a non-number is not', () => {
  assert.deepEqual(templateTargetStep(7, old, settled), { step: 'fetch', id: 7 });
  assert.deepEqual(templateTargetStep(Number('abc'), old, settled), { step: 'missing' });
  assert.deepEqual(templateTargetStep(2.5, old, settled), { step: 'missing' });
});
