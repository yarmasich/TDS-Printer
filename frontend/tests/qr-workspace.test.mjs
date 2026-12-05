import test from 'node:test';
import assert from 'node:assert/strict';
import {
  QR_CHECKING_BANNER, QR_ROLLS, errorText, qrLabelShape, qrLengthValid, qrLoadedRoll, qrOutcomeBanner, qrPreselect,
  qrPreviewError, qrPreviewFailure, qrPrinterState, qrPrinters, qrProblemBanner, qrRecentRows, qrRollCheck, qrScanSize,
  qrSendFailure, qrSendHint, qrSendReply, qrStep, qrSteps, statusAsPing, utf8Length,
} from '../src/data/qrWorkspace.ts';
import { QrPrintIntent } from '../src/data/qrPrintIntent.ts';

const brother = (id, extra = {}) => ({ id, name: `QR ${id}`, protocol: 'brother_ql', model: 'QL-1110NWBc', ...extra });
const status = (extra = {}, device = {}) => ({
  printer_id: 3, online: true, connection_state: 'reachable',
  device_status: { state: 'ready', media_width_mm: 62, media_type: 'continuous', checked_at: '2026-12-05T08:00:00+00:00', warnings: [], counter: null, ...device },
  snmp_enabled: true, snmp_port: 161, snmp_version: '1', snmp_source: 'inherited',
  qr_defaults: { media_id: 'DK-2205', label_length_mm: 60 }, ...extra,
});

test('only the Brother QL-1110NWBc profile can print QR labels', () => {
  const list = [brother(3), { id: 1, name: 'XAI', protocol: 'jscript', model: 'DP4300H' }, brother(9, { model: 'custom' }), brother(4)];
  assert.deepEqual(qrPrinters(list).map(p => p.id), [3, 4]);
  assert.deepEqual(qrPrinters([]), []);
});

test('the roll list keeps the wording and order the page has always offered', () => {
  assert.deepEqual(QR_ROLLS.map(r => [r.id, r.label]), [
    ['DK-2246', 'DK-2246 · 103 mm continuous'],
    ['DK-2205', 'DK-2205 · 62 mm continuous'],
  ]);
});

test('label length is a whole-range check on a real number, not on what the field happens to hold', () => {
  for (const good of [30, 60, 200, 45.5]) assert.equal(qrLengthValid(good), true);
  for (const bad of [29, 201, 0, -1, NaN, Infinity, '', '60', null, undefined]) assert.equal(qrLengthValid(bad), false);
});

test('the blank plate is drawn in the proportions of the label that would print', () => {
  // 1200 dots across at 300 dpi against 60 mm of length.
  const wide = qrLabelShape('DK-2246', 60);
  assert.equal(wide.widthMm, 103);
  assert.equal(wide.lengthMm, 60);
  assert.ok(Math.abs(wide.ratio - 1200 / (60 * 300 / 25.4)) < 1e-9);
  const narrow = qrLabelShape('DK-2205', 200);
  assert.ok(narrow.ratio < 0.3 && narrow.ratio > 0.29);
  // An unusable length never produces a zero or infinite box.
  for (const bad of ['', 0, NaN, 5000]) {
    const shape = qrLabelShape('DK-2205', bad);
    assert.ok(Number.isFinite(shape.ratio) && shape.ratio > 0);
    assert.equal(shape.lengthMm, null);
  }
});

test('a status read is understood the way a ping is, so both say the same words', () => {
  assert.deepEqual(statusAsPing(status()), {
    printer_id: 3, ok: true, ms: null, error: '', device_status: status().device_status,
  });
  assert.equal(statusAsPing(status({ online: false, connection_state: 'busy' })).error.toLowerCase().includes('busy'), true);
  assert.equal(statusAsPing(status({ online: false, connection_state: 'unreachable' })).ok, false);
});

test('printer state: ready, faults, offline, busy and the two "do not know" cases', () => {
  assert.deepEqual(qrPrinterState({ status: status() }), { led: 'ok', pulse: false, state: 'Ready', detail: '' });
  const cover = qrPrinterState({ status: status({}, { state: 'cover_open' }) });
  assert.deepEqual([cover.led, cover.state], ['bad', 'Cover open']);
  assert.match(cover.detail, /cover/i);
  const empty = qrPrinterState({ status: status({}, { state: 'no_media', media_width_mm: null, media_type: 'none' }) });
  assert.deepEqual([empty.led, empty.state], ['bad', 'No labels']);
  assert.deepEqual(
    [qrPrinterState({ status: status({}, { state: 'error' }) }).led, qrPrinterState({ status: status({}, { state: 'error' }) }).state],
    ['bad', 'Printer error'],
  );
  const offline = qrPrinterState({ status: status({ online: false, connection_state: 'unreachable', device_status: null }) });
  assert.deepEqual([offline.led, offline.state, offline.pulse], ['bad', 'Offline', false]);
  assert.match(offline.detail, /preview/i);
  const busy = qrPrinterState({ status: status({ online: false, connection_state: 'busy', device_status: null }) });
  assert.deepEqual([busy.led, busy.state, busy.pulse], ['ok', 'Busy', true]);
  const printing = qrPrinterState({ status: status({}, { state: 'busy' }) });
  assert.deepEqual([printing.led, printing.state, printing.pulse], ['ok', 'Printing', true]);
  // Reachable, but SNMP said nothing usable: online, never a made-up "Ready".
  const silent = qrPrinterState({ status: status({}, { state: 'unknown', media_width_mm: null, media_type: 'unknown' }) });
  assert.deepEqual([silent.led, silent.state], ['ok', 'Online']);
  assert.match(silent.detail, /state/i);
});

test('before the status read answers, the shell ping fills in; a check in flight pulses', () => {
  const ping = { printer_id: 3, ok: false, ms: null, error: '[Errno 61] Connection refused', device_status: null };
  assert.deepEqual(
    [qrPrinterState({ ping }).led, qrPrinterState({ ping }).state], ['bad', 'Offline'],
  );
  assert.deepEqual(qrPrinterState({ ping, checking: true }).pulse, true);
  assert.deepEqual(qrPrinterState({}), { led: 'idle', pulse: false, state: 'Not checked', detail: '' });
  assert.deepEqual(qrPrinterState({ checking: true }), { led: 'idle', pulse: true, state: 'Checking…', detail: '' });
  assert.deepEqual(qrPrinterState({ ping: null }).state, 'Checking…');
  // The status read is newer than the ping and wins.
  assert.equal(qrPrinterState({ status: status(), ping }).state, 'Ready');
});

test('the loaded roll is named only when the printer reported a width', () => {
  assert.deepEqual(qrLoadedRoll(status().device_status), { known: true, text: '62 mm continuous', roll: 'DK-2205' });
  // Brother reports DK-2246 (sold as 103 mm) as 104.
  assert.deepEqual(qrLoadedRoll({ media_width_mm: 104, media_type: 'continuous' }), { known: true, text: '104 mm continuous', roll: 'DK-2246' });
  assert.deepEqual(qrLoadedRoll({ media_width_mm: 103, media_type: 'continuous' }).roll, 'DK-2246');
  assert.deepEqual(qrLoadedRoll({ media_width_mm: 62, media_type: 'die_cut' }), { known: true, text: '62 mm die-cut', roll: null });
  assert.deepEqual(qrLoadedRoll({ media_width_mm: 29, media_type: 'continuous' }).roll, null);
  for (const nothing of [null, undefined, { media_width_mm: null, media_type: 'unknown' }, { media_width_mm: null, media_type: 'none' }]) {
    assert.deepEqual(qrLoadedRoll(nothing), { known: false, text: '', roll: null });
  }
});

test('the roll check is advice: match, the other supported roll, an unsupported roll, unknown', () => {
  const loaded62 = qrLoadedRoll({ media_width_mm: 62, media_type: 'continuous' });
  const match = qrRollCheck('DK-2205', loaded62);
  assert.deepEqual([match.tone, match.suggest], ['ok', null]);
  assert.match(match.text, /62 mm continuous/);
  const other = qrRollCheck('DK-2246', loaded62);
  assert.deepEqual([other.tone, other.suggest], ['warn', 'DK-2205']);
  assert.match(other.text, /DK-2205/);
  assert.match(other.text, /DK-2246/);
  const odd = qrRollCheck('DK-2205', qrLoadedRoll({ media_width_mm: 29, media_type: 'die_cut' }));
  assert.deepEqual([odd.tone, odd.suggest], ['warn', null]);
  assert.match(odd.text, /29 mm die-cut/);
  const unknown = qrRollCheck('DK-2205', qrLoadedRoll(null));
  assert.deepEqual([unknown.tone, unknown.suggest], ['muted', null]);
  assert.match(unknown.text, /not reported/i);
});

test('QR contents are limited in UTF-8 bytes, which is not the number of characters', () => {
  assert.equal(utf8Length(''), 0);
  assert.equal(utf8Length('PALLET-001'), 10);
  assert.equal(utf8Length('Палета'), 12);
  assert.equal(utf8Length('😀'), 4);
  assert.deepEqual(qrScanSize('a'.repeat(512)), { bytes: 512, over: false });
  assert.deepEqual(qrScanSize('я'.repeat(257)), { bytes: 514, over: true });
  // Leading and trailing spaces are payload: they count and are never trimmed.
  assert.equal(qrScanSize('  A  ').bytes, 5);
});

test('the step shown is the next thing the admin has to do', () => {
  const flow = (extra = {}) => ({ hasScan: false, hasPreview: false, stale: false, sending: false, activeIntent: false, needsCheck: false, ...extra });
  assert.equal(qrStep(flow()), 'compose');
  assert.equal(qrStep(flow({ hasScan: true })), 'preview');
  assert.equal(qrStep(flow({ hasScan: true, stale: true })), 'preview');
  assert.equal(qrStep(flow({ hasScan: true, hasPreview: true })), 'send');
  assert.equal(qrStep(flow({ hasScan: true, hasPreview: true, sending: true })), 'send');
  assert.equal(qrStep(flow({ hasScan: true, hasPreview: true, activeIntent: true, needsCheck: true })), 'check');
  // Not sent: nothing to check, the send is still to do.
  assert.equal(qrStep(flow({ hasScan: true, hasPreview: true, activeIntent: true, needsCheck: false })), 'send');
  const steps = qrSteps(flow({ hasScan: true, hasPreview: true }));
  assert.deepEqual(steps.map(s => [s.key, s.state]), [['compose', 'done'], ['preview', 'done'], ['send', 'current'], ['check', 'todo']]);
  assert.deepEqual(steps.map(s => s.label), ['Compose', 'Preview', 'Send', 'Check']);
});

test('a disabled Send always says why', () => {
  const flow = (extra = {}) => ({ hasScan: true, hasPreview: false, stale: false, sending: false, activeIntent: false, needsCheck: false, ...extra });
  assert.match(qrSendHint(flow({ hasScan: false })), /QR contents/);
  assert.match(qrSendHint(flow()), /preview/i);
  assert.match(qrSendHint(flow({ stale: true })), /changed/i);
  assert.match(qrSendHint(flow({ stale: true })), /again/i);
  // Ready to send: what "sent" will and will not mean.
  assert.match(qrSendHint(flow({ hasPreview: true })), /not confirmed/i);
});

test('a send reply is read once into a code, a message and the history entry', () => {
  const sent = qrSendReply(200, JSON.stringify({ code: 'sent', message: 'Sent to printer; check physical label.', log_id: 482, printer_id: 3, scan: 'X' }));
  assert.deepEqual(sent, { code: 'sent', message: 'Sent to printer; check physical label.', logId: 482, sessionExpired: false });

  const uncertain = qrSendReply(502, JSON.stringify({ detail: { code: 'uncertain', message: 'Printer stopped answering mid-job', log_id: 483, scan: 'X' } }));
  assert.deepEqual(uncertain, { code: 'uncertain', message: 'Printer stopped answering mid-job', logId: 483, sessionExpired: false });

  const notSent = qrSendReply(502, JSON.stringify({ detail: { code: 'error_not_sent', message: 'Connection refused', log_id: 484 } }));
  assert.deepEqual([notSent.code, notSent.message, notSent.logId], ['error_not_sent', 'Connection refused', 484]);

  const conflict = qrSendReply(409, JSON.stringify({ detail: { code: 'in_progress_or_unknown', message: 'Request is in progress or its outcome is unknown' } }));
  assert.deepEqual([conflict.code, conflict.logId], ['in_progress_or_unknown', null]);

  // A Brother transport failure is worded as everywhere else in the admin
  // (Overview, Print history, QR recent): no errno, the outcome sentence kept.
  const brother = qrSendReply(502, JSON.stringify({ detail: { code: 'error_not_sent', message: 'Brother transport: [Errno 64] Host is down. Nothing sent.', log_id: 485 } }));
  assert.equal(brother.message, 'The printer did not answer (Host is down). Nothing sent.');
  const brotherUnsure = qrSendReply(502, JSON.stringify({ detail: { code: 'uncertain', message: 'Brother transport: timed out. Outcome unknown; check physical label before retrying.', log_id: 486 } }));
  assert.equal(brotherUnsure.message, 'The connection broke while the label was being sent (timed out). Outcome unknown; check physical label before retrying.');

  // The wording the page has always used when the server gives none.
  assert.equal(qrSendReply(500, '{}').message, 'Request failed. Check the printer before starting another attempt.');
  assert.equal(qrSendReply(200, '{"code":"queued"}').message, 'No delivery result received. Check the same request before starting another attempt.');
});

test('an expired session or an unreadable reply never claims the label was or was not printed', () => {
  const expired = qrSendReply(401, JSON.stringify({ detail: 'Admin login required' }));
  assert.equal(expired.code, 'unknown');
  assert.equal(expired.sessionExpired, true);
  assert.match(expired.message, /session/i);
  assert.doesNotMatch(expired.message, /check the printer before/i);

  for (const body of ['<html><body>502 Bad Gateway</body></html>', '', 'null', '[]']) {
    const proxy = qrSendReply(502, body);
    assert.equal(proxy.code, 'unknown', body);
    assert.equal(proxy.sessionExpired, false);
  }
  const html = qrSendReply(502, '<html>Bad Gateway</html>');
  assert.match(html.message, /could not be read/i);
  assert.match(html.message, /502/);
  assert.doesNotMatch(html.message, /JSON|token|</i);

  // Whatever the reply, the intent it is recorded on still demands a physical check.
  for (const reply of [expired, html]) {
    const intent = new QrPrintIntent(() => 'k');
    intent.begin({ scan: 'X' });
    intent.record(reply.code);
    assert.equal(intent.requiresCheck, true);
    assert.throws(() => intent.newAttempt(false), /check/i);
  }
});

test('a send that got no reply is described by what is known, not by the browser error text', () => {
  const abort = Object.assign(new Error('signal is aborted without reason'), { name: 'AbortError' });
  assert.match(qrSendFailure(abort), /60 seconds/);
  assert.match(qrSendFailure(abort), /may have been sent/i);
  assert.match(qrSendFailure(new TypeError('Failed to fetch')), /could not be reached/i);
  assert.match(qrSendFailure(new TypeError('Failed to fetch')), /may have been sent/i);
  // Errors raised before anything left the browser keep their own words.
  assert.equal(qrSendFailure(new Error('Start a new label before changing a submitted request.')), 'Start a new label before changing a submitted request.');
  assert.equal(qrSendFailure('odd'), 'odd');
});

test('a failed preview says nothing was printed and names an expired session', () => {
  assert.deepEqual(qrPreviewFailure(400, 'QR cannot fit at the minimum module size; increase label length or reduce payload'),
    { message: 'QR cannot fit at the minimum module size; increase label length or reduce payload', sessionExpired: false });
  const expired = qrPreviewFailure(401, 'Admin login required');
  assert.equal(expired.sessionExpired, true);
  assert.match(expired.message, /session/i);
});

test('a preview that never reached the server says so, in words', () => {
  assert.match(qrPreviewError(new TypeError('Failed to fetch')), /could not be reached/i);
  assert.match(qrPreviewError(new TypeError('Failed to fetch')), /nothing was sent/i);
  assert.equal(qrPreviewError(new Error('Caption cannot fit this label; shorten it or select wider media')),
    'Caption cannot fit this label; shorten it or select wider media');
});

test('a failure with no request behind it gets a banner that promises nothing was printed', () => {
  const preview = qrProblemBanner('preview');
  assert.deepEqual([preview.tone, preview.chip, preview.live, preview.historyStatus], ['danger', 'Preview failed', 'alert', null]);
  assert.match(preview.title, /nothing was sent/i);
  const send = qrProblemBanner('send');
  assert.deepEqual([send.tone, send.chip, send.live], ['danger', 'Not sent', 'alert']);
  const expired = qrProblemBanner('preview', true);
  assert.deepEqual([expired.tone, expired.chip], ['warn', 'Session expired']);
  // Re-asking about a submitted request is announced politely and claims nothing yet.
  assert.deepEqual([QR_CHECKING_BANNER.tone, QR_CHECKING_BANNER.live, QR_CHECKING_BANNER.historyStatus], ['info', 'status', null]);
});

test('monitoring that is switched off is named as the reason the state is unknown', () => {
  const off = qrPrinterState({ status: status({ snmp_enabled: false, device_status: null }) });
  assert.deepEqual([off.led, off.state], ['ok', 'Online']);
  assert.match(off.detail, /monitoring is off/i);
});

test('errors are shown as their message, without the "Error:" prefix', () => {
  assert.equal(errorText(new Error('Check the physical label before starting another attempt.')), 'Check the physical label before starting another attempt.');
  assert.equal(errorText('plain'), 'plain');
  assert.equal(errorText(undefined), 'Something went wrong.');
  assert.equal(errorText(new Error('')), 'Something went wrong.');
});

test('each outcome has its own banner: sent, not sent, and the ones nobody can vouch for', () => {
  const sent = qrOutcomeBanner('sent');
  assert.deepEqual([sent.tone, sent.chip, sent.live, sent.historyStatus], ['ok', 'Sent', 'status', 'sent']);
  const notSent = qrOutcomeBanner('error_not_sent');
  assert.deepEqual([notSent.tone, notSent.chip, notSent.live, notSent.historyStatus], ['danger', 'Not sent', 'alert', 'error']);
  assert.match(notSent.title, /again/i);
  for (const code of ['uncertain', 'unknown', 'in_progress_or_unknown', 'key_conflict']) {
    const banner = qrOutcomeBanner(code);
    assert.deepEqual([banner.tone, banner.live, banner.historyStatus], ['warn', 'alert', 'uncertain'], code);
    assert.match(banner.title, /check|printer|label/i, code);
  }
  const expired = qrOutcomeBanner('unknown', true);
  assert.deepEqual([expired.tone, expired.chip], ['warn', 'Session expired']);
});

test('a printer from a link is selected only when it is a QR printer and nothing is frozen', () => {
  assert.deepEqual(qrPreselect('4', [3, 4], false), { id: 4, note: '' });
  assert.deepEqual(qrPreselect(4, [3, 4], false), { id: 4, note: '' });
  const frozen = qrPreselect('4', [3, 4], true);
  assert.equal(frozen.id, null);
  assert.match(frozen.note, /finish|check/i);
  const foreign = qrPreselect('7', [3, 4], false);
  assert.equal(foreign.id, null);
  assert.match(foreign.note, /QL-1110NWBc/);
  for (const junk of [undefined, null, '', 'abc', '4x', '-1', '0', '1.5']) {
    assert.deepEqual(qrPreselect(junk, [3, 4], false), { id: null, note: '' });
  }
});

test('recent QR labels come from history rows of kind qr, newest first, with a plain result', () => {
  const row = (id, extra = {}) => ({
    id, ts: `2026-12-05T08:0${id}:00`, label_kind: 'qr', qr_scan: `PALLET-${id}`, media_code: 'DK-2205', source_reference: '',
    printer_name: 'Plano QR', operator: 'admin', operator_source: 'admin', status: 'ok', error: '', ...extra,
  });
  const rows = qrRecentRows([
    row(5), { ...row(4), label_kind: 'cable' }, row(3, { status: 'uncertain', error: 'Printer stopped answering' }),
    row(2, { status: 'sending' }), row(1, { status: 'error', error: 'Connection refused', operator_source: 'api', operator: 'FloorHub' }),
  ], 3);
  assert.deepEqual(rows.map(r => r.id), [5, 3, 2]);
  assert.deepEqual(rows.map(r => [r.tone, r.result]), [['ok', 'Sent'], ['warn', 'Unconfirmed'], ['warn', 'Unconfirmed']]);
  assert.deepEqual([rows[0].scan, rows[0].media, rows[0].printer], ['PALLET-5', 'DK-2205', 'Plano QR']);
  assert.equal(rows[1].error, 'Printer stopped answering');
  const failed = qrRecentRows([row(1, { status: 'error', error: 'Connection refused' })])[0];
  assert.deepEqual([failed.tone, failed.result], ['danger', 'Not sent']);
  // Only a supported roll can be offered again.
  assert.equal(qrRecentRows([row(1, { media_code: 'DK-9999' })])[0].media, '');
  assert.deepEqual(qrRecentRows([]), []);
});
