import test from 'node:test';
import assert from 'node:assert/strict';
import { coverageGroups, coverageLine, gapSummary, listNames, needsAttention, stationCoverage } from '../src/data/stationCoverage.ts';

const disc = (id, name, project = 'Nscale', hall = '8k&16k', template = 'R150x150') => ({ id, name, hall, project, template });
const usage = (printer_id, disciplines, over = {}) => ({
  printer_id, printer_name: `P${printer_id}`, templates: [], disciplines, stations: [], integrations: [], ...over });
const station = (over = {}) => ({
  id: 1, username: 'desk', display_name: 'Desk', enabled: true,
  allowed_printers: [{ id: 2, name: 'WS1' }, { id: 7, name: 'Printer Test 150' }],
  default_printer_id: null, projects: [], ...over,
});

// Template R150x150 prints on 7; S200 on 2; R200x150 on 1, 5 and 6; "Both" on 2 and 7.
const A = disc(1, '8K-IBLFSP');
const B = disc(7, '16K-EW-LS');
const C = disc(6, '16K-EW-LS-Trunk', 'Nscale', '8k&16k', 'S200X400VATY');
const X = disc(3, 'AS-T1', 'XAI', 'DH26', 'R200x150');
const BOTH = disc(9, 'MMR', 'XAI', 'DH26', 'Both');
const all = [
  usage(1, [X]),
  usage(2, [C, BOTH]),
  usage(5, [X]),
  usage(6, [X]),
  usage(7, [B, A, BOTH]),
  usage(3, [], { integrations: [{ integration: 'FloorHub', project: 'Nscale', purpose: 'qr_labels', default: true }] }),
];
const names = list => list.map(d => d.name);

test('a discipline prints when its template shares exactly one printer with the station', () => {
  const coverage = stationCoverage(station(), all);
  assert.equal(coverage.total, 5, 'each discipline is counted once, however many printers list it');
  assert.equal(coverage.printable, 3);
  assert.deepEqual(names(coverage.blocked), ['AS-T1'], 'its template prints on none of the station printers');
  assert.deepEqual(names(coverage.asks), ['MMR'], 'two of the station printers could print it and neither is the default');
});

test('the default printer settles a choice only when the template allows it', () => {
  assert.deepEqual(names(stationCoverage(station({ default_printer_id: 7 }), all).asks), []);
  assert.equal(stationCoverage(station({ default_printer_id: 7 }), all).printable, 4);
  const elsewhere = station({ allowed_printers: [{ id: 2, name: 'WS1' }, { id: 7, name: 'T' }, { id: 1, name: 'XAI' }], default_printer_id: 1 });
  const coverage = stationCoverage(elsewhere, all);
  assert.deepEqual(names(coverage.asks), ['MMR'], 'the default is not one of that template’s printers');
  assert.deepEqual(names(coverage.blocked), []);
  assert.equal(coverage.printable, 4);
});

test('a station limited to projects is judged on those projects only', () => {
  const xai = stationCoverage(station({ projects: [{ id: 2, name: 'XAI' }] }), all);
  assert.equal(xai.total, 2);
  assert.deepEqual(names(xai.blocked), ['AS-T1']);
  assert.deepEqual(names(xai.asks), ['MMR']);
  const nscale = stationCoverage(station({ projects: [{ id: 1, name: 'Nscale' }] }), all);
  assert.deepEqual([nscale.total, nscale.printable, nscale.blocked.length, nscale.asks.length], [3, 3, 0, 0]);
});

test('problems are listed by project, hall and name', () => {
  const lone = station({ allowed_printers: [{ id: 4, name: 'Other' }] });
  assert.deepEqual(names(stationCoverage(lone, all).blocked), ['16K-EW-LS', '16K-EW-LS-Trunk', '8K-IBLFSP', 'AS-T1', 'MMR']);
  assert.equal(stationCoverage(lone, all).printable, 0);
});

test('nothing to print is not a problem', () => {
  assert.deepEqual(stationCoverage(station(), []), { total: 0, printable: 0, asks: [], blocked: [] });
  assert.deepEqual(stationCoverage(station({ projects: [{ id: 5, name: 'Empty' }] }), all), { total: 0, printable: 0, asks: [], blocked: [] });
});

test('the row says how much of its work the station can print', () => {
  assert.equal(coverageLine({ total: 0, printable: 0, asks: [], blocked: [] }), 'No disciplines with a template yet');
  assert.equal(coverageLine({ total: 1, printable: 1, asks: [], blocked: [] }), 'Prints 1 discipline');
  assert.equal(coverageLine({ total: 7, printable: 7, asks: [], blocked: [] }), 'Prints all 7 disciplines');
  assert.equal(coverageLine({ total: 7, printable: 5, asks: [], blocked: [A, B] }), 'Prints 5 of 7 disciplines');
  // A discipline the operator picks a printer for still prints.
  assert.equal(coverageLine({ total: 7, printable: 6, asks: [A], blocked: [] }), 'Prints all 7 disciplines');
  assert.equal(coverageLine({ total: 3, printable: 0, asks: [], blocked: [A, B, C] }), 'Prints none of 3 disciplines');
});

test('problems are grouped by template, with the printers that template prints on', () => {
  const tpl = (id, name) => ({ id, name, main: false });
  const wired = [
    usage(1, [X], { printer_name: 'XAI', templates: [tpl(2, 'R200x150')] }),
    usage(2, [C, BOTH], { printer_name: 'WS1', templates: [tpl(3, 'S200X400VATY'), tpl(4, 'Both')] }),
    usage(5, [X], { printer_name: 'Labeling 2', templates: [tpl(2, 'R200x150')] }),
    usage(7, [B, A, BOTH], { printer_name: 'Printer Test 150', templates: [tpl(1, 'R150x150'), tpl(4, 'Both')] }),
  ];
  assert.deepEqual(coverageGroups([X], wired), [{
    template: 'R200x150', templateId: 2,
    printers: [{ id: 1, name: 'XAI' }, { id: 5, name: 'Labeling 2' }],
    disciplines: [X],
  }]);
  const groups = coverageGroups([B, C, A, BOTH], wired);
  assert.deepEqual(groups.map(group => [group.template, group.disciplines.map(d => d.name)]), [
    ['Both', ['MMR']], ['R150x150', ['16K-EW-LS', '8K-IBLFSP']], ['S200X400VATY', ['16K-EW-LS-Trunk']]]);
  assert.deepEqual(coverageGroups([], wired), []);
  // A template the usage no longer names still gets its row; it just has no link and no printers.
  assert.deepEqual(coverageGroups([disc(50, 'Ghost', 'Nscale', 'H', 'Gone')], wired), [
    { template: 'Gone', templateId: null, printers: [], disciplines: [disc(50, 'Ghost', 'Nscale', 'H', 'Gone')] }]);
});

test('the headline of a station with gaps says what kind and how many', () => {
  assert.equal(gapSummary({ total: 5, printable: 5, asks: [], blocked: [] }), '');
  assert.equal(gapSummary({ total: 5, printable: 4, asks: [], blocked: [X] }), '1 discipline cannot print on this station');
  assert.equal(gapSummary({ total: 5, printable: 3, asks: [], blocked: [X, A] }), '2 disciplines cannot print on this station');
  assert.equal(gapSummary({ total: 5, printable: 4, asks: [BOTH], blocked: [] }), 'Operators choose the printer for 1 discipline');
  assert.equal(gapSummary({ total: 5, printable: 2, asks: [BOTH, A], blocked: [X] }),
    '1 discipline cannot print on this station · operators choose the printer for 2 disciplines');
});

test('names are joined the way a sentence reads', () => {
  assert.equal(listNames([]), '');
  assert.equal(listNames(['WS1']), 'WS1');
  assert.equal(listNames(['WS1', 'XAI']), 'WS1 and XAI');
  assert.equal(listNames(['WS1', 'XAI', 'Kiosk']), 'WS1, XAI and Kiosk');
});

test('a station needs attention when it is enabled and cannot print, or asks, for something', () => {
  const fine = { total: 5, printable: 5, asks: [], blocked: [] };
  assert.equal(needsAttention(station(), fine), false);
  assert.equal(needsAttention(station(), { ...fine, printable: 4, blocked: [X] }), true);
  assert.equal(needsAttention(station(), { ...fine, printable: 4, asks: [BOTH] }), true);
  assert.equal(needsAttention(station({ enabled: false }), { ...fine, printable: 4, blocked: [X] }), false, 'a disabled station prints nothing');
  assert.equal(needsAttention(station(), undefined), false, 'unknown is not a problem');
});
