/**
 * A printer's LED is the one device the admin uses for a printer's state
 * wherever the printer appears: the Printers list, the Overview wall, a
 * station's printer chips and the QR printer picker. For the same reading it
 * must be the same colour on all of them, and it shows the printer's state
 * only: what the setup lacks ("no template yet") is said in words beside it,
 * so the LED never disagrees with the state written next to it.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { printerWall } from '../src/data/adminOverview.ts';
import { printerRows } from '../src/data/printerList.ts';
import { printerState } from '../src/data/printerStatus.ts';
import { printerLed } from '../src/data/stationAdmin.ts';
import { qrPrinterState } from '../src/data/qrWorkspace.ts';

const cable = {
  id: 5, name: 'Printer XAI Labeling 2', ip: '10.0.0.5', port: 9100, notes: '', protocol: 'jscript', dpi: 300, model: 'DP4300M',
  material_calibrations: {}, snmp_enabled: true, snmp_port: 161, qr_media_id: 'DK-2246', qr_label_length_mm: 60,
};
/** A working cable printer nobody can print to yet: no template, no station. */
const gap = { printer_id: 5, printer_name: cable.name, templates: [], disciplines: [], stations: [], integrations: [] };
const reading = (state, warnings = []) => ({
  printer_id: 5, ok: true, ms: 4, error: '', device_status: state ? { state, warnings, media_width_mm: null, media_type: 'unknown' } : null,
});

const READINGS = {
  'not checked': undefined,
  checking: null,
  offline: { printer_id: 5, ok: false, ms: null, error: 'timed out', device_status: null },
  'cover open': reading('cover_open'),
  busy: { printer_id: 5, ok: false, ms: null, error: 'printer busy', device_status: null },
  printing: reading('busy'),
  'printing, labels low': reading('busy', ['media_low']),
  'ready, ribbon low': reading('ready', ['ribbon_low']),
  ready: reading('ready'),
  online: reading(null),
};

test('the same reading lights the same LED on every admin page', () => {
  for (const [name, ping] of Object.entries(READINGS)) {
    const pings = ping === undefined ? {} : { 5: ping };
    const leds = {
      printers: printerRows([cable], pings, { 5: gap }, { stationsExist: true })[0].led,
      overview: printerWall([cable], pings, [gap])[0].printers[0].led,
      stations: printerLed(ping).tone,
      qr: qrPrinterState({ ping }).led,
    };
    const state = printerState(ping).led;
    assert.deepEqual(leds, { printers: state, overview: state, stations: state, qr: state }, name);
  }
});

test('a setup gap is said in words, not on the LED', () => {
  const [row] = printerRows([cable], { 5: READINGS.ready }, { 5: gap }, { stationsExist: true });
  assert.equal(row.led, 'ok');
  assert.deepEqual(row.attention.map(reason => [reason.key, reason.tone]), [['no_template', 'warn'], ['no_station', 'warn']]);
  const tape = printerWall([cable], { 5: READINGS.ready }, [gap])[0].printers[0];
  assert.deepEqual([tape.led, tape.state, tape.detail, tape.gap], ['ok', 'Ready', 'no template yet', true]);
});
