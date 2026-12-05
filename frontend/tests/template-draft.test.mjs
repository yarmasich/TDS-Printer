import test from 'node:test';
import assert from 'node:assert/strict';
import {
  allowedAfterToggle, busyReason, duplicateName, nameProblem, previewImpact, testPrinterFor,
} from '../src/data/templateDraft.ts';

const draft = (over = {}) => ({
  name: 'R150x150', printer_id: 7, printer_ids: [7], bytes_per_row: 160, height: 638,
  left_top: 169, left_pt: 6, right_pt: 6, scale_x: 1, left_text: 'A', right_text: 'B',
  material_sku: 'R150X150V1T', ...over,
});

test('renaming a template with a catalog material does not redraw the preview', () => {
  assert.equal(previewImpact(draft(), draft({ name: 'R150x150 Plano' })), 'none');
});

test('without a material the name decides the Turn-Tell rotation, so a rename redraws', () => {
  assert.equal(previewImpact(draft({ material_sku: '' }), draft({ material_sku: '', name: 'R200X150 legacy' })), 'render');
  assert.equal(previewImpact(draft({ material_sku: '' }), draft({ name: 'x' })), 'render', 'the material itself changed');
});

test('the allowed printers and the default printer are not part of the picture', () => {
  assert.equal(previewImpact(draft(), draft({ printer_ids: [7, 2] })), 'none');
  assert.equal(previewImpact(draft(), draft({ printer_id: 2, printer_ids: [7, 2] })), 'none');
  assert.equal(previewImpact(draft({ printer_ids: [7, 2] }), draft({ printer_ids: [7, 2] })), 'none', 'an equal list in a new array');
});

test('character width alone keeps the last frame while the new one renders', () => {
  assert.equal(previewImpact(draft(), draft({ scale_x: 1.2 })), 'width');
  assert.equal(previewImpact(draft(), draft({ scale_x: 1.2, name: 'renamed' })), 'width');
});

test('everything else clears the frame and renders', () => {
  assert.equal(previewImpact(draft(), draft({ left_pt: 7 })), 'render');
  assert.equal(previewImpact(draft(), draft({ left_text: 'C' })), 'render');
  assert.equal(previewImpact(draft(), draft({ scale_x: 1.2, height: 640 })), 'render');
  assert.equal(previewImpact(draft(), draft({ material_sku: 'R200X150V1T' })), 'render');
  assert.equal(previewImpact(draft(), draft()), 'none');
});

const others = [{ id: 1, name: 'R150x150' }, { id: 2, name: 'R200x150' }];

test('a template needs a name the server will accept', () => {
  assert.equal(nameProblem('', others, null), 'Enter a template name.');
  assert.equal(nameProblem('   ', others, null), 'Enter a template name.');
  assert.equal(nameProblem('x'.repeat(201), others, null), 'Use 200 characters or fewer.');
  assert.equal(nameProblem('zz-new', others, null), '');
});

test('a name already taken by another template is caught before saving', () => {
  assert.equal(nameProblem('R200x150', others, null), 'A template named “R200x150” already exists.');
  assert.equal(nameProblem(' R200x150 ', others, 1), 'A template named “R200x150” already exists.', 'the server trims the name');
  assert.equal(nameProblem('R150x150', others, 1), '', 'its own name');
  assert.equal(nameProblem('r200x150', others, null), '', 'names differ by case on the server');
});

test('a copy takes the first free "copy" name', () => {
  assert.equal(duplicateName('R200x150', ['R200x150']), 'R200x150 copy');
  assert.equal(duplicateName('R200x150', ['R200x150', 'R200x150 copy']), 'R200x150 copy 2');
  assert.equal(duplicateName('R200x150', ['R200x150 copy', 'R200x150 copy 2']), 'R200x150 copy 3');
});

test('allowing a printer appends it, disallowing removes it, and neither repeats an id', () => {
  assert.deepEqual(allowedAfterToggle([7], 2, true), [7, 2]);
  assert.deepEqual(allowedAfterToggle([7, 2], 2, true), [7, 2]);
  assert.deepEqual(allowedAfterToggle([7, 2], 7, false), [2]);
  assert.deepEqual(allowedAfterToggle(undefined, 3, true), [3]);
});

test('the test printer follows the default until another allowed printer is chosen', () => {
  assert.equal(testPrinterFor(null, [7, 2], 7), 7);
  assert.equal(testPrinterFor(2, [7, 2], 7), 2);
  assert.equal(testPrinterFor(2, [7], 7), 7, 'the choice was removed from the allowed printers');
  assert.equal(testPrinterFor(null, [], 0), 0);
});

test('a refused navigation says what is still running', () => {
  assert.equal(busyReason({ saving: true, testing: false, calibrating: false }), 'The template is still being saved.');
  assert.equal(busyReason({ saving: false, testing: true, calibrating: false }), 'The test print is still being sent.');
  assert.equal(busyReason({ saving: false, testing: false, calibrating: true }), 'The calibration is still being saved.');
  assert.equal(busyReason({ saving: false, testing: false, calibrating: false }), '');
});
