/**
 * How the admin reads a printer's state (src/data/printerStatus.ts): one view
 * for the Printers list, its detail block and the settings dialog, the last
 * SNMP reading kept across a TCP-only bulk check, and the bounded fan-out the
 * store uses to ask every printer.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEVICE_READING_MAX_AGE_MS, deviceFacts, keepPhrases, pingFromStatus, printFailure, printerState, runLimited, withDeviceReading,
} from '../src/data/printerStatus.ts';

const online = (state, extra = {}) => ({
  printer_id: 1, ok: true, ms: 4, error: '', device_status: state ? { state, ...extra } : null,
});
const offline = (error = '[Errno 61] Connection refused') => ({ printer_id: 1, ok: false, ms: null, error, device_status: null });
const busy = (state) => ({
  printer_id: 1, ok: false, ms: null, error: 'Printer busy; status check skipped', device_status: state ? { state } : null,
});

// ── one view of a printer's state ───────────────────────────────────────────

test('a printer never checked, and one being checked, say so without a colour', () => {
  assert.deepEqual(printerState(undefined), { kind: 'unknown', label: 'Not checked', led: 'idle', pulse: false, tone: 'muted', advice: '' });
  assert.deepEqual(printerState(null), { kind: 'checking', label: 'Checking…', led: 'idle', pulse: true, tone: 'muted', advice: '' });
});

test('ready comes from the printer itself; a printer that only answers on the network is online', () => {
  assert.deepEqual(printerState(online('ready')), { kind: 'ready', label: 'Ready', led: 'ok', pulse: false, tone: 'ok', advice: '' });
  const plain = printerState(online(null));
  assert.deepEqual([plain.kind, plain.label, plain.led, plain.tone, plain.advice], ['online', 'Online', 'ok', 'ok', '']);
  const silent = printerState(online('unknown'));
  assert.equal(silent.label, 'Online');
  assert.match(silent.advice, /did not report its state/);
});

test('an offline printer is red and says why, without the errno noise', () => {
  const state = printerState(offline());
  assert.deepEqual([state.kind, state.label, state.led, state.tone, state.pulse], ['offline', 'Offline', 'bad', 'danger', false]);
  assert.equal(state.advice, 'It did not answer on the network (Connection refused).');
  assert.equal(printerState(offline('timed out')).advice, 'It did not answer on the network (timed out).');
  assert.equal(printerState(offline('')).advice, 'It did not answer on the network.');
});

test('a fault reads as the fault and tells the admin what to do, even on a reachable printer', () => {
  const open = printerState(online('cover_open'));
  assert.deepEqual([open.kind, open.label, open.led, open.tone], ['fault', 'Cover open', 'bad', 'danger']);
  assert.equal(open.advice, 'Close the printhead, then print.');
  assert.equal(printerState(online('no_media')).label, 'No labels');
  assert.equal(printerState(online('error')).label, 'Printer error');
  // Found mid-job: TCP was skipped as busy, SNMP still answered.
  assert.equal(printerState(busy('no_media')).label, 'No labels');
});

test('printing and busy are a printer at work: green LED, pulsing, accent chip', () => {
  const printing = printerState(online('busy'));
  assert.deepEqual([printing.kind, printing.label, printing.led, printing.pulse, printing.tone], ['busy', 'Printing', 'ok', true, 'accent']);
  const held = printerState(busy(null));
  assert.deepEqual([held.kind, held.label, held.led, held.pulse, held.tone], ['busy', 'Busy', 'ok', true, 'accent']);
  assert.match(held.advice, /busy/i);
});

test('low supplies keep the state first and turn the LED amber', () => {
  const low = printerState(online('ready', { warnings: ['ribbon_low'] }));
  assert.deepEqual([low.kind, low.label, low.led, low.tone, low.pulse], ['warning', 'Ready · ribbon low', 'warn', 'warn', false]);
  assert.equal(low.advice, 'Printing works. Ribbon is running low.');
  const printingLow = printerState(online('busy', { warnings: ['media_low'] }));
  assert.deepEqual([printingLow.label, printingLow.led, printingLow.pulse, printingLow.tone], ['Printing · labels low', 'warn', true, 'warn']);
});

test('a long state wraps between its phrases, never inside one', () => {
  const nb = '\u00a0';
  assert.equal(keepPhrases('Ready · ribbon low · labels low · maintenance due'), `Ready · ribbon${nb}low · labels${nb}low · maintenance${nb}due`);
  assert.equal(keepPhrases('Cover open'), `Cover${nb}open`);
  assert.equal(keepPhrases('Ready'), 'Ready');
});

// ── the last device reading survives a TCP-only check ───────────────────────

const reading = (state, at, extra = {}) => ({ status: { state, ...extra }, at });

test('a QR (Brother) send failure is worded as a cable one: no errno, the outcome the server gave kept', () => {
  // server/app/printer_brother.py: "Brother transport: <socket error>. Nothing sent." before a byte left.
  assert.equal(printFailure('Brother transport: [Errno 64] Host is down. Nothing sent.'), 'The printer did not answer (Host is down). Nothing sent.');
  assert.equal(printFailure('Brother transport: [Errno 61] Connection refused. Nothing sent.'), 'The printer did not answer (Connection refused). Nothing sent.');
  assert.equal(printFailure('Brother transport: timed out. Nothing sent.'), 'The printer did not answer (timed out). Nothing sent.');
  // Cut off after the first byte: the label may have printed, and the server's warning stays.
  assert.equal(
    printFailure('Brother transport: [Errno 32] Broken pipe. Outcome unknown; check physical label before retrying.'),
    'The connection broke while the label was being sent (Broken pipe). Outcome unknown; check physical label before retrying.');
  assert.equal(
    printFailure('Brother transport: timed out. Outcome unknown; check physical label before retrying.'),
    'The connection broke while the label was being sent (timed out). Outcome unknown; check physical label before retrying.');
  // The queue was full: the server's own sentence already says nothing was sent, once.
  assert.equal(
    printFailure('Brother transport: Printer is busy. Nothing was sent; retry after the current job finishes.. Nothing sent.'),
    'Printer is busy. Nothing was sent; retry after the current job finishes.');
  // No reason at all still says what happened.
  assert.equal(printFailure('Brother transport: . Nothing sent.'), 'The printer did not answer. Nothing sent.');
  // The cable sender's form and anything else are as before.
  assert.equal(printFailure('send to 10.0.0.5:9100 failed: [Errno 64] Host is down'), 'The printer did not answer (Host is down)');
  assert.equal(printFailure('Check printer before retrying'), 'Check printer before retrying');
  for (const text of ['Brother transport', 'Brother transport: Host is down', 'Brother transport mode is off. Nothing sent.']) {
    assert.equal(printFailure(text), text, 'not the server\'s form: left as it is');
  }
});

test('a TCP-only answer keeps the last SNMP reading while the printer still answers', () => {
  const merged = withDeviceReading(online(null), reading('cover_open', 1_000), 31_000);
  assert.equal(merged.device_status.state, 'cover_open');
  assert.equal(printerState(merged).label, 'Cover open');
  assert.equal(merged.ms, 4, 'the fresh answer itself is kept');
  // A busy printer skips TCP; what SNMP said still stands.
  assert.equal(withDeviceReading(busy(null), reading('no_media', 1_000), 2_000).device_status.state, 'no_media');
});

test('the reading is not invented: offline wins, a fresh reading wins, an old one is dropped', () => {
  const stale = reading('cover_open', 1_000);
  assert.equal(withDeviceReading(offline(), stale, 2_000).device_status, null, 'an offline printer is offline');
  assert.equal(withDeviceReading(online('ready'), stale, 2_000).device_status.state, 'ready', 'a new reading replaces the old');
  assert.equal(withDeviceReading(online(null), stale, 1_000 + DEVICE_READING_MAX_AGE_MS + 1).device_status, null, 'too old to trust');
  assert.equal(withDeviceReading(online(null), undefined, 2_000).device_status, null);
  assert.equal(withDeviceReading(null, stale, 2_000), null, 'checking stays checking');
  assert.equal(withDeviceReading(undefined, stale, 2_000), undefined, 'not checked stays not checked');
});

test('merging never changes the ping it was given', () => {
  const ping = online(null);
  withDeviceReading(ping, reading('cover_open', 1_000), 2_000);
  assert.equal(ping.device_status, null);
});

// ── the settings dialog's status check feeds the same state ─────────────────

const status = (over = {}) => ({
  printer_id: 7, online: true, connection_state: 'reachable',
  device_status: { state: 'ready', media_width_mm: 103, media_type: 'continuous', checked_at: '2026-12-05T08:22:47.192298+00:00', warnings: [], counter: 12 },
  snmp_enabled: true, snmp_port: 161, snmp_version: '2c', snmp_source: 'inherited',
  qr_defaults: { media_id: 'DK-2246', label_length_mm: 60 }, ...over,
});

test('a status check reads as a ping: reachable, busy and unreachable', () => {
  const reachable = pingFromStatus(status(), { printer_id: 7, ok: true, ms: 9, error: '' });
  assert.deepEqual([reachable.printer_id, reachable.ok, reachable.ms, reachable.error], [7, true, 9, '']);
  assert.equal(printerState(reachable).label, 'Ready');
  assert.equal(pingFromStatus(status(), undefined).ms, null, 'no latency is made up');

  const held = pingFromStatus(status({ online: false, connection_state: 'busy' }), undefined);
  assert.equal(held.ok, false);
  assert.equal(printerState(held).label, 'Busy');
  const fault = pingFromStatus(status({ online: false, connection_state: 'busy', device_status: { ...status().device_status, state: 'cover_open' } }));
  assert.equal(printerState(fault).label, 'Cover open');

  const gone = pingFromStatus(status({ online: false, connection_state: 'unreachable' }), offline('timed out'));
  assert.equal(printerState(gone).label, 'Offline');
  assert.equal(gone.error, 'timed out', 'the reason the last ping gave is kept');
  assert.equal(printerState(pingFromStatus(status({ online: false, connection_state: 'unreachable' }))).label, 'Offline');
  // An older server sends no connection_state.
  assert.equal(printerState(pingFromStatus(status({ online: false, connection_state: undefined }))).label, 'Offline');
});

// ── what the printer reported, in words ─────────────────────────────────────

test('device facts: detected roll, lifetime length and when it was read', () => {
  const facts = deviceFacts(pingFromStatus(status()));
  assert.deepEqual(facts, { media: '103 mm continuous', counter: '12 m', checkedAt: '2026-12-05T08:22:47.192298+00:00', latency: '' });
  assert.equal(deviceFacts(online('ready')).latency, '4 ms');
  assert.deepEqual(deviceFacts(offline()), { media: '', counter: '', checkedAt: '', latency: '' });
  assert.deepEqual(deviceFacts(undefined), { media: '', counter: '', checkedAt: '', latency: '' });
  assert.equal(deviceFacts(online('ready', { media_width_mm: 62, media_type: 'unknown', counter: 0 })).media, '62 mm');
  assert.equal(deviceFacts(online('ready', { counter: 0 })).counter, '0 m');
  assert.equal(deviceFacts(online('ready', { counter: 1234567 })).counter, '1,234,567 m');
});

// ── asking every printer, a few at a time ───────────────────────────────────

test('runLimited visits every item with at most `limit` running at once', async () => {
  let running = 0;
  let peak = 0;
  const seen = [];
  await runLimited([1, 2, 3, 4, 5, 6, 7], 3, async item => {
    running++;
    peak = Math.max(peak, running);
    await new Promise(resolve => setTimeout(resolve, 2));
    seen.push(item);
    running--;
  });
  assert.equal(peak, 3);
  assert.deepEqual(seen.sort(), [1, 2, 3, 4, 5, 6, 7]);
});

test('runLimited carries on past a worker that throws, and handles an empty list', async () => {
  const seen = [];
  await runLimited([1, 2, 3], 2, async item => {
    if (item === 2) throw new Error('boom');
    seen.push(item);
  });
  assert.deepEqual(seen, [1, 3]);
  await runLimited([], 4, async () => { throw new Error('never called'); });
});
