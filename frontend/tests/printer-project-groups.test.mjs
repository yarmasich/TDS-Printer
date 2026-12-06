/**
 * Printers grouped by project (src/data/printerProjectGroups.ts): which
 * section each row goes into, the "also in" note, which copy of a printer
 * shows its details, the remembered choice and the address that says it.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { filterRows, printerRows } from '../src/data/printerList.ts';
import {
  GROUPING_OPTIONS, GROUPING_STORAGE_KEY, alsoInText, groupingAddress, groupingFromParam, openDetails, printerLayout,
  rememberGrouping, revealWaits, storedGrouping, toggleDetails,
} from '../src/data/printerProjectGroups.ts';

const printer = (id, name, over = {}) => ({
  id, name, ip: `172.16.10.${id}`, port: 9100, notes: '', protocol: 'jscript', dpi: 300, model: 'DP4300H',
  material_calibrations: {}, snmp_enabled: true, snmp_port: 161, qr_media_id: 'DK-2246', qr_label_length_mm: 60, ...over,
});
const brother = (id, name) => printer(id, name, { protocol: 'brother_ql', model: 'QL-1110NWBc' });
const usage = (printer_id, over = {}) => ({ printer_id, printer_name: 'P', templates: [], disciplines: [], stations: [], integrations: [], ...over });
const tpl = (id, name) => ({ id, name, main: true });
const disc = (id, project) => ({ id, name: `D${id}`, project, hall: 'Building 1', template: 'T' });
const qrIntegration = { integration: 'FloorHub', project: 'Nscale', purpose: 'qr_labels', default: true };

/** Seven printers in the shapes the copy of the office data has, plus one nobody prints on. */
function office() {
  const printers = [
    printer(7, 'Printer Test 150'), printer(6, 'Printer XAI Labeling 1'), printer(2, 'WS1'), printer(1, 'XAI'),
    printer(8, 'Spare'), printer(9, 'Bench', { model: 'DP4600H' }), brother(3, 'Plano QR'), brother(4, 'Plano QR Pallets'),
  ];
  const used = {
    7: usage(7, { templates: [tpl(1, 'R150x150')], disciplines: [disc(1, 'XAI'), disc(2, 'Nscale'), disc(3, 'XAI')] }),
    6: usage(6, { templates: [tpl(2, 'R200x150')], disciplines: [disc(4, 'XAI')] }),
    2: usage(2, { templates: [tpl(3, 'S200X400VATY')], disciplines: [disc(5, 'Nscale')] }),
    1: usage(1, { templates: [tpl(2, 'R200x150')], disciplines: [disc(6, 'XAI')] }),
    // A template, but no discipline uses it: nothing prints on it yet.
    8: usage(8, { templates: [tpl(4, 'Spare template')] }),
    9: usage(9),
    3: usage(3, { integrations: [qrIntegration] }),
    4: usage(4, { integrations: [qrIntegration] }),
  };
  return printerRows(printers, {}, used, { stationsExist: true });
}
const shape = layout => layout.sections.map(section => [
  section.title, section.count, section.entries.map(entry => entry.row.printer.name + (entry.alsoIn.length ? ` +${entry.alsoIn.join('+')}` : '')),
]);

// ── the choice ──────────────────────────────────────────────────────────────

test('the switch offers None and Project, in that order', () => {
  assert.deepEqual(GROUPING_OPTIONS, [{ value: 'none', label: 'None' }, { value: 'project', label: 'Project' }]);
});

test('a link may ask for either grouping; anything else is not a grouping', () => {
  assert.equal(groupingFromParam('project'), 'project');
  assert.equal(groupingFromParam('none'), 'none');
  for (const value of ['Project', 'projects', '', undefined, null, 1]) assert.equal(groupingFromParam(value), null, String(value));
});

// ── the sections ────────────────────────────────────────────────────────────

test('None is the list as it is: one section, every row in its order, no notes', () => {
  const rows = office();
  const layout = printerLayout(rows, 'none', 'ready');
  assert.equal(layout.grouped, false);
  assert.equal(layout.note, '');
  assert.equal(layout.sections.length, 1);
  assert.deepEqual(layout.sections[0].entries.map(entry => entry.row), rows);
  assert.ok(layout.sections[0].entries.every(entry => entry.alsoIn.length === 0));
});

test('by project: projects by name, then QR labels, then the cable printers nothing prints on yet', () => {
  const layout = printerLayout(office(), 'project', 'ready');
  assert.equal(layout.grouped, true);
  assert.equal(layout.note, '');
  assert.deepEqual(shape(layout), [
    ['Nscale', 2, ['Printer Test 150 +XAI', 'WS1']],
    ['XAI', 3, ['Printer Test 150 +Nscale', 'Printer XAI Labeling 1', 'XAI']],
    ['QR labels', 2, ['Plano QR', 'Plano QR Pallets']],
    ['Not used yet', 2, ['Bench', 'Spare']],
  ]);
  assert.deepEqual(layout.sections.map(section => section.kind), ['project', 'project', 'qr', 'unused']);
});

test('project names sort as people read them, and a section key never collides with a fixed one', () => {
  const rows = printerRows(
    [printer(1, 'A'), printer(2, 'B'), printer(3, 'C'), printer(4, 'D')],
    {},
    {
      1: usage(1, { templates: [tpl(1, 'T')], disciplines: [disc(1, 'project 10')] }),
      2: usage(2, { templates: [tpl(1, 'T')], disciplines: [disc(2, 'Project 9')] }),
      3: usage(3, { templates: [tpl(1, 'T')], disciplines: [disc(3, 'qr')] }),
      4: usage(4, { templates: [tpl(1, 'T')], disciplines: [disc(4, 'apex')] }),
    },
    { stationsExist: false },
  );
  const layout = printerLayout(rows, 'project', 'ready');
  assert.deepEqual(layout.sections.map(section => section.title), ['apex', 'Project 9', 'project 10', 'qr']);
  const keys = layout.sections.map(section => section.key);
  assert.equal(new Set(keys).size, keys.length);
  assert.ok(!keys.includes('qr'), 'a project called "qr" is not the QR labels section');
});

test('a printer in three or more projects counts the others instead of naming them', () => {
  assert.equal(alsoInText(['XAI']), 'also in XAI');
  assert.equal(alsoInText(['Nscale', 'XAI']), 'also in Nscale, XAI');
  assert.equal(alsoInText(['Nscale', 'SpaceX', 'XAI']), 'also in 3 other projects');
  assert.equal(alsoInText([]), '');
});

test('the header counts are what the filters leave, and a section the filters empty is not shown', () => {
  const rows = office();
  const cable = printerLayout(filterRows(rows, 'cable', ''), 'project', 'ready');
  assert.deepEqual(cable.sections.map(section => [section.title, section.count]), [['Nscale', 2], ['XAI', 3], ['Not used yet', 2]]);

  const searched = printerLayout(filterRows(rows, 'all', 'test 150'), 'project', 'ready');
  assert.deepEqual(shape(searched), [['Nscale', 1, ['Printer Test 150 +XAI']], ['XAI', 1, ['Printer Test 150 +Nscale']]]);

  const qr = printerLayout(filterRows(rows, 'qr', ''), 'project', 'ready');
  assert.deepEqual(shape(qr), [['QR labels', 2, ['Plano QR', 'Plano QR Pallets']]]);

  assert.deepEqual(printerLayout([], 'project', 'ready').sections, []);
});

test('each header has a spoken count', () => {
  const layout = printerLayout(office(), 'project', 'ready');
  assert.deepEqual(layout.sections.map(section => section.countLabel), ['2 printers', '3 printers', '2 printers', '2 printers']);
  const one = printerLayout(filterRows(office(), 'all', 'WS1'), 'project', 'ready');
  assert.equal(one.sections[0].countLabel, '1 printer');
});

test('while the projects are being read, or could not be, the list stays flat and says why', () => {
  const rows = printerRows([printer(7, 'Printer Test 150'), brother(3, 'Plano QR')], {}, null, { stationsExist: false });
  for (const [state, note] of [
    ['loading', 'Reading the projects… the list is grouped once they are in.'],
    ['failed', 'The projects could not be read, so the list is not grouped.'],
  ]) {
    const layout = printerLayout(rows, 'project', state);
    assert.equal(layout.grouped, false, state);
    assert.equal(layout.note, note);
    assert.deepEqual(layout.sections[0].entries.map(entry => entry.row), rows);
  }
  // Asked for no grouping: nothing to explain.
  assert.equal(printerLayout(rows, 'none', 'loading').note, '');
});

test('a cable printer the last read did not cover is kept apart, never guessed into a project', () => {
  // Added since the usage was read: its projects are not known yet.
  const rows = printerRows(
    [printer(7, 'Printer Test 150'), printer(10, 'Newcomer'), brother(3, 'Plano QR')],
    {},
    { 7: usage(7, { templates: [tpl(1, 'T')], disciplines: [disc(1, 'XAI')] }) },
    { stationsExist: false },
  );
  assert.deepEqual(shape(printerLayout(rows, 'project', 'ready')), [
    ['XAI', 1, ['Printer Test 150']],
    ['QR labels', 1, ['Plano QR']],
    ['Not read yet', 1, ['Newcomer']],
  ]);
});

test('a printer of another kind goes by its disciplines, like a cable printer', () => {
  const rows = printerRows(
    [printer(11, 'Odd', { model: 'custom', protocol: 'zpl' }), printer(12, 'Odd idle', { model: 'custom', protocol: 'zpl' })],
    {},
    { 11: usage(11, { templates: [tpl(1, 'T')], disciplines: [disc(1, 'XAI')] }), 12: usage(12) },
    { stationsExist: false },
  );
  assert.deepEqual(shape(printerLayout(rows, 'project', 'ready')), [['XAI', 1, ['Odd']], ['Not used yet', 1, ['Odd idle']]]);
});

test('a project without a name still gets a header, and is named in the note of its other copies', () => {
  const rows = printerRows(
    [printer(1, 'A')], {}, { 1: usage(1, { templates: [tpl(1, 'T')], disciplines: [disc(1, ''), disc(2, 'XAI')] }) }, { stationsExist: false },
  );
  assert.deepEqual(shape(printerLayout(rows, 'project', 'ready')), [
    ['Unnamed project', 1, ['A +XAI']],
    ['XAI', 1, ['A +Unnamed project']],
  ]);
});

// ── details: one copy of a printer shows them ───────────────────────────────

test('open details show in the section they were opened in, else under the first copy of the printer', () => {
  const layout = printerLayout(office(), 'project', 'ready');
  const [nscale, xai] = layout.sections.map(section => section.key);
  const open = (expanded, openedIn = new Map()) =>
    Object.fromEntries([...openDetails(layout.sections, new Set(expanded), openedIn)].map(([key, ids]) => [key, [...ids]]));

  // Printer Test 150 (7) is in Nscale and XAI.
  assert.deepEqual(open([7]), { [nscale]: [7], [xai]: [], qr: [], unused: [] });
  assert.deepEqual(open([7], new Map([[7, xai]])), { [nscale]: [], [xai]: [7], qr: [], unused: [] });
  // Opened in the flat list, or in a section the filters have since hidden: the first copy.
  assert.deepEqual(open([7], new Map([[7, 'all']])), { [nscale]: [7], [xai]: [], qr: [], unused: [] });
  // A printer the list does not show is open nowhere.
  assert.deepEqual(open([99, 3]), { [nscale]: [], [xai]: [], qr: [3], unused: [] });
});

test('the flat list shows every open printer', () => {
  const layout = printerLayout(office(), 'none', 'ready');
  const open = openDetails(layout.sections, new Set([7, 3]), new Map([[7, 'project:XAI']]));
  assert.deepEqual([...open.get('all')].sort(), [3, 7]);
});

test('toggling opens the details where the name was pressed, moves them from another copy, and closes them there', () => {
  const layout = printerLayout(office(), 'project', 'ready');
  const [nscale, xai] = layout.sections.map(section => section.key);
  let state = { expanded: new Set(), openedIn: new Map() };

  state = toggleDetails(state, layout.sections, 7, xai);
  assert.deepEqual([...openDetails(layout.sections, state.expanded, state.openedIn).get(xai)], [7]);
  assert.deepEqual([...openDetails(layout.sections, state.expanded, state.openedIn).get(nscale)], []);

  // Pressed on the other copy: the details move there rather than open twice.
  state = toggleDetails(state, layout.sections, 7, nscale);
  assert.deepEqual([...openDetails(layout.sections, state.expanded, state.openedIn).get(nscale)], [7]);
  assert.deepEqual([...openDetails(layout.sections, state.expanded, state.openedIn).get(xai)], []);

  // Pressed again where they are: closed.
  state = toggleDetails(state, layout.sections, 7, nscale);
  assert.deepEqual([...state.expanded], []);
  assert.equal(state.openedIn.has(7), false);
});

test('toggling never changes the state it was given', () => {
  const layout = printerLayout(office(), 'none', 'ready');
  const before = { expanded: new Set([2]), openedIn: new Map([[2, 'all']]) };
  const after = toggleDetails(before, layout.sections, 2, 'all');
  assert.deepEqual([...before.expanded], [2]);
  assert.deepEqual([...after.expanded], []);
});

test('a printer a link points at is shown once the list has its final sections', () => {
  // Grouped, the rows are drawn again in sections when the projects arrive: a row
  // highlighted before that is replaced, and the highlight is lost. So it waits.
  assert.equal(revealWaits('project', 'loading'), true);
  assert.equal(revealWaits('project', 'ready'), false);
  // Failed: the list stays flat, so there is nothing to wait for.
  assert.equal(revealWaits('project', 'failed'), false);
  // Not grouped: the rows stay where they are whatever the usage does.
  assert.equal(revealWaits('none', 'loading'), false);
  assert.equal(revealWaits('none', 'ready'), false);
});

// ── remembered per browser ──────────────────────────────────────────────────

test('the choice is remembered under its own key, and a broken or missing storage is not an error', () => {
  assert.equal(GROUPING_STORAGE_KEY, 'tds-admin-printers-group');
  const saved = new Map();
  const storage = { getItem: key => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value) };
  assert.equal(storedGrouping(() => storage), 'none', 'nothing remembered yet');
  rememberGrouping(() => storage, 'project');
  assert.equal(saved.get(GROUPING_STORAGE_KEY), 'project');
  assert.equal(storedGrouping(() => storage), 'project');
  saved.set(GROUPING_STORAGE_KEY, 'teams');
  assert.equal(storedGrouping(() => storage), 'none', 'a value this build does not know');

  const blocked = () => { throw new DOMException('denied', 'SecurityError'); };
  assert.equal(storedGrouping(blocked), 'none');
  assert.doesNotThrow(() => rememberGrouping(blocked, 'project'));
  const full = { getItem: () => { throw new Error('nope'); }, setItem: () => { throw new Error('quota'); } };
  assert.equal(storedGrouping(() => full), 'none');
  assert.doesNotThrow(() => rememberGrouping(() => full, 'project'));
  assert.equal(storedGrouping(() => undefined), 'none');
});

// ── the address says it ─────────────────────────────────────────────────────

test('grouped, the Printers address carries group=project, keeping what else it says', () => {
  assert.deepEqual(groupingAddress({ section: 'printers' }, 'project'), { section: 'printers', params: { group: 'project' } });
  assert.deepEqual(
    groupingAddress({ section: 'printers', id: 7, params: { filter: 'attention' } }, 'project'),
    { section: 'printers', id: 7, params: { filter: 'attention', group: 'project' } },
  );
});

test('not grouped, the parameter goes; an address that already says it is left alone', () => {
  assert.deepEqual(groupingAddress({ section: 'printers', params: { group: 'project' } }, 'none'), { section: 'printers' });
  assert.deepEqual(
    groupingAddress({ section: 'printers', params: { group: 'project', filter: 'qr' } }, 'none'),
    { section: 'printers', params: { filter: 'qr' } },
  );
  assert.equal(groupingAddress({ section: 'printers', params: { group: 'project' } }, 'project'), null);
  assert.equal(groupingAddress({ section: 'printers' }, 'none'), null);
  assert.equal(groupingAddress({ section: 'printers', params: { group: 'none' } }, 'none'), null, 'a link that asked for none says so');
  // A value nobody understands is replaced by what the page shows.
  assert.deepEqual(groupingAddress({ section: 'printers', params: { group: 'teams' } }, 'none'), { section: 'printers' });
});

test('only the Printers address is touched, and never a create link', () => {
  assert.equal(groupingAddress({ section: 'templates' }, 'project'), null);
  assert.equal(groupingAddress({ section: 'printers', action: 'create' }, 'project'), null);
});
