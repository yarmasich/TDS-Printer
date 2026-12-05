/**
 * One word and one tone for the result of a print, on every admin page that
 * shows one (src/data/adminResults.ts): Sent, Not sent, Unconfirmed, Refused.
 * The same history row must not be "Failed" on one page and "Not sent" on
 * another, or "Unconfirmed" here and "Unknown" there.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { RESULTS, resultCount, resultOf } from '../src/data/adminResults.ts';
import { printLine } from '../src/data/adminOverview.ts';
import { historyRow } from '../src/data/history.ts';
import { historyOperatorsCsv } from '../src/data/historyCsv.ts';
import { printParts } from '../src/data/apiKeys.ts';
import { qrOutcomeBanner, qrRecentRows } from '../src/data/qrWorkspace.ts';

const WORDS = [
  ['ok', 'Sent', 'ok'],
  ['error', 'Not sent', 'danger'],
  ['uncertain', 'Unconfirmed', 'warn'],
  ['sending', 'Unconfirmed', 'warn'],
  ['denied', 'Refused', 'muted'],
];

const row = (status, extra = {}) => ({
  id: 1, ts: '2026-12-05T08:00:00', status, error: status === 'ok' ? '' : 'connection_lost', label_kind: 'qr',
  left_text: 'A', right_text: 'A', qr_scan: 'PALLET-1', media_code: 'DK-2205', printer_model: '', source_reference: '',
  station_id: null, station_name: '', printer_name: 'Plano QR', printer_ip: '', template_name: '', project_id: null,
  project_name: '', operator: 'admin', operator_source: 'admin', operator_verified: false, operator_employee_id: null,
  reason: '', integration_id: '', external_project_id: '', print_purpose: '', ...extra,
});

test('each stored status has one word and one tone', () => {
  for (const [status, word, tone] of WORDS) {
    assert.deepEqual(resultOf(status), { word, tone }, status);
  }
  assert.equal(resultOf('queued'), null, 'a status this build does not know has no word of its own');
  assert.deepEqual(Object.values(RESULTS).map(r => r.word), ['Sent', 'Not sent', 'Unconfirmed', 'Refused']);
});

test('a count in running text uses the same words, in lower case', () => {
  assert.equal(resultCount(1200, 'sent'), '1,200 sent');
  assert.equal(resultCount(3, 'notSent'), '3 not sent');
  assert.equal(resultCount(1, 'unconfirmed'), '1 unconfirmed');
  assert.equal(resultCount(2, 'refused'), '2 refused');
});

test('Overview, Print history and QR labels give the same row the same word and tone', () => {
  for (const [status, word, tone] of WORDS) {
    const line = printLine(row(status));
    assert.deepEqual([line.status, line.tone], [word, tone], `Overview ${status}`);
    const history = historyRow(row(status));
    assert.deepEqual([history.status, history.tone], [word, tone], `Print history ${status}`);
    const [qr] = qrRecentRows([row(status)]);
    assert.deepEqual([qr.result, qr.tone], [word, tone], `QR labels ${status}`);
  }
});

test('Overview, Print history and QR labels say why a print did not go through in the same words', () => {
  const cases = [
    ['error', 'Brother transport: [Errno 64] Host is down. Nothing sent.', 'The printer did not answer (Host is down). Nothing sent.'],
    ['uncertain', 'Brother transport: timed out. Outcome unknown; check physical label before retrying.',
      'The connection broke while the label was being sent (timed out). Outcome unknown; check physical label before retrying.'],
    ['error', 'send to 10.0.0.5:9100 failed: timed out', 'The printer did not answer (timed out)'],
    ['denied', 'printer_not_allowed', 'That printer is not assigned to this project for cable labels. Assign it on the Integrations page.'],
    ['denied', 'request_denied', 'Request denied'],
    ['sending', '', ''],
    ['ok', 'stale text', ''],
  ];
  for (const [status, error, words] of cases) {
    const source = row(status, { error });
    assert.equal(printLine(source).problem, words, `Overview ${status} ${error}`);
    assert.equal(historyRow(source).problem, words, `Print history ${status} ${error}`);
    assert.equal(qrRecentRows([source])[0].problem, words, `QR labels ${status} ${error}`);
  }
});

test('the QR outcome of the request just sent uses the same words', () => {
  assert.deepEqual([qrOutcomeBanner('sent').chip, qrOutcomeBanner('sent').tone], ['Sent', 'ok']);
  assert.deepEqual([qrOutcomeBanner('error_not_sent').chip, qrOutcomeBanner('error_not_sent').tone], ['Not sent', 'danger']);
  for (const code of ['uncertain', 'unknown', 'in_progress_or_unknown', 'key_conflict']) {
    const banner = qrOutcomeBanner(code);
    assert.deepEqual([banner.chip, banner.tone], ['Unconfirmed', 'warn'], code);
  }
});

test('Legacy API keys count prints in the same words and tones', () => {
  assert.deepEqual(printParts({ attempts: 7, sent: 3, errors: 1, uncertain: 1 }), [
    { text: '3 sent', tone: 'plain' },
    { text: '1 not sent', tone: 'danger' },
    { text: '1 unconfirmed', tone: 'warn' },
    { text: '2 refused', tone: 'muted' },
  ]);
});

test('the operator totals export heads its columns with the same words', () => {
  const [header] = historyOperatorsCsv([]).split('\r\n');
  assert.equal(header, 'Operator,Identity,Employee ID,Sent,Not sent,Unconfirmed,Refused,Attempts,Last attempt (UTC)');
});
