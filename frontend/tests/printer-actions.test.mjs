/**
 * What the Printers page knows before it sends a request
 * (src/data/printerActions.ts): what blocks a delete, which template a test
 * print will use, which saved calibrations an edit would drop, and when a
 * change to or from Brother will be refused.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  brotherSwitchWarning, calibrationWarning, calibrationsAtRisk, deleteBlocked, deleteBlockers, deleteQuestion,
  settingsFormProblems, settingsNumberProblem, testPrintBlocked, testPrintPlan, testPrintQuestion,
} from '../src/data/printerActions.ts';

const printer = (over = {}) => ({
  id: 7, name: 'DP4600H Plano', ip: '172.16.10.71', port: 9100, notes: '', protocol: 'jscript', dpi: 600, model: 'DP4600H',
  material_calibrations: {}, ...over,
});
const usage = (over = {}) => ({ printer_id: 7, printer_name: 'DP4600H Plano', templates: [], disciplines: [], stations: [], integrations: [], ...over });
const tpl = (id, name, main = true) => ({ id, name, main });
const station = (id, name) => ({ id, name, default: false, enabled: true });
const assignment = (project, purpose = 'cable_labels', integration = 'FloorHub') => ({ integration, project, purpose, default: false });

// ── delete ──────────────────────────────────────────────────────────────────

test('templates, stations and integration projects block a delete, as on the server', () => {
  const blockers = deleteBlockers(usage({
    templates: [tpl(1, 'R150x150'), tpl(2, 'R200x150', false)],
    stations: [station(1, 'Plano1')],
    integrations: [assignment('Nscale'), assignment('Nscale'), assignment('XAI', 'qr_labels')],
  }));
  assert.equal(blockers.total, 5);
  assert.deepEqual(blockers.templates.map(t => t.name), ['R150x150', 'R200x150']);
  assert.deepEqual(blockers.stations.map(s => s.name), ['Plano1']);
  assert.deepEqual(blockers.integrations, ['FloorHub · Nscale — cable labels', 'FloorHub · XAI — QR labels'], 'the same assignment is listed once');
});

test('a blocked delete says what still uses the printer, in numbers', () => {
  const all = deleteBlockers(usage({
    templates: [tpl(1, 'R150x150')], stations: [station(1, 'Plano1'), station(2, 'Desk1')],
    integrations: [assignment('Nscale'), assignment('XAI', 'qr_labels')],
  }));
  assert.deepEqual(deleteBlocked(printer(), all), {
    header: 'Can’t delete DP4600H Plano yet',
    text: 'It is still used by 1 template, 2 stations and 2 integration projects. Remove it from each of them, then delete it.',
  });
  assert.equal(deleteBlocked(printer(), deleteBlockers(usage({ stations: [station(1, 'Plano1')] }))).text,
    'It is still used by 1 station. Remove it from that station, then delete it.');
  assert.equal(deleteBlocked(printer(), deleteBlockers(usage({ templates: [tpl(1, 'A'), tpl(2, 'B')] }))).text,
    'It is still used by 2 templates. Remove it from each of them, then delete it.');
});

test('nothing blocks a printer nobody uses, or one whose usage is unknown', () => {
  assert.equal(deleteBlockers(usage()).total, 0);
  assert.deepEqual(deleteBlockers(undefined), { templates: [], stations: [], integrations: [], total: 0 });
  // Disciplines print through a template; they do not block on their own.
  assert.equal(deleteBlockers(usage({ disciplines: [{ id: 1, name: 'D', hall: 'H', project: 'P', template: 'T' }] })).total, 0);
});

test('the delete question names the printer and says what goes with it', () => {
  const plain = deleteQuestion(printer(), true);
  assert.equal(plain.header, 'Delete printer?');
  assert.equal(plain.acceptLabel, 'Delete printer');
  assert.equal(plain.message, 'DP4600H Plano (172.16.10.71:9100) will be removed.\nPrint history keeps its entries.');

  const calibrated = deleteQuestion(printer({ material_calibrations: { R150X150: { x_mm: 0.5, y_mm: 0 }, S200X400VATY: { x_mm: 0, y_mm: -0.3 } } }), true);
  assert.match(calibrated.message, /Its 2 saved calibrations \(R150X150, S200X400VATY\) are deleted with it\./);
  assert.match(deleteQuestion(printer({ material_calibrations: { A: { x_mm: 1, y_mm: 1 } } }), true).message, /Its saved calibration \(A\) is deleted with it\./);
});

test('when the usage could not be loaded the question says the server may still refuse', () => {
  assert.match(deleteQuestion(printer(), false).message, /could not be loaded.*the server will refuse/s);
});

// ── test print ──────────────────────────────────────────────────────────────

test('a test print uses the template whose default printer this is: the lowest id, as the server picks', () => {
  const plan = testPrintPlan(printer(), usage({ templates: [tpl(9, 'A'), tpl(3, 'S200X400VATY'), tpl(1, 'Allowed only', false)] }));
  assert.deepEqual(plan, { kind: 'ready', template: tpl(3, 'S200X400VATY') });
  const question = testPrintQuestion(printer(), plan);
  assert.equal(question.header, 'Print a test label?');
  assert.equal(question.acceptLabel, 'Print test label');
  assert.match(question.message, /DP4600H Plano will print one real label with the template “S200X400VATY”\./);
  assert.match(question.message, /Print history/);
});

test('without the usage the question still asks, and leaves the template to the server', () => {
  const plan = testPrintPlan(printer(), undefined);
  assert.deepEqual(plan, { kind: 'unknown' });
  assert.match(testPrintQuestion(printer(), plan).message, /will print one real label\. The server picks the template/);
});

test('a printer that is only an allowed printer, or on no template, has no test label and says why', () => {
  const allowed = testPrintPlan(printer(), usage({ templates: [tpl(2, 'R200x150', false), tpl(4, 'R200x225', false)] }));
  assert.deepEqual(allowed, { kind: 'not-default', templates: [tpl(2, 'R200x150', false), tpl(4, 'R200x225', false)] });
  const why = testPrintBlocked(printer(), allowed);
  assert.equal(why.header, 'No test label for DP4600H Plano yet');
  assert.match(why.text, /default printer/);

  const none = testPrintPlan(printer(), usage());
  assert.deepEqual(none, { kind: 'no-template' });
  assert.match(testPrintBlocked(printer(), none).text, /No template reaches it yet/);
});

test('a Brother printer has no cable test print: its labels go through QR labels', () => {
  assert.deepEqual(testPrintPlan(printer({ protocol: 'brother_ql', model: 'QL-1110NWBc' }), usage()), { kind: 'qr' });
});

// ── calibrations ────────────────────────────────────────────────────────────

const calibrated = printer({ material_calibrations: { S200X400VATY: { x_mm: 0, y_mm: -0.3 }, R150X150: { x_mm: 0.5, y_mm: 0 } } });

test('changing the model, the address or the port drops the saved calibrations', () => {
  const same = { model: 'DP4600H', ip: '172.16.10.71', port: 9100 };
  assert.deepEqual(calibrationsAtRisk(calibrated, same), []);
  assert.deepEqual(calibrationsAtRisk(calibrated, { ...same, ip: '172.16.10.72' }), ['R150X150', 'S200X400VATY']);
  assert.deepEqual(calibrationsAtRisk(calibrated, { ...same, port: 9101 }), ['R150X150', 'S200X400VATY']);
  assert.deepEqual(calibrationsAtRisk(calibrated, { ...same, model: 'DP4300H' }), ['R150X150', 'S200X400VATY']);
  assert.deepEqual(calibrationsAtRisk(printer(), { ...same, ip: 'x' }), [], 'nothing saved, nothing lost');
  assert.deepEqual(calibrationsAtRisk(undefined, same), []);
});

test('the warning counts the calibrations and names them', () => {
  assert.equal(calibrationWarning([]), '');
  assert.equal(calibrationWarning(['R150X150']),
    'Saving clears the saved calibration for R150X150: it was measured for the current model and address.');
  assert.equal(calibrationWarning(['R150X150', 'S200X400VATY']),
    'Saving clears 2 saved calibrations (R150X150, S200X400VATY): they were measured for the current model and address.');
});

// ── to or from Brother ──────────────────────────────────────────────────────

test('a printer on templates or stations cannot change to or from Brother', () => {
  const bound = usage({ templates: [tpl(1, 'A')], stations: [station(1, 'Plano1'), station(2, 'Desk1')] });
  assert.equal(brotherSwitchWarning('jscript', 'brother_ql', bound),
    'This printer is on 1 template and 2 stations. Reassign them before changing it to or from Brother.');
  assert.equal(brotherSwitchWarning('brother_ql', 'ezpl', usage({ stations: [station(1, 'Plano1')] })),
    'This printer is on 1 station. Reassign it before changing it to or from Brother.');
  assert.equal(brotherSwitchWarning('jscript', 'brother_ql', usage({ templates: [tpl(1, 'A'), tpl(2, 'B')] })),
    'This printer is on 2 templates. Reassign them before changing it to or from Brother.');
});

test('other changes are free, and so is an unbound or unknown printer', () => {
  const bound = usage({ templates: [tpl(1, 'A')] });
  assert.equal(brotherSwitchWarning('jscript', 'ezpl', bound), '');
  assert.equal(brotherSwitchWarning('brother_ql', 'brother_ql', bound), '');
  assert.equal(brotherSwitchWarning('jscript', 'brother_ql', usage()), '');
  assert.equal(brotherSwitchWarning('jscript', 'brother_ql', undefined), '');
  assert.equal(brotherSwitchWarning(undefined, 'brother_ql', bound), '', 'a new printer has nothing bound');
});

// ── the number fields of the settings dialog ────────────────────────────────

test('a number outside what the server accepts blocks Save and says which field, instead of being changed', () => {
  const numbers = (over = {}) => ({ port: 9100, snmp_port: 161, qr_label_length_mm: 60, ...over });
  const all = { snmp: true, qrDefaults: true };
  assert.equal(settingsNumberProblem(numbers(), all), '');
  assert.equal(settingsNumberProblem(numbers({ port: 91000 }), all), 'Enter a port from 1 to 65535.');
  assert.equal(settingsNumberProblem(numbers({ port: 0 }), all), 'Enter a port from 1 to 65535.');
  assert.equal(settingsNumberProblem(numbers({ port: null }), all), 'Enter a port from 1 to 65535.', 'an emptied field');
  assert.equal(settingsNumberProblem(numbers({ port: 65535 }), all), '');
  assert.equal(settingsNumberProblem(numbers({ port: 1 }), all), '');
  assert.equal(settingsNumberProblem(numbers({ snmp_port: 161000 }), all), 'Enter an SNMP port from 1 to 65535.');
  assert.equal(settingsNumberProblem(numbers({ qr_label_length_mm: 20 }), all), 'Enter a default length from 30 to 200 mm.');
  assert.equal(settingsNumberProblem(numbers({ qr_label_length_mm: 2000 }), all), 'Enter a default length from 30 to 200 mm.');
  assert.equal(settingsNumberProblem(numbers({ qr_label_length_mm: 30 }), all), '');
  assert.equal(settingsNumberProblem(numbers({ qr_label_length_mm: 200 }), all), '');
  // In form order: the port comes first.
  assert.equal(settingsNumberProblem(numbers({ port: 0, snmp_port: 0, qr_label_length_mm: 0 }), all), 'Enter a port from 1 to 65535.');
  // A field the form does not show for this model is not the admin's to fix.
  assert.equal(settingsNumberProblem(numbers({ snmp_port: 0, qr_label_length_mm: 0 }), { snmp: false, qrDefaults: false }), '');
});

test('Save reports each missing or refused value under its own field, in form order, as every admin dialog does', () => {
  const ok = {
    name: 'WS1', brand: 'panduit', model: 'DP4300H', validSelection: true, ip: '10.0.0.5', port: 9100, snmp_port: 161, qr_label_length_mm: 60,
  };
  const all = { snmp: true, qrDefaults: true };
  assert.deepEqual(settingsFormProblems(ok, all), []);
  // An empty form: the name and the brand; the model waits for the brand, and the numbers are filled in already.
  assert.deepEqual(settingsFormProblems({ ...ok, name: '  ', brand: null, model: null, validSelection: false, ip: '' }, all), [
    { field: 'name', message: 'Enter a name.' },
    { field: 'brand', message: 'Choose a brand.' },
    { field: 'ip', message: 'Enter the IP address.' },
  ]);
  assert.deepEqual(settingsFormProblems({ ...ok, model: null, validSelection: false }, all), [{ field: 'model', message: 'Choose a printer model.' }]);
  assert.deepEqual(settingsFormProblems({ ...ok, validSelection: false }, all), [
    { field: 'protocol', message: 'Choose a supported protocol and resolution.' },
  ]);
  // Every refused number is named under its own field, not only the first.
  assert.deepEqual(settingsFormProblems({ ...ok, port: 91000, snmp_port: 0, qr_label_length_mm: 20 }, all), [
    { field: 'port', message: 'Enter a port from 1 to 65535.' },
    { field: 'snmp_port', message: 'Enter an SNMP port from 1 to 65535.' },
    { field: 'qr_label_length_mm', message: 'Enter a default length from 30 to 200 mm.' },
  ]);
  // A field the form does not show is not the admin's to fix.
  assert.deepEqual(settingsFormProblems({ ...ok, snmp_port: 0, qr_label_length_mm: 0 }, { snmp: false, qrDefaults: false }), []);
});
