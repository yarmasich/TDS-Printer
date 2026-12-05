/**
 * The Find pane's decisions (data/findPane.ts): what a result row leads with
 * and shows, which one action it offers, what the results header says, what
 * the keys do, what the read-back line's right half looks like, the
 * last-batch strip and the start panel, and where the site prints. The .vue
 * files only draw these answers.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  labelSides, rowLead, rowAction, resultsHeader, hintParts, hintWarn, searchFailure, nothingFound,
  batchLine, grammar, groupByDiscipline, disciplinePrints, sitePanel, siteDestination,
  printerChoices, typeAnywhere, rowKey, fieldKey, sentBefore, unconfirmedAt, looksOffline, scopeSentence,
  pageOf, ROWS_STEP,
} from '../src/data/findPane.ts';
import { planFor } from '../src/data/printPlan.ts';

const hit = (n, extra = {}) => ({
  label_id: n, discipline_id: 1, discipline_name: '16K-EW-LS', project_name: 'Nscale', data_hall_name: '8k&16k', sheet_name: 'S', row_idx: n,
  left_text: `EH1B-R08 | U.12 | swp49s1\nCNR-N1-R03 | U.14 | swp3s1\nSU1 | 16K-EW-LS | CBL# | 7.${n} | 341ft`,
  right_text: `CNR-N1-R03 | U.14 | swp3s1\nEH1B-R08 | U.12 | swp49s1\nSU1 | 16K-EW-LS | CBL# | 7.${n} | 341ft`,
  matched_left: true, matched_right: true, trunk_no: '7', leg_no: String(n), ...extra,
});
const count = (queued = 0, printing = 0, uncertain = 0) => ({ queued, printing, uncertain, queuedIds: [], uncertainIds: [] });
const station = { id: 4, username: 'plano1', display_name: 'Plano1', enabled: true, default_printer_id: null,
  allowed_printers: [{ id: 1, name: 'Printer Test 150' }, { id: 2, name: 'WS1' }, { id: 3, name: 'WS2' }] };
const discipline = (extra = {}) => ({ id: 1, data_hall_id: 1, data_hall_name: '8k&16k', name: '16K-EW-LS', template_id: 10, template_name: 'R150X150V1T',
  printer_id: 1, printer_ids: [1], printer_name: 'Printer Test 150', color: '', label_count: 12, bundle_mode: false, ...extra });

// ── a row's label text ─────────────────────────────────────────────────

test('the same lines in another order on both ends: one side, no captions, the cable number marked', () => {
  const view = labelSides(hit(4));
  assert.equal(view.same, true);
  assert.equal(view.sides.length, 1);
  assert.equal(view.sides[0].caption, '');
  assert.equal(view.sides[0].lines.length, 3);
  assert.deepEqual(view.sides[0].lines[2].filter(p => p.mark).map(p => p.text), ['7.4']);
  assert.equal(view.sides[0].lines[0].map(p => p.text).join(''), 'EH1B-R08 | U.12 | swp49s1');
});

test('ends that differ are both shown, under Left end and Right end, every line and never cut', () => {
  const view = labelSides(hit(1, { right_text: 'OTHER | U.1\nSU1 | CBL# | 7.1' }));
  assert.equal(view.same, false);
  assert.deepEqual(view.sides.map(s => s.caption), ['Left end', 'Right end']);
  assert.deepEqual(view.sides.map(s => s.lines.length), [3, 2]);
});

test('the matched side leads when only the right end matched; a one-ended label has no caption', () => {
  const right = labelSides(hit(2, { matched_left: false }));
  assert.equal(right.sides[0].lines[0].map(p => p.text).join(''), 'CNR-N1-R03 | U.14 | swp3s1');
  const single = labelSides(hit(3, { right_text: '' }));
  assert.equal(single.sides.length, 1);
  assert.equal(single.sides[0].caption, '');
  assert.equal(labelSides(hit(3, { left_text: '', right_text: '' })).sides.length, 0);
});

test('a row leads with the cable number and its caption, or with its first line when there is no number to trust', () => {
  assert.deepEqual(rowLead(hit(12)), { cable: '7.12', caption: 'Trunk 7 · Leg 12', title: '7.12' });
  const none = rowLead(hit(1, { trunk_no: null, leg_no: null, left_text: 'Patch A | U.3', right_text: 'Patch B | U.9' }));
  assert.deepEqual(none, { cable: '', caption: '', title: 'Patch A | U.3' });
});

// ── the one action of a row ────────────────────────────────────────────

const can = { ok: true, kind: 'ok', reason: '' };
test('not in the batch: Add, with the trunk caret only when the hit offers a trunk', () => {
  assert.deepEqual(rowAction({ adding: false, printable: can, locked: false, trunk: true }), { kind: 'add', label: 'Add', copies: 0, canStepDown: false, canStepUp: false, busy: false, trunk: true, reason: '' });
  assert.equal(rowAction({ adding: false, printable: can, locked: false, trunk: false }).trunk, false);
});

test('a request running: Adding… and nothing else; in the batch: the stepper, whose minus needs a queued copy', () => {
  assert.equal(rowAction({ adding: true, printable: can, locked: false }).kind, 'adding');
  assert.equal(rowAction({ adding: true, printable: can, locked: false }).label, 'Adding…');
  const step = rowAction({ count: count(2), adding: false, printable: can, locked: false });
  assert.deepEqual([step.kind, step.copies, step.canStepDown, step.canStepUp], ['stepper', 2, true, true]);
  const sending = rowAction({ count: count(0, 1), adding: false, printable: can, locked: true });
  assert.deepEqual([sending.kind, sending.copies, sending.canStepDown, sending.canStepUp], ['stepper', 1, false, false]);
  // A "+" in flight keeps the stepper (no jump) but takes no more taps.
  const busy = rowAction({ count: count(1), adding: true, printable: can, locked: false });
  assert.deepEqual([busy.kind, busy.busy, busy.canStepDown, busy.canStepUp], ['stepper', true, false, false]);
});

test('a label that may have printed reads Resolve, whatever else is true', () => {
  for (const extra of [{ count: count(0, 0, 1) }, { count: count(2, 0, 1), adding: true }, { count: count(0, 0, 1), sentBefore: true }]) {
    assert.equal(rowAction({ adding: false, printable: can, locked: false, ...extra }).kind, 'resolve');
  }
});

test("sent before reads Add again; a discipline that cannot print here reads Can't print with the reason", () => {
  assert.equal(rowAction({ adding: false, printable: can, locked: false, sentBefore: true }).label, 'Add again');
  const no = rowAction({ adding: false, printable: { ok: false, kind: 'noTemplate', reason: 'No label template for this discipline. Ask an administrator.' }, locked: false, sentBefore: true });
  assert.deepEqual([no.kind, no.label, no.reason], ['cantPrint', "Can't print", 'No label template for this discipline. Ask an administrator.']);
  // Already in the batch: the stepper still shows what is there.
  assert.equal(rowAction({ count: count(1), adding: false, printable: { ok: false, kind: 'noPrinter', reason: 'x' }, locked: false }).kind, 'stepper');
});

// ── printing a discipline on this station ──────────────────────────────

test('a discipline prints when it has a template and a printer this station may use, or a choice of them', () => {
  assert.deepEqual(disciplinePrints(station, discipline()), { ok: true, kind: 'ok', reason: '' });
  assert.equal(disciplinePrints(station, discipline({ printer_ids: [2, 3] })).ok, true); // a choice
  assert.deepEqual(disciplinePrints(station, discipline({ template_id: null, template_name: null })),
    { ok: false, kind: 'noTemplate', reason: 'No label template for this discipline. Ask an administrator.' });
  assert.deepEqual(disciplinePrints(station, discipline({ printer_ids: [9], printer_id: 9 })),
    { ok: false, kind: 'noPrinter', reason: 'None of the printers for R150X150V1T is allowed on Plano1. Ask an administrator.' });
  assert.equal(disciplinePrints(null, discipline()).ok, true); // no station sign-in: the template's printer
  assert.equal(disciplinePrints(station, undefined).ok, true); // unknown here: the batch will say
});

test('the Find pane panel for a site that cannot print', () => {
  assert.equal(sitePanel(station, discipline()), null);
  assert.deepEqual(sitePanel(station, discipline({ template_id: null })), {
    kind: 'noTemplate', title: 'Labels for this discipline cannot print yet', text: '16K-EW-LS has no label template. Ask an administrator.',
  });
  assert.deepEqual(sitePanel(station, discipline({ printer_ids: [9], printer_id: 9 })), {
    kind: 'noPrinter', title: 'No printer for this station', text: 'None of the printers for R150X150V1T is allowed on Plano1. Ask an administrator.',
  });
});

// ── the results header ─────────────────────────────────────────────────

const response = (n, extra = {}) => ({ query: '7.1-12', expanded: [], hits: Array.from({ length: n }, (_, i) => hit(i + 1)), total: n, truncated: false, offset: 0, ...extra });

test('the header counts what was found and says exactly what the bulk button adds', () => {
  const head = resultsHeader({ response: response(12), pending: 9, pendingTrunks: 0, inBatch: 3, toCheck: 0, sentToday: 1 });
  assert.equal(head.found, '12 found');
  assert.deepEqual(head.chips, [{ tone: 'accent', text: '3 in batch' }, { tone: 'ok', text: '1 sent today' }]);
  assert.deepEqual(head.bulk, { label: 'Add the 9 left', disabled: false, count: 9 });
  assert.equal(head.trunks, null);
  assert.equal(head.same, true);
  assert.deepEqual(resultsHeader({ response: response(12), pending: 12, pendingTrunks: 12, inBatch: 0, toCheck: 0, sentToday: 0 }).bulk.label, 'Add all 12');
  assert.deepEqual(resultsHeader({ response: response(12), pending: 0, pendingTrunks: 0, inBatch: 12, toCheck: 0, sentToday: 0 }).bulk, { label: 'All in batch', disabled: true, count: 0 });
  assert.deepEqual(resultsHeader({ response: response(12), pending: 12, pendingTrunks: 4, inBatch: 0, toCheck: 1, sentToday: 0 }).trunks, { label: 'Add with trunks', count: 4 });
  assert.deepEqual(resultsHeader({ response: response(3), pending: 1, pendingTrunks: 0, inBatch: 1, toCheck: 1, sentToday: 1 }).chips.map(c => c.text), ['1 in batch', '1 to check', '1 sent today']);
});

test('one hit has no bulk button; a different line on any hit drops the both-ends note', () => {
  assert.equal(resultsHeader({ response: response(1), pending: 1, pendingTrunks: 0, inBatch: 0, toCheck: 0, sentToday: 0 }).bulk, null);
  const mixed = response(3);
  mixed.hits[1] = hit(2, { right_text: 'OTHER' });
  assert.equal(resultsHeader({ response: mixed, pending: 3, pendingTrunks: 0, inBatch: 0, toCheck: 0, sentToday: 0 }).same, false);
});

test('a truncated answer says which part is shown and offers the next page; the bulk add names what is shown', () => {
  const big = response(500, { total: 592, truncated: true });
  const head = resultsHeader({ response: big, pending: 500, pendingTrunks: 0, inBatch: 0, toCheck: 0, sentToday: 0 });
  assert.equal(head.found, '592 found');
  assert.deepEqual(head.page, { text: 'Showing 500 of 592', next: 'Show next 92', nextOffset: 500 });
  assert.equal(head.bulk.label, 'Add all 500 shown');
  const second = resultsHeader({ response: response(92, { total: 592, offset: 500 }), pending: 92, pendingTrunks: 0, inBatch: 0, toCheck: 0, sentToday: 0 });
  assert.deepEqual(second.page, { text: 'Showing 501 to 592 of 592', next: '', nextOffset: null, first: 'Show the first 500' });
  assert.deepEqual(pageOf(response(10)), null);
});

test('rows are drawn fifty at a time', () => assert.equal(ROWS_STEP, 50));

// ── the read-back line, right half ─────────────────────────────────────

test('the key names in the hint become key caps; the platform decides Ctrl or Cmd', () => {
  assert.deepEqual(hintParts('Enter adds the 9 left · Ctrl+Enter prints the batch', false), [
    [{ kbd: 'Enter' }, { text: 'adds the 9 left' }], [{ kbd: 'Ctrl+Enter' }, { text: 'prints the batch' }],
  ]);
  assert.deepEqual(hintParts('All in the batch · Ctrl+Enter prints the batch', true), [[{ text: 'All in the batch' }], [{ kbd: '⌘ Enter' }, { text: 'prints the batch' }]]);
  assert.deepEqual(hintParts('Enter finds', false), [[{ kbd: 'Enter' }, { text: 'finds' }]]);
  assert.deepEqual(hintParts('', false), []);
});

test('the hints that explain why Enter will not add are the warning ones, as printPlan words them', () => {
  const base = { query: '7.12', textUnchanged: true, scope: 'discipline', response: { query: '7.12', expanded: ['7.12'], hits: [hit(12)], total: 1, truncated: false, offset: 0 },
    view: { countByLabel: {}, queued: 0, uncertain: [] }, drawnAt: 0, now: 10_000, released: true };
  const unconfirmed = planFor({ ...base, view: { countByLabel: { 12: count(0, 0, 1) }, queued: 0, uncertain: [{ labelId: 12, cable: '7.12' }] } });
  const locked = planFor({ ...base, locked: true });
  const cant = planFor({ ...base, canPrint: false });
  for (const plan of [unconfirmed, locked, cant]) {
    assert.equal(plan.warn, true);
    assert.equal(hintWarn(plan.sentence), true, plan.sentence);
  }
  for (const plan of [planFor(base), planFor({ ...base, searching: true }), planFor({ ...base, textUnchanged: false })]) {
    assert.equal(!!plan.warn, false);
    assert.equal(hintWarn(plan.sentence), false, plan.sentence);
  }
});

test('the scope line before anything is typed', () => {
  assert.equal(scopeSentence({ scope: 'discipline', name: '16K-EW-LS' }), 'Searching 16K-EW-LS');
  assert.equal(scopeSentence({ scope: 'project', name: 'Nscale' }), 'Searching all of Nscale');
  assert.equal(scopeSentence({ scope: 'all', name: '' }), 'Searching everything this station can see');
  assert.equal(scopeSentence(null), 'Choose a site to search');
});

// ── failed and empty searches ──────────────────────────────────────────

test('a search the server refuses as too broad is a refusal to narrow, not a retry', () => {
  assert.deepEqual(searchFailure('This search is too broad: it took over 10 s. Choose a discipline or a shorter range.'),
    { tone: 'warn', text: 'This search is too broad: it took over 10 s. Choose a discipline or a shorter range.', retry: false });
  assert.deepEqual(searchFailure('Too many queries (max 5000)').retry, false);
  assert.deepEqual(searchFailure('Failed to fetch'), { tone: 'danger', text: 'Search failed: Failed to fetch', retry: true });
});

test('nothing found offers the whole trunk, the whole project and Clear', () => {
  const none = { query: '7.99', expanded: ['7.99'], hits: [], total: 0, truncated: false, offset: 0 };
  assert.deepEqual(nothingFound(none, { scope: 'discipline', name: '16K-EW-LS', projectName: 'Nscale', locked: false }), {
    text: 'No label 7.99 in 16K-EW-LS', group: { label: 'Show whole trunk 7.*', query: '7.*' }, wider: { label: 'Search all of Nscale' },
  });
  assert.equal(nothingFound(none, { scope: 'discipline', name: '16K-EW-LS', projectName: 'Nscale', locked: true }).wider, null);
  const text = { query: 'swp99', expanded: ['swp99'], hits: [], total: 0, truncated: false, offset: 0 };
  assert.deepEqual(nothingFound(text, { scope: 'project', name: 'Nscale', projectName: 'Nscale', locked: false }), {
    text: 'Nothing matches "swp99" in Nscale', group: null, wider: null,
  });
  const group = { query: '7.*', expanded: ['7.*'], hits: [], total: 0, truncated: false, offset: 0 };
  assert.equal(nothingFound(group, { scope: 'discipline', name: 'X', projectName: 'P', locked: false }).group, null);
});

// ── the last batch and the start panel ─────────────────────────────────

const at = new Date(2026, 11, 5, 10, 42).getTime();
const label = (cable, status = 'sent', printer = 'Printer Test 150', labelId = 1) => ({ labelId, cable, text: 'X', printer, status });
const batch = (labels, extra = {}) => {
  const printers = new Map();
  for (const l of labels) if (l.status === 'sent') printers.set(l.printer, (printers.get(l.printer) ?? 0) + 1);
  return { id: 'b', at, labels, sent: labels.filter(l => l.status === 'sent').length, notSent: labels.filter(l => l.status === 'notSent').length,
    uncertain: labels.filter(l => l.status === 'uncertain').length, printers: [...printers].map(([name, sent]) => ({ name, sent })), source: 'server', ...extra };
};

test('the last-batch strip: range, what was sent where, what needs a look, and its tone', () => {
  const all = batchLine(batch(Array.from({ length: 12 }, (_, i) => label(`6.${i + 1}`))));
  assert.deepEqual(all, { tone: 'ok', title: 'Last batch 10:42', detail: '6.1 to 6.12 · Sent 12 to Printer Test 150', canPrintAgain: true });
  const partly = batchLine(batch([...Array.from({ length: 11 }, (_, i) => label(`7.${i + 1}`)), label('7.12', 'uncertain')]));
  assert.deepEqual([partly.tone, partly.detail], ['warn', '7.1 to 7.12 · Sent 11 to Printer Test 150 · 1 unconfirmed']);
  const none = batchLine(batch([label('7.1', 'notSent'), label('7.2', 'notSent')]));
  assert.deepEqual([none.tone, none.detail, none.canPrintAgain], ['bad', '7.1 to 7.2 · Nothing sent · 2 not sent', false]);
  const two = batchLine(batch([label('5', 'sent', 'WS1'), label('5.1'), label('5.2')]));
  assert.equal(two.detail, '5 to 5.2 · Sent 3 to Printer Test 150 and WS1');
  const gone = batchLine(batch([{ ...label('7.12'), labelId: null }]));
  assert.equal(gone.canPrintAgain, false);
});

test('the grammar, as four tappable examples', () => {
  assert.deepEqual(grammar(true).map(g => `${g.text} ${g.note}`), ['7.12 one leg', '7.1-12 a range', '7.1,3,5 a list', '7.* whole trunk']);
  assert.deepEqual(grammar(false).map(g => g.note), ['one cable', 'a range', 'a list', 'whole group']);
});

test('sent before, and when a label was last left unconfirmed, from the recent batches', () => {
  const list = [batch([label('7.1', 'sent', 'P', 11)]), batch([label('7.2', 'uncertain', 'P', 12)], { at: at - 60_000 })];
  assert.equal(sentBefore(list, 11), true);
  assert.equal(sentBefore(list, 12), false);
  assert.equal(unconfirmedAt(list, 12), at - 60_000);
  assert.equal(unconfirmedAt(list, 11), null);
});

// ── wider searches ─────────────────────────────────────────────────────

test('a wider search is grouped by discipline in the order hits arrive', () => {
  const hits = [hit(1), hit(2, { discipline_id: 2, discipline_name: '16K-EW-HL' }), hit(3)];
  const groups = groupByDiscipline(hits);
  assert.deepEqual(groups.map(g => [g.title, g.hits.map(h => h.label_id)]), [['Nscale / 8k&16k / 16K-EW-LS', [1, 3]], ['Nscale / 8k&16k / 16K-EW-HL', [2]]]);
});

// ── where the site prints ──────────────────────────────────────────────

test('the destination chip: the one printer; a remembered choice that is still eligible; else Choose printer', () => {
  const pings = { 2: { printer_id: 2, ok: true, ms: 3, error: '' } };
  assert.deepEqual(siteDestination(station, discipline(), {}, pings), { kind: 'printer', printerId: 1, name: 'Printer Test 150', ping: undefined });
  const several = discipline({ printer_ids: [2, 3], printer_id: 2 });
  assert.deepEqual(siteDestination(station, several, {}, pings), { kind: 'choose' });
  assert.deepEqual(siteDestination(station, several, { 10: 2 }, pings), { kind: 'printer', printerId: 2, name: 'WS1', ping: pings[2] });
  assert.deepEqual(siteDestination(station, several, { 10: 1 }, pings), { kind: 'choose' }); // no longer eligible
  assert.deepEqual(siteDestination(station, discipline({ template_id: null }), {}, pings), { kind: 'noTemplate' });
  assert.equal(siteDestination(station, null, {}, pings), undefined);
});

test('the printer sheet asks for every template that needs a choice: the batch ones and the site one, once each', () => {
  const several = discipline({ printer_ids: [2, 3], printer_id: 2 });
  const needed = [{ templateId: 20, templateName: 'R200X150', printers: [{ id: 1, name: 'Printer Test 150' }, { id: 2, name: 'WS1' }] }];
  const list = printerChoices({ station, discipline: several, needed, remembered: { 10: 3, 20: 9 }, current: { 20: 1 } });
  assert.deepEqual(list, [
    { templateId: 20, templateName: 'R200X150', options: needed[0].printers, chosen: 1 },
    { templateId: 10, templateName: 'R150X150V1T', options: [{ id: 2, name: 'WS1' }, { id: 3, name: 'WS2' }], chosen: 3 },
  ]);
  assert.deepEqual(printerChoices({ station, discipline: several, needed: [{ templateId: 10, templateName: 'R150X150V1T', printers: [] }], remembered: {}, current: {} }).length, 1);
  assert.deepEqual(printerChoices({ station, discipline: discipline(), needed: [], remembered: {}, current: {} }), []);
  assert.deepEqual(printerChoices({ station: null, discipline: several, needed: [], remembered: {}, current: {} }), []);
});

// ── keys ───────────────────────────────────────────────────────────────

const el = (tagName, extra = {}) => ({ tagName, isContentEditable: false, closest: () => null, ...extra });
const key = (k, extra = {}) => ({ key: k, ctrlKey: false, metaKey: false, altKey: false, defaultPrevented: false, ...extra });

test('type-anywhere: a printable key with nothing editable focused goes to the search field', () => {
  assert.equal(typeAnywhere(key('7'), el('BODY')), true);
  assert.equal(typeAnywhere(key('a'), el('LI')), true);
  assert.equal(typeAnywhere(key('7'), el('INPUT')), false);
  assert.equal(typeAnywhere(key('7'), el('TEXTAREA')), false);
  assert.equal(typeAnywhere(key('7'), el('DIV', { isContentEditable: true })), false);
  assert.equal(typeAnywhere(key('7'), el('BUTTON', { closest: (s) => (s.includes('dialog') ? {} : null) })), false);
  assert.equal(typeAnywhere(key(' '), el('BODY')), false);
  assert.equal(typeAnywhere(key('Enter'), el('BODY')), false);
  assert.equal(typeAnywhere(key('k', { ctrlKey: true }), el('BODY')), false);
  assert.equal(typeAnywhere(key('7', { defaultPrevented: true }), el('BODY')), false);
  assert.equal(typeAnywhere(key('7'), null), true);
  // An open menu or list (the Add caret, a picker) keeps its own keys.
  assert.equal(typeAnywhere(key('a'), el('LI', { closest: (s) => (s.includes('[role="menu"]') ? {} : null) })), false);
  assert.equal(typeAnywhere(key('a'), el('LI', { closest: (s) => (s.includes('[role="listbox"]') ? {} : null) })), false);
});

test('keys on a result row', () => {
  assert.equal(rowKey(key('ArrowDown')), 'next');
  assert.equal(rowKey(key('ArrowUp')), 'prev');
  assert.equal(rowKey(key('Home')), 'first');
  assert.equal(rowKey(key('End')), 'last');
  assert.equal(rowKey(key('Enter')), 'add');
  assert.equal(rowKey(key(' ')), 'add');
  assert.equal(rowKey(key('Enter', { repeat: true })), null);
  assert.equal(rowKey(key('Enter', { ctrlKey: true })), null); // Ctrl+Enter prints, elsewhere
  assert.equal(rowKey(key('Enter', { metaKey: true })), null);
  assert.equal(rowKey(key('+')), 'copy');
  assert.equal(rowKey(key('+', { repeat: true })), null);
  assert.equal(rowKey(key('Delete')), 'remove');
  assert.equal(rowKey(key('-')), 'remove');
  assert.equal(rowKey(key('ArrowRight')), 'sticker');
  assert.equal(rowKey(key('Escape')), 'field');
  assert.equal(rowKey(key('7')), null);
});

test('keys in the search field: Enter finds or adds, Esc clears, Down goes to the rows, Up in an empty field recalls', () => {
  assert.equal(fieldKey(key('Enter'), ''), 'enter');
  assert.equal(fieldKey(key('Enter', { ctrlKey: true }), '7'), null);
  assert.equal(fieldKey(key('Enter', { metaKey: true }), '7'), null);
  assert.equal(fieldKey(key('Enter', { altKey: true }), '7'), null);
  assert.equal(fieldKey(key('Escape'), '7.1'), 'clear');
  assert.equal(fieldKey(key('Escape'), ''), null);
  assert.equal(fieldKey(key('ArrowDown'), '7.1'), 'rows');
  assert.equal(fieldKey(key('ArrowUp'), ''), 'recall');
  assert.equal(fieldKey(key('ArrowUp'), '7'), null);
});

// ── connection ─────────────────────────────────────────────────────────

test('a request that got no answer from the print server reads as a lost connection; a refusal does not', () => {
  for (const m of ['Failed to fetch', 'NetworkError when attempting to fetch resource.', 'Load failed', 'Request failed (502).', 'Request failed (504).']) assert.equal(looksOffline(m), true, m);
  for (const m of ['Printer not allowed on this station', 'Request failed (403).', '', undefined]) assert.equal(looksOffline(m), false, String(m));
});

test('one exact hit is read large: one hit on the first page of an answer that is complete', async () => {
  const { showsHero } = await import('../src/data/findPane.ts');
  assert.equal(showsHero(response(1)), true);
  assert.equal(showsHero(response(2)), false);
  assert.equal(showsHero(response(1, { total: 600, truncated: true })), false);
  assert.equal(showsHero(response(1, { total: 501, offset: 500 })), false);
  assert.equal(showsHero(null), false);
});

test('the left half of the read-back line: how the text is read, then what the server found', async () => {
  const { readbackLeft } = await import('../src/data/findPane.ts');
  const { readQuery } = await import('../src/data/queryReadback.ts');
  const site = { scope: 'discipline', name: '16K-EW-LS' };
  const at = (text, found = null, bundle = null) => readbackLeft({ reading: readQuery(text), text, found, site, bundle });
  assert.deepEqual(at(''), { main: '', rest: 'Searching 16K-EW-LS', tone: 'muted' });
  assert.deepEqual(at('7.1-12'), { main: 'Legs 7.1 to 7.12', rest: '12 cables in 16K-EW-LS', tone: 'plain' });
  assert.deepEqual(at('7.12'), { main: 'Leg 7.12', rest: '', tone: 'plain' });
  assert.deepEqual(at('7'), { main: 'Trunk 7', rest: '', tone: 'plain' });
  assert.deepEqual(at('swp'), { main: 'Text search', rest: '', tone: 'plain' });
  assert.deepEqual(at('s'), { main: '', rest: 'Type at least 2 characters', tone: 'muted' });
  assert.deepEqual(at('7-3'), { main: '', rest: '7-3 is not a range: it will be searched as text', tone: 'warn' });
  assert.deepEqual(at('1-6000'), { main: '', rest: '6,000 cables: the limit is 5,000. Narrow the range.', tone: 'warn' });
  assert.deepEqual(at('7.1-12', { sentence: '12 of 12 found in 16K-EW-LS', warn: false }), { main: 'Legs 7.1 to 7.12', rest: '12 of 12 found in 16K-EW-LS', tone: 'plain' });
  assert.deepEqual(at('7.1-12', { sentence: '10 of 12 found · missing 7.11, 7.12', warn: true }), { main: 'Legs 7.1 to 7.12', rest: '10 of 12 found · missing 7.11, 7.12', tone: 'warn' });
  assert.deepEqual(at('', { sentence: '36 labels in bundle #12', warn: false }, '12'), { main: 'Bundle #12', rest: '36 labels in bundle #12', tone: 'plain' });
  const wide = readbackLeft({ reading: readQuery('7.1-3'), text: '7.1-3', found: null, site: { scope: 'project', name: 'Nscale' }, bundle: null });
  assert.equal(wide.rest, '3 cables');
  assert.deepEqual(readbackLeft({ reading: readQuery(''), text: '', found: null, site: null, bundle: null }).rest, 'Choose a site to search');
});

test('the hero and the sticker sheet show both ends, each captioned, even when their lines are the same', () => {
  const view = labelSides(hit(12), { both: true });
  assert.equal(view.same, true);
  assert.deepEqual(view.sides.map(s => [s.caption, s.matched, s.lines.length]), [['Left end', true, 3], ['Right end', true, 3]]);
  assert.equal(view.sides[1].lines[0].map(p => p.text).join(''), 'CNR-N1-R03 | U.14 | swp3s1');
});

// ── what the Find pane shows, and where the keypad goes ─────────────────

test('the body of the Find pane: the site first, then a failure, the search, what it found, else the start panel', async () => {
  const { findBody } = await import('../src/data/findPane.ts');
  const one = { query: '7.12', expanded: ['7.12'], hits: [hit(12)], total: 1, truncated: false, offset: 0 };
  const many = { query: '7.1-2', expanded: ['7.1', '7.2'], hits: [hit(1), hit(2)], total: 2, truncated: false, offset: 0 };
  const none = { query: '7.99', expanded: ['7.99'], hits: [], total: 0, truncated: false, offset: 0 };
  const base = { site: 'ready', searching: false, error: '', response: null };
  assert.equal(findBody({ ...base, site: 'loading', response: many }), 'loading');
  assert.equal(findBody({ ...base, site: 'failed' }), 'catalogueFailed');
  // Print asks for a site first: nothing is searched without one.
  assert.equal(findBody({ ...base, site: 'none', response: many }), 'choose');
  assert.equal(findBody({ ...base, site: 'gone', response: many }), 'gone');
  assert.equal(findBody({ ...base, error: 'Failed to fetch', searching: true }), 'failed');
  assert.equal(findBody({ ...base, searching: true }), 'searching');
  assert.equal(findBody({ ...base, response: none }), 'nothing');
  assert.equal(findBody({ ...base, response: one }), 'hero');
  assert.equal(findBody({ ...base, response: { ...one, truncated: true, total: 2 } }), 'list');
  assert.equal(findBody({ ...base, response: many }), 'list');
  assert.equal(findBody(base), 'start');
});

test('the cable keypad: touch only, wherever there are no results; over the results only when raised; docked in one column', async () => {
  const { keypadPlace } = await import('../src/data/findPane.ts');
  const two = { touch: true, twoPanes: true, raised: false };
  assert.equal(keypadPlace({ ...two, touch: false, body: 'start' }), 'none');
  assert.equal(keypadPlace({ ...two, body: 'start' }), 'start');
  assert.equal(keypadPlace({ ...two, body: 'nothing' }), 'below');
  assert.equal(keypadPlace({ ...two, body: 'failed' }), 'below');
  assert.equal(keypadPlace({ ...two, body: 'list' }), 'none');
  assert.equal(keypadPlace({ ...two, body: 'hero', raised: true }), 'over');
  assert.equal(keypadPlace({ ...two, body: 'list', raised: true }), 'over');
  for (const body of ['loading', 'catalogueFailed', 'choose', 'gone']) {
    assert.equal(keypadPlace({ ...two, body, raised: true }), 'none', body);
    assert.equal(keypadPlace({ ...two, twoPanes: false, body, raised: true }), 'none', body);
  }
  const one = { ...two, twoPanes: false };
  assert.equal(keypadPlace({ ...one, body: 'start' }), 'dock');
  assert.equal(keypadPlace({ ...one, body: 'nothing' }), 'dock');
  assert.equal(keypadPlace({ ...one, body: 'list' }), 'none');
  assert.equal(keypadPlace({ ...one, body: 'list', raised: true }), 'dock');
  assert.equal(keypadPlace({ ...one, body: 'searching' }), 'none');
});

test('the last-batch strip stands under results on Print; the start panel lists the batches itself', async () => {
  const { stripShown } = await import('../src/data/findPane.ts');
  const base = { kiosk: false, phone: false, hasLast: true };
  for (const body of ['list', 'hero', 'nothing', 'failed', 'searching']) assert.equal(stripShown({ ...base, body }), true, body);
  for (const body of ['start', 'choose', 'gone', 'loading', 'catalogueFailed']) assert.equal(stripShown({ ...base, body }), false, body);
  assert.equal(stripShown({ ...base, body: 'list', hasLast: false }), false);
  assert.equal(stripShown({ ...base, body: 'list', kiosk: true }), false);
  assert.equal(stripShown({ ...base, body: 'list', phone: true }), false);
});

test('no connection: any request that got no answer; a refusal or an empty message is not one', async () => {
  const { offline } = await import('../src/data/findPane.ts');
  assert.equal(offline(['', null, undefined, 'Label not found']), false);
  assert.equal(offline(['', 'Failed to fetch']), true);
  assert.equal(offline(['Could not load projects: Failed to fetch']), true);
  assert.equal(offline(['Request failed (502)']), true);
  assert.equal(offline([]), false);
});

test('a row says why its last add failed, with the leg alone as the way out after a trunk refusal', async () => {
  const { rowNote } = await import('../src/data/findPane.ts');
  assert.equal(rowNote({ failure: '', trunk: 'none', hint: '' }), null);
  assert.deepEqual(rowNote({ failure: 'No trunk label 7 in 16K-EW-LS-Trunk.', trunk: 'with', hint: 'x' }), {
    tone: 'danger', text: 'Not added: No trunk label 7 in 16K-EW-LS-Trunk.', legOnly: true,
  });
  assert.deepEqual(rowNote({ failure: 'Label not found', trunk: 'none', hint: '' }), { tone: 'danger', text: 'Not added: Label not found', legOnly: false });
  assert.deepEqual(rowNote({ failure: 'x', trunk: 'only', hint: '' }).legOnly, true);
  assert.deepEqual(rowNote({ failure: '', trunk: 'none', hint: 'Already in the batch. Press + for another copy.' }), {
    tone: 'info', text: 'Already in the batch. Press + for another copy.', legOnly: false,
  });
});

test('the right half of the read-back line: the key hint on a desk, "Find to search" on touch, nothing without a site', async () => {
  const { readbackHint } = await import('../src/data/findPane.ts');
  const base = { desk: true, siteReady: true, hasText: true, stale: false, hint: 'Enter adds the 9 left · Ctrl+Enter prints the batch' };
  assert.equal(readbackHint(base), base.hint);
  assert.equal(readbackHint({ ...base, siteReady: false }), '');
  assert.equal(readbackHint({ ...base, desk: false }), '');
  assert.equal(readbackHint({ ...base, desk: false, stale: true }), 'Find to search');
  assert.equal(readbackHint({ ...base, desk: false, stale: true, hasText: false }), '');
  assert.equal(readbackHint({ ...base, desk: false, stale: true, siteReady: false }), '');
});

test('what a key does to a result (a row or the one-hit hero): Enter never copies or removes, + copies, - removes', async () => {
  const { keyAct, rowAction } = await import('../src/data/findPane.ts');
  const printable = { ok: true, kind: 'ok', reason: '' };
  const add = rowAction({ adding: false, printable, locked: false });
  const inBatch = rowAction({ count: count(1), adding: false, printable, locked: false });
  const locked = rowAction({ count: count(1), adding: false, printable, locked: true });
  const unsure = rowAction({ count: count(0, 0, 1), adding: false, printable, locked: false });
  const cant = rowAction({ adding: false, printable: { ok: false, kind: 'noTemplate', reason: 'No label template for this discipline. Ask an administrator.' }, locked: false });
  const adding = rowAction({ adding: true, printable, locked: false });
  assert.deepEqual(keyAct('add', add), { do: 'add' });
  assert.deepEqual(keyAct('add', inBatch), { do: 'hint', text: 'Already in the batch. Press + for another copy.' });
  assert.deepEqual(keyAct('add', unsure), { do: 'resolve' });
  assert.deepEqual(keyAct('add', cant), { do: 'hint', text: 'No label template for this discipline. Ask an administrator.' });
  assert.equal(keyAct('add', adding), null);
  assert.deepEqual(keyAct('copy', inBatch), { do: 'copy' });
  assert.deepEqual(keyAct('copy', add), { do: 'add' });
  assert.equal(keyAct('copy', locked), null);
  assert.equal(keyAct('copy', unsure), null);
  assert.deepEqual(keyAct('remove', inBatch), { do: 'stepDown' });
  assert.equal(keyAct('remove', locked), null);
  assert.equal(keyAct('remove', add), null);
  assert.equal(keyAct('remove', unsure), null);
  assert.deepEqual(keyAct('field', add), { do: 'field' });
  assert.deepEqual(keyAct('sticker', add), { do: 'sticker' });
  for (const to of ['next', 'prev', 'first', 'last']) assert.deepEqual(keyAct(to, inBatch), { do: 'move', to });
  // no key ever removes or copies through Enter or Space
  for (const action of [add, inBatch, locked, unsure, cant, adding]) {
    const act = keyAct('add', action);
    assert.ok(!act || !['copy', 'stepDown'].includes(act.do));
  }
});

// ── where Print was, for the sign-in page (tds-op-return) ──────────────────

test('the sign-in page names the Print site as the chip does: project and discipline, or the wider scope', async () => {
  const { returnSite } = await import('../src/data/findPane.ts');
  assert.equal(returnSite({ state: 'chosen', projectName: 'Nscale', hallName: '8k&16k', disciplineName: '16K-EW-LS' }), 'Nscale · 16K-EW-LS');
  assert.equal(returnSite({ state: 'wide', projectName: 'Nscale', hallName: '', disciplineName: '' }), 'All of Nscale');
  assert.equal(returnSite({ state: 'wide', projectName: '', hallName: '', disciplineName: '' }), 'Everything this station can see');
  for (const state of ['none', 'gone']) assert.equal(returnSite({ state, projectName: 'Nscale', hallName: '', disciplineName: 'X' }), '');
});
