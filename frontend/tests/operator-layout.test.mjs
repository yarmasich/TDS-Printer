/**
 * The layout flags the operator components read (composables/useOperatorLayout.ts):
 * the MEDIA queries of data/operatorShell.ts, live through matchMedia.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createOperatorLayout } from '../src/composables/useOperatorLayout.ts';
import { MEDIA } from '../src/data/operatorShell.ts';

// Like window.matchMedia: every call returns its own list, even for a query
// string another flag shares (floating and desk are the same condition).
function fakeMedia(initial) {
  const all = [];
  const state = { ...initial };
  const match = (query) => {
    const list = new EventTarget();
    list.matches = !!state[query];
    list.media = query;
    list.count = 0;
    const add = list.addEventListener.bind(list), remove = list.removeEventListener.bind(list);
    list.addEventListener = (t, f) => { list.count++; add(t, f); };
    list.removeEventListener = (t, f) => { list.count--; remove(t, f); };
    all.push(list);
    return list;
  };
  const flip = (query, matches) => {
    state[query] = matches;
    for (const list of all.filter(l => l.media === query)) { list.matches = matches; list.dispatchEvent(new Event('change')); }
  };
  return { match, flip, lists: { values: () => all } };
}

test('every flag starts from its media query', () => {
  const media = fakeMedia({ [MEDIA.twoPanes]: true, [MEDIA.desk]: true, [MEDIA.wideBatch]: true });
  const layout = createOperatorLayout(media.match);
  // floating and desk are one condition: a fine pointer on a window 1200px or wider.
  assert.deepEqual({ ...layout.state }, { twoPanes: true, floating: true, touch: false, phone: false, narrow: false, wideBatch: true, desk: true });
  layout.stop();
});

test('the flags follow the window as it changes', () => {
  const media = fakeMedia({ [MEDIA.twoPanes]: true });
  const layout = createOperatorLayout(media.match);
  media.flip(MEDIA.twoPanes, false);
  media.flip(MEDIA.narrow, true);
  assert.equal(layout.state.twoPanes, false);
  assert.equal(layout.state.narrow, true);
  layout.stop();
});

test('stopping removes every listener', () => {
  const media = fakeMedia({});
  const layout = createOperatorLayout(media.match);
  assert.ok([...media.lists.values()].every(l => l.count === 1));
  layout.stop();
  assert.ok([...media.lists.values()].every(l => l.count === 0));
});

test('without matchMedia every flag is false and nothing throws', () => {
  const layout = createOperatorLayout(null);
  assert.equal(Object.values(layout.state).some(Boolean), false);
  layout.stop();
});
