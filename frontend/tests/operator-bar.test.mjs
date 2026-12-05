/**
 * How a page puts its context into the bar (composables/useOperatorBar.ts).
 * App.vue draws one OperatorBar above the page; the page (and a child of it,
 * e.g. the kiosk's PrintPanel) each register the part they know for as long
 * as they are mounted.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { effectScope, ref } from 'vue';
import { provideOperatorBar, useOperatorBar } from '../src/composables/useOperatorBar.ts';

const inScope = (fn) => { const scope = effectScope(); scope.run(fn); return scope; };

test('nothing registered: the bar knows nothing and says so', () => {
  const bar = useOperatorBar();
  assert.equal(bar.value.registered, false);
  assert.equal(bar.value.site, undefined);
});

test('a page registers its part while mounted and it goes with the page', () => {
  const bar = useOperatorBar();
  const openSite = () => {};
  const page = inScope(() => provideOperatorBar(() => ({ site: { state: 'none' }, openSite })));
  assert.equal(bar.value.registered, true);
  assert.deepEqual(bar.value.site, { state: 'none' });
  assert.equal(bar.value.openSite, openSite);
  page.stop();
  assert.equal(bar.value.registered, false);
  assert.equal(bar.value.openSite, undefined);
});

test('parts merge in the order they were registered; a later part wins a key, an undefined value erases nothing', () => {
  const bar = useOperatorBar();
  const kiosk = inScope(() => provideOperatorBar(() => ({ site: { state: 'gone' }, siteLocked: true, hidden: false })));
  const panel = inScope(() => provideOperatorBar(() => ({ destination: { kind: 'choose' }, site: undefined, hidden: true })));
  assert.deepEqual(bar.value.site, { state: 'gone' });
  assert.equal(bar.value.siteLocked, true);
  assert.deepEqual(bar.value.destination, { kind: 'choose' });
  assert.equal(bar.value.hidden, true);
  panel.stop();
  assert.equal(bar.value.hidden, false);
  kiosk.stop();
});

test('the bar follows the page as its state changes', () => {
  const bar = useOperatorBar();
  const count = ref(0);
  const page = inScope(() => provideOperatorBar(() => ({ recent: { attention: count.value, open() {} } })));
  assert.equal(bar.value.recent.attention, 0);
  count.value = 2;
  assert.equal(bar.value.recent.attention, 2);
  page.stop();
});

test('outside a component the caller removes its part with the function it gets back', () => {
  const bar = useOperatorBar();
  const remove = provideOperatorBar(() => ({ changeSite() {} }));
  assert.equal(typeof bar.value.changeSite, 'function');
  remove();
  assert.equal(bar.value.changeSite, undefined);
  assert.equal(bar.value.registered, false);
});
