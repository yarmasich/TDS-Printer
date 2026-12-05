/**
 * How the search text will be read, before any request (data/queryReadback.ts).
 * The rules mirror server/app/search.py:71-147, so the read-back line can say
 * "Legs 7.1 to 7.12 · 12 cables" while the operator is still typing.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readQuery, foundSentence, missing, MAX_QUERY_ITEMS } from '../src/data/queryReadback.ts';

test('an empty field reads as nothing', () => {
  assert.equal(readQuery('').kind, 'empty');
  assert.equal(readQuery('   ').kind, 'empty');
  assert.equal(readQuery('').sentence, '');
});

test('a dotted number is one leg, a bare number one trunk, N.* the whole trunk', () => {
  assert.deepEqual(readQuery('7.12'), { kind: 'leg', count: 1, first: '7.12', last: '7.12', sentence: 'Leg 7.12' });
  assert.equal(readQuery(' # 7.12 ').sentence, 'Leg 7.12');
  assert.deepEqual(readQuery('7'), { kind: 'trunk', count: 1, first: '7', last: '7', sentence: 'Trunk 7' });
  assert.equal(readQuery('#7').kind, 'trunk');
  for (const q of ['7.*', '7.', ' 7 .* ']) {
    const read = readQuery(q);
    assert.equal(read.kind, 'group', q);
    assert.equal(read.sentence, 'Whole trunk 7 with its legs');
  }
});

test('a range expands like the server: shared major, inherited major, bare numbers', () => {
  assert.deepEqual(readQuery('7.1-12'), { kind: 'range', count: 12, first: '7.1', last: '7.12', sentence: 'Legs 7.1 to 7.12 · 12 cables' });
  assert.equal(readQuery('7.1-7.12').count, 12);
  assert.equal(readQuery('7.1 - 12').count, 12);
  assert.deepEqual(readQuery('1-3'), { kind: 'range', count: 3, first: '1', last: '3', sentence: 'Trunks 1 to 3 · 3 cables' });
});

test('a list inherits the last major and is read with its cables', () => {
  const read = readQuery('7.1,3,5');
  assert.equal(read.kind, 'list');
  assert.equal(read.count, 3);
  assert.equal(read.first, '7.1');
  assert.equal(read.last, '7.5');
  assert.equal(read.sentence, 'List of 3 cables: 7.1, 7.3, 7.5');
  assert.equal(readQuery('3,7.1').sentence, 'List of 2 cables: 3, 7.1');
  assert.equal(readQuery('7.1,3-5').count, 4);
  const long = readQuery('7.1,2,3,4,5,6,9');
  assert.equal(long.sentence, 'List of 7 cables: 7.1, 7.2, 7.3, 7.4 … 7.9');
});

test('a one-item expansion reads as that one cable', () => {
  assert.equal(readQuery('7.12-12').kind, 'leg');
  assert.equal(readQuery('7.12-12').sentence, 'Leg 7.12');
});

test('digits and dashes that are not a range are searched as text, and the line says so', () => {
  for (const q of ['7-3', '7.1-8.3', '1-3.5', '7.1,', '7.1-', '-5']) {
    const read = readQuery(q);
    assert.equal(read.kind, 'notRange', q);
    assert.equal(read.sentence, `${q} is not a range: it will be searched as text`);
  }
});

test('text needs two characters; one character makes no request', () => {
  assert.deepEqual(readQuery('a'), { kind: 'short', sentence: 'Type at least 2 characters' });
  assert.equal(readQuery('-').kind, 'short');
  assert.equal(readQuery('ab').kind, 'text');
  assert.equal(readQuery('ab').sentence, 'Text search');
  assert.equal(readQuery('7.1.2').kind, 'text');
  assert.equal(readQuery('#7.1-3').kind, 'text');
  assert.equal(readQuery('EH1B-R08').kind, 'text');
});

test('more cables than the server expands says the limit, with the full count', () => {
  const read = readQuery('1-6000');
  assert.equal(read.kind, 'tooMany');
  assert.equal(read.count, 6000);
  assert.equal(read.sentence, '6,000 cables: the limit is 5,000. Narrow the range.');
  assert.equal(readQuery(`1-${MAX_QUERY_ITEMS}`).kind, 'range');
  assert.equal(readQuery(`1-${MAX_QUERY_ITEMS},9.1`).kind, 'tooMany');
  // The server raises as soon as the ceiling is passed, before it sees a bad token.
  assert.equal(readQuery('1-6000,x').kind, 'text');
  assert.equal(readQuery('1-6000,7-3').kind, 'tooMany');
  assert.equal(readQuery('7'.repeat(20001)).kind, 'tooMany');
});

const hit = (id, extra = {}) => ({
  label_id: id, discipline_id: 1, discipline_name: '16K-EW-LS', project_name: 'Nscale', data_hall_name: '8k&16k',
  sheet_name: 'S', row_idx: id, left_text: '', right_text: '', matched_left: true, matched_right: true, ...extra,
});
const byLeg = (trunk, leg) => hit(Number(`${trunk}${leg}`), { trunk_no: String(trunk), leg_no: String(leg) });

test('after a range search the expanded list is the truth: found and missing', () => {
  const expanded = Array.from({ length: 12 }, (_, i) => `7.${i + 1}`);
  const all = { query: '7.1-12', expanded, hits: expanded.map((_, i) => byLeg(7, i + 1)), total: 12, truncated: false, offset: 0 };
  assert.deepEqual(missing(all), []);
  assert.equal(foundSentence(all, '16K-EW-LS'), '12 of 12 found in 16K-EW-LS');
  const some = { ...all, hits: all.hits.slice(0, 10), total: 10 };
  assert.deepEqual(missing(some), ['7.11', '7.12']);
  assert.equal(foundSentence(some, '16K-EW-LS'), '10 of 12 found · missing 7.11, 7.12');
});

test('a cable found through its marker counts as found, a neighbour does not', () => {
  const response = {
    query: '7.1,2', expanded: ['7.1', '7.2'], total: 1, truncated: false, offset: 0,
    hits: [hit(1, { left_text: 'EH1B\nCBL#7.1', right_text: 'CNR\nCBL#7.1' })],
  };
  assert.deepEqual(missing(response), ['7.2']);
  const neighbour = { ...response, hits: [hit(1, { left_text: 'CBL#7.12', right_text: 'CBL#7.12' })] };
  assert.deepEqual(missing(neighbour), ['7.1', '7.2']);
});

test('a single cable that is not there reads "No label … in …"', () => {
  const none = { query: '7.99', expanded: ['7.99'], hits: [], total: 0, truncated: false, offset: 0 };
  assert.deepEqual(missing(none), ['7.99']);
  assert.equal(foundSentence(none, '16K-EW-LS'), 'No label 7.99 in 16K-EW-LS');
  const one = { ...none, query: '7.12', expanded: ['7.12'], hits: [byLeg(7, 12)], total: 1 };
  assert.deepEqual(missing(one), []);
  assert.equal(foundSentence(one, '16K-EW-LS'), '1 found in 16K-EW-LS');
});

test('text, groups and bundles are counted, never "missing" when something matched', () => {
  const text = { query: 'R08', expanded: ['R08'], hits: [hit(1), hit(2)], total: 2, truncated: false, offset: 0 };
  assert.deepEqual(missing(text), []);
  assert.equal(foundSentence(text, null), '2 found');
  const none = { ...text, hits: [], total: 0 };
  assert.equal(foundSentence(none, 'Nscale'), 'Nothing matches "R08" in Nscale');
  const group = { query: '7.*', expanded: ['7.*'], hits: [hit(1), hit(2), hit(3)], total: 3, truncated: false, offset: 0 };
  assert.deepEqual(missing(group), []);
  assert.equal(foundSentence(group, '16K-EW-LS'), '3 found in 16K-EW-LS');
  const bundle = { query: 'BUNDLE #12', expanded: [], hits: [hit(1), hit(2)], total: 2, truncated: false, offset: 0 };
  assert.equal(foundSentence(bundle, '16K-EW-LS'), '2 labels in bundle #12');
});

test('a truncated response cannot say what is missing', () => {
  const expanded = Array.from({ length: 600 }, (_, i) => `${i + 1}`);
  const response = { query: '1-600', expanded, hits: [hit(1)], total: 592, truncated: true, offset: 0 };
  assert.deepEqual(missing(response), []);
  assert.equal(foundSentence(response, '16K-EW-LS'), 'Showing 1 of 592 in 16K-EW-LS');
});

test('many missing cables are listed briefly', () => {
  const expanded = Array.from({ length: 12 }, (_, i) => `7.${i + 1}`);
  const response = { query: '7.1-12', expanded, hits: [byLeg(7, 1)], total: 1, truncated: false, offset: 0 };
  assert.equal(foundSentence(response, 'X'), '1 of 12 found · missing 7.2, 7.3, 7.4, 7.5, 7.6 and 6 more');
});
