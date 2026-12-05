/**
 * Row actions, one way on every admin list (src/data/adminRowMenu.ts and
 * components/admin/ui/RowMenu.vue): what a row does not show inline is in its
 * "More actions" menu, and a destructive action is always the last item,
 * after a separator, marked as danger.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { rowMenuModel } from '../src/data/adminRowMenu.ts';

const noop = () => {};

test('a destructive item goes last, after a separator, whatever order it was given in', () => {
  const model = rowMenuModel([
    { label: 'Delete template', icon: 'pi pi-trash', danger: true, command: noop },
    { label: 'Duplicate', icon: 'pi pi-copy', command: noop },
  ]);
  assert.deepEqual(model.map(item => (item.separator ? '—' : `${item.label}${item.danger ? ' (danger)' : ''}`)), [
    'Duplicate', '—', 'Delete template (danger)',
  ]);
});

test('a menu that holds only Delete has no separator above it', () => {
  const model = rowMenuModel([{ label: 'Delete hall', icon: 'pi pi-trash', danger: true, command: noop }]);
  assert.deepEqual(model.map(item => item.label ?? '—'), ['Delete hall']);
});

test('a menu with nothing destructive has no separator', () => {
  const model = rowMenuModel([
    { label: 'Check connection', icon: 'pi pi-bolt', command: noop },
    { label: 'Show details', icon: 'pi pi-chevron-down', command: noop },
  ]);
  assert.equal(model.some(item => item.separator), false);
});

test('disabled and command pass through untouched', () => {
  let ran = 0;
  const [item] = rowMenuModel([{ label: 'Delete printer', icon: 'pi pi-trash', danger: true, disabled: true, command: () => ran++ }]);
  assert.equal(item.disabled, true);
  item.command();
  assert.equal(ran, 1);
});

test('a disabled item can carry a note that says why', () => {
  const [item] = rowMenuModel([{ label: 'Delete station…', icon: 'pi pi-trash', danger: true, disabled: true,
    note: "Can't delete the last station", command: noop }]);
  assert.equal(item.note, "Can't delete the last station");
});
