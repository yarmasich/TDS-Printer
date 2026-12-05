/**
 * The cable keypad (data/cableKeypad.ts): the keys cover the whole grammar
 * (7.12, 7.1-12, 7.1,3,5, 7.*) and write into the field at the caret. They
 * never search.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { KEYPAD_ROWS, applyKey, keyLabel } from '../src/data/cableKeypad.ts';

test('four rows of four: digits, backspace, and the grammar marks', () => {
  assert.deepEqual(KEYPAD_ROWS, [['7', '8', '9', 'back'], ['4', '5', '6', '-'], ['1', '2', '3', ','], ['.', '0', '*', 'abc']]);
  const all = KEYPAD_ROWS.flat();
  for (const mark of ['.', '-', ',', '*']) assert.ok(all.includes(mark));
  assert.equal(keyLabel('back'), 'Delete the last character');
  assert.equal(keyLabel('abc'), 'Type letters');
  assert.equal(keyLabel('-'), 'Dash, for a range');
  assert.equal(keyLabel('7'), '7');
});

test('a key writes at the caret, replacing a selection', () => {
  assert.deepEqual(applyKey('7.1', 3, 3, '-'), { value: '7.1-', caret: 4 });
  assert.deepEqual(applyKey('7.1', 1, 1, '0'), { value: '70.1', caret: 2 });
  assert.deepEqual(applyKey('7.1-12', 0, 6, '8'), { value: '8', caret: 1 });
  // the whole grammar can be typed
  let state = { value: '', caret: 0 };
  for (const k of ['7', '.', '1', ',', '3', ',', '5']) state = applyKey(state.value, state.caret, state.caret, k);
  assert.equal(state.value, '7.1,3,5');
  state = { value: '', caret: 0 };
  for (const k of ['7', '.', '*']) state = applyKey(state.value, state.caret, state.caret, k);
  assert.equal(state.value, '7.*');
});

test('backspace deletes the selection or the character before the caret, and nothing at the start', () => {
  assert.deepEqual(applyKey('7.12', 4, 4, 'back'), { value: '7.1', caret: 3 });
  assert.deepEqual(applyKey('7.12', 1, 3, 'back'), { value: '72', caret: 1 });
  assert.deepEqual(applyKey('7.12', 0, 0, 'back'), { value: '7.12', caret: 0 });
  assert.deepEqual(applyKey('', 0, 0, 'back'), { value: '', caret: 0 });
});

test('a caret out of range is clamped; abc writes nothing', () => {
  assert.deepEqual(applyKey('7.1', 99, 99, '2'), { value: '7.12', caret: 4 });
  assert.deepEqual(applyKey('7.1', -3, -3, '2'), { value: '27.1', caret: 1 });
  assert.deepEqual(applyKey('7.1', 2, 2, 'abc'), { value: '7.1', caret: 2 });
});
