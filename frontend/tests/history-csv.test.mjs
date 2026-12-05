/**
 * Print history → Export CSV (src/data/historyCsv.ts). The file is opened in
 * a spreadsheet by people who did not write it, so quoting and formula
 * characters matter as much as the columns.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { csvCell, historyEntriesCsv, historyOperatorsCsv, historyExportName } from '../src/data/historyCsv.ts';
import { operatorRows } from '../src/data/history.ts';

const entry = (fields = {}) => ({
  id: 1, ts: '2026-11-18T17:18:47.305861', status: 'ok', error: '', label_kind: 'cable',
  left_text: '', right_text: '', qr_scan: '', media_code: '', printer_model: '', source_reference: '',
  station_id: null, station_name: '', printer_name: '', printer_ip: '', template_name: '',
  project_id: null, project_name: '', operator: '', operator_source: 'manual', operator_verified: false,
  operator_employee_id: null, reason: '', ...fields,
});

test('a cell is quoted only when it has to be', () => {
  assert.equal(csvCell('WS1'), 'WS1');
  assert.equal(csvCell(42), '42');
  assert.equal(csvCell(''), '');
  assert.equal(csvCell(null), '');
  assert.equal(csvCell(undefined), '');
  assert.equal(csvCell('SU1 | 16K, 361ft'), '"SU1 | 16K, 361ft"');
  assert.equal(csvCell('say "hi"'), '"say ""hi"""');
  assert.equal(csvCell('line one\nline two'), '"line one\nline two"');
  assert.equal(csvCell(' padded '), '" padded "');
});

test('text a spreadsheet would run as a formula is defused', () => {
  assert.equal(csvCell('=HYPERLINK("http://x")'), `"'=HYPERLINK(""http://x"")"`);
  assert.equal(csvCell('+12345'), "'+12345");
  assert.equal(csvCell('-R08'), "'-R08");
  assert.equal(csvCell('@cmd'), "'@cmd");
  assert.equal(csvCell(-5), '-5', 'a real number is left alone');
});

test('entries export: one line per attempt, times in UTC, results in words', () => {
  const csv = historyEntriesCsv([
    entry({
      id: 530, left_text: 'EH1A-R08 - CNR-N1-R01\nSU1 | 361ft', right_text: 'CNR-N1-R01 - EH1A-R08\nSU1 | 361ft',
      station_name: 'Test', printer_name: 'WS1', printer_ip: '172.16.10.29:9100', template_name: 'S200X400VATY',
      project_name: 'Nscale', operator: 'Abai Omuraliev', operator_source: 'rfid', operator_verified: true,
      operator_employee_id: 'abai_omuraliev',
    }),
    entry({
      id: 519, ts: '2026-11-06 16:33:03.804029', status: 'denied', error: 'binding_not_found', reason: 'API scoped cable labels',
      operator: 'api:FloorHub scoped', operator_source: 'api', integration_id: '096c9ab3', external_project_id: '6711e549',
    }),
  ]);
  const lines = csv.split('\r\n');
  assert.equal(lines[0], 'Entry,Time (UTC),Result,Kind,Left label,Right label,QR contents,Operator,Identity,Employee ID,'
    + 'Project,Station,Printer,Printer address,Template,Reason,Problem,Integration,External project,Source reference');
  assert.equal(lines.length, 3, 'a line break inside a label text stays inside its quoted cell');
  assert.ok(csv.includes('530,2026-11-18T17:18:47.305Z,Sent,Cable,"EH1A-R08 - CNR-N1-R01\nSU1 | 361ft","CNR-N1-R01 - EH1A-R08\nSU1 | 361ft",,'
    + 'Abai Omuraliev,RFID verified,abai_omuraliev,Nscale,Test,WS1,172.16.10.29:9100,S200X400VATY,,,,,'));
  assert.ok(csv.endsWith('519,2026-11-06T16:33:03.804Z,Refused,Cable,,,,FloorHub scoped,API key,,,,,,,API scoped cable labels,Binding not found,096c9ab3,6711e549,'));
});

test('operator totals export: the columns of the table, refused included', () => {
  const csv = historyOperatorsCsv(operatorRows([
    { operator: 'api:FloorHub', operator_source: 'api', operator_verified: false, operator_employee_id: null,
      last_at: '2026-11-06T16:33:03.804029+00:00', attempts: 25, sent: 22, errors: 1, uncertain: 0 },
    { operator: '', operator_source: 'manual', operator_verified: false, operator_employee_id: null,
      last_at: '2026-11-18T17:18:47', attempts: 368, sent: 365, errors: 3, uncertain: 0 },
  ]));
  assert.deepEqual(csv.split('\r\n'), [
    'Operator,Identity,Employee ID,Sent,Not sent,Unconfirmed,Refused,Attempts,Last attempt (UTC)',
    'FloorHub,API key,,22,1,0,2,25,2026-11-06T16:33:03.804Z',
    'Not recorded,Not recorded,,365,3,0,0,368,2026-11-18T17:18:47.000Z',
  ]);
});

test('the file is named for what it holds and the day it was made', () => {
  const at = new Date(2026, 11, 5, 9, 7);
  assert.equal(historyExportName('entries', at), 'print-history-entries-2026-12-05.csv');
  assert.equal(historyExportName('operators', at), 'print-history-operators-2026-12-05.csv');
});
