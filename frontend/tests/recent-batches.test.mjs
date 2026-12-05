/**
 * Recent batches (data/recentBatches.ts): the server's GET /api/cart/recent
 * when it answers, this device's memory (a ring of 30 per station and mode)
 * when the server is older. Label ids, cable numbers, first lines, printers,
 * counts and time; never the badge code.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RECENT_LIMIT, recentKey, createRecentBatches, fromServer, loadRecent, sentTodayIn, printAgainIds, goneLabels, isMissingRoute,
} from '../src/data/recentBatches.ts';
import { outcomeOf } from '../src/data/printOutcome.ts';
import { batchView } from '../src/data/batchView.ts';
import { ApiError } from '../src/api/client.ts';

function memory() {
  const map = new Map();
  return { map, getItem: k => map.get(k) ?? null, setItem: (k, v) => map.set(k, String(v)), removeItem: k => map.delete(k) };
}
const station = { id: 3, username: 's', display_name: 'S', enabled: true, default_printer_id: null, allowed_printers: [{ id: 1, name: 'Printer Test 150' }] };
const item = (id, labelId) => ({ id, label_id: labelId, status: 'queued', error: '', discipline_name: 'D', project_name: 'P', data_hall_name: 'H',
  left_text: `EH1B | U.12\nCBL#6.${labelId}`, right_text: `CNR\nCBL#6.${labelId}`, template_name: 'T', template_id: 1, printer_ids: [1], added_at: '' });
const outcome = (labelIds, errors = []) => {
  const before = batchView(labelIds.map((l, i) => item(i + 1, l)), station, [], {}, {});
  return outcomeOf(before, { ok: labelIds.length - errors.length, errors, log_ids: [], printers: [{ printer_name: 'Printer Test 150', sent: labelIds.length - errors.length, failed: errors.length }] }, null);
};
const at = (h, m) => new Date(2026, 11, 5, h, m).getTime();

test('the key is per mode and station', () => {
  assert.equal(recentKey('kiosk', 5), 'tds-recent.kiosk.station.5');
  assert.equal(recentKey('print', null), 'tds-recent.print');
});

test('a batch is recorded with what it needs to print again, newest first', () => {
  const storage = memory();
  let now = at(10, 42);
  const recent = createRecentBatches({ storage, key: recentKey('print', 3), now: () => now });
  recent.record(outcome([1, 2, 3]));
  now = at(11, 0);
  recent.record(outcome([4, 5], [{ item_id: 2, error: 'Outcome unknown', uncertain: true }]));
  const list = recent.list();
  assert.equal(list.length, 2);
  assert.equal(list[0].at, at(11, 0));
  assert.deepEqual(list[0].labels.map(l => [l.labelId, l.cable, l.text, l.printer, l.status]),
    [[4, '6.4', 'EH1B | U.12', 'Printer Test 150', 'sent'], [5, '6.5', 'EH1B | U.12', 'Printer Test 150', 'uncertain']]);
  assert.deepEqual([list[0].sent, list[0].notSent, list[0].uncertain], [1, 0, 1]);
  assert.deepEqual(list[0].printers, [{ name: 'Printer Test 150', sent: 1 }]);
  assert.equal(list[1].source, 'device');
  assert.deepEqual(list[0].labels.map(l => l.discipline), ['D', 'D'], 'the discipline is kept, for Recent');
});

test('the ring keeps 30 batches', () => {
  const storage = memory();
  let now = at(8, 0);
  const recent = createRecentBatches({ storage, key: 'k', now: () => now });
  for (let i = 0; i < RECENT_LIMIT + 5; i++) { now += 60_000; recent.record(outcome([i + 1])); }
  assert.equal(recent.list().length, RECENT_LIMIT);
  assert.equal(recent.list()[0].labels[0].labelId, RECENT_LIMIT + 5);
});

test('the badge code is never stored, even when it rides along', () => {
  const storage = memory();
  const recent = createRecentBatches({ storage, key: 'k', now: () => at(9, 0) });
  const withCode = { ...outcome([1]), rfid_code: '0012345678', code: '0012345678' };
  withCode.submitted = withCode.submitted.map(l => ({ ...l, rfid: '0012345678' }));
  recent.record(withCode);
  assert.equal([...storage.map.values()].join('').includes('0012345678'), false);
});

test('unreadable or unavailable storage gives an empty list, never an error', () => {
  const broken = { getItem: () => '{not json', setItem: () => { throw new Error('quota'); }, removeItem: () => {} };
  const recent = createRecentBatches({ storage: broken, key: 'k', now: () => at(9, 0) });
  assert.deepEqual(recent.list(), []);
  assert.doesNotThrow(() => recent.record(outcome([1])));
  const none = createRecentBatches({ storage: null, key: 'k', now: () => at(9, 0) });
  assert.deepEqual(none.list(), []);
});

test('sent today: the latest send of that label since midnight', () => {
  const storage = memory();
  let now = new Date(2026, 11, 4, 23, 50).getTime();
  const recent = createRecentBatches({ storage, key: 'k', now: () => now });
  recent.record(outcome([1]));
  now = at(9, 15);
  assert.equal(recent.sentToday(1), null, 'yesterday does not count');
  recent.record(outcome([1, 2], [{ item_id: 2, error: 'cover is open', uncertain: false }]));
  assert.equal(recent.sentToday(1), at(9, 15));
  assert.equal(recent.sentToday(2), null, 'not sent is not sent');
});

test('print again offers the labels that were sent, once each', () => {
  const batch = { labels: [{ labelId: 1, status: 'sent' }, { labelId: 1, status: 'sent' }, { labelId: 2, status: 'uncertain' }, { labelId: null, status: 'sent' }, { labelId: 3, status: 'notSent' }] };
  assert.deepEqual(printAgainIds(batch), [1]);
});

test('server rows (print log shape) become batches; a quiet gap starts a new one', () => {
  const rows = [
    { id: 9, ts: '2026-12-05T10:42:20', status: 'ok', label_id: 12, discipline_id: 1, left_text: 'A\nCBL#7.12', right_text: 'B\nCBL#7.12', printer_name: 'WS1' },
    { id: 8, ts: '2026-12-05T10:42:10', status: 'uncertain', label_id: 11, left_text: 'A\nCBL#7.11', right_text: 'B\nCBL#7.11', printer_name: 'WS1' },
    { id: 7, ts: '2026-12-05T10:42:00', status: 'error', label_id: 10, left_text: 'A', right_text: 'B', printer_name: 'WS1', error: 'cover is open' },
    { id: 6, ts: '2026-12-05T09:00:00', status: 'ok', label_id: 3, left_text: 'X', right_text: 'Y', printer_name: 'P' },
    { id: 5, ts: '2026-12-05T08:59:59', status: 'denied', label_id: null, left_text: '', right_text: '', printer_name: '' },
    { id: 4, ts: '2026-12-05T08:59:58', status: 'ok', label_id: 4, label_kind: 'qr', left_text: '', right_text: '', printer_name: 'QL' },
  ];
  const batches = fromServer(rows);
  assert.equal(batches.length, 2);
  assert.equal(batches[0].source, 'server');
  assert.equal(batches[0].at, Date.UTC(2026, 11, 5, 10, 42, 20));
  assert.deepEqual(batches[0].labels.map(l => [l.labelId, l.cable, l.status]), [[10, '', 'notSent'], [11, '7.11', 'uncertain'], [12, '7.12', 'sent']]);
  assert.deepEqual([batches[0].sent, batches[0].notSent, batches[0].uncertain], [1, 1, 1]);
  assert.deepEqual(batches[1].labels.map(l => l.labelId), [3]);
  assert.deepEqual(fromServer({ items: rows.slice(3, 4) }).map(b => b.labels.length), [1]);
  assert.deepEqual(fromServer(null), []);
});

test('the real recent rows: offset timestamps, Trunk#/Leg# columns, a new batch when operator or reason changes', () => {
  const dto = (id, ts, extra = {}) => ({ id, ts, status: 'ok', label_id: id, discipline_id: 1, discipline_name: '16K-EW-LS', trunk_no: '7', leg_no: String(id),
    left_text: 'EH1B | U.12', right_text: 'CNR | U.14', template_name: 'R150', printer_name: 'Printer Test 150', project_name: 'Nscale', operator: '', reason: '', error: '', ...extra });
  const batches = fromServer([
    dto(3, '2026-12-05T10:42:30+00:00', { reason: 'Damaged label' }),
    dto(2, '2026-12-05T10:42:20+00:00'),
    dto(1, '2026-12-05T10:42:10+00:00', { label_id: null, trunk_no: null, leg_no: null }),
  ]);
  assert.equal(batches.length, 2);
  assert.deepEqual(batches[0].labels.map(l => [l.labelId, l.cable]), [[3, '7.3']]);
  assert.deepEqual(batches[1].labels.map(l => [l.labelId, l.cable, l.text]), [[null, '', 'EH1B | U.12'], [2, '7.2', 'EH1B | U.12']]);
  assert.equal(batches[1].at, Date.UTC(2026, 11, 5, 10, 42, 20));
  assert.deepEqual(goneLabels(batches[1]).map(l => l.text), ['EH1B | U.12']);
  assert.deepEqual(printAgainIds(batches[1]), [2]);
  assert.deepEqual(batches[1].labels.map(l => l.discipline), ['16K-EW-LS', '16K-EW-LS'], 'each label keeps its discipline, for Recent');
});

test('server rows that carry a batch key are grouped by it', () => {
  const rows = [
    { id: 3, ts: '2026-12-05T10:00:02', status: 'ok', label_id: 3, batch_id: 'b', left_text: '', right_text: '', printer_name: 'P' },
    { id: 2, ts: '2026-12-05T10:00:01', status: 'ok', label_id: 2, batch_id: 'a', left_text: '', right_text: '', printer_name: 'P' },
    { id: 1, ts: '2026-12-05T10:00:00', status: 'ok', label_id: 1, batch_id: 'a', left_text: '', right_text: '', printer_name: 'P' },
  ];
  assert.deepEqual(fromServer(rows).map(b => b.labels.map(l => l.labelId)), [[3], [1, 2]]);
});

test('the server is the source when it answers; an older server falls back to this device', async () => {
  const storage = memory();
  const local = createRecentBatches({ storage, key: 'k', now: () => at(10, 0) });
  local.record(outcome([1]));
  const urls = [];
  const server = await loadRecent(async url => { urls.push(url); return [{ id: 1, ts: '2026-12-05T10:00:00', status: 'ok', label_id: 9, left_text: '', right_text: '', printer_name: 'P' }]; }, local);
  assert.deepEqual(urls, ['/api/cart/recent?limit=30']);
  assert.equal(server.source, 'server');
  assert.equal(server.batches[0].labels[0].labelId, 9);
  for (const missingRoute of [new ApiError(405, 'Method Not Allowed'), new ApiError(404, 'Not Found')]) {
    const older = await loadRecent(async () => { throw missingRoute; }, local);
    assert.equal(older.source, 'device');
    assert.equal(older.error, undefined);
    assert.equal(older.batches[0].labels[0].labelId, 1);
  }
  const down = await loadRecent(async () => { throw new ApiError(503, 'Database busy'); }, local);
  assert.deepEqual([down.source, down.error], ['device', 'Database busy']);
});

test('only the framework answer for an unknown route counts as an older server', () => {
  assert.equal(isMissingRoute(new ApiError(405, 'Method Not Allowed')), true);
  assert.equal(isMissingRoute(new ApiError(404, 'Not Found')), true);
  assert.equal(isMissingRoute(new ApiError(404, 'No trunk label 7 in 16K-EW-LS-Trunk')), false);
  assert.equal(isMissingRoute(new ApiError(409, 'This cart is already printing.')), false);
  assert.equal(isMissingRoute(new TypeError('Failed to fetch')), false);
});

test('sentTodayIn reads any list of batches', () => {
  const batches = [{ at: at(9, 15), labels: [{ labelId: 4, status: 'sent' }] }, { at: at(8, 0), labels: [{ labelId: 4, status: 'sent' }] }];
  assert.equal(sentTodayIn(batches, 4, at(12, 0)), at(9, 15));
  assert.equal(sentTodayIn(batches, 5, at(12, 0)), null);
});
