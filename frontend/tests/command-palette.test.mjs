/**
 * The command palette's index and search (src/data/commandPalette.ts): what
 * can be found (sections, actions, printers, templates, stations,
 * disciplines), how a typed query is matched, and the order results come in.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PALETTE_LIMIT, buildPaletteIndex, groupPaletteResults, paletteCommands, searchPalette,
} from '../src/data/commandPalette.ts';
import {ADMIN_SECTIONS, formatAdminHash} from '../src/data/adminNav.ts';

// The shapes the API returns, cut down to a realistic handful.
const SOURCES = {
  printers: [
    {id: 1, name: 'XAI', ip: '172.16.41.254', port: 9100, notes: '', protocol: 'jscript', dpi: 600, model: 'DP4600H'},
    {id: 2, name: 'WS1', ip: '172.16.10.29', port: 9100, notes: '', protocol: 'jscript', dpi: 300, model: 'DP4300H'},
    {id: 3, name: 'Plano QR', ip: '172.16.10.12', port: 9100, notes: 'WH Plano', protocol: 'brother_ql', dpi: 300, model: 'QL-1110NWBc'},
    {id: 5, name: 'Printer XAI Labeling 2', ip: '172.16.42.12', port: 9100, notes: '', protocol: 'jscript', dpi: 600, model: 'DP4600H'},
    {id: 6, name: 'Printer XAI Labeling 1', ip: '172.16.42.11', port: 9100, notes: '', protocol: 'jscript', dpi: 600, model: 'DP4600H'},
    {id: 8, name: 'Bench', ip: '10.0.0.9', port: 9101, notes: '', protocol: 'epl2', dpi: 203, model: 'custom'},
  ],
  templates: [
    {id: 1, name: 'R150x150', printer_id: 7, printer_ids: [7], material_sku: 'R150X150V1T'},
    {id: 2, name: 'R200x150', printer_id: 1, printer_ids: [1, 5, 6], material_sku: 'R200X150V1T'},
    {id: 3, name: 'S200X400VATY', printer_id: 2, material_sku: ''},
  ],
  stations: [
    {id: 1, username: 'test1', display_name: 'Test', enabled: true},
    {id: 2, username: 'desk2', display_name: 'Desk 2', enabled: false},
  ],
  disciplines: [
    {id: 7, data_hall_id: 1, data_hall_name: '8k&16k', name: '16K-EW-LS', template_id: 1, template_name: 'R150x150'},
    {id: 6, data_hall_id: 1, data_hall_name: '8k&16k', name: '16K-EW-LS-Trunk', template_id: 3, template_name: 'S200X400VATY'},
    {id: 3, data_hall_id: 2, data_hall_name: 'DH26', name: 'AS-T1', template_id: 2, template_name: 'R200x150'},
    {id: 4, data_hall_id: 2, data_hall_name: 'DH26', name: 'GPU-MS', template_id: null, template_name: null},
  ],
  halls: [{id: 1, project_id: 1, name: '8k&16k'}, {id: 2, project_id: 2, name: 'DH26'}],
  projects: [{id: 1, name: 'Nscale', require_rfid: false}, {id: 2, name: 'XAI', require_rfid: false}],
};

const index = buildPaletteIndex(SOURCES);
const find = (query, limit) => searchPalette(index, query, limit);
const titles = (query, limit) => find(query, limit).map(item => item.title);
const keys = (query, limit) => find(query, limit).map(item => item.key);
const byKey = key => index.find(item => item.key === key);

// ── what is in the index ────────────────────────────────────────────────────

test('the four actions open the create forms of their sections', () => {
  const actions = paletteCommands().filter(item => item.kind === 'action');
  assert.deepEqual(actions.map(item => [item.title, formatAdminHash(item.target)]), [
    ['Add printer', '#printers/new'],
    ['New template', '#templates/new'],
    ['Add station', '#stations/new'],
    ['Import labels', '#import/new'],
  ]);
  assert.ok(actions.every(item => item.icon.startsWith('pi pi-') && item.context));
});

test('every section can be opened from the palette, in rail order', () => {
  const sections = paletteCommands().filter(item => item.kind === 'section');
  assert.deepEqual(
    sections.map(item => [item.key, item.title, item.icon, formatAdminHash(item.target)]),
    ADMIN_SECTIONS.map(s => [`section:${s.key}`, s.label, s.icon, `#${s.key}`]),
  );
  assert.equal(sections.find(item => item.key === 'section:printers').context, 'Setup');
  assert.equal(sections.find(item => item.key === 'section:overview').context, 'Admin');
});

test('entities carry a context line and open on themselves', () => {
  assert.deepEqual(
    ['printer:1', 'printer:3', 'printer:8', 'template:2', 'template:3', 'station:1', 'station:2', 'discipline:7', 'discipline:4']
      .map(key => [byKey(key).title, byKey(key).context, formatAdminHash(byKey(key).target)]),
    [
      ['XAI', 'Panduit DP4600H · 172.16.41.254', '#printers/1'],
      ['Plano QR', 'Brother QL-1110NWBc · 172.16.10.12', '#printers/3'],
      ['Bench', 'Custom printer · 10.0.0.9:9101', '#printers/8'],   // a port other than 9100 is worth showing
      ['R200x150', 'R200X150V1T · 3 printers', '#templates/2'],
      ['S200X400VATY', '1 printer', '#templates/3'],
      ['Test', 'Signs in as test1', '#stations/1'],
      ['Desk 2', 'Signs in as desk2 · disabled', '#stations/2'],
      ['16K-EW-LS', 'Nscale › 8k&16k · R150x150', '#projects/7'],
      ['GPU-MS', 'XAI › DH26 · no template', '#projects/4'],
    ],
  );
  assert.equal(new Set(index.map(item => item.key)).size, index.length, 'keys are unique');
});

test('the index builds from whatever has loaded so far', () => {
  assert.deepEqual(buildPaletteIndex({}), paletteCommands());
  assert.deepEqual(buildPaletteIndex(), paletteCommands());
  const partial = buildPaletteIndex({disciplines: SOURCES.disciplines, printers: [{id: 9, name: 'Loose'}]});
  assert.equal(partial.find(item => item.key === 'discipline:7').context, '8k&16k · R150x150', 'no project list yet: the hall alone');
  assert.equal(partial.find(item => item.key === 'printer:9').context, 'Printer');
});

// ── an empty query ──────────────────────────────────────────────────────────

test('with nothing typed the palette offers the actions and the sections, not every entity', () => {
  const shown = find('');
  assert.deepEqual(shown.map(item => item.kind), [...Array(4).fill('action'), ...Array(ADMIN_SECTIONS.length).fill('section')]);
  assert.deepEqual(find('   ').map(item => item.key), shown.map(item => item.key));
});

// ── matching ────────────────────────────────────────────────────────────────

test('a word prefix finds an entity, whatever its case', () => {
  assert.deepEqual(titles('plano'), ['Plano QR']);
  assert.deepEqual(titles('BENCH'), ['Bench']);
  assert.deepEqual(titles('gpu'), ['GPU-MS']);
  for (const title of ['Import labels', 'QR labels', 'Printer XAI Labeling 1']) {
    assert.ok(titles('label').includes(title), `${title}: a prefix of a later word matches`);
  }
});

test('several words must all match, in any order', () => {
  assert.deepEqual(titles('labeling xai 2'), ['Printer XAI Labeling 2']);
  assert.deepEqual(titles('2 lab pri'), ['Printer XAI Labeling 2']);
  assert.deepEqual(titles('xai nope'), []);
});

test('separators in a name can be skipped or typed differently', () => {
  assert.deepEqual(titles('16kew'), ['16K-EW-LS', '16K-EW-LS-Trunk']);
  assert.deepEqual(titles('16k ew trunk'), ['16K-EW-LS-Trunk']);
  assert.deepEqual(titles('as_t1'), ['AS-T1']);
  assert.deepEqual(titles('r200 150'), ['R200x150', 'AS-T1'], 'the template, then the discipline that prints on it');
});

test('text inside a word still matches, below prefixes', () => {
  assert.deepEqual(titles('400vaty'), ['S200X400VATY', '16K-EW-LS-Trunk']);
  assert.deepEqual(titles('x150'), ['R150x150', 'R200x150', '16K-EW-LS', 'AS-T1']);
  assert.deepEqual(titles('4600'), ['XAI', 'Printer XAI Labeling 2', 'Printer XAI Labeling 1'], 'a model number, without its letters');
});

test('what the context line says is searchable: address, model, project, sign-in name', () => {
  assert.deepEqual(titles('172.16.42'), ['Printer XAI Labeling 2', 'Printer XAI Labeling 1']);
  assert.deepEqual(titles('brother'), ['Plano QR']);
  assert.deepEqual(titles('desk2'), ['Desk 2']);
  assert.deepEqual(titles('nscale'), ['16K-EW-LS', '16K-EW-LS-Trunk']);
  // The filler words of a context line are not: "printers" must not list every template.
  assert.deepEqual(titles('printers'), ['Printers']);
  assert.deepEqual(titles('signs'), []);
});

test('initials find a section', () => {
  assert.equal(titles('ph')[0], 'Print history');
  assert.equal(titles('lak')[0], 'Legacy API keys');
});

test('actions and sections answer to the words people use for them', () => {
  assert.equal(titles('create printer')[0], 'Add printer');
  assert.equal(titles('upload')[0], 'Import labels');
  assert.ok(titles('upload').includes('Import'));
  assert.equal(titles('reasons')[0], 'Operators & reasons');
  assert.equal(titles('tablet')[0], 'Stations');
  assert.equal(titles('floorhub')[0], 'Integrations');
});

test('punctuation and odd input are harmless', () => {
  assert.deepEqual(titles('(('), find('').map(item => item.title), 'nothing searchable typed: same as empty');
  assert.deepEqual(titles('zz[\\d+'), []);
  assert.deepEqual(titles('xai '.repeat(200)).slice(0, 1), ['XAI']);
  assert.deepEqual(titles('Ünïcödé'), []);
});

// ── ranking ─────────────────────────────────────────────────────────────────

test('the closest name comes first: exact, then prefix, then inside the name, then the context', () => {
  assert.deepEqual(titles('xai'), [
    'XAI',                      // the whole name
    'Printer XAI Labeling 2',   // a word of the name
    'Printer XAI Labeling 1',
    'AS-T1',                    // only the project in the context line
    'GPU-MS',
  ]);
});

test('a section named exactly as typed outranks things that merely contain the word', () => {
  assert.deepEqual(titles('printers').slice(0, 1), ['Printers']);
  const results = titles('printer');
  assert.deepEqual(results.slice(0, 2), ['Printers', 'Add printer']);
  assert.ok(results.indexOf('Add printer') < results.indexOf('Printer XAI Labeling 2'));
});

test('results of one kind stay together, kinds ordered by their best hit', () => {
  const results = find('r200');
  assert.deepEqual(results.map(item => [item.kind, item.title]), [
    ['template', 'R200x150'],
    ['discipline', 'AS-T1'],   // through its template in the context line
  ]);
  const mixed = find('t');
  const kinds = mixed.map(item => item.kind);
  assert.deepEqual(kinds, [...kinds].sort((a, b) => kinds.indexOf(a) - kinds.indexOf(b)), 'no kind appears in two runs');
});

test('equal matches keep the order of the index, and the same query always gives the same list', () => {
  // Source order, not alphabetical: Labeling 2 comes before Labeling 1 in the API's list.
  assert.deepEqual(titles('labeling'), ['Printer XAI Labeling 2', 'Printer XAI Labeling 1']);
  assert.deepEqual(keys('a'), keys('a'));
  assert.deepEqual(keys('16k'), ['discipline:7', 'discipline:6']);
});

// ── the cap ─────────────────────────────────────────────────────────────────

test('results are capped, keeping the best', () => {
  const many = buildPaletteIndex({
    printers: Array.from({length: 60}, (_, i) => ({id: i + 1, name: `Line printer ${i + 1}`, ip: `10.0.0.${i + 1}`, model: 'DP4300H', protocol: 'jscript'})),
  });
  const results = searchPalette(many, 'line');
  assert.equal(PALETTE_LIMIT, 12);
  assert.equal(results.length, PALETTE_LIMIT);
  assert.deepEqual(results.map(item => item.title).slice(0, 3), ['Line printer 1', 'Line printer 2', 'Line printer 3']);
  assert.equal(searchPalette(many, 'line', 5).length, 5);
  assert.equal(searchPalette(many, 'line printer 37')[0].title, 'Line printer 37', 'the exact one is never pushed out by the cap');
  assert.equal(searchPalette(many, '', 5).length, 15, 'the fixed list of commands is not cut');
});

// ── grouping for display ────────────────────────────────────────────────────

test('results group under plain headings, in the order they are listed', () => {
  assert.deepEqual(groupPaletteResults(find('')).map(group => [group.kind, group.label, group.items.length]), [
    ['action', 'Actions', 4],
    ['section', 'Go to', ADMIN_SECTIONS.length],
  ]);
  assert.deepEqual(groupPaletteResults(find('xai')).map(group => [group.label, group.items.map(item => item.title)]), [
    ['Printers', ['XAI', 'Printer XAI Labeling 2', 'Printer XAI Labeling 1']],
    ['Disciplines', ['AS-T1', 'GPU-MS']],
  ]);
  assert.deepEqual(groupPaletteResults(find('xai')).flatMap(group => group.items), find('xai'), 'grouping never reorders');
  assert.deepEqual(groupPaletteResults([]), []);
});
