/**
 * The Printers list as data (src/data/printerList.ts): one row per printer
 * with its model line, state, what prints on it, who may send to it and what
 * needs attention; the filter chips and the search over them.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calibrationLines, checkSummary, filterOptions, printerNoMatches, filterRows, printerAddress, printerModelLine,
  printerRows, snmpLine,
} from '../src/data/printerList.ts';
import { noMatches } from '../src/data/adminNoMatches.ts';

const printer = (id, name, over = {}) => ({
  id, name, ip: `172.16.10.${id}`, port: 9100, notes: '', protocol: 'jscript', dpi: 300, model: 'DP4300H',
  material_calibrations: {}, snmp_enabled: true, snmp_port: 161, qr_media_id: 'DK-2246', qr_label_length_mm: 60, ...over,
});
const brother = (id, name, over = {}) => printer(id, name, { protocol: 'brother_ql', model: 'QL-1110NWBc', ...over });
const usage = (printer_id, over = {}) => ({ printer_id, printer_name: 'P', templates: [], disciplines: [], stations: [], integrations: [], ...over });
const tpl = (id, name, main = true) => ({ id, name, main });
const disc = (id, name, project = 'Nscale Barstow', hall = 'Building 2') => ({ id, name, project, hall, template: 'T' });
const station = (id, name, over = {}) => ({ id, name, default: false, enabled: true, ...over });
const floorhub = (purpose = 'cable_labels') => ({ integration: 'FloorHub', project: 'Barstow', purpose, default: true });
const online = (id, state, extra = {}) => ({ printer_id: id, ok: true, ms: 4, error: '', device_status: state ? { state, ...extra } : null });
const offline = id => ({ printer_id: id, ok: false, ms: null, error: 'timed out', device_status: null });

// ── the model line ──────────────────────────────────────────────────────────

test('the list names the model, not the wire protocol', () => {
  assert.equal(printerModelLine(printer(1, 'A', { model: 'DP4600H', dpi: 600 })), 'Panduit DP4600H · 600 dpi');
  assert.equal(printerModelLine(printer(1, 'A', { model: 'TDP43ME', protocol: 'ezpl' })), 'Panduit TDP43ME · 300 dpi');
  assert.equal(printerModelLine(brother(1, 'Q', { qr_media_id: 'DK-2205' })), 'Brother QL-1110NWBc · DK-2205');
  assert.equal(printerModelLine(brother(1, 'Q', { qr_media_id: undefined })), 'Brother QL-1110NWBc · DK-2246');
});

test('a manually configured printer says so, with its protocol in words', () => {
  assert.equal(printerModelLine(printer(1, 'A', { model: 'custom', protocol: 'jscript', dpi: 203 })), 'Manual configuration · JScript · 203 dpi');
  assert.equal(printerModelLine(printer(1, 'A', { model: 'custom', protocol: 'ezpl', dpi: 300 })), 'Manual configuration · EZPL · 300 dpi');
  // Legacy EZPL framing has no resolution setting.
  assert.equal(printerModelLine(printer(1, 'A', { model: 'custom', protocol: 'epl2' })), 'Manual configuration · Legacy EZPL');
  // A model a newer server knows and this build does not.
  assert.equal(printerModelLine(printer(1, 'A', { model: 'DP9000X', dpi: 600 })), 'DP9000X · JScript · 600 dpi');
});

test('the address shows the port apart, so the usual 9100 can be read past', () => {
  assert.deepEqual(printerAddress(printer(31, 'A')), { ip: '172.16.10.31', port: ':9100' });
});

// ── rows ────────────────────────────────────────────────────────────────────

test('rows come grouped cable, QR, other, and by name inside a group', () => {
  const rows = printerRows(
    [brother(1, 'Plano QR'), printer(2, 'printer 10'), printer(3, 'Printer 2'), printer(4, 'Odd', { model: 'custom', protocol: 'zpl' }), printer(5, 'Alpha')],
    {}, null, { stationsExist: false },
  );
  assert.deepEqual(rows.map(r => [r.printer.name, r.group]), [
    ['Alpha', 'cable'], ['Printer 2', 'cable'], ['printer 10', 'cable'], ['Plano QR', 'qr'], ['Odd', 'other'],
  ]);
});

test('a cable row lists its templates by name up to two, then counts them', () => {
  const p = printer(7, 'DP4300H Plano QC');
  const one = printerRows([p], {}, { 7: usage(7, {
    templates: [tpl(1, 'R150X150_Plano')], disciplines: Array.from({ length: 11 }, (_, i) => disc(i, `D${i}`)),
    stations: [station(1, 'Plano1')], integrations: [floorhub(), floorhub()],
  }) }, { stationsExist: true })[0];
  assert.deepEqual(one.prints, {
    kind: 'templates', named: true, templates: [tpl(1, 'R150X150_Plano')], detail: '11 disciplines · Nscale Barstow',
  });
  assert.deepEqual(one.usedBy, { known: true, named: true, stations: [station(1, 'Plano1')], integrations: ['FloorHub'] });

  const many = printerRows([p], {}, { 7: usage(7, {
    templates: [tpl(1, 'A'), tpl(2, 'B', false), tpl(3, 'C', false)],
    disciplines: [disc(1, 'x', 'SpaceX'), disc(2, 'y', 'XAI'), disc(3, 'z', 'Nscale')],
    stations: [station(1, 'TDS2'), station(2, 'Desk1'), station(3, 'Desk2')],
  }) }, { stationsExist: true })[0];
  assert.equal(many.prints.named, false);
  assert.equal(many.prints.templates.length, 3);
  assert.equal(many.prints.detail, '3 disciplines · 3 projects');
  assert.equal(many.usedBy.named, false);
  assert.equal(many.usedBy.stations.length, 3);

  const idle = printerRows([p], {}, { 7: usage(7, { templates: [tpl(1, 'A')] }) }, { stationsExist: false })[0];
  assert.equal(idle.prints.detail, 'No disciplines yet');
});

test('a cable printer without a template says what that costs', () => {
  const row = printerRows([printer(7, 'DP4600H Plano')], {}, { 7: usage(7) }, { stationsExist: false })[0];
  assert.deepEqual(row.prints, { kind: 'none', title: 'No template yet', detail: 'Print and Kiosk can’t use it' });
});

test('a QR printer prints QR labels on its default roll, whatever the usage says', () => {
  const row = printerRows([brother(4, 'Plano QR Pallets', { qr_media_id: 'DK-2205', qr_label_length_mm: 45 })], {}, null, { stationsExist: true })[0];
  assert.deepEqual(row.prints, { kind: 'qr', title: 'QR labels', detail: '62 mm × 45 mm' });
  assert.equal(printerRows([brother(4, 'Q')], {}, null, { stationsExist: true })[0].prints.detail, '103 mm × 60 mm');
});

test('until the usage has loaded a cable row claims nothing about templates or stations', () => {
  const row = printerRows([printer(7, 'A')], {}, null, { stationsExist: true })[0];
  assert.deepEqual(row.prints, { kind: 'unknown' });
  assert.deepEqual(row.usedBy, { known: false, named: true, stations: [], integrations: [] });
  assert.deepEqual(row.attention, []);
  // Loaded, but this printer is missing from it (added a moment ago elsewhere).
  assert.deepEqual(printerRows([printer(7, 'A')], {}, {}, { stationsExist: true })[0].prints, { kind: 'unknown' });
});

// ── what needs attention ────────────────────────────────────────────────────

test('offline and faulted printers need attention, in red', () => {
  const rows = printerRows([printer(1, 'A'), printer(2, 'B')], { 1: offline(1), 2: online(2, 'cover_open') },
    { 1: usage(1, { templates: [tpl(1, 'T')] }), 2: usage(2, { templates: [tpl(1, 'T')] }) }, { stationsExist: false });
  assert.deepEqual(rows[0].attention, [{ key: 'offline', tone: 'danger', text: 'Offline' }]);
  assert.deepEqual(rows[1].attention, [{ key: 'fault', tone: 'danger', text: 'Cover open' }]);
  assert.deepEqual(rows.map(r => r.led), ['bad', 'bad']);
});

test('low supplies turn a working printer amber; a setup gap is said, not lit', () => {
  const ready = online(1, 'ready');
  const low = printerRows([printer(1, 'A')], { 1: online(1, 'ready', { warnings: ['media_low', 'ribbon_low'] }) },
    { 1: usage(1, { templates: [tpl(1, 'T')] }) }, { stationsExist: false })[0];
  assert.deepEqual(low.attention, [{ key: 'supplies', tone: 'warn', text: 'Labels low · ribbon low' }]);
  assert.equal(low.led, 'warn');

  const bare = printerRows([printer(1, 'A')], { 1: ready }, { 1: usage(1) }, { stationsExist: true })[0];
  assert.deepEqual(bare.attention.map(a => [a.key, a.tone, a.text]), [
    ['no_template', 'warn', 'No template'], ['no_station', 'warn', 'Not on any station'],
  ]);
  assert.equal(bare.led, 'ok', 'the LED is the state, as on every admin page; the gap is in attention and the Prints cell');
  assert.equal(bare.state.label, 'Ready', 'the state itself is not changed by a setup gap');

  // Before any station exists nobody is locked out, so nothing is missing.
  assert.deepEqual(printerRows([printer(1, 'A')], { 1: ready }, { 1: usage(1, { templates: [tpl(1, 'T')] }) }, { stationsExist: false })[0].attention, []);
  // An offline printer stays red, whatever else is missing.
  assert.equal(printerRows([printer(1, 'A')], { 1: offline(1) }, { 1: usage(1) }, { stationsExist: true })[0].led, 'bad');
});

test('a QR printer needs no template or station, but a wrong roll is flagged', () => {
  const q = brother(4, 'Q', { qr_media_id: 'DK-2205' });
  assert.deepEqual(printerRows([q], { 4: online(4, 'ready') }, { 4: usage(4) }, { stationsExist: true })[0].attention, []);
  const wrong = printerRows([q], { 4: online(4, 'ready', { media_width_mm: 104, media_type: 'continuous' }) }, { 4: usage(4) }, { stationsExist: true })[0];
  assert.deepEqual(wrong.attention, [{ key: 'media_mismatch', tone: 'warn', text: 'Loaded roll differs from the default' }]);
  const right = printerRows([q], { 4: online(4, 'ready', { media_width_mm: 62, media_type: 'continuous' }) }, { 4: usage(4) }, { stationsExist: true })[0];
  assert.deepEqual(right.attention, []);
});

// ── filter chips and search ─────────────────────────────────────────────────

const sample = () => printerRows(
  [printer(1, 'DP4300H Plano QC', { notes: 'QC bench' }), printer(2, 'Kiosk XAI', { ip: '172.16.41.254', model: 'DP4600H', dpi: 600 }), brother(3, 'Plano QR Pallets')],
  { 1: online(1, 'ready'), 2: offline(2), 3: online(3, 'ready') },
  {
    1: usage(1, { templates: [tpl(1, 'R150X150_Plano')], stations: [station(1, 'Plano1')], integrations: [floorhub()] }),
    2: usage(2, { templates: [tpl(2, 'R200x225')], stations: [station(2, 'Desk2')] }),
    3: usage(3, { integrations: [floorhub('qr_labels')] }),
  },
  { stationsExist: true },
);

test('the chips count what they would show; Other appears only when there is one', () => {
  assert.deepEqual(filterOptions(sample()), [
    { value: 'all', label: 'All', count: 3 },
    { value: 'cable', label: 'Cable', count: 2 },
    { value: 'qr', label: 'QR', count: 1 },
    { value: 'attention', label: 'Needs attention', count: 1 },
  ]);
  const withOther = printerRows([printer(1, 'A'), printer(2, 'Odd', { model: 'custom', protocol: 'zpl' })], {}, null, { stationsExist: false });
  assert.deepEqual(filterOptions(withOther).map(o => [o.value, o.count]), [['all', 2], ['cable', 1], ['qr', 0], ['other', 1], ['attention', 0]]);
});

test('a chip filters by kind or by attention', () => {
  const rows = sample();
  assert.deepEqual(filterRows(rows, 'cable', '').map(r => r.printer.id), [1, 2]);
  assert.deepEqual(filterRows(rows, 'qr', '').map(r => r.printer.id), [3]);
  assert.deepEqual(filterRows(rows, 'attention', '').map(r => r.printer.id), [2]);
  assert.deepEqual(filterRows(rows, 'all', '  ').map(r => r.printer.id), [1, 2, 3]);
});

test('search reads name, address, notes, model, templates, stations and integrations; every word must match', () => {
  const rows = sample();
  const ids = query => filterRows(rows, 'all', query).map(r => r.printer.id);
  assert.deepEqual(ids('plano'), [1, 3]);
  assert.deepEqual(ids('PLANO qc'), [1]);
  assert.deepEqual(ids('172.16.41'), [2]);
  assert.deepEqual(ids('.254:9100'), [2]);
  assert.deepEqual(ids('bench'), [1]);
  assert.deepEqual(ids('dp4600h'), [2]);
  assert.deepEqual(ids('r200x225'), [2]);
  assert.deepEqual(ids('desk2'), [2]);
  assert.deepEqual(ids('floorhub'), [1, 3]);
  assert.deepEqual(ids('brother'), [3]);
  assert.deepEqual(ids('nothing here'), []);
  assert.deepEqual(filterRows(rows, 'qr', 'plano').map(r => r.printer.id), [3], 'the chip and the search combine');
});

test('a list the search or chip empties says so as every admin list does, naming only what was applied', () => {
  const say = (filter, query) => noMatches(printerNoMatches(filter, query));
  assert.deepEqual(say('all', 'zebra'), { icon: 'pi pi-search', title: 'No matches', text: 'No printer matches “zebra”.', action: 'Show all printers' });
  assert.equal(say('qr', 'zebra').text, 'No printer in “QR” matches “zebra”.');
  assert.equal(say('attention', ' zebra ').text, 'No printer in “Needs attention” matches “zebra”.');
  assert.equal(say('cable', '').text, 'No printer is in “Cable”.');
  assert.equal(say('other', '').text, 'No printer is in “Other”.');
  assert.deepEqual(say('attention', ''), {
    icon: 'pi pi-check', title: 'Nothing needs attention', text: 'Every printer answers and is set up.', action: 'Show all printers',
  });
  // The chip and the sentence use one label.
  const labels = Object.fromEntries(filterOptions([]).map(option => [option.value, option.label]));
  assert.equal(printerNoMatches('attention', '').filter, labels.attention);
});

// ── after a check ───────────────────────────────────────────────────────────

test('a finished check is summed up in one sentence for a screen reader', () => {
  const rows = printerRows(
    [printer(1, 'A'), printer(2, 'B'), printer(3, 'C'), printer(4, 'D')],
    { 1: online(1, 'ready'), 2: offline(2), 3: online(3, 'cover_open'), 4: online(4, 'busy') }, null, { stationsExist: false },
  );
  assert.equal(checkSummary(rows), '4 printers checked: 2 online, 1 offline, 1 with a fault.');
  assert.equal(checkSummary(rows.slice(0, 1)), '1 printer checked: 1 online, 0 offline.');
  assert.equal(checkSummary(printerRows([printer(1, 'A')], {}, null, { stationsExist: false })), '1 printer checked: 0 online, 0 offline, 1 not answered.');
  assert.equal(checkSummary([]), 'No printers to check.');
});

// ── a printer's details ─────────────────────────────────────────────────────

test('the SNMP line says how the device state is read, or why it is not', () => {
  assert.equal(snmpLine(printer(1, 'A', { model: 'DP4600H', snmp_version: '2c', snmp_source: 'inherited' })),
    'Device state is read over SNMP v2c on port 161 with the server default community.');
  assert.equal(snmpLine(brother(1, 'Q', { snmp_version: '1', snmp_port: 1161, snmp_source: 'custom' })),
    'Device state is read over SNMP v1 on port 1161 with this printer’s own community.');
  assert.equal(snmpLine(printer(1, 'A', { snmp_enabled: false })), 'SNMP status is switched off, so only the connection is checked.');
  assert.equal(snmpLine(printer(1, 'A', { model: 'TDP43ME', protocol: 'ezpl' })), 'This model reports no device state; only the connection is checked.');
  assert.equal(snmpLine(printer(1, 'A', { model: 'custom' })), 'This model reports no device state; only the connection is checked.');
});

test('saved calibrations are listed by material with signed millimetres', () => {
  assert.deepEqual(calibrationLines(printer(1, 'A', { material_calibrations: {
    S200X400VATY: { x_mm: 0, y_mm: -0.3 }, R150X150: { x_mm: 0.5, y_mm: 1 },
  } })), [
    { sku: 'R150X150', text: 'X +0.5 mm, Y +1 mm' },
    { sku: 'S200X400VATY', text: 'X 0 mm, Y −0.3 mm' },
  ]);
  assert.deepEqual(calibrationLines(printer(1, 'A')), []);
  assert.deepEqual(calibrationLines(printer(1, 'A', { material_calibrations: undefined })), []);
});

// ── #printers?filter=… ──────────────────────────────────────────────────────

test('a filter named in the address is applied only when it is one of the chips', async () => {
  const {filterFromParam} = await import('../src/data/printerList.ts');
  assert.equal(filterFromParam('attention'), 'attention');
  assert.equal(filterFromParam('cable'), 'cable');
  assert.equal(filterFromParam('qr'), 'qr');
  assert.equal(filterFromParam('all'), 'all');
  assert.equal(filterFromParam('other'), 'other');
  for (const junk of ['', 'offline', 'Attention', undefined, null, 7, true]) assert.equal(filterFromParam(junk), null);
});
