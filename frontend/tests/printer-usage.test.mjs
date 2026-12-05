import test from 'node:test';
import assert from 'node:assert/strict';
import { disciplinePlaces, usageSummary } from '../src/data/printerUsage.ts';

const disc = (name, project = 'Nscale Barstow', hall = 'Building 2', template = 'R150X150') => ({ id: 1, name, project, hall, template });
const usage = (over = {}) => ({ printer_id: 1, printer_name: 'P', templates: [], disciplines: [], stations: [], integrations: [], ...over });
const floorhub = (purpose = 'cable_labels', isDefault = true) => ({ integration: 'FloorHub', project: 'Barstow', purpose, default: isDefault });

test('a cable printer says which templates and disciplines print on it, then who may use it', () => {
  const u = usage({
    templates: [{ id: 1, name: 'R150X150_Plano', main: true }],
    disciplines: Array.from({ length: 11 }, (_, i) => disc(`D${i}`)),
    stations: [{ id: 1, name: 'Plano1', default: true, enabled: true }],
    integrations: [floorhub(), floorhub('cable_labels', false)],
  });
  assert.deepEqual(usageSummary(u, 'jscript'), {
    lines: ['R150X150_Plano · 11 disciplines (Nscale Barstow)', 'Station Plano1 · FloorHub'], warning: '' });
});

test('long lists are counted, not spelled out', () => {
  const u = usage({
    templates: ['A', 'B', 'C'].map((name, id) => ({ id, name, main: false })),
    disciplines: [disc('x', 'SpaceX'), disc('y', 'XAI'), disc('z', 'Nscale')],
    stations: ['TDS2', 'Desk1', 'Desk2'].map((name, id) => ({ id, name, default: false, enabled: true })),
  });
  assert.deepEqual(usageSummary(u, 'jscript').lines, ['3 templates · 3 disciplines (3 projects)', '3 stations']);
  const two = usage({ templates: [{ id: 1, name: 'A', main: true }, { id: 2, name: 'B', main: false }],
    disciplines: [disc('x', 'SpaceX'), disc('y', 'XAI')], stations: [{ id: 1, name: 'TDS2', default: false, enabled: true }, { id: 2, name: 'Desk1', default: false, enabled: true }] });
  assert.deepEqual(usageSummary(two, 'jscript').lines, ['A, B · 2 disciplines (SpaceX, XAI)', 'Stations TDS2, Desk1']);
  assert.deepEqual(usageSummary(usage({ templates: [{ id: 1, name: 'A', main: true }], disciplines: [disc('x')] }), 'jscript').lines,
    ['A · 1 discipline (Nscale Barstow)']);
});

test('a cable printer without a template is flagged; a template without disciplines says so', () => {
  assert.deepEqual(usageSummary(usage({ stations: [{ id: 1, name: 'Plano1', default: false, enabled: true }] }), 'jscript'),
    { lines: ['Station Plano1'], warning: "No template — Print and Kiosk can't use it" });
  assert.deepEqual(usageSummary(usage({ templates: [{ id: 1, name: 'A', main: true }] }), 'ezpl').lines, ['A · no disciplines']);
});

test('a QR printer has no templates to miss', () => {
  assert.deepEqual(usageSummary(usage({ integrations: [floorhub('qr_labels')] }), 'brother_ql'),
    { lines: ['FloorHub'], warning: '' });
  assert.deepEqual(usageSummary(undefined, 'jscript'), { lines: [], warning: '' });  // not loaded yet
});

test('disciplines are listed by project and hall, in the order given', () => {
  const u = usage({ disciplines: [disc('16K-EW-HL'), disc('16K-NS-HL'), disc('AS-T1', 'XAI', 'DH26')] });
  assert.deepEqual(disciplinePlaces(u), [
    { place: 'Nscale Barstow › Building 2', names: ['16K-EW-HL', '16K-NS-HL'] },
    { place: 'XAI › DH26', names: ['AS-T1'] }]);
});
