/**
 * The batch grouped by destination printer (data/batchView.ts). Holds the
 * routing rule that used to live in StickyCart.vue:34-46 (templatesToChoose)
 * and stationPrinter(): one eligible printer, else the station default, else
 * the operator's choice, else ask.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { batchView, groupState } from '../src/data/batchView.ts';

const station = (extra = {}) => ({
  id: 1, username: 'plano1', display_name: 'Plano1', enabled: true, default_printer_id: null,
  allowed_printers: [{ id: 1, name: 'Printer Test 150' }, { id: 2, name: 'WS1' }], ...extra,
});
let nextId = 100;
const item = (labelId, extra = {}) => ({
  id: nextId++, label_id: labelId, status: 'queued', error: '',
  discipline_name: '16K-EW-LS', project_name: 'Nscale', data_hall_name: '8k&16k',
  left_text: `EH1B-R08 | U.12\nCBL#7.${labelId}`, right_text: `CNR-N1 | U.14\nCBL#7.${labelId}`,
  template_name: 'R150X150V1T', template_id: 10, printer_ids: [1], added_at: '2026-12-05T10:00:00', ...extra,
});
const ready = id => ({ printer_id: id, ok: true, ms: 4, error: '', device_status: { state: 'ready' } });

test('one eligible printer is the destination; the station default settles several', () => {
  const view = batchView([item(1), item(2, { template_id: 11, template_name: 'R200x150', printer_ids: [1, 2] })],
    station({ default_printer_id: 2 }), [], {}, {});
  assert.deepEqual(view.groups.map(g => g.printer?.name), ['Printer Test 150', 'WS1']);
  assert.deepEqual(view.choicesNeeded, []);
});

test('several eligible printers and no default ask for a choice, which must be eligible', () => {
  const rows = [item(1, { template_id: 12, template_name: 'R200x150', printer_ids: [1, 2, 9] })];
  const asked = batchView(rows, station(), [], {}, {});
  assert.equal(asked.groups.length, 1);
  assert.equal(asked.groups[0].printer, null);
  assert.deepEqual(asked.groups[0].needsChoice, {
    templateId: 12, templateName: 'R200x150', printers: [{ id: 1, name: 'Printer Test 150' }, { id: 2, name: 'WS1' }],
  });
  assert.deepEqual(asked.choicesNeeded.map(c => c.templateId), [12]);
  assert.equal(batchView(rows, station(), [], {}, { 12: 9 }).groups[0].needsChoice?.templateId, 12, 'printer 9 is not on this station');
  const chosen = batchView(rows, station(), [], {}, { 12: 2 });
  assert.equal(chosen.groups[0].printer?.name, 'WS1');
  assert.equal(chosen.groups[0].needsChoice, null);
  assert.deepEqual(chosen.choicesNeeded, []);
});

test('a template with no printer for this station, or no template, cannot print', () => {
  const view = batchView([item(1, { printer_ids: [7] }), item(2, { template_id: null, template_name: null, printer_ids: [] })],
    station(), [], {}, {});
  assert.deepEqual(view.groups.map(g => g.problem), ['notAllowed', 'noTemplate']);
  assert.equal(view.blocked, 2);
  assert.equal(view.sendable, 0);
});

test('without a station the template printer is the destination', () => {
  const view = batchView([item(1, { printer_ids: [5, 6] })], null, [{ id: 5, name: 'Main' }], {}, {}, { templatePrinter: { 10: 5 } });
  assert.equal(view.groups[0].printer?.name, 'Main');
  const only = batchView([item(1, { printer_ids: [6] })], null, [{ id: 6, name: 'Only' }], {}, {});
  assert.equal(only.groups[0].printer?.name, 'Only');
});

test('copies of one label are one row with x2, newest queued id last', () => {
  const a = item(1, { id: 5 }), b = item(1, { id: 9 }), c = item(2, { id: 7 });
  const view = batchView([b, c, a], station(), [], {}, {});
  const rows = view.groups[0].rows;
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0].ids, [9, 5]);
  assert.equal(rows[0].copies, 2);
  assert.equal(rows[0].cable, '7.1');
  assert.equal(rows[0].text, 'EH1B-R08 | U.12');
  assert.deepEqual(view.countByLabel[1], { queued: 2, printing: 0, uncertain: 0, queuedIds: [5, 9], uncertainIds: [] });
  assert.equal(view.groups[0].count, 3);
  assert.equal(view.queued, 3);
});

test('labels that may have printed leave the groups and are listed for an answer', () => {
  const u = item(3, { status: 'uncertain', error: 'Outcome unknown' });
  const p = item(4, { status: 'printing' });
  const view = batchView([item(1), u, p], station(), [], {}, {});
  assert.deepEqual(view.uncertain.map(r => [r.id, r.cable, r.labelId, r.error]), [[u.id, '7.3', 3, 'Outcome unknown']]);
  assert.deepEqual(view.groups[0].rows.map(r => r.status), ['queued', 'printing']);
  assert.equal(view.printing, 1);
  assert.equal(view.countByLabel[3].uncertain, 1);
  assert.deepEqual(view.countByLabel[3].uncertainIds, [u.id]);
});

test('the group carries the printer state as a word, and a fault its remedy', () => {
  const cases = [
    [{ printer_id: 1, ok: true, ms: 3, error: '', device_status: { state: 'cover_open' } }, 'Cover open', 'danger', true, 'Close the printhead, then check again.', 'Printer Test 150: cover open'],
    [{ printer_id: 1, ok: true, ms: 3, error: '', device_status: { state: 'no_media' } }, 'No labels', 'danger', true, 'Load labels, then check again.', 'Printer Test 150 has no labels loaded'],
    [{ printer_id: 1, ok: true, ms: 3, error: '', device_status: { state: 'error' } }, 'Printer error', 'danger', true, 'Check ribbon, jam or service, then check again.', 'Printer Test 150 reports a fault'],
    [{ printer_id: 1, ok: false, ms: null, error: 'timed out' }, 'Offline', 'danger', true, 'Check its power and network, then check again.', 'Printer Test 150 is not answering'],
    [{ printer_id: 1, ok: false, ms: null, error: 'Printer is busy' }, 'Busy', 'warn', false, '', ''],
    [undefined, 'Not checked', 'muted', false, '', ''],
    [null, 'Checking', 'checking', false, '', ''],
    [ready(1), 'Ready', 'ok', false, '', ''],
    [{ printer_id: 1, ok: true, ms: 3, error: '', device_status: { state: 'ready', warnings: ['ribbon_low'] } }, 'Ready · ribbon low', 'warn', false, '', ''],
  ];
  for (const [ping, word, tone, held, remedy, title] of cases) {
    const group = batchView([item(1)], station(), [], { 1: ping }, {}).groups[0];
    assert.equal(group.stateWord, word, word);
    assert.equal(group.tone, tone, word);
    assert.equal(group.held, held, word);
    assert.equal(group.remedy, remedy, word);
    assert.equal(group.faultTitle, title, word);
  }
  assert.equal(groupState({ id: 1, name: 'P' }, ready(1)).ready, true);
  assert.equal(groupState({ id: 1, name: 'P' }, undefined).ready, false);
});

test('a faulted destination holds its labels; the others stay sendable', () => {
  const rows = [item(1), item(2), item(3, { template_id: 11, printer_ids: [2] })];
  const view = batchView(rows, station(), [], { 1: ready(1), 2: { printer_id: 2, ok: false, ms: null, error: 'timed out' } }, {});
  assert.equal(view.sendable, 2);
  assert.equal(view.held, 1);
  assert.equal(view.everyHeld, false);
  assert.deepEqual(view.destinations.map(d => [d.printer.name, d.count, d.held]), [['Printer Test 150', 2, false], ['WS1', 1, true]]);
  const all = batchView(rows, station(), [], { 1: { printer_id: 1, ok: false, ms: null, error: 'x' }, 2: { printer_id: 2, ok: false, ms: null, error: 'x' } }, {});
  assert.equal(all.everyHeld, true);
});

test('runs of more than six consecutive cables fold into one line', () => {
  const run = Array.from({ length: 8 }, (_, i) => item(i + 1));
  const view = batchView([...run, item(20)], station(), [], {}, {});
  assert.deepEqual(view.groups[0].folded, [{ first: '7.1', last: '7.8', count: 8, from: 0, to: 7 }]);
  const six = batchView(run.slice(0, 6), station(), [], {}, {});
  assert.deepEqual(six.groups[0].folded, []);
  const gap = batchView([...run.slice(0, 4), ...run.slice(5)], station(), [], {}, {});
  assert.deepEqual(gap.groups[0].folded, []);
});

test('rows from another site are counted and named; the linked trunk discipline is the same site', () => {
  const site = { project: 'Nscale', places: [{ hall: '8k&16k', discipline: '16K-EW-LS' }, { hall: '8k&16k', discipline: '16K-EW-LS-Trunk' }] };
  const rows = [item(1), item(2, { discipline_name: '16K-EW-LS-Trunk' }), item(3, { discipline_name: '16K-EW-HL' }), item(4, { discipline_name: '16K-EW-HL' }), item(5, { project_name: 'XAI', discipline_name: 'AS-T1' })];
  const view = batchView(rows, station(), [], {}, {}, { site });
  assert.equal(view.otherSite.count, 3);
  assert.deepEqual(view.otherSite.names, ['16K-EW-HL', 'XAI · AS-T1']);
  assert.deepEqual(view.groups[0].rows.map(r => r.otherSite), [false, false, true, true, true]);
  assert.equal(batchView(rows, station(), [], {}, {}, { site: { project: 'Nscale' } }).otherSite.count, 1);
  assert.equal(batchView(rows, station(), [], {}, {}, { site: null }).otherSite.count, 0);
});

test('an empty batch is empty', () => {
  const view = batchView([], station(), [], {}, {});
  assert.deepEqual([view.groups, view.uncertain, view.queued, view.sendable, view.everyHeld], [[], [], 0, 0, false]);
});
