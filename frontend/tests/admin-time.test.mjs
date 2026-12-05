/**
 * Timestamps in admin tables (src/data/adminTime.ts). The server stores naive
 * UTC ("2026-11-18 17:18:47.305861"); every function here must read such a
 * value as UTC and show it in the viewer's zone, never print it raw.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {formatExact, formatWhen, parseServerTime, relativeTime, serverTimeIso} from '../src/data/adminTime.ts';
import {relativeTime as integrationRelativeTime} from '../src/data/integrationKeys.ts';

const NOW = Date.parse('2026-12-04T18:00:00Z');
const utc = {now: NOW, timeZone: 'UTC'};
const plano = {now: NOW, timeZone: 'America/Chicago'};   // UTC-6 in December

test('a naive server time is read as UTC, in every format the API emits', () => {
  const at = Date.parse('2026-11-18T17:18:47.305Z');
  assert.equal(parseServerTime('2026-11-18 17:18:47.305861'), at);
  assert.equal(parseServerTime('2026-11-18T17:18:47.305861'), at);
  assert.equal(parseServerTime('2026-11-18T17:18:47.305Z'), at);
  assert.equal(parseServerTime('2026-11-18T18:18:47.305+01:00'), at);
});

test('formatWhen shows only the time for something that happened today', () => {
  assert.equal(formatWhen('2026-12-04 14:32:10.123456', utc), '14:32');
  assert.equal(formatWhen('2026-12-04T00:00:00', utc), '00:00', 'midnight is 00:00, not 24:00');
  assert.equal(formatWhen('2026-12-04T17:59:59Z', utc), '17:59');
});

test('formatWhen converts to the viewer zone before deciding what "today" is', () => {
  assert.equal(formatWhen('2026-12-04 14:32:10', plano), '08:32');
  // 03:10 UTC on the 4th is still the evening of the 3rd in Plano.
  assert.equal(formatWhen('2026-12-04 03:10:00', plano), 'Yesterday 21:10');
  assert.equal(formatWhen('2026-12-04 03:10:00', utc), '03:10');
});

test('formatWhen names yesterday, then falls back to the date', () => {
  assert.equal(formatWhen('2026-12-03 23:50:00', utc), 'Yesterday 23:50');
  assert.equal(formatWhen('2026-12-02 09:05:00', utc), 'Dec 2, 09:05');
  assert.equal(formatWhen('2026-01-01 00:00:00', utc), 'Jan 1, 00:00');
  assert.equal(formatWhen('2025-12-31 23:59:00', utc), 'Dec 31, 2025, 23:59');
});

test('formatWhen does not call a time ahead of the clock "yesterday"', () => {
  assert.equal(formatWhen('2026-12-04 18:00:30', utc), '18:00', 'a server a few seconds ahead is still today');
  assert.equal(formatWhen('2026-12-05 09:00:00', utc), 'Dec 5, 09:00');
});

test('formatWhen and formatExact show a dash for a missing or unreadable time', () => {
  for (const value of [null, undefined, '', 'garbage']) {
    assert.equal(formatWhen(value, utc), '—');
    assert.equal(formatExact(value, utc), '—');
    assert.equal(serverTimeIso(value), undefined);
  }
});

test('formatExact gives the full local date and time for a tooltip', () => {
  assert.equal(formatExact('2026-12-04 14:32:10.123456', utc), 'Dec 4, 2026, 14:32:10');
  assert.equal(formatExact('2026-12-04 03:10:00', plano), 'Dec 3, 2026, 21:10:00');
});

test('serverTimeIso gives an unambiguous value for a <time datetime> attribute', () => {
  assert.equal(serverTimeIso('2026-12-04 14:32:10.123456'), '2026-12-04T14:32:10.123Z');
  assert.equal(serverTimeIso('2026-12-04T15:32:10+01:00'), '2026-12-04T14:32:10.000Z');
});

test('relativeTime reads naive UTC and matches the wording used on Integrations', () => {
  assert.equal(relativeTime('2026-12-04 17:59:40', NOW), 'just now');
  assert.equal(relativeTime('2026-12-04 17:55:00', NOW), '5 minutes ago');
  assert.equal(relativeTime('2026-12-04 15:00:00', NOW), '3 hours ago');
  assert.equal(relativeTime('2026-12-02 18:00:00', NOW), '2 days ago');
  for (const value of ['2026-12-04 17:55:00', '2026-11-01T10:00:00Z', 'garbage']) {
    assert.equal(relativeTime(value, NOW), integrationRelativeTime(value, NOW));
  }
});

test('relativeTime shows a dash when there is no time at all', () => {
  assert.equal(relativeTime(null, NOW), '—');
  assert.equal(relativeTime(undefined, NOW), '—');
  assert.equal(relativeTime('', NOW), '—');
});
