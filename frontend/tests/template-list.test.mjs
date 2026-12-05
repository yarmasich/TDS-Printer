import test from 'node:test';
import assert from 'node:assert/strict';
import {
  deleteQuestion, filterTemplateRows, fontSummary, templateFilterCounts, templatePrinterIds,
  templateRows, templateSize, templateUses, usesSummary,
} from '../src/data/templateList.ts';

const tpl = (over = {}) => ({
  id: 1, name: 'R150x150', printer_id: 7, printer_ids: [7], bytes_per_row: 160, height: 638,
  left_top: 169, left_bottom: 319, left_left: 187.5, left_right: 637.5,
  right_top: 169, right_bottom: 319, right_left: 637.5, right_right: 1087.5,
  gap_top: 0, gap_bottom: 0, gap_left: 0, gap_right: 0, left_text: 'A', right_text: 'B',
  auto_fit: false, min_font_pt: 4, letter_spacing_px: 0, line_spacing_px: null, left_pt: 6, right_pt: 6,
  h_align: 'CENTER', v_align: 'CENTER', font_name: 'Microsoft Sans Serif', font_style: 'Bold',
  left_offset: 0, right_offset: 0, scale_x: 1, mirror_legend: false,
  material_sku: 'R150X150V1T', media_height_mm: 53.975, media_gap_mm: 3.175, ...over,
});
const printer = (id, name, over = {}) => ({ id, name, ip: '127.0.0.1', port: 9100, notes: '', protocol: 'jscript', dpi: 300, model: 'DP4300H', ...over });
const disc = (id, name, template_id, hall = 1) => ({ id, name, template_id, data_hall_id: hall, data_hall_name: hall === 1 ? '8k&16k' : 'DH26' });
const halls = [{ id: 1, project_id: 1, name: '8k&16k' }, { id: 2, project_id: 2, name: 'DH26' }];
const projects = [{ id: 1, name: 'Nscale', require_rfid: false }, { id: 2, name: 'XAI', require_rfid: false }];

test('a template prints on its printer list, or on its single printer when the list is empty', () => {
  assert.deepEqual(templatePrinterIds(tpl({ printer_ids: [1, 5, 6], printer_id: 1 })), [1, 5, 6]);
  assert.deepEqual(templatePrinterIds(tpl({ printer_ids: [], printer_id: 4 })), [4]);
  assert.deepEqual(templatePrinterIds(tpl({ printer_ids: undefined, printer_id: 4 })), [4]);
});

test('the page size is the 300 dpi raster in millimetres, not bytes by pixels', () => {
  assert.equal(templateSize(tpl()), '108.4 × 54.0 mm');
  assert.equal(templateSize(tpl({ bytes_per_row: 160, height: 1238 })), '108.4 × 104.8 mm');
});

test('the font line names the face once and both sizes only when they differ', () => {
  assert.equal(fontSummary(tpl()), 'Microsoft Sans Serif Bold · 6 pt');
  assert.equal(fontSummary(tpl({ left_pt: 6.5, right_pt: 9 })), 'Microsoft Sans Serif Bold · 6.5 / 9 pt');
  assert.equal(fontSummary(tpl({ auto_fit: true, min_font_pt: 4 })), 'Microsoft Sans Serif Bold · up to 6 pt, auto-fit');
});

test('disciplines are grouped by the template they print with, under Project › Hall', () => {
  const uses = templateUses([disc(7, '16K-EW-LS', 1), disc(3, 'AS-T1', 2, 2), disc(9, '8K-NS', 1), disc(4, 'Spare', null)], halls, projects);
  assert.deepEqual(uses.get(1), [
    { id: 7, name: '16K-EW-LS', place: 'Nscale › 8k&16k' },
    { id: 9, name: '8K-NS', place: 'Nscale › 8k&16k' },
  ]);
  assert.deepEqual(uses.get(2), [{ id: 3, name: 'AS-T1', place: 'XAI › DH26' }]);
  assert.equal(uses.has(null), false);
});

test('without halls and projects the place falls back to the hall name on the discipline', () => {
  assert.deepEqual(templateUses([disc(7, '16K-EW-LS', 1)], [], []).get(1), [{ id: 7, name: '16K-EW-LS', place: '8k&16k' }]);
});

test('a row marks the default printer, names missing ones and says who uses the template', () => {
  const uses = templateUses([disc(7, '16K-EW-LS', 1)], halls, projects);
  const [row] = templateRows([tpl({ printer_id: 5, printer_ids: [1, 5, 9] })], [printer(1, 'XAI'), printer(5, 'Labeling 2')], uses);
  assert.deepEqual(row.printers, [
    { id: 1, name: 'XAI', missing: false, isDefault: false },
    { id: 5, name: 'Labeling 2', missing: false, isDefault: true },
    { id: 9, name: 'Printer #9', missing: true, isDefault: false },
  ]);
  assert.deepEqual(row.uses, [{ id: 7, name: '16K-EW-LS', place: 'Nscale › 8k&16k' }]);
  assert.deepEqual(row.issues, ['Printer #9 no longer exists']);
  assert.equal(row.size, '108.4 × 54.0 mm');
  assert.equal(row.font, 'Microsoft Sans Serif Bold · 6 pt');
});

test('a missing printer is not reported while the printer list itself is unknown', () => {
  const [row] = templateRows([tpl()], null, new Map());
  assert.deepEqual(row.printers, [{ id: 7, name: 'Printer #7', missing: false, isDefault: true }]);
  assert.deepEqual(row.issues, []);
});

test('usage stays unknown, not empty, when the disciplines could not be read', () => {
  const [row] = templateRows([tpl()], [printer(7, 'Test 150')], null);
  assert.equal(row.uses, null);
  assert.equal(usesSummary(row.uses), 'Unknown');
  assert.equal(usesSummary([]), 'Not used');
  assert.equal(usesSummary([{ id: 1, name: 'a', place: 'p' }]), '1 discipline');
  assert.equal(usesSummary([{ id: 1, name: 'a', place: 'p' }, { id: 2, name: 'b', place: 'p' }]), '2 disciplines');
});

test('text areas that exceed the page are an issue the editor can repair', () => {
  const legacy = tpl({ name: 'R200X150', material_sku: '', bytes_per_row: 156, height: 862, left_left: 70, left_right: 638, left_top: 170, left_bottom: 325, right_left: 661, right_right: 1261, right_top: 170, right_bottom: 325 });
  const [row] = templateRows([legacy], [printer(7, 'Test 150')], new Map());
  assert.deepEqual(row.issues, ['Text areas exceed the page']);
});

const rows = () => templateRows(
  [tpl(), tpl({ id: 2, name: 'R200x150', material_sku: 'R200X150V1T', printer_id: 1, printer_ids: [1, 5] }), tpl({ id: 3, name: 'Trunk', material_sku: '', printer_id: 9, printer_ids: [9] })],
  [printer(7, 'Printer Test 150'), printer(1, 'XAI'), printer(5, 'Labeling 2')],
  templateUses([disc(7, '16K-EW-LS', 1), disc(8, 'AS-T1', 1, 2)], halls, projects),
);

test('search covers the name, material, printers and the disciplines that use the template', () => {
  const names = (query, filter = 'all') => filterTemplateRows(rows(), query, filter).map(r => r.template.name);
  assert.deepEqual(names(''), ['R150x150', 'R200x150', 'Trunk']);
  assert.deepEqual(names('r200'), ['R200x150']);
  assert.deepEqual(names('  V1T '), ['R150x150', 'R200x150']);
  assert.deepEqual(names('labeling'), ['R200x150']);
  assert.deepEqual(names('as-t1'), ['R150x150']);
  assert.deepEqual(names('xai'), ['R150x150', 'R200x150'], 'a printer named XAI and a project named XAI');
  assert.deepEqual(names('test 150 r150'), ['R150x150'], 'every word must match');
  assert.deepEqual(names('nothing'), []);
});

test('filters split the list into used, unused and needing attention', () => {
  const names = (filter) => filterTemplateRows(rows(), '', filter).map(r => r.template.name);
  assert.deepEqual(names('used'), ['R150x150']);
  assert.deepEqual(names('unused'), ['R200x150', 'Trunk']);
  assert.deepEqual(names('attention'), ['Trunk']);
  assert.deepEqual(templateFilterCounts(rows()), { all: 3, used: 1, unused: 2, attention: 1 });
});

test('unknown usage counts as neither used nor unused', () => {
  const unknown = templateRows([tpl()], [printer(7, 'P')], null);
  assert.deepEqual(templateFilterCounts(unknown), { all: 1, used: 0, unused: 0, attention: 0 });
  assert.deepEqual(filterTemplateRows(unknown, '', 'unused'), []);
});

test('deleting an unused template asks with its name and says what is kept', () => {
  const [, unused] = rows();
  assert.deepEqual(deleteQuestion(unused), {
    blocked: false,
    header: 'Delete template?',
    message: '“R200x150” is not used by any discipline.\nPrinters and their saved calibrations are not affected. Print history is kept.',
    acceptLabel: 'Delete template',
  });
});

test('deleting a template in use is stopped up front and names the disciplines', () => {
  const [used] = rows();
  const question = deleteQuestion(used);
  assert.equal(question.blocked, true);
  assert.equal(question.header, 'Template is in use');
  assert.equal(question.message, '“R150x150” prints 2 disciplines. Give them another template in Projects, then delete it.');
  assert.deepEqual(question.uses.map(u => u.name), ['16K-EW-LS', 'AS-T1']);
});

test('with usage unknown the question says the server will check', () => {
  const [row] = templateRows([tpl()], [printer(7, 'P')], null);
  const question = deleteQuestion(row);
  assert.equal(question.blocked, false);
  assert.match(question.message, /could not be checked/);
});
