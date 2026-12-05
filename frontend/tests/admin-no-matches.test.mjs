/**
 * The one "nothing matches" state of the admin's lists (src/data/adminNoMatches.ts):
 * the same title, icon and button on every page, and a sentence that names
 * only what was applied, the search, the filter or both.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { noMatches } from '../src/data/adminNoMatches.ts';

const printers = { one: 'printer', many: 'printers' };

test('a search alone names the search', () => {
  assert.deepEqual(noMatches({ things: printers, query: '  zzzz-nothing ' }), {
    icon: 'pi pi-search', title: 'No matches', text: 'No printer matches “zzzz-nothing”.', action: 'Show all printers',
  });
});

test('a filter alone names the filter, never a search that is empty', () => {
  const view = noMatches({ things: { one: 'station', many: 'stations' }, query: '', filter: 'Limited to projects' });
  assert.deepEqual(view, {
    icon: 'pi pi-search', title: 'No matches', text: 'No station is in “Limited to projects”.', action: 'Show all stations',
  });
  assert.doesNotMatch(view.text, /search/);
});

test('both name both', () => {
  assert.equal(
    noMatches({ things: { one: 'station', many: 'stations' }, query: 'desk', filter: 'Disabled' }).text,
    'No station in “Disabled” matches “desk”.',
  );
});

test('a filter of things that need attention, found empty, is good news, not a miss', () => {
  const calm = { title: 'Nothing needs attention', text: 'Every printer answers and is set up.' };
  assert.deepEqual(noMatches({ things: printers, query: '', filter: 'Needs attention', filterOnly: calm }), {
    icon: 'pi pi-check', title: 'Nothing needs attention', text: 'Every printer answers and is set up.', action: 'Show all printers',
  });
  // With a search as well it is a miss again, and says so.
  assert.equal(
    noMatches({ things: printers, query: 'ws', filter: 'Needs attention', filterOnly: calm }).text,
    'No printer in “Needs attention” matches “ws”.',
  );
});

test('a filter of "All" is no filter', () => {
  assert.equal(noMatches({ things: printers, query: 'x', filter: '' }).text, 'No printer matches “x”.');
});

test('a note is added to the sentence', () => {
  assert.equal(
    noMatches({ things: { one: 'loaded entry', many: 'entries' }, query: 'x', note: '12 older entries are not loaded.' }).text,
    'No loaded entry matches “x”. 12 older entries are not loaded.',
  );
});
