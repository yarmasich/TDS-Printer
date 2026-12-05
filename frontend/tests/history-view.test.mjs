/**
 * Print history, the logic behind the page (src/data/history.ts): periods,
 * the two request queries, link parameters, what a row says, the tiles that
 * filter, search over the loaded entries and the operator totals.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HISTORY_PAGE_LIMIT, HISTORY_MAX_LIMIT, HISTORY_PERIODS,
  bucketTotal, entryLinks, entryReason, filterOptions, historyCounts, historyEntriesQuery, historyQuery, historyRow, historyTargetFilters,
  labelEnds, loadedWindow, localInput, operatorIdentity, operatorLabel, operatorOptions, operatorRows, periodPhrase,
  periodSince, searchEntries, sortOperatorRows, statusNote,
} from '../src/data/history.ts';
import { historyDateRange } from '../src/utils/historyDateRange.ts';
import { refusalReason, shortReason } from '../src/data/historyReasons.ts';

const entry = (fields = {}) => ({
  id: 1, ts: '2026-11-18T17:18:47.305861', status: 'ok', error: '', label_kind: 'cable',
  left_text: '', right_text: '', qr_scan: '', media_code: '', printer_model: '', source_reference: '',
  station_id: null, station_name: '', printer_name: '', printer_ip: '', template_name: '',
  project_id: null, project_name: '', operator: '', operator_source: 'manual', operator_verified: false,
  operator_employee_id: null, reason: '', ...fields,
});
const person = (fields = {}) => ({
  operator: 'Alex', operator_source: 'manual', operator_verified: false, operator_employee_id: null,
  last_at: '2026-11-18T17:18:47', attempts: 0, sent: 0, errors: 0, uncertain: 0, ...fields,
});
const NO_FILTERS = { projectId: null, stationId: null, operator: null, status: null };

// ── periods ─────────────────────────────────────────────────────────────────

test('a preset is a From value in the form the date inputs and historyDateRange use', () => {
  const now = new Date(2026, 11, 5, 14, 32, 48);
  assert.equal(localInput(new Date(2026, 0, 3, 9, 7)), '2026-01-03T09:07');
  assert.equal(periodSince('today', now), '2026-12-05T00:00');
  assert.equal(periodSince('7d', now), '2026-11-28T14:32');
  assert.equal(periodSince('30d', now), '2026-11-05T14:32');
  for (const period of ['today', '7d', '30d']) {
    assert.equal(historyDateRange(periodSince(period, now), '').error, '', period);
  }
});

test('all time has no start, and a custom period is left as the admin typed it', () => {
  assert.equal(periodSince('all', new Date()), '');
  assert.equal(periodSince('custom', new Date()), null);
});

test('periods are offered shortest first, custom last, and each has a phrase for the empty state', () => {
  assert.deepEqual(HISTORY_PERIODS.map(p => p.value), ['today', '7d', '30d', 'all', 'custom']);
  assert.deepEqual(HISTORY_PERIODS.map(p => p.label), ['Today', '7 days', '30 days', 'All time', 'Custom']);
  assert.deepEqual(['today', '7d', '30d', 'all', 'custom'].map(periodPhrase),
    ['today', 'in the last 7 days', 'in the last 30 days', '', 'in this period']);
});

// ── the two requests ────────────────────────────────────────────────────────

test('the summary query carries the period and the filters but never the result', () => {
  const range = { since: '2026-11-28T20:32:00.000Z', until: undefined };
  assert.equal(historyQuery(range, NO_FILTERS), 'since=2026-11-28T20%3A32%3A00.000Z');
  assert.equal(
    historyQuery({ since: undefined, until: '2026-12-01T06:00:00.000Z' }, { projectId: 3, stationId: 10, operator: 'api:ACT', status: 'errors' }),
    'until=2026-12-01T06%3A00%3A00.000Z&project_id=3&station_id=10&operator=api%3AACT',
  );
  assert.equal(historyQuery({}, NO_FILTERS), '');
});

test('the entries query adds the limit and the result filter', () => {
  assert.equal(historyEntriesQuery({}, NO_FILTERS, 200), 'limit=200');
  assert.equal(
    historyEntriesQuery({ since: '2026-11-28T20:32:00.000Z' }, { ...NO_FILTERS, projectId: 3, status: 'uncertain' }, 400),
    'limit=400&since=2026-11-28T20%3A32%3A00.000Z&project_id=3&status=uncertain',
  );
});

test('an empty operator is a filter of its own: attempts with no operator recorded', () => {
  assert.equal(historyQuery({}, { ...NO_FILTERS, operator: '' }), 'operator=');
  assert.equal(historyQuery({}, { ...NO_FILTERS, operator: null }), '');
});

test('the list grows 200 at a time up to what the API allows', () => {
  assert.equal(HISTORY_PAGE_LIMIT, 200);
  assert.equal(HISTORY_MAX_LIMIT, 1000);
  assert.deepEqual(loadedWindow(200, 524, 200), { total: 524, hidden: 324, nextLimit: 400 });
  assert.deepEqual(loadedWindow(524, 524, 600), { total: 524, hidden: 0, nextLimit: null });
  assert.deepEqual(loadedWindow(1000, 4210, 1000), { total: 4210, hidden: 3210, nextLimit: null }, 'the API stops at 1000');
  // The two requests are not one snapshot: a print between them must not produce a negative count.
  assert.deepEqual(loadedWindow(12, 11, 200), { total: 12, hidden: 0, nextLimit: null });
});

// ── links into the page ─────────────────────────────────────────────────────

test('a link can preset the result, project, station, operator and period', () => {
  assert.deepEqual(historyTargetFilters({ status: 'error' }),
    { status: 'errors', projectId: null, stationId: null, operator: null, period: null });
  assert.deepEqual(historyTargetFilters({ status: 'uncertain', project: '3', station: '10', operator: ' Alex ', period: '30d' }),
    { status: 'uncertain', projectId: 3, stationId: 10, operator: 'Alex', period: '30d' });
  assert.equal(historyTargetFilters({ status: 'errors' }).status, 'errors');
  assert.equal(historyTargetFilters({ status: 'sent' }).status, 'sent');
  assert.equal(historyTargetFilters({ status: 'denied' }).status, 'denied');
  assert.equal(historyTargetFilters({ project: 3 }).projectId, 3, 'a number is accepted as well as its text');
});

test('anything a link gets wrong is ignored rather than sent to the server', () => {
  const nothing = { status: null, projectId: null, stationId: null, operator: null, period: null };
  assert.deepEqual(historyTargetFilters(undefined), nothing);
  assert.deepEqual(historyTargetFilters({}), nothing);
  assert.deepEqual(historyTargetFilters({ status: 'ok', project: 'abc', station: '-1', operator: '   ', period: 'custom' }), nothing);
  assert.deepEqual(historyTargetFilters({ status: 'toString', project: '3.5', station: '0', period: 'forever' }), nothing);
});

// ── a row ───────────────────────────────────────────────────────────────────

test('a row is titled by the first line of the label and shows the rest beside it', () => {
  const row = historyRow(entry({
    left_text: 'EH1A-R08 - CNR-N1-R01\nSU1 | 16K-EW-LS | CBL# | 1 | 361ft',
    right_text: 'CNR-N1-R01 - EH1A-R08\nSU1 | 16K-EW-LS | CBL# | 1 | 361ft',
  }));
  assert.equal(row.title, 'EH1A-R08 - CNR-N1-R01');
  assert.equal(row.detail, 'SU1 | 16K-EW-LS | CBL# | 1 | 361ft');
  assert.deepEqual([row.status, row.tone, row.problem], ['Sent', 'ok', '']);

  const four = historyRow(entry({ left_text: 'WH1D9-U18-P38/2\nCH1C1-U36-P1/1\n\n 8k-IBLFSP-004 | SU1 \n144S SMF' }));
  assert.equal(four.detail, 'CH1C1-U36-P1/1 · 8k-IBLFSP-004 | SU1 · 144S SMF');
});

test('a QR row shows what the code holds; a row without text still has a title', () => {
  const qr = historyRow(entry({ label_kind: 'qr', template_name: 'QR label', qr_scan: 'FH:PACK:2:BOX:4e45' }));
  assert.deepEqual([qr.title, qr.detail, qr.qr], ['QR label', 'FH:PACK:2:BOX:4e45', true]);
  const bare = historyRow(entry());
  assert.deepEqual([bare.title, bare.detail, bare.qr], ['Cable label', '', false]);
});

test('results use the words the Overview uses, with the reason for anything not sent', () => {
  const words = status => {
    const row = historyRow(entry({ status, error: status === 'ok' ? '' : 'connection_lost' }));
    return [row.status, row.tone, row.problem];
  };
  assert.deepEqual(words('ok'), ['Sent', 'ok', '']);
  assert.deepEqual(words('error'), ['Not sent', 'danger', 'Connection lost']);
  assert.deepEqual(words('uncertain'), ['Unconfirmed', 'warn', 'Connection lost']);
  assert.deepEqual(words('sending'), ['Unconfirmed', 'warn', 'Connection lost']);
  assert.deepEqual(words('denied'), ['Refused', 'muted', 'Connection lost']);
});

test('a refused integration request says why in a sentence, and where to fix it', () => {
  const refused = code => historyRow(entry({ status: 'denied', error: code, operator: 'api:ACT', operator_source: 'api' })).problem;
  assert.equal(refused('binding_not_found'),
    'No discipline in the linked TDS project has the hall and discipline names the request gave. Check them in Projects.');
  assert.equal(refused('binding_missing'),
    'The project is not linked to a TDS project. Link it on the Integrations page.');
  assert.equal(refused('default_missing'),
    'The request named no printer, and the project has no default printer for cable labels. Choose one on the Integrations page.');
  assert.equal(refused('policy_missing'),
    'The integration has no settings for this project yet. Link it and assign printers on the Integrations page.');
  assert.equal(refused('printer_not_allowed'),
    'That printer is not assigned to this project for cable labels. Assign it on the Integrations page.');
  // Every code the server logs on a refused cable label request has its own sentence.
  for (const code of [
    'template_not_found', 'trunk_not_linked', 'trunk_template_not_found', 'trunk_printer_not_allowed',
    'trunk_number_missing', 'trunk_label_not_found', 'trunk_label_ambiguous', 'printer_fault',
  ]) {
    const text = refusalReason(code);
    assert.ok(text && /\.$/.test(text) && !text.includes('_'), `${code}: ${text}`);
  }
  // A code nobody has worded yet is still tidied, as before; a sentence is left alone.
  assert.equal(refusalReason('request_denied'), null);
  assert.equal(refused('request_denied'), 'Request denied');
  assert.equal(refused('Printer offline'), 'Printer offline');
  assert.equal(refusalReason('toString'), null);
});

test('the short form of a reason, for the export: a code tidied, a sentence as it was', () => {
  assert.equal(shortReason('binding_not_found'), 'Binding not found');
  assert.equal(shortReason(' printer offline '), 'Printer offline');
  assert.equal(shortReason('Connection refused by 10.0.0.5:9100'), 'Connection refused by 10.0.0.5:9100');
  assert.equal(shortReason(''), '');
});

test('the request marker the server stores as the reason of an integration request is not shown as one', () => {
  const api = { operator: 'api:ACT', operator_source: 'api', integration_id: 'f3c1', print_purpose: 'cable_labels' };
  assert.equal(entryReason(entry({ ...api, status: 'denied', reason: 'API scoped cable labels' })), '');
  assert.equal(entryReason(entry({ ...api, print_purpose: 'qr_labels', status: 'denied', reason: 'Scoped preparation QR' })), '');
  // A reason someone chose, or one with no integration block beside it, stays.
  assert.equal(entryReason(entry({ reason: ' Damaged label ' })), 'Damaged label');
  assert.equal(entryReason(entry({ reason: 'API batch', operator: 'api:legacy', operator_source: 'api' })), 'API batch');
  assert.equal(entryReason(entry({ reason: 'API scoped cable labels' })), 'API scoped cable labels');
});

test('every status has a sentence that says what it means for the label', () => {
  assert.match(statusNote('ok'), /does not confirm/);
  assert.match(statusNote('error'), /not printed/i);
  assert.match(statusNote('uncertain'), /Check the printer before printing it again/);
  assert.match(statusNote('sending'), /interrupted/);
  assert.match(statusNote('denied'), /before anything was sent to a printer/);
  assert.equal(statusNote('something-new'), '');
});

test('who printed: the name without the key prefix, and how the name is known', () => {
  const who = fields => {
    const row = historyRow(entry(fields));
    return [row.operator, row.identity.label, row.identity.tone];
  };
  assert.deepEqual(who({ operator: 'Abai Omuraliev', operator_source: 'rfid', operator_verified: true }), ['Abai Omuraliev', 'RFID verified', 'ok']);
  assert.deepEqual(who({ operator: 'api:FloorHub scoped', operator_source: 'api' }), ['FloorHub scoped', 'API key', 'info']);
  // Rows written before the source was recorded: the prefix is the only trace.
  assert.deepEqual(who({ operator: 'api:ACT', operator_source: 'manual' }), ['ACT', 'API key', 'info']);
  assert.deepEqual(who({ operator: 'admin', operator_source: 'admin' }), ['admin', 'Admin', 'accent']);
  assert.deepEqual(who({ operator: 'admin', operator_source: 'manual' }), ['admin', 'Typed name', 'muted']);
  assert.deepEqual(who({ operator: '  ' }), ['', 'Not recorded', 'muted']);
  assert.equal(operatorIdentity({ operator: 'Alex', operator_source: 'manual', operator_verified: false }).label, 'Typed name');
});

test('the entry sheet shows one text when both ends match and both ends when they differ', () => {
  assert.deepEqual(labelEnds(entry({ left_text: 'TEXT+12345', right_text: 'TEXT+12345' })),
    [{ heading: 'Label text', text: 'TEXT+12345' }]);
  assert.deepEqual(labelEnds(entry({ left_text: 'A - B\nSU1', right_text: 'B - A\nSU1' })),
    [{ heading: 'Left label', text: 'A - B\nSU1' }, { heading: 'Right label', text: 'B - A\nSU1' }]);
  assert.deepEqual(labelEnds(entry({ left_text: '', right_text: ' only right ' })), [{ heading: 'Label text', text: 'only right' }]);
  assert.deepEqual(labelEnds(entry()), []);
});

// ── tiles ───────────────────────────────────────────────────────────────────

test('the tiles add up: whatever is not sent, failed or unconfirmed was refused', () => {
  const totals = { attempts: 530, sent: 524, errors: 4, uncertain: 0 };
  assert.deepEqual(historyCounts(totals), { all: 530, sent: 524, errors: 4, uncertain: 0, denied: 2 });
  assert.equal(historyCounts(null), null);
  assert.deepEqual(historyCounts({ attempts: 3, sent: 3, errors: 1, uncertain: 0 }).denied, 0, 'never negative');
});

test('the count behind a tile is the size of the list it filters to', () => {
  const totals = { attempts: 530, sent: 524, errors: 4, uncertain: 0 };
  assert.equal(bucketTotal(totals, null), 530);
  assert.equal(bucketTotal(totals, 'sent'), 524);
  assert.equal(bucketTotal(totals, 'errors'), 4);
  assert.equal(bucketTotal(totals, 'uncertain'), 0);
  assert.equal(bucketTotal(totals, 'denied'), 2);
  assert.equal(bucketTotal(null, 'sent'), null);
});

// ── search ──────────────────────────────────────────────────────────────────

test('search matches every word, in any field of the entry, whatever the case', () => {
  const entries = [
    entry({ id: 530, left_text: 'EH1A-R08 - CNR-N1-R01\nSU1 | 361ft', printer_name: 'WS1', station_name: 'Test', project_name: 'Nscale', template_name: 'S200X400VATY' }),
    entry({ id: 514, label_kind: 'qr', qr_scan: 'FH:PACK:2:BOX:4e45', printer_name: 'Plano QR Pallets', operator: 'api:FloorHub', status: 'error', error: 'Check printer before retrying' }),
    entry({ id: 51, right_text: 'TEXT+12345', printer_ip: '192.168.0.250:9100', reason: 'TEST' }),
  ];
  const ids = query => searchEntries(entries, query).map(e => e.id);
  assert.deepEqual(ids(''), [530, 514, 51]);
  assert.deepEqual(ids('   '), [530, 514, 51]);
  assert.deepEqual(ids('eh1a 361FT'), [530]);
  assert.deepEqual(ids('ws1 nscale s200x400vaty test'), [530]);
  assert.deepEqual(ids('plano floorhub'), [514]);
  assert.deepEqual(ids('check printer'), [514]);
  assert.deepEqual(ids('192.168.0.250'), [51]);
  assert.deepEqual(ids('eh1a pallets'), [], 'all words must be in the same entry');
});

test('search finds an entry by the number other screens quote', () => {
  const entries = [entry({ id: 514 }), entry({ id: 51 }), entry({ id: 5140, left_text: 'rack 51' })];
  const ids = query => searchEntries(entries, query).map(e => e.id);
  assert.deepEqual(ids('#514'), [514], '#id is exact');
  assert.deepEqual(ids('#51'), [51]);
  assert.deepEqual(ids('514'), [514, 5140], 'a bare number is ordinary text');
});

// ── operators ───────────────────────────────────────────────────────────────

test('operator filter options: one per name, the selected one always present', () => {
  const people = [
    person({ operator: '', attempts: 368 }),
    person({ operator: 'api:ACT' }),
    person({ operator: 'admin', operator_source: 'manual' }),
    person({ operator: 'admin', operator_source: 'admin' }),
  ];
  assert.deepEqual(operatorOptions(people, null), [
    { value: '', label: 'Not recorded' },
    { value: 'api:ACT', label: 'ACT (API key)' },
    { value: 'admin', label: 'admin' },
  ]);
  assert.deepEqual(operatorOptions([], 'Sam'), [{ value: 'Sam', label: 'Sam' }]);
  assert.deepEqual(operatorOptions(people, 'api:ACT').length, 3);
  assert.equal(operatorLabel(''), 'Not recorded');
});

test('operator totals: one row per identity, refused counted, look-alikes told apart', () => {
  const rows = operatorRows([
    person({ operator: 'Alex', operator_source: 'rfid', operator_verified: true, operator_employee_id: 'e-1', attempts: 10, sent: 9, errors: 1 }),
    person({ operator: 'Alex', attempts: 2, sent: 2 }),
    person({ operator: 'api:FloorHub', operator_source: 'api', attempts: 25, sent: 22, errors: 1 }),
    person({ operator: '', attempts: 1, sent: 1 }),
  ]);
  assert.equal(new Set(rows.map(r => r.key)).size, 4, 'keys are unique even when the name repeats');
  assert.deepEqual(rows.map(r => [r.name, r.identity.label, r.denied]), [
    ['Alex', 'RFID verified', 0], ['Alex', 'Typed name', 0], ['FloorHub', 'API key', 2], ['', 'Not recorded', 0],
  ]);
  assert.deepEqual(rows.map(r => r.filter), ['Alex', 'Alex', 'api:FloorHub', ''], 'the filter is the stored name');
  assert.equal(rows[0].employeeId, 'e-1');
});

test('operator totals sort by any column, ties by name, without touching the input', () => {
  const rows = operatorRows([
    person({ operator: 'Cy', attempts: 5, sent: 5, last_at: '2026-11-01T10:00:00' }),
    person({ operator: 'Al', attempts: 9, sent: 5, errors: 4, last_at: '2026-11-03T10:00:00' }),
    person({ operator: 'Bo', attempts: 7, sent: 6, uncertain: 1, last_at: '2026-11-02T10:00:00' }),
  ]);
  const names = (field, order) => sortOperatorRows(rows, field, order).map(r => r.name);
  assert.deepEqual(names('sent', -1), ['Bo', 'Al', 'Cy']);
  assert.deepEqual(names('errors', -1), ['Al', 'Bo', 'Cy']);
  assert.deepEqual(names('uncertain', -1), ['Bo', 'Al', 'Cy']);
  assert.deepEqual(names('attempts', 1), ['Cy', 'Bo', 'Al']);
  assert.deepEqual(names('lastAt', -1), ['Al', 'Bo', 'Cy']);
  assert.deepEqual(names('name', 1), ['Al', 'Bo', 'Cy']);
  assert.deepEqual(names('name', -1), ['Cy', 'Bo', 'Al']);
  assert.deepEqual(rows.map(r => r.name), ['Cy', 'Al', 'Bo']);
});

// ── project and station filters ─────────────────────────────────────────────

test('a filter lists what exists now plus what the loaded entries still name', () => {
  const current = [{ id: 1, name: 'Nscale' }, { id: 2, name: 'XAI' }];
  const seen = [{ id: 1, name: 'Nscale' }, { id: 9, name: 'Old site' }, { id: null, name: '' }, { id: 9, name: 'Old site' }];
  assert.deepEqual(filterOptions(current, seen, null, 'Project'), [
    { value: 1, label: 'Nscale' }, { value: 2, label: 'XAI' }, { value: 9, label: 'Old site (deleted)' },
  ]);
});

test('a filter never loses the value it is set to', () => {
  assert.deepEqual(filterOptions([{ id: 1, name: 'Nscale' }], [], 7, 'Project'),
    [{ value: 1, label: 'Nscale' }, { value: 7, label: 'Project #7' }]);
  // The list could not be loaded: nothing is called deleted on a guess.
  assert.deepEqual(filterOptions(null, [{ id: 9, name: 'Old site' }, { id: 4, name: '' }], 4, 'Station'),
    [{ value: 9, label: 'Old site' }, { value: 4, label: 'Station #4' }]);
  assert.deepEqual(filterOptions(null, [], null, 'Station'), []);
});

// ── links out of the page ───────────────────────────────────────────────────

const lookups = (fields = {}) => ({
  projects: new Set([1, 2]), stations: new Set([10]),
  printers: new Map([['WS1', 2]]), templates: new Map([['S200X400VATY', 5]]), ...fields,
});

test('an entry links to what it names, by id where it has one and by name where it does not', () => {
  const links = entryLinks(entry({
    project_id: 1, project_name: 'Nscale', station_id: 10, station_name: 'Test',
    printer_name: ' WS1 ', template_name: 'S200X400VATY', integration_id: '096c9ab3-246b',
  }), lookups());
  assert.deepEqual(links, { project: 1, station: 10, printer: 2, template: 5, integration: '096c9ab3-246b' });
});

test('nothing links to a thing that is gone, renamed or was never a thing', () => {
  const none = { project: null, station: null, printer: null, template: null, integration: null };
  // Deleted project and station, a printer since renamed, a template since deleted.
  assert.deepEqual(entryLinks(entry({ project_id: 9, station_id: 77, printer_name: 'Old WS', template_name: 'R150x150' }), lookups()), none);
  // No ids and no names at all (a legacy API row).
  assert.deepEqual(entryLinks(entry(), lookups()), none);
  // "QR label" and "(draft)" are what the server writes when there is no template.
  const synthetic = lookups({ templates: new Map([['QR label', 8], ['(draft)', 9]]) });
  assert.equal(entryLinks(entry({ label_kind: 'qr', template_name: 'QR label' }), synthetic).template, null);
  assert.equal(entryLinks(entry({ template_name: '(draft)' }), synthetic).template, null);
});

test('until the project and station lists have loaded, their names stay plain text', () => {
  const links = entryLinks(entry({ project_id: 1, station_id: 10, printer_name: 'WS1' }), lookups({ projects: null, stations: null }));
  assert.deepEqual([links.project, links.station, links.printer], [null, null, 2]);
});
