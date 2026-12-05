/**
 * The Overview's logic: turning the server's overview and the client's ping
 * results into attention rows, the rail badge, the printer wall and compact
 * numbers (src/data/adminOverview.ts), and the store the shell and the
 * Overview page share (src/stores/adminOverview.ts).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {createPinia, setActivePinia} from 'pinia';
import {
  attentionBadge, attentionRows, attentionSummary, compactNumber, idsByName, printLine, printerHealth, printerWall,
} from '../src/data/adminOverview.ts';
import {usageSummary} from '../src/data/printerUsage.ts';
import {formatAdminHash} from '../src/data/adminNav.ts';
import {DEVICE_READING_MAX_AGE_MS} from '../src/data/printerStatus.ts';
import {useAdminOverview} from '../src/stores/adminOverview.ts';
import {usePrinters} from '../src/stores/printers.ts';

// ── fixtures: the shapes the API really returns ─────────────────────────────

const PRINTERS = [
  {id: 1, name: 'XAI', ip: '172.16.41.254', port: 9100, notes: '', protocol: 'jscript', dpi: 600, model: 'DP4600H'},
  {id: 2, name: 'WS1', ip: '172.16.10.29', port: 9100, notes: '', protocol: 'jscript', dpi: 300, model: 'DP4300H'},
  {id: 3, name: 'Plano QR', ip: '172.16.10.12', port: 9100, notes: 'WH Plano', protocol: 'brother_ql', dpi: 300, model: 'QL-1110NWBc'},
  {id: 5, name: 'Printer XAI Labeling 2', ip: '172.16.42.12', port: 9100, notes: '', protocol: 'jscript', dpi: 600, model: 'DP4600H'},
  {id: 7, name: 'Printer Test 150', ip: '172.16.10.71', port: 9100, notes: '', protocol: 'jscript', dpi: 600, model: 'DP4600H'},
];

const online = (id, state, warnings) => ({
  printer_id: id, ok: true, ms: 11, error: '',
  device_status: state ? {state, ...(warnings ? {warnings} : {})} : null,
});
const offline = (id, error = 'timed out') => ({printer_id: id, ok: false, ms: null, error, device_status: null});

const USAGE = [
  {printer_id: 1, printer_name: 'XAI', templates: [{id: 2, name: 'R200x150', main: true}],
    disciplines: [
      {id: 3, name: 'AS-T1', hall: 'DH26', project: 'XAI', template: 'R200x150'},
      {id: 4, name: 'GPU-MS', hall: 'DH26', project: 'XAI', template: 'R200x150'},
    ], stations: [], integrations: []},
  {printer_id: 2, printer_name: 'WS1', templates: [{id: 3, name: 'S200X400VATY', main: true}],
    disciplines: [{id: 6, name: '16K-EW-LS-Trunk', hall: '8k&16k', project: 'Nscale', template: 'S200X400VATY'}],
    stations: [{id: 1, name: 'Test', default: false, enabled: true}], integrations: []},
  {printer_id: 3, printer_name: 'Plano QR', templates: [], disciplines: [], stations: [],
    integrations: [
      {integration: 'FloorHub', project: 'Nscale', purpose: 'qr_labels', default: false},
      {integration: 'FloorHub', project: 'XAI', purpose: 'qr_labels', default: true},
    ]},
  {printer_id: 5, printer_name: 'Printer XAI Labeling 2', templates: [], disciplines: [], stations: [], integrations: []},
  {printer_id: 7, printer_name: 'Printer Test 150', templates: [{id: 1, name: 'R150x150', main: true}],
    disciplines: [], stations: [], integrations: []},
];

const WINDOW = {attempts: 0, sent: 0, errors: 0, uncertain: 0, denied: 0};

function overview(extra = {}) {
  return {
    generated_at: '2026-12-05T04:44:13.487694Z',
    projects: {total: 2, halls: 2, disciplines: 6, require_rfid: 0},
    labels: {total: 57001},
    templates: {total: 3, unused: 0},
    printers: {total: 7, cable: 5, qr: 2},
    stations: {total: 1, enabled: 1, limited: 0, login_required: true},
    integrations: {total: 1, policies: 4, scoped_keys: 1, scoped_keys_enabled: 1, legacy_keys: 1, legacy_keys_enabled: 1},
    prints: {last_24h: {...WINDOW}, last_7d: {...WINDOW}, by_day: [], last_at: '2026-11-18T17:18:47.305861Z', recent: [], recent_failures: []},
    imports: {total: 5, recent: []},
    attention: [],
    ...extra,
  };
}

const entry = (kind, severity, section, items, count = items.length) => ({kind, severity, section, count, items});
const item = (id, name, context = '', count = null) => ({id, name, context, count});
const hashes = rows => rows.map(row => formatAdminHash(row.target));

// ── attentionRows: printers from the ping results ───────────────────────────

test('an offline printer and a faulted printer are attention rows that open the printer', () => {
  const rows = attentionRows(overview(), PRINTERS, {
    1: offline(1), 2: online(2, 'cover_open'), 3: online(3), 5: online(5, 'ready'), 7: online(7, 'no_media'),
  });
  // By name, like the wall, whatever order the printers arrived in.
  assert.deepEqual(rows.map(r => [r.key, r.tone, r.title, r.actionLabel]), [
    ['printer:7', 'danger', 'Printer Test 150: no labels', 'Open printer'],
    ['printer:2', 'danger', 'WS1: cover open', 'Open printer'],
    ['printer:1', 'danger', 'XAI is offline', 'Open printer'],
  ]);
  assert.deepEqual(hashes(rows), ['#printers/7', '#printers/2', '#printers/1']);
  assert.equal(rows[2].detail, 'It did not answer on the network', 'said in plain words');
  assert.equal(rows[1].detail, 'Close the printhead, then print.', 'a fault says what to do, as the print pages do');
  assert.ok(rows.every(r => r.icon.startsWith('pi pi-')));
});

test('an offline printer never shows the raw socket error', () => {
  for (const error of ['[Errno 61] Connection refused', 'timed out', '[Errno 113] No route to host', '']) {
    const [row] = attentionRows(overview(), PRINTERS, {1: offline(1, error)});
    assert.equal(row.title, 'XAI is offline');
    assert.equal(row.detail, 'It did not answer on the network');
  }
});

test('more than three offline printers are one row that opens Printers on those needing attention', () => {
  const rows = attentionRows(overview(), PRINTERS, {
    1: offline(1, '[Errno 61] Connection refused'), 2: offline(2), 3: offline(3), 5: offline(5), 7: online(7, 'cover_open'),
  });
  assert.deepEqual(rows.map(r => [r.key, r.tone, r.title, r.actionLabel]), [
    ['printers:offline', 'danger', '4 printers are offline', 'Open printers'],
    // A fault is a different problem with a different fix: it keeps its own row.
    ['printer:7', 'danger', 'Printer Test 150: cover open', 'Open printer'],
  ]);
  assert.equal(rows[0].detail, 'Plano QR, Printer XAI Labeling 2, WS1 and XAI', 'named, in the order of the wall');
  assert.ok(!/Errno|refused|timed out/.test(rows[0].detail));
  assert.deepEqual(hashes(rows), ['#printers?filter=attention', '#printers/7']);
  assert.ok(rows[0].icon.startsWith('pi pi-'));
  assert.equal(attentionBadge(rows), 2, 'the rail counts the offline printers once');
});

test('up to three offline printers keep a row each', () => {
  const rows = attentionRows(overview(), PRINTERS, {1: offline(1), 2: offline(2), 3: offline(3), 5: online(5), 7: online(7)});
  assert.deepEqual(rows.map(r => r.key), ['printer:3', 'printer:2', 'printer:1']);
  assert.deepEqual(hashes(rows), ['#printers/3', '#printers/2', '#printers/1']);
});

test('a long list of offline printers names the first eight and counts the rest', () => {
  const many = Array.from({length: 11}, (_, i) => ({id: 100 + i, name: `P${String(i + 1).padStart(2, '0')}`}));
  const [row, ...rest] = attentionRows(null, many, Object.fromEntries(many.map(p => [p.id, offline(p.id)])));
  assert.deepEqual(rest, []);
  assert.equal(row.title, '11 printers are offline');
  assert.equal(row.detail, 'P01, P02, P03, P04, P05, P06, P07, P08 and 3 more');
});

test('printers that are fine, busy, low on supplies, still checking or never checked are not attention', () => {
  const rows = attentionRows(overview(), PRINTERS, {
    1: online(1, 'busy'),
    2: online(2, 'ready', ['ribbon_low']),
    3: {printer_id: 3, ok: false, ms: null, error: 'Printer busy; status check skipped', device_status: null},
    5: null,
    // 7 has no entry at all
  });
  assert.deepEqual(rows, []);
});

test('a ping result for a printer that no longer exists is ignored', () => {
  assert.deepEqual(attentionRows(overview(), PRINTERS.slice(0, 1), {1: online(1), 99: offline(99)}), []);
});

// ── attentionRows: what the server found ────────────────────────────────────

test('one affected thing is named and opened directly', () => {
  const rows = attentionRows(overview({attention: [
    entry('cable_printer_without_template', 'warn', 'printers', [item(5, 'Printer XAI Labeling 2')]),
    entry('legs_missing_trunk_no', 'warn', 'projects', [item(7, '16K-EW-HL', 'Nscale › 8k&16k', 896)]),
    entry('discipline_without_template', 'warn', 'projects', [item(4, 'GPU-MS', 'XAI › DH26')]),
    entry('template_unused', 'info', 'templates', [item(9, 'R200x225')]),
    entry('station_disabled', 'info', 'stations', [item(2, 'Desk2', 'desk2')]),
    entry('integration_without_enabled_key', 'warn', 'integrations', [item('096c9ab3', 'FloorHub')]),
  ]}), [], {});
  assert.deepEqual(rows.map(r => [r.tone, r.title, r.actionLabel, formatAdminHash(r.target)]), [
    ['warn', 'Printer XAI Labeling 2 has no template', 'Open printer', '#printers/5'],
    ['warn', '16K-EW-HL: 896 legs have no trunk number', 'Open discipline', '#projects/7'],
    ['warn', 'GPU-MS has no template', 'Open discipline', '#projects/4'],
    ['warn', 'FloorHub has no enabled key', 'Open integration', '#integrations/096c9ab3'],
    ['info', 'Template R200x225 is not used by any discipline', 'Open template', '#templates/9'],
    ['info', 'Station Desk2 is disabled', 'Open station', '#stations/2'],
  ]);
  assert.equal(rows[0].detail, 'Print and Kiosk can’t send cable labels to it');
  assert.equal(rows[1].detail, 'Nscale › 8k&16k · their trunk labels can’t print with them');
  assert.equal(rows[2].detail, 'XAI › DH26 · its labels can’t print until a template is assigned');
});

test('several affected things become one row with a count, the names and a link to the section', () => {
  const rows = attentionRows(overview({attention: [
    entry('cable_printer_without_station', 'warn', 'printers', [
      item(6, 'Printer XAI Labeling 1'), item(5, 'Printer XAI Labeling 2'), item(1, 'XAI'),
    ]),
    entry('discipline_without_template', 'warn', 'projects', [
      item(4, 'GPU-MS', 'XAI › DH26'), item(8, 'AS-T2', 'XAI › DH26'),
    ]),
    entry('template_unused', 'info', 'templates',
      [item(1, 'A'), item(2, 'B'), item(3, 'C'), item(4, 'D')], 31),
  ]}), [], {});
  assert.deepEqual(rows.map(r => [r.title, r.detail, r.actionLabel, formatAdminHash(r.target)]), [
    ['3 cable printers are not on any station', 'Printer XAI Labeling 1, Printer XAI Labeling 2 and XAI', 'Open printers', '#printers?filter=attention'],
    ['2 disciplines have no template', 'GPU-MS and AS-T2 in XAI › DH26', 'Assign templates', '#projects?filter=attention'],
    ['31 templates are not used by any discipline', 'A, B, C and 28 more', 'Open templates', '#templates?filter=unused'],
  ]);
});

test('a row about several things opens its section already filtered to them', () => {
  const two = (kind, section) => entry(kind, 'warn', section, [item(1, 'A', 'P › H', 2), item(2, 'B', 'P › H', 3)]);
  const rows = attentionRows(overview({attention: [
    two('cable_printer_without_template', 'printers'),
    two('legs_missing_trunk_no', 'projects'),
    two('trunk_discipline_without_template', 'projects'),
    two('station_disabled', 'stations'),
    two('rfid_not_configured', 'projects'),
  ]}), [], {});
  assert.deepEqual(rows.map(r => [r.key, formatAdminHash(r.target)]), [
    ['cable_printer_without_template', '#printers?filter=attention'],
    ['legs_missing_trunk_no', '#projects?filter=attention'],
    ['trunk_discipline_without_template', '#projects?filter=attention'],
    ['station_disabled', '#stations?status=disabled'],
    // Projects has no filter for badge lookup; the row names the projects.
    ['rfid_not_configured', '#projects'],
  ]);
});

test('disciplines in different halls are listed without claiming one place', () => {
  const [row] = attentionRows(overview({attention: [
    entry('discipline_without_template', 'warn', 'projects', [
      item(4, 'GPU-MS', 'XAI › DH26'), item(11, '8K-NS', 'Nscale › 8k&16k'),
    ]),
  ]}), [], {});
  assert.equal(row.detail, 'GPU-MS and 8K-NS');
});

test('a name that several listed things share is written once, with how many carry it', () => {
  // Two FloorHub projects linked to the one TDS project Nscale (the dev data has exactly this).
  const policy = (name, printers) => item('096c9ab3', name, 'FloorHub', printers);
  const [row] = attentionRows(overview({attention: [
    entry('policy_without_cable_default', 'info', 'integrations', [policy('Nscale', 2), policy('Nscale', 1), policy('XAI', 1)]),
  ]}), [], {});
  assert.equal(row.title, '3 integration projects have no default cable printer');
  assert.equal(row.detail, 'Nscale (2) and XAI in FloorHub');

  // Counting the rest still counts things, not names.
  const [many] = attentionRows(overview({attention: [
    entry('template_unused', 'info', 'templates',
      [item(1, 'A'), item(2, 'A'), item(3, 'B'), item(4, 'C'), item(5, 'D'), item(6, 'E')], 7),
  ]}), [], {});
  assert.equal(many.detail, 'A (2), B, C and 3 more');
  const [all] = attentionRows(overview({attention: [
    entry('station_disabled', 'info', 'stations', [item(1, 'Desk'), item(2, 'Desk'), item(3, 'Desk')]),
  ]}), [], {});
  assert.equal(all.detail, 'Desk (3)');
});

test('failed prints are a danger row that opens history on the right filter', () => {
  const failures = attentionRows(overview({
    prints: {...overview().prints, last_24h: {attempts: 40, sent: 37, errors: 2, uncertain: 1, denied: 0}},
    attention: [entry('print_failures_24h', 'warn', 'history', [item(null, 'XAI TDS Printer 2', 'cover open', 3)], 3)],
  }), [], {});
  assert.deepEqual(failures.map(r => [r.key, r.tone, r.title, r.detail, r.actionLabel, formatAdminHash(r.target)]), [
    ['print_failures_24h', 'danger', '3 prints not sent or unconfirmed in the last 24 hours',
      'All on XAI TDS Printer 2 · cover open', 'See in history', '#history?status=error'],
  ]);

  const [single] = attentionRows(overview({
    prints: {...overview().prints, last_24h: {attempts: 9, sent: 8, errors: 0, uncertain: 1, denied: 0}},
    attention: [entry('print_failures_24h', 'warn', 'history', [item(null, '', '', 1)], 1)],
  }), [], {});
  assert.equal(single.title, '1 print unconfirmed in the last 24 hours');
  assert.equal(single.detail, 'The printer was not recorded');
  assert.equal(formatAdminHash(single.target), '#history?status=uncertain', 'nothing failed outright, so open the unconfirmed ones');

  const [spread] = attentionRows(overview({
    prints: {...overview().prints, last_24h: {attempts: 9, sent: 4, errors: 5, uncertain: 0, denied: 0}},
    attention: [entry('print_failures_24h', 'warn', 'history',
      [item(null, 'Kiosk XAI', 'timed out', 3), item(null, 'WS1', 'cover open', 2)], 5)],
  }), [], {});
  assert.equal(spread.title, '5 prints not sent in the last 24 hours');
  assert.equal(spread.detail, 'Kiosk XAI (3) and WS1 (2)');
});

test('kinds without an entity of their own lead to the place that fixes them', () => {
  const rows = attentionRows(overview({attention: [
    entry('cart_uncertain', 'warn', 'history', [item(14, 'CBL# 324.5', 'TDS2'), item(13, 'CBL# 324.4', 'TDS2')], 2),
    entry('rfid_not_configured', 'warn', 'projects', [item(2, 'XAI')]),
    entry('policy_unbound', 'warn', 'integrations', [item('096c9ab3', '218681ce-7f6c', 'FloorHub')]),
    entry('no_stations', 'info', 'stations', [], 1),
    entry('policy_without_cable_default', 'info', 'integrations',
      [item('096c9ab3', 'Nscale', 'FloorHub', 2), item('096c9ab3', 'XAI', 'FloorHub', 1)]),
  ]}), [], {});
  assert.deepEqual(rows.map(r => [r.title, r.actionLabel, formatAdminHash(r.target)]), [
    // Unconfirmed labels wait in a cart for as long as nobody resolves them: no period.
    ['2 labels were sent but never confirmed', 'See in history', '#history?status=uncertain&period=all'],
    ['XAI requires a badge, but badge lookup is not set up', 'Open project', '#projects?project=2'],
    ['FloorHub: project 218681ce-7f6c is not linked to a TDS project', 'Open integration', '#integrations/096c9ab3'],
    ['No stations yet', 'Add station', '#stations/new'],
    ['2 integration projects have no default cable printer', 'Open integration', '#integrations/096c9ab3'],
  ]);
  assert.match(rows[0].detail, /TDS2/);
  assert.match(rows[3].detail, /open to anyone/);
  assert.equal(rows[4].detail, 'Nscale and XAI in FloorHub');
});

test('a kind this build does not know still shows up, pointing at its section', () => {
  const rows = attentionRows(overview({attention: [
    entry('ribbon_stock_low', 'warn', 'printers', [item(1, 'XAI')], 4),
    entry('from_the_future', 'info', 'billing', [], 2),
  ]}), [], {});
  assert.deepEqual(rows.map(r => [r.key, r.tone, r.title, r.actionLabel, formatAdminHash(r.target)]), [
    ['ribbon_stock_low', 'warn', '4 things need attention in Printers', 'Open Printers', '#printers'],
    ['from_the_future', 'info', '2 things need attention', 'Open Overview', '#overview'],
  ]);
});

test('rows are ordered by urgency: danger, then warnings, then notes, each in the order found', () => {
  const rows = attentionRows(overview({
    prints: {...overview().prints, last_24h: {attempts: 3, sent: 2, errors: 1, uncertain: 0, denied: 0}},
    attention: [
      entry('cable_printer_without_template', 'warn', 'printers', [item(5, 'Printer XAI Labeling 2')]),
      entry('print_failures_24h', 'warn', 'history', [item(null, 'WS1', 'cover open', 1)], 1),
      entry('template_unused', 'info', 'templates', [item(9, 'R200x225')]),
    ],
  }), PRINTERS, {1: offline(1), 2: online(2)});
  assert.deepEqual(rows.map(r => [r.key, r.tone]), [
    ['printer:1', 'danger'], ['print_failures_24h', 'danger'],
    ['cable_printer_without_template', 'warn'], ['template_unused', 'info'],
  ]);
  assert.equal(new Set(rows.map(r => r.key)).size, rows.length, 'keys are unique');
});

test('without an overview the rows are just the printers; with nothing at all there are none', () => {
  assert.deepEqual(attentionRows(null, PRINTERS, {1: offline(1)}).map(r => r.key), ['printer:1']);
  assert.deepEqual(attentionRows(null, [], {}), []);
  assert.deepEqual(attentionRows(undefined, undefined, undefined), []);
});

// ── attentionBadge ──────────────────────────────────────────────────────────

test('the badge counts what needs someone, not the notes', () => {
  const rows = attentionRows(overview({attention: [
    entry('cable_printer_without_template', 'warn', 'printers', [item(5, 'Printer XAI Labeling 2')]),
    entry('template_unused', 'info', 'templates', [item(9, 'R200x225')]),
    entry('station_disabled', 'info', 'stations', [item(2, 'Desk2', 'desk2')]),
  ]}), PRINTERS, {1: offline(1), 2: online(2, 'cover_open')});
  assert.equal(rows.length, 5);
  assert.equal(attentionBadge(rows), 3);
  assert.equal(attentionBadge([]), 0);
});

// ── printerHealth ───────────────────────────────────────────────────────────

test('printer health tallies the ping results for the Printers online tile', () => {
  assert.deepEqual(
    printerHealth(PRINTERS, {
      1: offline(1), 2: online(2, 'ready', ['ribbon_low']), 3: online(3), 5: null, 7: online(7, 'cover_open'),
    }),
    {total: 5, online: 2, offline: 1, faults: 1, warnings: 1, checking: 1, unknown: 0},
  );
  assert.deepEqual(printerHealth(PRINTERS, {}), {total: 5, online: 0, offline: 0, faults: 0, warnings: 0, checking: 0, unknown: 5});
  assert.deepEqual(printerHealth([], {}), {total: 0, online: 0, offline: 0, faults: 0, warnings: 0, checking: 0, unknown: 0});
});

// ── printerWall ─────────────────────────────────────────────────────────────

test('the wall groups printers by what they print and gives each an LED, a state and a usage line', () => {
  const wall = printerWall(PRINTERS, {
    1: online(1, 'busy'), 2: online(2, 'ready'), 3: online(3), 5: online(5, 'ready', ['ribbon_low']), 7: offline(7),
  }, USAGE);
  assert.deepEqual(wall.map(group => [group.key, group.title, group.printers.map(p => p.name)]), [
    ['cable', 'Cable labels', ['Printer Test 150', 'Printer XAI Labeling 2', 'WS1', 'XAI']],
    ['qr', 'QR labels', ['Plano QR']],
  ]);
  const byName = Object.fromEntries(wall.flatMap(g => g.printers).map(p => [p.name, p]));
  assert.deepEqual(
    Object.values(byName).map(p => [p.name, p.led, p.pulse, p.state, p.detail]),
    [
      ['Printer Test 150', 'bad', false, 'Offline', 'no disciplines yet'],
      ['Printer XAI Labeling 2', 'warn', false, 'Ready · ribbon low', 'no template yet'],
      ['WS1', 'ok', false, 'Ready', '1 discipline'],
      ['XAI', 'ok', true, 'Printing', '2 disciplines'],
      ['Plano QR', 'ok', false, 'Online', 'FloorHub'],
    ],
  );
  assert.equal(formatAdminHash(byName.WS1.target), '#printers/2');
  assert.equal(byName['Printer Test 150'].title, 'It did not answer on the network (timed out).', 'the hover says it as the Printers page does');
});

test('the hover of an offline printer on the wall never shows the socket error number', () => {
  const [group] = printerWall([PRINTERS[0]], {1: offline(1, '[Errno 61] Connection refused')}, USAGE);
  assert.equal(group.printers[0].state, 'Offline');
  assert.equal(group.printers[0].title, 'It did not answer on the network (Connection refused).');
});

test('a ready cable printer with no template keeps the LED of its state and says what it lacks', () => {
  const [cable] = printerWall([PRINTERS[3]], {5: online(5, 'ready')}, USAGE);
  assert.deepEqual([cable.printers[0].led, cable.printers[0].state, cable.printers[0].detail, cable.printers[0].gap],
    ['ok', 'Ready', 'no template yet', true]);
});

test('before the pings and the usage arrive the wall still lists every printer', () => {
  const wall = printerWall(PRINTERS, {2: null}, undefined);
  const all = wall.flatMap(g => g.printers);
  assert.equal(all.length, PRINTERS.length);
  assert.deepEqual(all.find(p => p.id === 2), {
    id: 2, name: 'WS1', led: 'idle', pulse: true, state: 'Checking…', detail: '', gap: false, title: '',
    target: {section: 'printers', id: 2},
  });
  assert.deepEqual([all.find(p => p.id === 1).led, all.find(p => p.id === 1).state], ['idle', 'Not checked']);
  assert.deepEqual(printerWall([], {}, []), []);
});

test('a QR printer no integration prints to says so', () => {
  const [qr] = printerWall([PRINTERS[2]], {3: online(3)}, [{...USAGE[2], integrations: []}]);
  assert.equal(qr.printers[0].detail, 'no integration yet');
});

test('a cable printer with no template explains itself on hover in the words the Printers page uses', () => {
  const [cable] = printerWall([PRINTERS[3]], {5: online(5, 'ready')}, USAGE);
  assert.equal(cable.printers[0].title, usageSummary(USAGE[3], 'jscript').warning);
  assert.match(cable.printers[0].title, /No template/);
  // What the printer itself reports comes first: a fault's advice is not replaced.
  const [faulted] = printerWall([PRINTERS[3]], {5: online(5, 'cover_open')}, USAGE);
  assert.equal(faulted.printers[0].title, 'Close the printhead, then print.');
  // A printer with a template, and a QR printer, have nothing to explain.
  const wall = printerWall(PRINTERS, {2: online(2, 'ready'), 3: online(3)}, USAGE);
  const titles = Object.fromEntries(wall.flatMap(g => g.printers).map(p => [p.name, p.title]));
  assert.equal(titles.WS1, '');
  assert.equal(titles['Plano QR'], '');
});

// ── compactNumber ───────────────────────────────────────────────────────────

test('compact numbers keep three figures and name the scale', () => {
  assert.deepEqual(compactNumber(1_940_000), {value: '1.94', unit: 'million'});
  assert.deepEqual(compactNumber(1_999_999), {value: '1.99', unit: 'million'}, 'never rounds up past what is there');
  assert.deepEqual(compactNumber(2_000_000), {value: '2', unit: 'million'});
  assert.deepEqual(compactNumber(12_450_000), {value: '12.4', unit: 'million'});
  assert.deepEqual(compactNumber(124_900_000), {value: '124', unit: 'million'});
  assert.deepEqual(compactNumber(3_200_000_000), {value: '3.2', unit: 'billion'});
});

test('numbers under a million are written out in full', () => {
  assert.deepEqual(compactNumber(57_001), {value: '57,001', unit: ''});
  assert.deepEqual(compactNumber(999_999), {value: '999,999', unit: ''});
  assert.deepEqual(compactNumber(0), {value: '0', unit: ''});
  assert.deepEqual(compactNumber(4210.6), {value: '4,210', unit: ''});
});

test('a missing or broken number is a dash, not NaN', () => {
  for (const value of [null, undefined, NaN, Infinity, -5]) {
    assert.deepEqual(compactNumber(value), {value: '—', unit: ''});
  }
});

// ── attentionSummary ────────────────────────────────────────────────────────

test('the attention tile splits what needs someone into printing problems and setup gaps', () => {
  const rows = attentionRows(overview({
    prints: {...overview().prints, last_24h: {attempts: 3, sent: 1, errors: 1, uncertain: 1, denied: 0}},
    attention: [
      entry('print_failures_24h', 'warn', 'history', [item(null, 'WS1', 'cover open', 1)], 1),
      entry('cart_uncertain', 'warn', 'history', [item(14, 'CBL# 324.5', 'TDS2')], 1),
      entry('cable_printer_without_template', 'warn', 'printers', [item(5, 'Printer XAI Labeling 2')]),
      entry('discipline_without_template', 'warn', 'projects', [item(4, 'GPU-MS', 'XAI › DH26')]),
      entry('template_unused', 'info', 'templates', [item(9, 'R200x225')]),
    ],
  }), PRINTERS, {1: offline(1), 2: online(2, 'cover_open'), 3: online(3)});
  // Two printers down, failed prints and unconfirmed labels; two gaps in the setup; one note.
  assert.deepEqual(attentionSummary(rows), {urgent: 6, notes: 1, fromPrinting: 4, setupGaps: 2});
  assert.equal(attentionSummary(rows).urgent, attentionBadge(rows), 'the tile and the rail badge agree');
  assert.deepEqual(attentionSummary([]), {urgent: 0, notes: 0, fromPrinting: 0, setupGaps: 0});
});

test('the one row for many offline printers counts once, as a printing problem', () => {
  const rows = attentionRows(overview({attention: [
    entry('cable_printer_without_template', 'warn', 'printers', [item(5, 'Printer XAI Labeling 2')]),
  ]}), PRINTERS, {1: offline(1), 2: offline(2), 3: offline(3), 5: offline(5), 7: offline(7)});
  assert.deepEqual(rows.map(r => r.key), ['printers:offline', 'cable_printer_without_template']);
  assert.deepEqual(attentionSummary(rows), {urgent: 2, notes: 0, fromPrinting: 1, setupGaps: 1});
});

// ── printLine ───────────────────────────────────────────────────────────────

const print = (extra = {}) => ({
  id: 530, ts: '2026-11-18T17:18:47.305861Z', status: 'ok', error: '', printer_name: 'WS1',
  station_id: 1, station_name: 'Test', project_id: 1, project_name: 'Nscale', operator: '',
  label_kind: 'cable', template_name: 'S200X400VATY',
  left_text: 'EH1A-R08 - CNR-N1-R01\nSU1 | 16K-EW-LS | CBL# | 1 | 361ft',
  right_text: 'CNR-N1-R01 - EH1A-R08\nSU1 | 16K-EW-LS | CBL# | 1 | 361ft',
  ...extra,
});

test('a print is titled by the first line of its label and keeps the whole text for a hover', () => {
  assert.deepEqual(printLine(print()), {
    title: 'EH1A-R08 - CNR-N1-R01',
    text: 'EH1A-R08 - CNR-N1-R01\nSU1 | 16K-EW-LS | CBL# | 1 | 361ft\n\nCNR-N1-R01 - EH1A-R08\nSU1 | 16K-EW-LS | CBL# | 1 | 361ft',
    status: 'Sent', tone: 'ok', problem: '', origin: '', operator: '',
  });
  // The same text on both ends is written once; blank lines never become the title.
  const same = printLine(print({left_text: '\n  \nTEST JSCRIPT\n', right_text: 'TEST JSCRIPT'}));
  assert.deepEqual([same.title, same.text], ['TEST JSCRIPT', 'TEST JSCRIPT']);
  // Only one end recorded.
  assert.equal(printLine(print({left_text: '', right_text: 'B-END 14'})).title, 'B-END 14');
});

test('a print without label text is named by its kind', () => {
  const qr = printLine(print({
    label_kind: 'qr', template_name: 'QR label', left_text: '', right_text: '', printer_name: 'Plano QR Pallets',
    station_id: null, station_name: '', operator: 'api:FloorHub scoped 7fe0aa5a',
  }));
  assert.deepEqual([qr.title, qr.text], ['QR label', '']);
  assert.equal(printLine(print({left_text: '', right_text: ''})).title, 'Cable label');
});

test('who sent a print: the operator at a station, or the key of an integration', () => {
  assert.deepEqual(
    (({origin, operator}) => [origin, operator])(printLine(print({operator: ' Olena K. '}))),
    ['', 'Olena K.'],
  );
  // No station: an API key printed it, and the key's name stands in for the operator.
  assert.deepEqual(
    (({origin, operator}) => [origin, operator])(printLine(print({station_id: null, station_name: '', operator: 'api:FloorHub scoped 7fe0aa5a'}))),
    ['API', 'FloorHub scoped 7fe0aa5a'],
  );
  // A test print from the admin has no station and is not an API call.
  assert.deepEqual(
    (({origin, operator}) => [origin, operator])(printLine(print({station_id: null, station_name: '', operator: 'admin'}))),
    ['', 'admin'],
  );
  // A station that used an API-style name keeps the station; the prefix still goes.
  assert.deepEqual(
    (({origin, operator}) => [origin, operator])(printLine(print({operator: 'api:ACT'}))),
    ['', 'ACT'],
  );
});

test('the result of a print uses the words Print history uses, and says why it did not go through', () => {
  const result = extra => (({status, tone, problem}) => [status, tone, problem])(printLine(print(extra)));
  assert.deepEqual(result({status: 'ok', error: 'stale text'}), ['Sent', 'ok', '']);
  // The server's socket error, in the words Printers uses: no address, no errno.
  assert.deepEqual(result({status: 'error', error: 'send to 192.168.0.250:9100 failed: timed out'}),
    ['Not sent', 'danger', 'The printer did not answer (timed out)']);
  assert.deepEqual(result({status: 'error', error: 'send to 192.168.0.250:9100 failed: [Errno 64] Host is down'}),
    ['Not sent', 'danger', 'The printer did not answer (Host is down)']);
  assert.deepEqual(result({status: 'error', error: 'connect to 10.0.0.5:9100 failed: [Errno 61] Connection refused'}),
    ['Not sent', 'danger', 'The printer did not answer (Connection refused)']);
  // Cut off mid-job: the server's own warning about the outcome stays.
  assert.deepEqual(
    result({status: 'uncertain', error: 'send to 10.0.0.5:9100 failed: [Errno 32] Broken pipe. Outcome unknown; check physical labels before retrying.'}),
    ['Unconfirmed', 'warn', 'The connection broke while the label was being sent (Broken pipe). Outcome unknown; check physical labels before retrying.']);
  // Anything else the server wrote is left as it is.
  assert.deepEqual(result({status: 'error', error: 'Check printer before retrying'}), ['Not sent', 'danger', 'Check printer before retrying']);
  assert.deepEqual(result({status: 'uncertain', error: ''}), ['Unconfirmed', 'warn', '']);
  assert.deepEqual(result({status: 'sending', error: ''}), ['Unconfirmed', 'warn', '']);
  // A refusal carries the server's reason code: said as Print history says it, what to fix and where.
  assert.deepEqual(result({status: 'denied', error: 'binding_not_found'}), ['Refused', 'muted',
    'No discipline in the linked TDS project has the hall and discipline names the request gave. Check them in Projects.']);
  // A code no sentence is written for is still shown as words, not as an identifier.
  assert.deepEqual(result({status: 'denied', error: 'request_denied'}), ['Refused', 'muted', 'Request denied']);
  // A status a newer server knows and this build does not is still shown.
  assert.deepEqual(result({status: 'queued', error: ''}), ['Queued', 'muted', '']);
});

// ── idsByName ───────────────────────────────────────────────────────────────

test('a name leads to an id only when exactly one thing carries it', () => {
  const ids = idsByName([
    {id: 1, name: 'XAI'}, {id: 2, name: 'WS1'}, {id: 2, name: 'WS1'},
    {id: 3, name: 'Twin'}, {id: 4, name: 'Twin'}, {id: 9, name: ''},
  ]);
  assert.equal(ids.get('XAI'), 1);
  assert.equal(ids.get('WS1'), 2, 'the same thing listed twice is still one thing');
  assert.equal(ids.has('Twin'), false, 'two things share the name: a link could open the wrong one');
  assert.equal(ids.has(''), false);
  assert.equal(idsByName([]).size, 0);
});

// ── the store ───────────────────────────────────────────────────────────────

function setup() {
  setActivePinia(createPinia());
  const map = new Map();
  globalThis.sessionStorage = globalThis.localStorage = {
    getItem: k => map.get(k) ?? null, setItem: (k, v) => map.set(k, v), removeItem: k => map.delete(k),
  };
  sessionStorage.setItem('tds-admin-token', 'admin');
  sessionStorage.setItem('tds-station-token', 'station-a');
}
const json = (body, status = 200) => new Response(JSON.stringify(body), {status});
const deferred = () => { let resolve; return {promise: new Promise(r => { resolve = r; }), resolve}; };

test('refresh loads the overview with the admin token and stamps the time', async () => {
  setup();
  const calls = [];
  globalThis.fetch = async (url, init) => { calls.push([url, init.method, init.headers.Authorization]); return json(overview()); };
  const store = useAdminOverview();
  assert.equal(store.data, null);
  assert.equal(store.loadedAt, null);
  const before = Date.now();
  const pending = store.refresh();
  assert.equal(store.loading, true);
  await pending;
  assert.deepEqual(calls, [['/api/admin/overview', 'GET', 'Bearer admin']]);
  assert.equal(store.loading, false);
  assert.equal(store.error, '');
  assert.equal(store.data.labels.total, 57001);
  assert.ok(store.loadedAt >= before && store.loadedAt <= Date.now());
  assert.deepEqual(store.counts, {printers: 7, templates: 3, projects: 2, stations: 1});
});

test('refreshes that overlap share one request', async () => {
  setup();
  const gate = deferred();
  let calls = 0;
  globalThis.fetch = () => { calls++; return gate.promise; };
  const store = useAdminOverview();
  const first = store.refresh();
  const second = store.refresh();
  gate.resolve(json(overview()));
  await Promise.all([first, second]);
  assert.equal(calls, 1);
  await store.refresh();
  assert.equal(calls, 2, 'a later refresh asks again');
});

test('a failed first load degrades quietly: no counts, no badge, the reason kept', async () => {
  setup();
  globalThis.fetch = async () => json({detail: 'Not Found'}, 404);
  const store = useAdminOverview();
  await store.refresh(); // must not throw
  assert.equal(store.data, null);
  assert.equal(store.loading, false);
  assert.match(store.error, /Not Found/);
  assert.deepEqual(store.counts, {});
  assert.deepEqual(store.attention, []);
  assert.equal(store.badge, 0);

  globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
  await store.refresh();
  assert.match(store.error, /Failed to fetch/);
});

test('a failed refresh keeps the last good data on screen', async () => {
  setup();
  globalThis.fetch = async () => json(overview({attention: [
    entry('cable_printer_without_template', 'warn', 'printers', [item(5, 'Printer XAI Labeling 2')]),
  ]}));
  const store = useAdminOverview();
  await store.refresh();
  const loadedAt = store.loadedAt;
  globalThis.fetch = async () => json({detail: 'Database is locked'}, 503);
  await store.refresh();
  assert.equal(store.data.printers.total, 7);
  assert.equal(store.loadedAt, loadedAt, 'the stamp still says when the data on screen was read');
  assert.match(store.error, /Database is locked/);
  assert.equal(store.badge, 1);
  globalThis.fetch = async () => json(overview());
  await store.refresh();
  assert.equal(store.error, '');
  assert.equal(store.badge, 0);
});

test('the badge and the attention rows combine the overview with the ping results', async () => {
  setup();
  globalThis.fetch = async () => json(overview({attention: [
    entry('template_unused', 'info', 'templates', [item(9, 'R200x225')]),
  ]}));
  const store = useAdminOverview();
  const printers = usePrinters();
  await store.refresh();
  assert.equal(store.badge, 0);
  printers.printers = PRINTERS;
  printers.pingByPrinter = {1: offline(1), 2: online(2)};
  assert.deepEqual(store.attention.map(r => r.key), ['printer:1', 'template_unused']);
  assert.equal(store.badge, 1);
});

/**
 * The API as the server answers it. `ping-all` is TCP only (server/app/api/printers.py
 * ping_all never sets device_status); `/api/printers/<id>/ping` adds the printer's own
 * SNMP state, and answers 404 for a printer that is gone. `states[id]` is what a printer
 * reports ('offline' for one that does not answer); `server.list` can change mid-test.
 */
function printerServer({list = PRINTERS.slice(0, 2), states = {}} = {}) {
  const server = {list, states, calls: []};
  const known = id => server.list.some(p => p.id === id);
  server.fetch = async (url, init) => {
    server.calls.push([url, init.headers.Authorization]);
    if (url === '/api/printers') return json(server.list);
    if (url === '/api/admin/overview') return json(overview({printers: {total: server.list.length, cable: 0, qr: 0}}));
    if (url === '/api/printers/ping-all') return json(server.list.map(p => online(p.id)));
    const one = /^\/api\/printers\/(\d+)\/ping$/.exec(url);
    if (!one) return json({detail: `unexpected ${url}`}, 500);
    const id = Number(one[1]);
    if (!known(id)) return json({detail: 'Printer not found'}, 404);
    const state = server.states[id] ?? 'ready';
    return json(state === 'offline' ? offline(id) : online(id, state));
  };
  return server;
}
const urls = server => server.calls.map(([url]) => url);
const printerKeys = store => store.attention.map(r => r.key).filter(key => key.startsWith('printer'));

test('the shell\'s check reads each printer\'s own state: an open printhead is a fault without a visit to Printers', async () => {
  setup();
  const server = printerServer({states: {2: 'cover_open'}});
  globalThis.fetch = server.fetch;
  const store = useAdminOverview();
  const printers = usePrinters();
  await store.refreshPrinters();
  assert.equal(printers.statusByPrinter[2].device_status.state, 'cover_open');
  assert.equal(printers.statusByPrinter[1].device_status.state, 'ready');
  assert.deepEqual(printerKeys(store), ['printer:2']);
  assert.equal(store.attention[0].title, 'WS1: cover open');
  assert.equal(store.badge, 1);
  assert.equal(urls(server).includes('/api/printers/ping-all'), false, 'never the TCP-only bulk check: it cannot see a fault');
});

test('a fault stays while the printer keeps reporting it: every check renews the reading, and it goes when the printer is fixed', async () => {
  setup();
  const server = printerServer({states: {2: 'cover_open'}});
  globalThis.fetch = server.fetch;
  const store = useAdminOverview();
  const printers = usePrinters();
  await store.refreshPrinters();
  // Minutes pass between two of the shell's checks; the printer still has its head open.
  for (const reading of Object.values(printers.deviceByPrinter)) reading.at -= DEVICE_READING_MAX_AGE_MS + 1_000;
  await store.refreshPrinters();
  assert.deepEqual(printerKeys(store), ['printer:2'], 'not dropped because a timer ran out');
  assert.equal(printers.statusByPrinter[1].device_status.state, 'ready', 'and the others do not fall back to "online"');

  server.states[2] = 'ready';
  await store.refreshPrinters();
  assert.deepEqual(printerKeys(store), []);
  assert.equal(store.badge, 0);
});

test('refreshPrinters reads the list, then asks every printer with the admin token, and never flashes a known state back to checking', async () => {
  setup();
  const server = printerServer({states: {1: 'offline'}});
  const gate = deferred();
  globalThis.fetch = async (url, init) => {
    if (url !== '/api/printers') await gate.promise;
    return server.fetch(url, init);
  };
  const store = useAdminOverview();
  const printers = usePrinters();
  printers.pingByPrinter = {1: online(1)};
  const pending = store.refreshPrinters();
  await new Promise(resolve => setTimeout(resolve, 0));
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(printers.printers.map(p => p.id), [1, 2]);
  assert.equal(printers.pingByPrinter[1].ok, true, 'the last known state stays until the new one arrives');
  assert.equal(printers.pingByPrinter[2], null, 'a printer never checked reads as checking');
  assert.equal(store.pingedAt, null);
  gate.resolve();
  await pending;
  assert.equal(printers.pingByPrinter[1].ok, false);
  assert.equal(printers.pingByPrinter[2].device_status.state, 'ready');
  assert.ok(store.pingedAt > 0);
  assert.deepEqual(server.calls, [
    ['/api/printers', 'Bearer admin'], ['/api/printers/1/ping', 'Bearer admin'], ['/api/printers/2/ping', 'Bearer admin'],
  ]);
  assert.deepEqual(store.printerCheck, {total: 2, failed: 0, error: '', missing: []});
});

test('a later check asks only the printers, and re-reads the list when the set of printers has changed', async () => {
  setup();
  const server = printerServer();
  globalThis.fetch = server.fetch;
  const store = useAdminOverview();
  const printers = usePrinters();
  await store.refresh();
  await store.refreshPrinters();
  const held = printers.printers;
  server.calls.length = 0;
  server.states[1] = 'offline';
  await store.refreshPrinters();
  assert.deepEqual(urls(server), ['/api/printers/1/ping', '/api/printers/2/ping'], 'the list on screen is not replaced every minute');
  assert.equal(printers.printers, held);
  assert.equal(printers.pingByPrinter[1].ok, false);

  // A printer was added in another tab: the overview counts one more than the list holds.
  server.list = PRINTERS.slice(0, 3);
  await store.refresh();
  server.calls.length = 0;
  await store.refreshPrinters();
  assert.deepEqual(urls(server), ['/api/printers/1/ping', '/api/printers/2/ping', '/api/printers', '/api/printers/3/ping'],
    'the new printer is listed and checked in the same round');
  assert.deepEqual(printers.printers.map(p => p.id), [1, 2, 3]);
  assert.equal(printers.pingByPrinter[3].device_status.state, 'ready');

  // Two were deleted elsewhere, and the overview has not caught up: the server says it does not know them.
  server.list = PRINTERS.slice(0, 1);
  server.calls.length = 0;
  await store.refreshPrinters();
  assert.deepEqual(urls(server), ['/api/printers/1/ping', '/api/printers/2/ping', '/api/printers/3/ping', '/api/printers']);
  assert.deepEqual(printers.printers.map(p => p.id), [1]);
  assert.deepEqual(Object.keys(printers.pingByPrinter), ['1'], 'what was known about them is dropped');
  assert.deepEqual(store.attention.map(r => r.key), ['printer:1'], 'the deleted printers no longer show up');
  assert.equal(store.printerCheck.failed, 2);
  assert.deepEqual(store.printerCheck.missing, [2, 3]);
});

test('ensureFresh reloads only what is older than the given age', async () => {
  setup();
  const server = printerServer();
  globalThis.fetch = server.fetch;
  const store = useAdminOverview();
  await store.ensureFresh(10_000);
  assert.deepEqual(urls(server).sort(), ['/api/admin/overview', '/api/printers', '/api/printers/1/ping', '/api/printers/2/ping'],
    'nothing loaded yet: everything is stale');
  server.calls.length = 0;
  await store.ensureFresh(10_000);
  assert.deepEqual(server.calls, [], 'a page entered right after the shell loaded asks for nothing again');
  await new Promise(resolve => setTimeout(resolve, 15));
  await store.ensureFresh(5);
  assert.deepEqual(urls(server).sort(), ['/api/admin/overview', '/api/printers/1/ping', '/api/printers/2/ping']);
});

/** The admin page as the API client sees it; returns where the page was sent. */
function onAdminPage(t, hash = '#qr-labels') {
  const sent = [];
  globalThis.window = {location: {pathname: '/admin', search: '', hash, assign: url => sent.push(url)}};
  t.after(() => { delete globalThis.window; });
  return sent;
}
const expired = () => json({detail: 'Invalid or expired session'}, 401);

test('the shell\'s overview read answered 401 keeps the admin on the page and what they were doing', async t => {
  setup();
  globalThis.fetch = async () => json(overview());
  const store = useAdminOverview();
  await store.refresh();
  const sent = onAdminPage(t);
  const calls = [];
  globalThis.fetch = async (url, init) => { calls.push([url, init.method, init.headers.Authorization]); return expired(); };
  await store.refresh(); // never throws
  assert.deepEqual(calls, [['/api/admin/overview', 'GET', 'Bearer admin']]);
  assert.deepEqual(sent, [], 'nobody pressed anything: no sign-in page');
  assert.equal(sessionStorage.getItem('tds-admin-token'), 'admin', 'the next action the admin takes still meets the expired session');
  assert.match(store.error, /session has expired/);
  assert.equal(store.data.printers.total, 7, 'the last good overview stays');
  await store.ensureFresh(0);
  assert.deepEqual(sent, [], 'a page entered re-reads quietly too');
});

test('the shell\'s printer check answered 401 keeps the admin on the page', async t => {
  setup();
  const server = printerServer();
  globalThis.fetch = server.fetch;
  const store = useAdminOverview();
  const printers = usePrinters();
  await store.refreshPrinters();
  const sent = onAdminPage(t);
  globalThis.fetch = async (url, init) => /\/ping$/.test(url) ? expired() : server.fetch(url, init);
  await store.refreshPrinters();
  assert.deepEqual(sent, []);
  assert.equal(sessionStorage.getItem('tds-admin-token'), 'admin');
  assert.equal(store.printerCheck.failed, 2);
  assert.match(store.printerCheck.error, /session has expired/);
  assert.equal(printers.statusByPrinter[1].device_status.state, 'ready', 'the states on screen stay');

  // The list itself, read the first time (or when out of date), is a background read too.
  setup();
  const first = onAdminPage(t);
  globalThis.fetch = async () => expired();
  await useAdminOverview().refreshPrinters();
  assert.deepEqual(first, []);
  assert.equal(sessionStorage.getItem('tds-admin-token'), 'admin');
});

test('a Retry the admin pressed still goes to sign-in on a 401, as before', async t => {
  setup();
  const sent = onAdminPage(t, '#overview');
  globalThis.fetch = async () => expired();
  await useAdminOverview().refresh({asked: true});
  assert.deepEqual(sent, ['/admin/login?redirect=%2Fadmin%23overview']);
  assert.equal(sessionStorage.getItem('tds-admin-token'), null);

  setup();
  const server = printerServer();
  globalThis.fetch = server.fetch;
  const store = useAdminOverview();
  await store.refreshPrinters();
  const again = onAdminPage(t, '#overview');
  globalThis.fetch = async (url, init) => /\/ping$/.test(url) ? expired() : server.fetch(url, init);
  await store.refreshPrinters({asked: true});
  assert.deepEqual(again, ['/admin/login?redirect=%2Fadmin%23overview']);
});

test('a failed printer check stays quiet, clears the checking marks it set, and says how it went', async () => {
  setup();
  globalThis.fetch = async url => url === '/api/printers' ? json(PRINTERS.slice(0, 2)) : json({detail: 'boom'}, 500);
  const store = useAdminOverview();
  const printers = usePrinters();
  printers.pingByPrinter = {1: online(1)};
  await store.refreshPrinters(); // must not throw
  assert.equal(printers.pingByPrinter[1].ok, true);
  assert.equal(printers.pingByPrinter[2], undefined, 'not left spinning forever');
  assert.equal(store.pingedAt, null);
  assert.deepEqual(store.printerCheck, {total: 2, failed: 2, error: 'boom', missing: []});

  // The list itself cannot be read: nothing is asked, and nothing is claimed.
  setup();
  globalThis.fetch = async () => json({detail: 'Database is locked'}, 503);
  const fresh = useAdminOverview();
  await fresh.refreshPrinters();
  assert.equal(fresh.pingedAt, null);
  assert.equal(fresh.printerCheck, null);
});
