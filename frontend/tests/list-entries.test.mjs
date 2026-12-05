/**
 * Operators & reasons (src/data/listEntries.ts): what counts as the same
 * entry, how a pasted column becomes entries, how the list is ordered and
 * filtered, what an address asks the page to do, and the sentences it shows.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LIST_COPY, addVerdict, bulkOutcome, cleanEntry, compareEntries, countLabel, filterEntries, findEntry,
  fromOperator, fromReason, isSeveralLines, listTarget, operatorUsage, planEntries, renameVerdict, usageLabel,
} from '../src/data/listEntries.ts';

const entry = (id, text, order = 0) => ({ id, text, order });
const crew = [entry(1, 'Abe Li'), entry(2, 'Dana Reyes'), entry(3, 'Mia Chen')];

// ── one entry ───────────────────────────────────────────────────────────────

test('an entry is stored without the spaces around it and with single spaces inside', () => {
  assert.equal(cleanEntry('  Dana   Reyes \t'), 'Dana Reyes');
  assert.equal(cleanEntry('Dana\tReyes'), 'Dana Reyes');
  assert.equal(cleanEntry(' \n '), '');
});

test('both lists are read into one shape; a reason keeps its place in the order', () => {
  assert.deepEqual(fromOperator({ id: 4, name: 'Dana Reyes' }), { id: 4, text: 'Dana Reyes', order: 0 });
  assert.deepEqual(fromReason({ id: 7, text: 'Rework', sort_order: 2 }), { id: 7, text: 'Rework', order: 2 });
});

test('entries are found whatever their capitals and spacing', () => {
  assert.equal(findEntry(crew, 'dana reyes'), crew[1]);
  assert.equal(findEntry(crew, '  DANA   REYES '), crew[1]);
  assert.equal(findEntry(crew, 'Dana'), null);
  assert.equal(findEntry(crew, ''), null);
  assert.equal(findEntry(crew, 'dana reyes', 2), null, 'the entry being renamed does not clash with itself');
});

test('the list is ordered as the server orders it: by order, then by text, capitals first', () => {
  const mixed = [entry(1, 'adam'), entry(2, 'Zed'), entry(3, 'Rework', 1), entry(4, 'Abe')];
  assert.deepEqual([...mixed].sort(compareEntries).map(e => e.text), ['Abe', 'Zed', 'adam', 'Rework']);
});

test('the filter matches any part of an entry, whatever the capitals', () => {
  assert.deepEqual(filterEntries(crew, ' RE ').map(e => e.text), ['Dana Reyes']);
  assert.deepEqual(filterEntries(crew, 'e').map(e => e.text), ['Abe Li', 'Dana Reyes', 'Mia Chen']);
  assert.equal(filterEntries(crew, '   '), crew, 'no filter is the list itself');
  assert.deepEqual(filterEntries(crew, 'zz'), []);
});

// ── adding and renaming ─────────────────────────────────────────────────────

test('the add field knows before the request whether the entry can be added', () => {
  assert.deepEqual(addVerdict('   ', crew), { state: 'blank', text: '' });
  assert.deepEqual(addVerdict(' zoe  park ', crew), { state: 'ok', text: 'zoe park' });
  assert.deepEqual(addVerdict('DANA REYES', crew), { state: 'listed', text: 'DANA REYES', match: crew[1] });
});

test('a rename may change capitals and spacing, but not take another entry\'s name', () => {
  assert.deepEqual(renameVerdict(' Dana Reyes ', crew[1], crew), { state: 'same', text: 'Dana Reyes' });
  assert.deepEqual(renameVerdict('dana reyes', crew[1], crew), { state: 'ok', text: 'dana reyes' });
  assert.deepEqual(renameVerdict('Dana R. Reyes', crew[1], crew), { state: 'ok', text: 'Dana R. Reyes' });
  assert.deepEqual(renameVerdict('  ', crew[1], crew), { state: 'blank', text: '' });
  assert.deepEqual(renameVerdict('mia chen', crew[1], crew), { state: 'listed', text: 'mia chen', match: crew[2] });
});

// ── several at once ─────────────────────────────────────────────────────────

test('only text with more than one filled line is treated as several entries', () => {
  assert.equal(isSeveralLines('Dana Reyes'), false);
  assert.equal(isSeveralLines('Dana Reyes\n\n  \n'), false);
  assert.equal(isSeveralLines('Dana Reyes\r\nMia Chen'), true);
  assert.equal(isSeveralLines('Damaged label, reprint'), false, 'a comma belongs to the entry');
});

test('a pasted column is planned line by line: new, already listed, repeated', () => {
  const plan = planEntries('Zoe Park\r\n\n  dana reyes \nIvy\tNg\nzoe  park\nSmith, John\n', crew);
  assert.deepEqual(plan.lines, [
    { text: 'Zoe Park', status: 'new' },
    { text: 'dana reyes', status: 'listed' },
    { text: 'Ivy Ng', status: 'new' },
    { text: 'zoe park', status: 'repeated' },
    { text: 'Smith, John', status: 'new' },
  ]);
  assert.deepEqual(plan.add, ['Zoe Park', 'Ivy Ng', 'Smith, John']);
  assert.equal(plan.listed, 1);
  assert.equal(plan.repeated, 1);
});

test('nothing to plan in an empty box', () => {
  assert.deepEqual(planEntries(' \n\n', crew), { lines: [], add: [], listed: 0, repeated: 0 });
});

test('the result of adding several says what was added and what was not', () => {
  const copy = LIST_COPY.operators;
  assert.deepEqual(bulkOutcome(copy, { added: 12, listed: 0, failed: [] }), {
    severity: 'success', summary: '12 operators added', detail: '',
  });
  assert.deepEqual(bulkOutcome(copy, { added: 1, listed: 2, failed: [] }), {
    severity: 'success', summary: '1 operator added', detail: '2 were already on the list.',
  });
  assert.deepEqual(bulkOutcome(copy, { added: 0, listed: 1, failed: [] }), {
    severity: 'info', summary: 'No operators added', detail: '1 was already on the list.',
  });
  assert.deepEqual(bulkOutcome(LIST_COPY.reasons, { added: 3, listed: 0, failed: [{ text: 'Rework', error: 'Offline' }] }), {
    severity: 'warn', summary: '3 reasons added, 1 not added',
    detail: '“Rework” could not be added: Offline. It is still in the box.',
  });
  assert.deepEqual(bulkOutcome(copy, { added: 0, listed: 0, failed: [{ text: 'A', error: 'Request failed (500).' }, { text: 'B', error: 'Request failed (500).' }] }), {
    severity: 'error', summary: '2 operators not added',
    detail: '“A” and 1 more could not be added: Request failed (500). They are still in the box.',
  });
});

// ── counts and usage ────────────────────────────────────────────────────────

test('a panel says how many entries it has, and how many match a filter', () => {
  assert.equal(countLabel(LIST_COPY.operators, 0, 0, false), '');
  assert.equal(countLabel(LIST_COPY.operators, 1, 1, false), '1 name');
  assert.equal(countLabel(LIST_COPY.operators, 24, 24, false), '24 names');
  assert.equal(countLabel(LIST_COPY.operators, 3, 24, true), '3 of 24 names match');
  assert.equal(countLabel(LIST_COPY.reasons, 0, 5, true), '0 of 5 reasons match');
  assert.equal(countLabel(LIST_COPY.reasons, 1, 1, true), '1 of 1 reason matches');
});

test('prints are counted per name across every way the name was recorded', () => {
  const usage = operatorUsage([
    { operator: 'admin', operator_source: 'manual', attempts: 21, last_at: '2026-11-07T23:45:51.737075+00:00' },
    { operator: 'admin', operator_source: 'admin', attempts: 4, last_at: '2026-11-05T15:18:38.667519+00:00' },
    { operator: '', operator_source: 'manual', attempts: 368, last_at: '2026-11-18T17:18:47.305861+00:00' },
    { operator: 'Dana Reyes', operator_source: 'manual', attempts: 2, last_at: null },
  ]);
  assert.deepEqual(usage.get('admin'), { prints: 25, lastAt: '2026-11-07T23:45:51.737075+00:00' });
  assert.deepEqual(usage.get('Dana Reyes'), { prints: 2, lastAt: null });
  assert.equal(usage.has(''), false, 'prints without an operator belong to nobody');
  assert.equal(usage.get('Admin'), undefined, 'History filters by the exact name, so the count does too');
});

test('a row says how much a name printed in the period', () => {
  assert.equal(usageLabel({ prints: 1, lastAt: null }, 30), '1 print in the last 30 days');
  assert.equal(usageLabel({ prints: 1284, lastAt: null }, 30), '1,284 prints in the last 30 days');
  assert.equal(usageLabel(undefined, 30), 'No prints in the last 30 days');
});

// ── addresses ───────────────────────────────────────────────────────────────

test('an address can name a list, an entry to find, or ask for the add field', () => {
  assert.deepEqual(listTarget({ section: 'lists' }), { list: null, add: false, find: null });
  assert.deepEqual(listTarget({ section: 'lists', id: 'reasons' }), { list: 'reasons', add: false, find: null });
  assert.deepEqual(listTarget({ section: 'lists', id: 'operators' }), { list: 'operators', add: false, find: null });
  assert.deepEqual(listTarget({ section: 'lists', action: 'create' }), { list: 'operators', add: true, find: null });
  assert.deepEqual(listTarget({ section: 'lists', action: 'create', params: { list: 'reasons' } }), { list: 'reasons', add: true, find: null });
  assert.deepEqual(listTarget({ section: 'lists', params: { operator: ' Dana  Reyes ' } }), { list: 'operators', add: false, find: 'Dana Reyes' });
  assert.deepEqual(listTarget({ section: 'lists', params: { reason: 'Rework' } }), { list: 'reasons', add: false, find: 'Rework' });
  assert.deepEqual(listTarget({ section: 'lists', id: 'reasons', params: { operator: 'Dana' } }), { list: 'operators', add: false, find: 'Dana' }, 'the entry decides the list');
});

test('an address that names nothing this page has is only a visit', () => {
  assert.deepEqual(listTarget({ section: 'lists', id: 41 }), { list: null, add: false, find: null });
  assert.deepEqual(listTarget({ section: 'lists', id: 'stations' }), { list: null, add: false, find: null });
  assert.deepEqual(listTarget({ section: 'lists', params: { operator: '   ', list: 'nope' } }), { list: null, add: false, find: null });
});

// ── copy ────────────────────────────────────────────────────────────────────

test('each list has its own words, and the field names the old page used are kept', () => {
  assert.equal(LIST_COPY.operators.fieldLabel, 'Operator name');
  assert.equal(LIST_COPY.reasons.fieldLabel, 'New reason');
  assert.equal(LIST_COPY.operators.title, 'Operators');
  assert.equal(LIST_COPY.reasons.title, 'Reasons');
  for (const copy of Object.values(LIST_COPY)) {
    for (const [key, value] of Object.entries(copy)) assert.ok(String(value).trim(), `${copy.title}.${key} is empty`);
  }
});
