import test from 'node:test';
import assert from 'node:assert/strict';
import {
  UNUSED_AFTER_DAYS, filterKeys, historyOperator, isDormant, keyCounts, keyNameProblem, keyPrints, keyUse, printParts,
} from '../src/data/apiKeys.ts';

const NOW = Date.parse('2026-12-05T12:00:00Z');
const day = 86_400_000;
const at = (daysAgo) => new Date(NOW - daysAgo * day).toISOString();
const key = (id, name, over = {}) => ({
  id, name, prefix: `tdsk_${String(id).padStart(8, '0')}`, enabled: true,
  created_at: at(200), last_used_at: at(1), integration_id: null, ...over,
});

test('a key is unused when it was never used or not for 30 days', () => {
  assert.equal(UNUSED_AFTER_DAYS, 30);
  assert.equal(keyUse(key(1, 'a', { last_used_at: null }), NOW), 'never');
  assert.equal(keyUse(key(1, 'a', { last_used_at: at(1) }), NOW), 'recent');
  assert.equal(keyUse(key(1, 'a', { last_used_at: at(29.9) }), NOW), 'recent');
  assert.equal(keyUse(key(1, 'a', { last_used_at: at(30) }), NOW), 'stale');
  assert.equal(keyUse(key(1, 'a', { last_used_at: at(400) }), NOW), 'stale');
});

test('server times without an offset are read as UTC, and an unreadable one is not flagged', () => {
  // 29.9 days ago in UTC; read as local time west of UTC it would cross the line.
  const naive = new Date(NOW - 29.9 * day).toISOString().replace('Z', '');
  assert.equal(keyUse(key(1, 'a', { last_used_at: naive }), NOW), 'recent');
  assert.equal(keyUse(key(1, 'a', { last_used_at: naive.replace('T', ' ') + '123' }), NOW), 'recent');
  assert.equal(keyUse(key(1, 'a', { last_used_at: 'garbage' }), NOW), 'recent');
});

test('a dormant key is an active one nobody has used for 30 days, or ever since it was made 30 days ago', () => {
  assert.equal(isDormant(key(1, 'a', { last_used_at: at(45) }), NOW), true);
  assert.equal(isDormant(key(1, 'a', { last_used_at: null, created_at: at(31) }), NOW), true);
  // New keys are expected to be unused for a while.
  assert.equal(isDormant(key(1, 'a', { last_used_at: null, created_at: at(1) }), NOW), false);
  assert.equal(isDormant(key(1, 'a', { last_used_at: at(2) }), NOW), false);
  // A disabled key cannot be used, so being unused says nothing about it.
  assert.equal(isDormant(key(1, 'a', { enabled: false, last_used_at: at(45) }), NOW), false);
  assert.equal(isDormant(key(1, 'a', { last_used_at: null, created_at: 'garbage' }), NOW), false);
});

const KEYS = [
  key(1, 'ACT'),
  key(2, 'Warehouse app', { enabled: false, last_used_at: at(90) }),
  key(3, 'Cable tester', { last_used_at: null }),
  key(4, 'Old kiosk', { last_used_at: at(45), prefix: 'tdsk_feedc0de' }),
];

test('counts for the filter strip: every key is counted once per filter it matches', () => {
  assert.deepEqual(keyCounts(KEYS, NOW), { all: 4, active: 3, disabled: 1, unused: 3 });
  assert.deepEqual(keyCounts([], NOW), { all: 0, active: 0, disabled: 0, unused: 0 });
});

test('filters by state and keeps the server order', () => {
  const ids = (filter, query = '') => filterKeys(KEYS, { filter, query }, NOW).map(k => k.id);
  assert.deepEqual(ids('all'), [1, 2, 3, 4]);
  assert.deepEqual(ids('active'), [1, 3, 4]);
  assert.deepEqual(ids('disabled'), [2]);
  assert.deepEqual(ids('unused'), [2, 3, 4]);
});

test('search matches the name or the key prefix, whatever the case, and combines with the filter', () => {
  const ids = (query, filter = 'all') => filterKeys(KEYS, { filter, query }, NOW).map(k => k.id);
  assert.deepEqual(ids('  act '), [1]);
  assert.deepEqual(ids('APP'), [2]);
  assert.deepEqual(ids('feedc0'), [4]);
  assert.deepEqual(ids('TDSK_'), [1, 2, 3, 4]);
  assert.deepEqual(ids('tdsk', 'active'), [1, 3, 4]);
  assert.deepEqual(ids('old', 'unused'), [4]);
  assert.deepEqual(ids('tester', 'disabled'), []);
  assert.deepEqual(ids('nothing like this'), []);
});

test('an empty name is a problem with a message that says what to enter', () => {
  for (const name of ['', '   ', '\t\n']) {
    const problem = keyNameProblem(name, KEYS);
    assert.equal(problem?.kind, 'empty');
    assert.match(problem.message, /enter a name/i);
  }
});

test('a name another legacy key holds is named as such', () => {
  const problem = keyNameProblem('  ACT ', KEYS);
  assert.equal(problem?.kind, 'legacy');
  assert.equal(problem.key.id, 1);
  assert.match(problem.message, /legacy key/i);
  assert.match(problem.message, /“ACT”/);
});

test('a name an integration key holds points at that integration', () => {
  const scoped = key(9, 'FloorHub scoped 7fe0aa5a', { integration_id: '096c9ab3-246b-4b58-bad6-eac57b3efa7d' });
  const problem = keyNameProblem('FloorHub scoped 7fe0aa5a', [...KEYS, scoped]);
  assert.equal(problem?.kind, 'scoped');
  assert.equal(problem.integrationId, '096c9ab3-246b-4b58-bad6-eac57b3efa7d');
  assert.match(problem.message, /integration key/i);
  assert.match(problem.message, /“FloorHub scoped 7fe0aa5a”/);
});

test('names are compared exactly as the server compares them: trimmed, case kept', () => {
  assert.equal(keyNameProblem('act', KEYS), null);
  assert.equal(keyNameProblem('ACT 2', KEYS), null);
  assert.equal(keyNameProblem('New app', []), null);
});

test('cable prints of a key are logged under api:<name>', () => {
  assert.equal(historyOperator('ACT'), 'api:ACT');
  assert.equal(historyOperator('Warehouse app'), 'api:Warehouse app');
});

const row = (operator, operator_source, attempts, sent, errors = 0, uncertain = 0) =>
  ({ operator, operator_source, attempts, sent, errors, uncertain });

test('prints of a key: cable rows under api:<name> from any source, QR rows under the bare name from the API', () => {
  const operators = [
    row('api:ACT', 'manual', 110, 110),           // rows written before the source column existed
    row('api:ACT', 'api', 12, 9, 2, 1),
    row('ACT', 'api', 5, 4, 1),                   // QR labels printed with the key
    row('ACT', 'manual', 40, 40),                 // a person who typed the same name at a station
    row('api:ACT 2', 'api', 7, 7),
    row('Olena', 'rfid', 300, 300),
  ];
  assert.deepEqual(keyPrints('ACT', operators), {
    cable: { attempts: 122, sent: 119, errors: 2, uncertain: 1 },
    qr: { attempts: 5, sent: 4, errors: 1, uncertain: 0 },
  });
  assert.deepEqual(keyPrints('Nobody', operators), {
    cable: { attempts: 0, sent: 0, errors: 0, uncertain: 0 },
    qr: { attempts: 0, sent: 0, errors: 0, uncertain: 0 },
  });
});

test('print counts read as sent first, then only what went wrong', () => {
  const text = (counts) => printParts(counts).map(part => part.text).join(' · ');
  assert.equal(text({ attempts: 0, sent: 0, errors: 0, uncertain: 0 }), 'None');
  assert.equal(text({ attempts: 110, sent: 110, errors: 0, uncertain: 0 }), '110 sent');
  assert.equal(text({ attempts: 1204, sent: 1200, errors: 3, uncertain: 1 }), '1,200 sent · 3 not sent · 1 unconfirmed');
  assert.equal(text({ attempts: 2, sent: 0, errors: 2, uncertain: 0 }), '0 sent · 2 not sent');
  // Anything the three buckets do not cover was refused before it was sent.
  assert.equal(text({ attempts: 10, sent: 7, errors: 0, uncertain: 0 }), '7 sent · 3 refused');
});

test('each part of a print count carries the tone to draw it in', () => {
  assert.deepEqual(printParts({ attempts: 0, sent: 0, errors: 0, uncertain: 0 }), [{ text: 'None', tone: 'muted' }]);
  assert.deepEqual(printParts({ attempts: 6, sent: 3, errors: 1, uncertain: 1 }), [
    { text: '3 sent', tone: 'plain' },
    { text: '1 not sent', tone: 'danger' },
    { text: '1 unconfirmed', tone: 'warn' },
    { text: '1 refused', tone: 'muted' },
  ]);
});
