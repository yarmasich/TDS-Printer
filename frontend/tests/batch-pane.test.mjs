/**
 * What the batch pane shows and asks (data/batchPane.ts): the header count,
 * group heads and notes, folded runs, the attention blocks in the spec's
 * order and words, the footer (question, progress, choice, hold, button), the
 * one-column bar, the badge step's sentences, the Recent drawer's rows, and
 * the small gates (Ctrl+Enter, 600 ms inert). Nothing here sends: the pane
 * calls useBatchPrint through the print session for that.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BATCH_SHOW_EVENT, FAILURE_KEY, SENT_FOLD_KIOSK_MS, attentionBlocks, badgeAtPrint, badgeMessage, badgeTarget, barButton, barSummary, barTone,
  choicePrefill, countLine, footerView, groupHead, groupLines, groupNote, inertGate, isPrintShortcut, newAttention,
  recentAttention, recentRows, reprintIds, showBatch, sentLabelsOf,
  emptyView, printShortcutAllowed, removalOrder, sentToFold, reasonHighlight, shortcutLabel, BATCH_HIDE_EVENT, hideBatch,
  saidOnce, holdView,
} from '../src/data/batchPane.ts';
import { batchView } from '../src/data/batchView.ts';
import { outcomeOf, STORE_UNREAD_MARK } from '../src/data/printOutcome.ts';
import { printButton, needsReview } from '../src/data/printPlan.ts';

const station = { id: 1, username: 's', display_name: 'Plano1', enabled: true, default_printer_id: null,
  allowed_printers: [{ id: 1, name: 'Printer Test 150' }, { id: 2, name: 'WS1' }, { id: 3, name: 'WS2' }] };
let nextId = 100;
/** A cart row for leg 7.<n>; template 10 prints on printer 1, template 20 on WS1. */
const item = (n, extra = {}) => ({
  id: nextId++, label_id: n, status: 'queued', error: '', discipline_name: '16K-EW-LS', project_name: 'Nscale',
  data_hall_name: '8k&16k', left_text: `EH1B-R08 | U.12 | swp${n}\nSU1 | CBL# | 7.${n} | 341ft`, right_text: `CNR | swp3\nSU1 | CBL# | 7.${n} | 341ft`,
  template_name: 'R150X150V1T', template_id: 10, printer_ids: [1], added_at: '2026-12-05T10:00:00+00:00', ...extra,
});
const ws1 = (n, extra = {}) => item(n, { template_id: 20, template_name: 'R200X150', printer_ids: [2], ...extra });
const ready = id => ({ printer_id: id, ok: true, ms: 4, error: '', device_status: { state: 'ready' } });
const cover = id => ({ printer_id: id, ok: true, ms: 4, error: '', device_status: { state: 'cover_open' } });
const PINGS = { 1: ready(1), 2: ready(2), 3: ready(3) };
const view = (items, pings = PINGS, choices = {}, options = {}) => batchView(items, station, [], pings, choices, options);
const AT = Date.UTC(2026, 11, 5, 10, 42);
const base = (extra = {}) => ({
  view: view([]), result: null, resultAt: null, error: '', leftover: null, recent: [], dismissed: new Set(), timeZone: 'UTC', ...extra,
});

// ── header ──────────────────────────────────────────────────────────────

test('the header counts labels and what is to check, or says empty', () => {
  assert.equal(countLine(view([])), 'empty');
  assert.equal(countLine(view([item(1)])), '1 label');
  assert.equal(countLine(view([item(1), item(2), ws1(3)])), '3 labels');
  assert.equal(countLine(view([item(1), item(2), ws1(3), item(12, { status: 'uncertain' })])), '3 labels · 1 to check');
  assert.equal(countLine(view([item(12, { status: 'uncertain' })])), '1 to check');
  assert.equal(countLine(view([item(1, { status: 'printing' })])), '1 label');
});

// ── groups ──────────────────────────────────────────────────────────────

test('a group head names the printer, its state in words, its count; a fault brings the remedy and Check again', () => {
  const [ok] = view([item(1), item(2)]).groups;
  assert.deepEqual(groupHead(ok), {
    title: 'Printer Test 150', word: 'Ready', led: 'ok', pulse: false, count: 2, remedy: '', checkable: false, printerId: 1,
  });
  const [held] = view([item(1)], { 1: cover(1) }).groups;
  const head = groupHead(held);
  assert.equal(head.word, 'Cover open');
  assert.equal(head.led, 'bad');
  assert.equal(head.remedy, 'Close the printhead, then check again.');
  assert.equal(head.checkable, true);
  const [unknown] = view([item(1)], {}).groups;
  assert.deepEqual([groupHead(unknown).word, groupHead(unknown).led, groupHead(unknown).checkable], ['Not checked', 'idle', false]);
});

test('a group without a printer says why: choose, no template, not allowed here', () => {
  const choose = view([item(1, { printer_ids: [1, 2] })]).groups[0];
  assert.deepEqual([groupHead(choose).title, groupHead(choose).led, groupHead(choose).printerId], ['Choose a printer', 'warn', null]);
  const none = view([item(1, { template_id: null, template_name: null })]).groups[0];
  assert.equal(groupHead(none).title, 'No label template');
  assert.equal(groupHead(none).remedy, '16K-EW-LS has no label template. Ask an administrator.');
  const barredItem = item(1, { printer_ids: [9] });
  const barred = view([barredItem]).groups[0];
  const context = { stationName: 'Plano1', items: [barredItem] };
  assert.equal(groupHead(barred, context).title, 'No printer for this station');
  assert.equal(groupHead(barred, context).remedy, 'None of the printers for R150X150V1T is allowed on Plano1. Ask an administrator.');
  assert.equal(groupHead(barred).remedy, "None of this template's printers is allowed on this station. Ask an administrator.");
});

test('rows from another site are named in a group note', () => {
  const site = { project: 'Nscale', places: [{ hall: '8k&16k', discipline: '16K-EW-LS' }] };
  const v = view([item(1), item(2, { discipline_name: '16K-EW-HL' }), item(3, { discipline_name: '16K-EW-HL' })], PINGS, {}, { site });
  assert.equal(groupNote(v.groups[0]), '2 labels are from 16K-EW-HL');
  const one = view([item(1), item(2, { discipline_name: '16K-EW-HL' })], PINGS, {}, { site });
  assert.equal(groupNote(one.groups[0]), '1 label is from 16K-EW-HL');
  assert.equal(groupNote(view([item(1)], PINGS, {}, { site }).groups[0]), '');
});

test('a run of more than six consecutive labels folds, and opens on tap', () => {
  const items = [item(1), ...[3, 4, 5, 6, 7, 8, 9].map(n => item(n)), ws1(20)];
  const group = view(items).groups[0];
  const closed = groupLines(group, new Set());
  assert.deepEqual(closed.map(l => l.kind), ['row', 'fold']);
  const fold = closed[1];
  assert.equal(fold.text, '7.3 to 7.9 · 7 labels');
  assert.equal(fold.open, false);
  assert.equal(fold.rows.length, 7);
  const opened = groupLines(group, new Set([fold.key]));
  assert.equal(opened[1].open, true);
  // Six in a row stay as rows.
  const six = view([3, 4, 5, 6, 7, 8].map(n => item(n))).groups[0];
  assert.deepEqual(groupLines(six, new Set()).map(l => l.kind), ['row', 'row', 'row', 'row', 'row', 'row']);
});

test('queued labels sent today are reprints; a badge project makes the operator "Badge at print"', () => {
  const v = view([item(1), item(2), item(3, { status: 'printing' })]);
  const today = id => (id === 2 || id === 3 ? AT : null);
  assert.deepEqual([...reprintIds(v, today)], [2]);
  const projects = [{ name: 'Nscale', require_rfid: true }, { name: 'Other', require_rfid: false }];
  assert.equal(badgeAtPrint([item(1)], projects), true);
  assert.equal(badgeAtPrint([item(1, { project_name: 'Other' })], projects), false);
  assert.equal(badgeAtPrint([item(1, { status: 'uncertain' })], projects), false);
  assert.equal(badgeAtPrint([], projects), false);
});

test('a remembered printer choice is shown at once when it is still eligible', () => {
  const needed = [{ templateId: 10, templateName: 'R150', printers: [{ id: 1, name: 'A' }, { id: 2, name: 'B' }] },
    { templateId: 20, templateName: 'R200', printers: [{ id: 2, name: 'B' }, { id: 3, name: 'C' }] }];
  assert.deepEqual(choicePrefill(needed, { 10: 2, 20: 1, 30: 3 }), [[10, 2]]);
  assert.deepEqual(choicePrefill(needed, {}), []);
});

// ── attention ───────────────────────────────────────────────────────────

test('nothing to say: no blocks', () => {
  assert.deepEqual(attentionBlocks(base({ view: view([item(1)]) })), []);
});

test('a label that may have printed: pinned warning with the orange edge and the two answers', () => {
  const unsure = item(12, { status: 'uncertain', error: 'send failed. Outcome unknown; check physical labels before retrying.' });
  const recent = [{ at: AT, labels: [{ labelId: 12, cable: '7.12', text: 'x', printer: 'Printer Test 150', status: 'uncertain' }] }];
  const [block] = attentionBlocks(base({ view: view([item(1), unsure]), recent }));
  assert.equal(block.kind, 'unconfirmed');
  assert.equal(block.tone, 'warn');
  assert.equal(block.edge, true);
  assert.equal(block.title, '1 label may have printed');
  assert.equal(block.body, '7.12 was sent at 10:42, then Printer Test 150 stopped answering. Look at the printer before anything else.');
  assert.equal(block.items.length, 1);
  assert.deepEqual(block.items[0].actions.map(a => [a.id, a.label, a.itemId, a.inert]), [
    ['printed', 'It printed', unsure.id, true],
    ['notPrinted', 'It did not print: queue it again', unsure.id, true],
  ]);
  // Without any memory of the send, still the answers, with no invented time.
  const [bare] = attentionBlocks(base({ view: view([unsure]) }));
  assert.equal(bare.body, '7.12 was sent, then the printer stopped answering. Look at the printer before anything else.');
  // A label that no longer exists cannot be queued again.
  const [gone] = attentionBlocks(base({ view: view([{ ...unsure, label_id: null }]) }));
  assert.deepEqual(gone.items[0].actions.map(a => a.id), ['printed']);
  // Pinned: it cannot be folded away, only answered.
  const [pinned] = attentionBlocks(base({ view: view([unsure]), dismissed: new Set(['unconfirmed']) }));
  assert.equal(pinned?.kind, 'unconfirmed');
  assert.deepEqual(pinned.actions, []);
});

const sentOutcome = (items, result) => outcomeOf(view(items), result, []);

test('all sent: an ok block with Print again and Done; Done folds it away', () => {
  const items = Array.from({ length: 12 }, (_, i) => item(i + 1));
  const outcome = sentOutcome(items, { ok: 12, errors: [], printers: [{ printer_name: 'Printer Test 150', sent: 12, failed: 0 }] });
  const input = base({ result: { kind: 'outcome', outcome, unreadable: false }, resultAt: AT });
  const [block] = attentionBlocks(input);
  assert.equal(block.kind, 'sent');
  assert.equal(block.tone, 'ok');
  assert.equal(block.title, 'Sent 12 labels');
  assert.equal(block.body, 'to Printer Test 150 at 10:42. Sent means handed to the printer: check that 12 labels came out.');
  assert.deepEqual(block.actions.map(a => a.label), ['Print again', 'Done']);
  assert.deepEqual(sentLabelsOf(outcome).map(l => l.labelId), Array.from({ length: 12 }, (_, i) => i + 1));
  assert.deepEqual(attentionBlocks({ ...input, dismissed: new Set([block.key]) }), []);
});

test('not sent: a danger block in plain words, Check <printer> again, the server text under Details', () => {
  const a = ws1(5);
  const b = ws1(6);
  const before = view([item(1), a, b]);
  const error = 'Printer WS1 cover is open. Close it, then print again.';
  const outcome = outcomeOf(before, { ok: 1, errors: [{ item_id: a.id, error }, { item_id: b.id, error }] }, [{ ...a, error }, { ...b, error }]);
  const now = view([{ ...a, error }, { ...b, error }]);
  const blocks = attentionBlocks(base({ view: now, result: { kind: 'outcome', outcome, unreadable: false }, resultAt: AT }));
  assert.equal(blocks.length, 1);
  const [block] = blocks;
  assert.equal(block.kind, 'notSent');
  assert.equal(block.tone, 'danger');
  assert.equal(block.title, '2 labels not sent');
  assert.equal(block.body, 'WS1: the cover is open. Close the printhead, then print again. Nothing was sent to WS1; the 2 labels are still in the batch.');
  assert.deepEqual(block.actions.map(x => [x.id, x.label, x.printerId]), [['checkAgain', 'Check WS1 again', 2]]);
  assert.deepEqual(block.details, [error]);
  // Once those rows are gone from the batch, the block goes too; one left is counted again.
  assert.deepEqual(attentionBlocks(base({ view: view([]), result: { kind: 'outcome', outcome, unreadable: false }, resultAt: AT })), []);
  const [rest] = attentionBlocks(base({ view: view([{ ...b, error }]), result: { kind: 'outcome', outcome, unreadable: false }, resultAt: AT }));
  assert.equal(rest.title, '1 label not sent');
  assert.match(rest.body, /the label is still in the batch\.$/);
});

test('partly sent: the unconfirmed label first, the not-sent second, no "Sent" block', () => {
  const a = item(11);
  const b = item(12);
  const c = ws1(7);
  const before = view([a, b, c]);
  const outcome = outcomeOf(before, {
    ok: 1,
    errors: [{ item_id: b.id, error: 'Outcome unknown', uncertain: true }, { item_id: c.id, error: 'send to 10.0.0.2:9100 failed: connect to 10.0.0.2 failed' }],
  }, [{ ...b, status: 'uncertain', error: 'Outcome unknown' }, { ...c, error: 'connect to failed' }]);
  const now = view([{ ...b, status: 'uncertain', error: 'Outcome unknown' }, { ...c, error: 'connect to failed' }]);
  const blocks = attentionBlocks(base({ view: now, result: { kind: 'outcome', outcome, unreadable: false }, resultAt: AT }));
  assert.deepEqual(blocks.map(x => x.kind), ['unconfirmed', 'notSent']);
  assert.equal(blocks[0].body, '7.12 was sent at 10:42, then Printer Test 150 stopped answering. Look at the printer before anything else.');
  assert.equal(blocks[1].body, 'WS1 is not answering. Check its power and network, then print again. Nothing was sent to WS1; the label is still in the batch.');
});

test('a lost answer and an unreadable cart are warnings; rows the store marked locally are not asked about twice', () => {
  const marked = item(3, { status: 'uncertain', error: `${STORE_UNREAD_MARK}. Refresh the cart and check the printer before printing again.` });
  const v = view([marked, item(4, { status: 'uncertain', error: `${STORE_UNREAD_MARK}.` })]);
  const lost = attentionBlocks(base({ view: v, result: { kind: 'lost', before: v, unreadable: true }, resultAt: AT }));
  assert.deepEqual(lost.map(b => [b.kind, b.tone, b.title]), [['lost', 'warn', 'Lost contact while sending']]);
  assert.equal(lost[0].body, 'The server may still be sending. Checking the batch, next try in 3 s. Do not print these labels again until this clears (5 minutes at most).');
  const outcome = outcomeOf(view([item(3), item(4)]), { ok: 2, errors: [] }, []);
  const unreadable = attentionBlocks(base({ view: v, result: { kind: 'outcome', outcome, unreadable: true }, resultAt: AT }));
  assert.deepEqual(unreadable.map(b => [b.kind, b.title, b.body]), [['unreadable', 'Connection lost while sending', 'These 2 labels may have printed. Check the printer.']]);
});

test('a refusal is a danger block with its own words; a failed check before sending too', () => {
  const [empty] = attentionBlocks(base({ result: { kind: 'error', title: 'Nothing to send', message: 'The batch is empty.' }, resultAt: AT }));
  assert.deepEqual([empty.kind, empty.tone, empty.title, empty.body], ['error', 'danger', 'Nothing to send', 'The batch is empty.']);
  assert.deepEqual(empty.actions.map(a => a.label), ['Dismiss']);
  const [signIn] = attentionBlocks(base({ error: 'Sign in to this station before printing.' }));
  assert.deepEqual([signIn.key, signIn.title, signIn.body], [FAILURE_KEY, 'Not sent', 'Sign in to this station before printing.']);
  // Dismissing clears the error itself; a remembered key must never hide the next failure.
  assert.equal(attentionBlocks(base({ error: 'Sign in to this station before printing.', dismissed: new Set([FAILURE_KEY]) })).length, 1);
  assert.deepEqual(attentionBlocks(base({ result: { kind: 'alreadySending' }, resultAt: AT })), []);
});

test('leftovers on the kiosk: an info block with Keep and Clear, after the others', () => {
  const unsure = item(12, { status: 'uncertain', error: 'Outcome unknown' });
  const blocks = attentionBlocks(base({ view: view([item(1), unsure]), leftover: { count: 3, since: '10:12' },
    result: { kind: 'error', title: 'Not sent', message: 'Printer busy' }, resultAt: AT }));
  assert.deepEqual(blocks.map(b => b.kind), ['unconfirmed', 'error', 'leftover']);
  const left = blocks[2];
  assert.deepEqual([left.tone, left.title], ['info', '3 labels were left in the batch at 10:12']);
  assert.deepEqual(left.actions.map(a => [a.id, a.label]), [['keep', 'Keep'], ['clearLeftover', 'Clear']]);
  const [one] = attentionBlocks(base({ leftover: { count: 1, since: '' } }));
  assert.equal(one.title, '1 label was left in the batch');
});

test('a note after Print again shows once and can be dismissed', () => {
  const [note] = attentionBlocks(base({ note: { key: 'n1', tone: 'info', title: 'Added 11 labels again', body: '7.12 no longer exists.' } }));
  assert.deepEqual([note.kind, note.tone, note.title, note.body], ['note', 'info', 'Added 11 labels again', '7.12 no longer exists.']);
  assert.deepEqual(attentionBlocks(base({ note: { key: 'n1', tone: 'info', title: 'x', body: '' }, dismissed: new Set(['n1']) })), []);
});

test('the one-column bar takes the tone of the most serious block and opens the sheet for a new result or question, not for "all sent"', () => {
  assert.equal(barTone([]), null);
  assert.equal(barTone([{ tone: 'ok' }]), 'ok');
  assert.equal(barTone([{ tone: 'ok' }, { tone: 'warn' }]), 'warn');
  assert.equal(barTone([{ tone: 'info' }, { tone: 'danger' }, { tone: 'warn' }]), 'danger');
  assert.equal(newAttention(new Set(), [{ key: 'sent:1', kind: 'sent' }]), false);
  assert.equal(newAttention(new Set(), [{ key: 'unconfirmed', kind: 'unconfirmed' }]), true);
  assert.equal(newAttention(new Set(['unconfirmed']), [{ key: 'unconfirmed', kind: 'unconfirmed' }]), false);
  assert.equal(newAttention(new Set(), [{ key: 'notSent:1', kind: 'notSent' }]), true);
  // The kiosk's idle reset closes sheets: its leftover flag must not open one. A note answers a tap in the drawer.
  assert.equal(newAttention(new Set(), [{ key: 'leftover', kind: 'leftover' }, { key: 'n', kind: 'note' }]), false);
});

test('Recent carries a count while labels are unconfirmed or were not sent', () => {
  assert.equal(recentAttention(view([item(1)])), 0);
  assert.equal(recentAttention(view([item(1, { status: 'uncertain' }), item(2, { error: 'cover open' }), item(3)])), 2);
});

// ── footer ──────────────────────────────────────────────────────────────

const footer = (v, extra = {}) => footerView({
  view: v, phase: 'idle', button: printButton(v, { phase: extra.phase ?? 'idle' }), question: null, progress: null,
  stalled: false, sending: null, alreadySending: false, ...extra,
});

test('the footer is the Print button with its two lines', () => {
  const v = view([item(1), item(2), item(3), ws1(4)]);
  const f = footer(v);
  assert.equal(f.kind, 'button');
  assert.deepEqual([f.state.title, f.state.sub, f.state.disabled], ['Print 4 labels', '3 to Printer Test 150 · 1 to WS1', false]);
  assert.deepEqual([footer(view([])).state.title, footer(view([])).state.sub], ['Nothing to print', 'Find a cable first']);
  const checking = footer(v, { phase: 'checking' });
  assert.deepEqual([checking.kind, checking.state.title, checking.state.sub], ['button', 'Checking…', 'station, batch and printer']);
});

test('an unusual batch asks in place of the footer', () => {
  const items = Array.from({ length: 21 }, (_, i) => item(i + 1));
  const v = view(items);
  const f = footer(v, { phase: 'asking', question: needsReview(v) });
  assert.equal(f.kind, 'question');
  assert.equal(f.title, 'Print 21 labels?');
  assert.equal(f.detail, '21 to Printer Test 150. First 7.1, last 7.21.');
  assert.equal(f.confirmLabel, 'Print 21');
});

test('while sending the footer is progress; after 15 s without a row leaving it says the printer may be busy', () => {
  const items = Array.from({ length: 12 }, (_, i) => item(i + 1));
  const v = view(items);
  const f = footer(v, { phase: 'sending', sending: v, progress: { total: 12, done: 4 } });
  assert.deepEqual([f.kind, f.title, f.sub, f.note, f.done, f.total], ['progress', 'Sending 5 of 12', 'to Printer Test 150', '', 4, 12]);
  assert.equal(footer(v, { phase: 'sending', sending: v, progress: { total: 12, done: 4 }, stalled: true }).note, 'Still sending. The printer may be busy.');
  const two = view([item(1), ws1(2)]);
  assert.equal(footer(two, { phase: 'sending', sending: two, progress: { total: 2, done: 0 } }).sub, '1 to Printer Test 150 · 1 to WS1');
  // 409: this batch is being sent from elsewhere; the pane follows it.
  const busy = view([item(1, { status: 'printing' }), item(2, { status: 'printing' })]);
  const other = footer(busy, { alreadySending: true });
  assert.deepEqual([other.kind, other.title, other.sub], ['progress', 'Sending…', 'This batch is already being sent']);
});

test('a fault the notice row states is said once: the group keeps its LED and word, the hold one short line', () => {
  const [held] = view([item(1)], { 1: cover(1) }).groups;
  const loud = groupHead(held);
  assert.deepEqual(saidOnce(loud, 1), { ...loud, remedy: '', checkable: false }, 'no remedy, no second Check again');
  assert.deepEqual([saidOnce(loud, 1).word, saidOnce(loud, 1).led], ['Cover open', loud.led]);
  assert.deepEqual(saidOnce(loud, 2), loud, 'the notice is about another printer: the group says it');
  assert.deepEqual(saidOnce(loud, null), loud);
  const [ok] = view([item(1)]).groups;
  assert.deepEqual(saidOnce(groupHead(ok), 1), groupHead(ok));
  const choose = groupHead(view([item(1, { template_id: 12, printer_ids: [1, 2] })]).groups[0]);
  assert.deepEqual(saidOnce(choose, null), choose);

  const both = footer(view([item(1), ws1(2)], { 1: cover(1), 2: cover(2) }));
  assert.equal(both.kind, 'held');
  assert.deepEqual(holdView(both.holds, 1), {
    lines: [{ key: 'Printer Test 150', title: 'Printer Test 150: cover open', remedy: '' }, { key: 'WS1', title: 'WS1: cover open', remedy: 'Close the printhead, then check again.' }],
    checkIds: [2],
  });
  const one = footer(view([item(1)], { 1: cover(1) }));
  assert.deepEqual(holdView(one.holds, 1), { lines: [{ key: 'Printer Test 150', title: 'Printer Test 150: cover open', remedy: '' }], checkIds: [] }, 'Check again is the notice row\'s');
  assert.deepEqual(holdView(one.holds, null), { lines: [{ key: 'Printer Test 150', title: 'Printer Test 150: cover open', remedy: 'Close the printhead, then check again.' }], checkIds: [1] });
});

test('a printer to choose and a batch held by faults are shown in place of the button', () => {
  const v = view([item(1, { printer_ids: [1, 2] })]);
  const choosing = footer(v, { phase: 'choosing' });
  assert.deepEqual([choosing.kind, choosing.title, choosing.sub], ['choosing', 'Choose a printer', 'for R150X150V1T above, then printing continues']);
  const held = footer(view([item(1)], { 1: cover(1) }));
  assert.equal(held.kind, 'held');
  assert.deepEqual(held.holds, [{ printer: 'Printer Test 150', title: 'Printer Test 150: cover open', remedy: 'Close the printhead, then check again.', printerId: 1 }]);
});

test('the bottom bar: a summary, and a short Print that opens the sheet when something must be answered', () => {
  const two = view([item(1), item(2), ws1(3)]);
  assert.deepEqual(barSummary(two), { title: '3 in batch', line: '2 printers · Ready', led: 'ok' });
  assert.deepEqual(barSummary(view([item(1)])), { title: '1 in batch', line: 'Printer Test 150 · Ready', led: 'ok' });
  assert.deepEqual(barSummary(view([item(1), ws1(2)], { 1: ready(1), 2: cover(2) })), { title: '2 in batch', line: 'WS1 · Cover open', led: 'bad' });
  assert.deepEqual(barSummary(view([])), { title: 'Batch is empty', line: '', led: null });
  assert.deepEqual(barSummary(view([item(1, { status: 'uncertain' })])), { title: '1 to check', line: '', led: null });
  assert.deepEqual(barButton(footer(two), two), { title: 'Print 3', sub: '2 printers', disabled: false, action: 'print' });
  assert.deepEqual(barButton(footer(view([item(1)])), view([item(1)])), { title: 'Print 1', sub: 'Printer Test 150', disabled: false, action: 'print' });
  assert.deepEqual(barButton(footer(view([])), view([])), { title: 'Nothing to print', sub: 'Find a cable first', disabled: true, action: 'none' });
  const held = view([item(1)], { 1: cover(1) });
  assert.deepEqual(barButton(footer(held), held), { title: 'Print held', sub: 'Printer Test 150: cover open', disabled: false, action: 'open' });
  const many = view(Array.from({ length: 21 }, (_, i) => item(i + 1)));
  assert.equal(barButton(footer(many, { phase: 'asking', question: needsReview(many) }), many).action, 'open');
  const unsure = view([item(1, { status: 'uncertain' })]);
  assert.deepEqual(barButton(footer(unsure), unsure), { title: 'Nothing to send', sub: 'Answer first', disabled: false, action: 'open' });
  const sending = footer(many, { phase: 'sending', sending: many, progress: { total: 21, done: 2 } });
  assert.deepEqual(barButton(sending, many), { title: 'Sending 3 of 21', sub: 'Printer Test 150', disabled: true, action: 'none' });
});

// ── badge step ──────────────────────────────────────────────────────────

test('the badge step says what will print and where', () => {
  assert.deepEqual(badgeTarget(view([item(1), item(2), item(3), ws1(4)])), { count: '4 labels', where: '3 on Printer Test 150 · 1 on WS1' });
  assert.deepEqual(badgeTarget(view([item(1)])), { count: '1 label', where: 'on Printer Test 150' });
});

test('a refused, busy or unconfigured badge reads as the spec says', () => {
  assert.deepEqual(badgeMessage('', true), { kind: 'none', text: '', next: '' });
  assert.deepEqual(badgeMessage('No active employee was found for this RFID card.', true),
    { kind: 'refused', text: 'No active employee was found for this RFID card.', next: 'Scan again, or ask your lead.' });
  assert.deepEqual(badgeMessage('RFID directory is busy. Wait before scanning again.', true),
    { kind: 'busy', text: 'The badge directory is busy.', next: 'Wait a few seconds, then scan again.' });
  assert.deepEqual(badgeMessage('RFID integration is not configured. Contact an administrator before printing.', false),
    { kind: 'notConfigured', text: 'RFID integration is not configured. Contact an administrator before printing.', next: '' });
});

test('a busy badge directory counts down from Retry-After, then asks for a fresh scan', () => {
  const busy = 'RFID directory is busy. Wait before scanning again.';
  assert.deepEqual(badgeMessage(busy, true, 5), { kind: 'busy', text: 'The badge directory is busy. Scan again in 0:05.', next: '' });
  assert.deepEqual(badgeMessage(busy, true, 0.2), { kind: 'busy', text: 'The badge directory is busy. Scan again in 0:01.', next: '' });
  assert.deepEqual(badgeMessage(busy, true, 0), { kind: 'busy', text: 'The badge directory is busy.', next: 'Scan again.' });
  assert.deepEqual(badgeMessage(busy, true, null), { kind: 'busy', text: 'The badge directory is busy.', next: 'Wait a few seconds, then scan again.' });
  assert.deepEqual(badgeMessage('No active employee was found for this RFID card.', true, 5),
    { kind: 'refused', text: 'No active employee was found for this RFID card.', next: 'Scan again, or ask your lead.' }, 'only the busy answer counts down');
});

// ── Recent ──────────────────────────────────────────────────────────────

test('Recent rows: time, range, where it was sent, what needs a look, and whether it can be printed again', () => {
  const now = Date.UTC(2026, 11, 5, 12, 0);
  const lab = (labelId, cable, status, printer = 'Printer Test 150') => ({ labelId, cable, text: 't', printer, status });
  const rows = recentRows([
    { id: 'a', at: AT, labels: [lab(1, '6.1', 'sent'), lab(2, '6.2', 'sent')], sent: 2, notSent: 0, uncertain: 0, printers: [{ name: 'Printer Test 150', sent: 2 }], source: 'server' },
    { id: 'b', at: AT - 600_000, labels: [lab(3, '5', 'sent'), lab(4, '5.1', 'sent', 'WS1'), lab(5, '5.2', 'uncertain'), lab(6, '5.3', 'notSent')], sent: 2, notSent: 1, uncertain: 1,
      printers: [{ name: 'Printer Test 150', sent: 1 }, { name: 'WS1', sent: 1 }], source: 'server' },
    { id: 'c', at: Date.UTC(2026, 11, 4, 9, 5), labels: [lab(null, '4.12', 'sent')], sent: 1, notSent: 0, uncertain: 0, printers: [{ name: 'Printer Test 150', sent: 1 }], source: 'server' },
  ], now, 'UTC');
  assert.deepEqual(rows[0], {
    id: 'a', time: '10:42', range: '6.1 to 6.2', where: '', line: 'Sent 2 to Printer Test 150', flags: [], canPrintAgain: true,
    labels: [{ cable: '6.1', text: 't', printer: 'Printer Test 150', word: 'Sent', tone: 'ok' }, { cable: '6.2', text: 't', printer: 'Printer Test 150', word: 'Sent', tone: 'ok' }],
  });
  assert.equal(rows[1].line, 'Sent 2 to 2 printers');
  assert.deepEqual(rows[1].flags, [{ tone: 'warn', text: '1 unconfirmed' }, { tone: 'danger', text: '1 not sent' }]);
  assert.deepEqual(rows[1].labels.map(l => l.word), ['Sent', 'Sent', 'Unconfirmed', 'Not sent']);
  assert.equal(rows[2].time, '4 Dec 09:05');
  assert.equal(rows[2].canPrintAgain, false);
  const nothing = recentRows([{ id: 'd', at: AT, labels: [lab(9, '9.9', 'notSent')], sent: 0, notSent: 1, uncertain: 0, printers: [], source: 'device' }], now, 'UTC');
  assert.equal(nothing[0].line, 'Nothing sent');
});

test('Recent says what was printed: the cables with their discipline, or the label\'s first line (owner decision 7)', () => {
  const lbl = (id, cable, discipline, text = 'EH1B-R08 | U.12') => ({ labelId: id, cable, text, printer: 'Printer Test 150', status: 'sent', ...(discipline ? { discipline } : {}) });
  const batch = (id, labels) => ({ id, at: AT, labels, sent: labels.length, notSent: 0, uncertain: 0, printers: [{ name: 'Printer Test 150', sent: labels.length }], source: 'server' });
  const [a, b, c] = recentRows([
    batch('a', [lbl(1, '7.1', '16K-EW-LS'), lbl(2, '7.2', '16K-EW-LS')]),
    batch('b', [lbl(3, '7.3', '16K-EW-LS'), lbl(4, '1.1', '8K-IBLFSP')]),
    batch('c', [lbl(null, '', '', 'QR-PALLET 0042')]),
  ], AT, 'UTC');
  assert.deepEqual([a.range, a.where], ['7.1 to 7.2', '16K-EW-LS']);
  assert.equal(b.where, '16K-EW-LS, 8K-IBLFSP');
  assert.deepEqual([c.range, c.where], ['QR-PALLET 0042', '']);
});

// ── gates ───────────────────────────────────────────────────────────────

test('Ctrl+Enter or Cmd+Enter is the print shortcut; nothing else is', () => {
  const key = (extra) => ({ key: 'Enter', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...extra });
  assert.equal(isPrintShortcut(key({ ctrlKey: true })), true);
  assert.equal(isPrintShortcut(key({ metaKey: true })), true);
  assert.equal(isPrintShortcut(key({})), false);
  assert.equal(isPrintShortcut(key({ ctrlKey: true, shiftKey: true })), false);
  assert.equal(isPrintShortcut(key({ ctrlKey: true, altKey: true })), false);
  assert.equal(isPrintShortcut(key({ ctrlKey: true, key: 'p' })), false);
});

test('a control that appears under a finger ignores input for 600 ms', () => {
  let t = 1000;
  const gate = inertGate(() => t);
  assert.equal(gate.open(), true);
  gate.arm();
  assert.equal(gate.open(), false);
  t += 599;
  assert.equal(gate.open(), false);
  t += 1;
  assert.equal(gate.open(), true);
});

test('the all-sent block folds on the kiosk after 90 s', () => {
  assert.equal(SENT_FOLD_KIOSK_MS, 90_000);
});

test('another component can ask the pane to show itself and focus a block', () => {
  const target = new EventTarget();
  let seen = null;
  target.addEventListener(BATCH_SHOW_EVENT, (e) => { seen = e.detail; });
  showBatch('unconfirmed', target);
  assert.deepEqual(seen, { focus: 'unconfirmed' });
});

// ── added with BatchPane ────────────────────────────────────────────────

test('Ctrl+Enter prints from the page or the batch sheet, never from a held key, a confirm or another sheet', () => {
  const key = (extra) => ({ key: 'Enter', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, repeat: false, defaultPrevented: false, ...extra });
  assert.equal(printShortcutAllowed(key({}), 'page'), true);
  assert.equal(printShortcutAllowed(key({ ctrlKey: false, metaKey: true }), 'batchSheet'), true);
  assert.equal(printShortcutAllowed(key({ repeat: true }), 'page'), false);
  assert.equal(printShortcutAllowed(key({ defaultPrevented: true }), 'page'), false);
  assert.equal(printShortcutAllowed(key({}), 'confirm'), false);
  assert.equal(printShortcutAllowed(key({}), 'dialog'), false);
  assert.equal(printShortcutAllowed(key({ ctrlKey: false }), 'page'), false);
});

test('while the badge step is open the footer and the bar say so instead of offering Print', () => {
  const v = view([item(1), item(2), ws1(3)]);
  const f = footer(v, { phase: 'badge' });
  assert.deepEqual([f.kind, f.title, f.sub], ['badge', 'Scan your badge', 'to print 3 labels']);
  assert.deepEqual(barButton(f, v), { title: 'Scan badge', sub: 'to print 3', disabled: false, action: 'open' });
});

test('an empty batch shows where labels will come out, or nothing when the site has no printer', () => {
  const dest = { kind: 'printer', printerId: 7, name: 'Printer Test 150', ping: ready(7) };
  const empty = emptyView(dest);
  assert.deepEqual(groupHead(empty.group), { title: 'Printer Test 150', word: 'Ready', led: 'ok', pulse: false, count: 0, remedy: '', checkable: false, printerId: 7 });
  assert.deepEqual([empty.group.rows, empty.group.needsChoice, empty.group.problem], [[], null, null]);
  assert.equal(empty.title, 'Nothing to print yet');
  assert.equal(empty.body, 'Labels you add appear here, under the printer they will come out of.');
  // A faulted site printer still shows its remedy and Check again while the batch is empty.
  const held = groupHead(emptyView({ kind: 'printer', printerId: 7, name: 'Printer Test 150', ping: cover(7) }).group);
  assert.deepEqual([held.word, held.remedy, held.checkable], ['Cover open', 'Close the printhead, then check again.', true]);
  assert.equal(emptyView({ kind: 'choose' }).group, null);
  assert.equal(emptyView(undefined).group, null);
  assert.equal(emptyView(undefined).title, 'Nothing to print yet');
});

test('Remove on a row with copies takes the newest copy first, then the rest', () => {
  assert.deepEqual(removalOrder({ ids: [101, 105, 103] }), [105, 103, 101]);
  assert.deepEqual(removalOrder({ ids: [7] }), [7]);
});

test('"all sent" folds into the strip at the next search; other blocks stay', () => {
  const blocks = [{ key: 'sent:1', kind: 'sent' }, { key: 'unconfirmed', kind: 'unconfirmed' }, { key: 'notSent:1:x', kind: 'notSent' }];
  assert.deepEqual(sentToFold(blocks), ['sent:1']);
  assert.deepEqual(sentToFold([]), []);
});

test('the Reason picker is highlighted when a reprint is queued, reasons exist and none is set', () => {
  assert.equal(reasonHighlight({ reprints: 1, reasons: 3, reason: '' }), true);
  assert.equal(reasonHighlight({ reprints: 0, reasons: 3, reason: '' }), false);
  assert.equal(reasonHighlight({ reprints: 1, reasons: 0, reason: '' }), false);
  assert.equal(reasonHighlight({ reprints: 1, reasons: 3, reason: 'Damaged' }), false);
});

test('the Print button names the shortcut of the device: Ctrl+Enter, or Cmd+Enter on a Mac or an iPad', () => {
  assert.equal(shortcutLabel('Win32'), 'Ctrl+Enter');
  assert.equal(shortcutLabel('Linux x86_64'), 'Ctrl+Enter');
  assert.equal(shortcutLabel('MacIntel'), '⌘ Enter');
  assert.equal(shortcutLabel('iPad'), '⌘ Enter');
  assert.equal(shortcutLabel(''), 'Ctrl+Enter');
});

test('with no connection to the print server Print is off and says why; progress and questions are left alone', () => {
  const v = view([item(1), item(2)]);
  const off = footer(v, { offline: true });
  assert.deepEqual([off.kind, off.title, off.sub], ['offline', 'Print 2 labels', 'No connection to the print server']);
  assert.deepEqual(barButton(off, v), { title: 'Print 2', sub: 'No connection', disabled: true, action: 'none' });
  const held = view([item(1)], { 1: cover(1) });
  assert.equal(footer(held, { offline: true }).kind, 'offline');
  assert.equal(footer(view([]), { offline: true }).kind, 'button');
  const sending = footer(v, { phase: 'sending', sending: v, progress: { total: 2, done: 0 }, offline: true });
  assert.equal(sending.kind, 'progress');
  assert.equal(footer(v, { offline: false }).kind, 'button');
});

test('the kiosk idle reset (or anyone) can close the batch sheet and Recent', () => {
  const target = new EventTarget();
  let seen = 0;
  target.addEventListener(BATCH_HIDE_EVENT, () => { seen++; });
  hideBatch(target);
  assert.equal(seen, 1);
});
