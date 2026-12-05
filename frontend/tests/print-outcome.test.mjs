/**
 * What a print did, in the admin's words (data/printOutcome.ts): Sent, Not
 * sent, Unconfirmed. "Printed" is never used for a result. Causes of "not sent"
 * come from the server's known sentences; the server text stays under Details.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  causeOf, outcomeOf, outcomeFromCart, sentBlock, notSentBlock, uncertainBlock, lostBlock, unreadableBlock,
  stripLine, rangeText, clockTime,
} from '../src/data/printOutcome.ts';
import { batchView } from '../src/data/batchView.ts';

const station = { id: 1, username: 's', display_name: 'Plano1', enabled: true, default_printer_id: null,
  allowed_printers: [{ id: 1, name: 'Printer Test 150' }, { id: 2, name: 'WS1' }] };
const item = (id, labelId, extra = {}) => ({
  id, label_id: labelId, status: 'queued', error: '', discipline_name: 'D', project_name: 'P', data_hall_name: 'H',
  left_text: `A\nCBL#7.${labelId}`, right_text: `B\nCBL#7.${labelId}`, template_name: 'R150', template_id: 10,
  printer_ids: [1], added_at: '2026-12-05T10:00:00', ...extra,
});
const ws1 = { template_id: 11, printer_ids: [2] };

test('causes map the server sentences, the unknown outcome first', () => {
  const table = [
    ['Printer Printer Test 150 cover is open. Close it, then print again.', 'cover'],
    ['Printer WS1 has no labels loaded. Load labels, then print again.', 'media'],
    ['Printer WS1 reports a fault (ribbon, jam, offline or service). Check it, then print again.', 'fault'],
    ['connect to 10.0.0.5:9100 failed: timed out', 'offline'],
    ['Printer is busy. Nothing was sent; retry after the current job finishes.', 'busy'],
    ['send to 10.0.0.5:9100 failed: reset. Outcome unknown; check physical labels before retrying.', 'uncertain'],
    ['Unexpected print failure: boom', 'uncertain'],
    ['Printing was interrupted. Check the physical labels before removing or adding again.', 'uncertain'],
    ['Could not refresh print status. Refresh the cart and check the printer before printing again.', 'uncertain'],
    ['Print outcome could not be saved. Check physical labels.', 'uncertain'],
    ['Template printer is not allowed on this station.', 'config'],
    ["Choose a printer for template 'R200x150'.", 'config'],
    ["This label's project is not available on this station; remove the row from the cart.", 'config'],
    ['Discipline has no template', 'config'],
    ['Label or project no longer exists; remove the row from the cart.', 'other'],
    ['', 'other'],
  ];
  for (const [sentence, cause] of table) assert.equal(causeOf(sentence), cause, sentence);
});

test('all sent: the count, the printer, and the wording that never says printed', () => {
  const before = batchView([item(1, 1), item(2, 2)], station, [], {}, {});
  const result = { ok: 2, errors: [], log_ids: [1, 2], printers: [{ printer_name: 'Printer Test 150', sent: 2, failed: 0 }] };
  const outcome = outcomeOf(before, result, []);
  assert.equal(outcome.kind, 'allSent');
  assert.equal(outcome.sent, 2);
  assert.deepEqual(outcome.sentLabels.map(l => [l.labelId, l.cable, l.printer]), [[1, '7.1', 'Printer Test 150'], [2, '7.2', 'Printer Test 150']]);
  assert.deepEqual(outcome.byPrinter, [{ printer: 'Printer Test 150', sent: 2, failed: 0 }]);
  const block = sentBlock(outcome, '10:42');
  assert.deepEqual(block, { tone: 'ok', title: 'Sent 2 labels',
    body: 'to Printer Test 150 at 10:42. Sent means handed to the printer: check that 2 labels came out.' });
  assert.ok(!JSON.stringify(block).toLowerCase().includes('printed'));
  assert.equal(sentBlock(outcomeOf(batchView([item(1, 1)], station, [], {}, {}), { ok: 1, errors: [], log_ids: [1] }, []), '9:05').title, 'Sent 1 label');
});

test('not sent (safe): grouped per printer and cause, still in the batch', () => {
  const before = batchView([item(1, 1), item(2, 2, ws1), item(3, 3, ws1)], station, [], {}, {});
  const cover = 'Printer WS1 cover is open. Close it, then print again.';
  const result = { ok: 1, errors: [{ item_id: 2, error: cover, uncertain: false }, { item_id: 3, error: cover, uncertain: false }], log_ids: [],
    printers: [{ printer_name: 'Printer Test 150', sent: 1, failed: 0 }] };
  const outcome = outcomeOf(before, result, [item(2, 2, { ...ws1, error: cover }), item(3, 3, { ...ws1, error: cover })]);
  assert.equal(outcome.kind, 'partly');
  assert.equal(outcome.notSent.length, 1);
  const entry = outcome.notSent[0];
  assert.deepEqual([entry.printer, entry.cause, entry.items.map(i => i.itemId)], ['WS1', 'cover', [2, 3]]);
  assert.equal(entry.sentence, 'WS1: the cover is open. Close the printhead, then print again.');
  assert.deepEqual(entry.details, [cover]);
  assert.deepEqual(notSentBlock(entry), { tone: 'danger', title: '2 labels not sent',
    body: 'WS1: the cover is open. Close the printhead, then print again. Nothing was sent to WS1; the 2 labels are still in the batch.' });
  const nothing = outcomeOf(before, { ...result, ok: 0, errors: [1, 2, 3].map(id => ({ item_id: id, error: 'connect to 1.2.3.4:9100 failed: x', uncertain: false })) }, null);
  assert.equal(nothing.kind, 'notSent');
  assert.deepEqual(nothing.notSent.map(n => n.sentence), [
    'Printer Test 150 is not answering. Check its power and network, then print again.',
    'WS1 is not answering. Check its power and network, then print again.',
  ]);
});

test('every cause has its sentence; routing problems ask for an administrator', () => {
  const before = batchView([item(1, 1)], station, [], {}, {});
  const sentence = error => outcomeOf(before, { ok: 0, errors: [{ item_id: 1, error, uncertain: false }], log_ids: [] }, null).notSent[0].sentence;
  assert.equal(sentence('Printer Printer Test 150 has no labels loaded. Load labels, then print again.'), 'Printer Test 150 has no labels loaded. Load labels, then print again.');
  assert.equal(sentence('Printer Printer Test 150 reports a fault (ribbon, jam, offline or service). Check it, then print again.'), 'Printer Test 150 reports a fault (ribbon, jam or service). Check it, then print again.');
  assert.equal(sentence('Printer is busy. Nothing was sent; retry after the current job finishes.'), 'Printer Test 150 is busy with another job. Nothing was sent. Print again in a moment.');
  assert.equal(sentence('Template printer is not allowed on this station.'), 'Template printer is not allowed on this station. Ask an administrator.');
  assert.equal(sentence('Label or project no longer exists; remove the row from the cart.'), 'Label or project no longer exists; remove the row from the cart.');
});

test('unconfirmed: by the flag, or by the sentence when an older type drops it', () => {
  const before = batchView([item(1, 1), item(2, 12)], station, [], {}, {});
  const unknown = 'send to 1.2.3.4:9100 failed: reset. Outcome unknown; check physical labels before retrying.';
  const flagged = outcomeOf(before, { ok: 1, errors: [{ item_id: 2, error: 'anything', uncertain: true }], log_ids: [] }, null);
  assert.deepEqual(flagged.uncertain.map(u => [u.itemId, u.cable, u.printer]), [[2, '7.12', 'Printer Test 150']]);
  assert.equal(flagged.kind, 'partly');
  const bySentence = outcomeOf(before, { ok: 0, errors: [{ item_id: 2, error: unknown }], log_ids: [] }, null);
  assert.equal(bySentence.uncertain.length, 1);
  assert.equal(bySentence.notSent.length, 0);
  assert.equal(bySentence.kind, 'uncertain');
  assert.deepEqual(uncertainBlock(flagged.uncertain, '10:42'), { tone: 'warn', title: '1 label may have printed',
    body: '7.12 was sent at 10:42, then Printer Test 150 stopped answering. Look at the printer before anything else.' });
  const two = [{ ...flagged.uncertain[0], cable: '7.11' }, flagged.uncertain[0]];
  assert.equal(uncertainBlock(two, '10:42').body, '7.11 and 7.12 were sent at 10:42, then Printer Test 150 stopped answering. Look at the printer before anything else.');
  assert.equal(uncertainBlock(two, '10:42').title, '2 labels may have printed');
});

test('a row the cart shows as uncertain after the print is unconfirmed even without an error entry', () => {
  const before = batchView([item(1, 1)], station, [], {}, {});
  const outcome = outcomeOf(before, { ok: 0, errors: [], log_ids: [] }, [item(1, 1, { status: 'uncertain', error: 'Printing was interrupted.' })]);
  assert.equal(outcome.uncertain.length, 1);
  assert.equal(outcome.sent, 0);
});

test('after a 200 the answer wins over the store marking unread rows uncertain', () => {
  const before = batchView([item(1, 1), item(2, 2)], station, [], {}, {});
  const marked = 'Could not refresh print status. Refresh the cart and check the printer before printing again.';
  const after = [item(1, 1, { status: 'uncertain', error: marked }), item(2, 2, { status: 'uncertain', error: marked })];
  const outcome = outcomeOf(before, { ok: 1, errors: [{ item_id: 2, error: 'Outcome unknown', uncertain: true }], log_ids: [] }, after);
  assert.deepEqual(outcome.sentLabels.map(l => l.itemId), [1]);
  assert.deepEqual(outcome.uncertain.map(l => l.itemId), [2]);
});

test('a lost answer is read from the cart: gone was sent, queued was not, printing is pending', () => {
  const before = batchView([item(1, 1), item(2, 2), item(3, 3), item(4, 4)], station, [], {}, {});
  const after = [item(2, 2, { error: 'connect to 1.2.3.4:9100 failed: x' }), item(3, 3, { status: 'printing' }), item(4, 4, { status: 'uncertain', error: 'Outcome unknown' })];
  const outcome = outcomeFromCart(before, after);
  assert.equal(outcome.sent, 1);
  assert.deepEqual(outcome.sentLabels.map(l => l.itemId), [1]);
  assert.deepEqual(outcome.notSent.map(n => [n.cause, n.items.map(i => i.itemId)]), [['offline', [2]]]);
  assert.deepEqual(outcome.pending.map(p => p.itemId), [3]);
  assert.deepEqual(outcome.uncertain.map(u => u.itemId), [4]);
  assert.equal(outcome.settled, false);
  assert.deepEqual(outcome.byPrinter, [{ printer: 'Printer Test 150', sent: 1, failed: 2 }]);
  const settled = outcomeFromCart(before, after.filter(i => i.status !== 'printing'));
  assert.equal(settled.settled, true);
  assert.equal(settled.sent, 2);
  const untouched = outcomeFromCart(before, [1, 2, 3, 4].map(n => item(n, n)));
  assert.equal(untouched.sent, 0);
  assert.deepEqual(untouched.notSent.map(n => n.sentence), ['Not sent.']);
});

test('the lost and unreadable blocks keep their words', () => {
  assert.deepEqual(lostBlock(), { tone: 'warn', title: 'Lost contact while sending',
    body: 'The server may still be sending. Checking the batch, next try in 3 s. Do not print these labels again until this clears (5 minutes at most).' });
  assert.deepEqual(unreadableBlock(12), { tone: 'warn', title: 'Connection lost while sending', body: 'These 12 labels may have printed. Check the printer.' });
  assert.equal(unreadableBlock(1).body, 'This label may have printed. Check the printer.');
});

test('the last-batch strip: range, sent, where, and what is left to answer', () => {
  const cables = Array.from({ length: 12 }, (_, i) => item(i + 1, i + 1));
  const before = batchView(cables, station, [], {}, {});
  const result = { ok: 11, errors: [{ item_id: 12, error: 'x', uncertain: true }], log_ids: [], printers: [{ printer_name: 'Printer Test 150', sent: 11, failed: 1 }] };
  const outcome = outcomeOf(before, result, null);
  assert.equal(rangeText(outcome.submitted), '7.1 to 7.12');
  assert.equal(stripLine(outcome, '10:42'), 'Last batch 10:42 · 7.1 to 7.12 · Sent 11 to Printer Test 150 · 1 unconfirmed');
  const notSent = outcomeOf(before, { ok: 10, errors: [11, 12].map(id => ({ item_id: id, error: 'connect to x failed', uncertain: false })), log_ids: [] }, null);
  assert.equal(stripLine(notSent, '10:42'), 'Last batch 10:42 · 7.1 to 7.12 · Sent 10 to Printer Test 150 · 2 not sent');
  assert.equal(rangeText([{ cable: '', text: 'EH1B' }]), 'EH1B');
  assert.equal(rangeText([]), '');
});

test('clock time is hours and minutes on a 24-hour clock', () => {
  assert.equal(clockTime(Date.UTC(2026, 11, 5, 9, 5), 'UTC'), '09:05');
  assert.equal(clockTime(Date.UTC(2026, 11, 5, 21, 42), 'UTC'), '21:42');
});
