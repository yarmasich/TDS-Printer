/**
 * The cable number a row leads with (data/cableNo.ts). Columns first, then the
 * server's own marker rule (server/app/search.py:22), and only when both ends
 * agree; otherwise no number at all rather than a guess.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { cableNo, cableNumbers, markCable, compareCable } from '../src/data/cableNo.ts';

test('the Trunk# / Leg # columns win', () => {
  assert.deepEqual(cableNo({ trunk_no: '7', leg_no: '12', left_text: 'CBL#9.9', right_text: '' }), { text: '7.12', source: 'columns' });
  assert.deepEqual(cableNo({ trunk_no: '7', leg_no: null, left_text: '', right_text: '' }), { text: '7', source: 'columns' });
});

test('otherwise the number after a cable marker, when both ends give the same one', () => {
  const item = { left_text: 'EH1B-R08 | U.12 | swp49s1\nCBL#7.12', right_text: 'CNR-N1 | U.14\nCBL# 7.12' };
  assert.deepEqual(cableNo(item), { text: '7.12', source: 'marker' });
  assert.deepEqual(cableNo({ left_text: 'CAT6#3', right_text: 'cat6 #3' }), { text: '3', source: 'marker' });
  assert.deepEqual(cableNo({ left_text: 'MPO #|12.4', right_text: 'MPO#12.4' }), { text: '12.4', source: 'marker' });
  assert.deepEqual(cableNo({ left_text: '#7.1|EH1B', right_text: 'X|#7.1' }), { text: '7.1', source: 'marker' });
});

test('ends that disagree, or a side without a number, give no number', () => {
  assert.deepEqual(cableNo({ left_text: 'CBL#7.12', right_text: 'CBL#7.13' }), { text: '', source: 'none' });
  assert.deepEqual(cableNo({ left_text: 'CBL#7.12', right_text: 'CNR-N1 | U.14' }), { text: '', source: 'none' });
  assert.deepEqual(cableNo({ left_text: 'CBL#7.12 CBL#7.13', right_text: 'CBL#7.12' }), { text: '', source: 'none' });
  // A one-sided label has nothing to disagree with.
  assert.deepEqual(cableNo({ left_text: 'CBL#7.12', right_text: '' }), { text: '7.12', source: 'marker' });
  assert.deepEqual(cableNo({ left_text: '', right_text: '' }), { text: '', source: 'none' });
});

test('the marker rule is the server one: LU#8, ab#8, #8.1-B and #80 are not cable 8', () => {
  assert.deepEqual(cableNumbers('LU#8'), []);
  assert.deepEqual(cableNumbers('LU #8'), []);
  assert.deepEqual(cableNumbers('xCBL#8'), []);
  assert.deepEqual(cableNumbers('CBL#8-B'), []);
  assert.deepEqual(cableNumbers('CBL#8.1.2'), []);
  assert.deepEqual(cableNumbers('CBL#8A'), []);
  assert.deepEqual(cableNumbers('CBL#80'), ['80']);
  assert.deepEqual(cableNumbers('LC#8 | MPO#9'), ['8', '9']);
  assert.deepEqual(cableNumbers('a\n# 8'), ['8']);
});

test('markCable splits a line so only the matching number is marked', () => {
  assert.deepEqual(markCable('U.12 | CBL#7.12 | x', '7.12'), [
    { text: 'U.12 | CBL#', mark: false }, { text: '7.12', mark: true }, { text: ' | x', mark: false },
  ]);
  assert.deepEqual(markCable('CBL#7.1', '7.12'), [{ text: 'CBL#7.1', mark: false }]);
  assert.deepEqual(markCable('U.12 7.12', '7.12'), [{ text: 'U.12 7.12', mark: false }]);
  assert.deepEqual(markCable('', '7'), []);
  assert.deepEqual(markCable('CBL#7', ''), [{ text: 'CBL#7', mark: false }]);
});

test('cables sort as numbers, not as text', () => {
  const sorted = ['7.10', '7.2', '10', '7', '6.9'].sort(compareCable);
  assert.deepEqual(sorted, ['6.9', '7', '7.2', '7.10', '10']);
});
