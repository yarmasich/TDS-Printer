/**
 * Whether a scroller has more to show before or after what is visible
 * (src/components/admin/ui/scrollEdges.ts). The admin fades that edge of the
 * navigation drawer's list and of a filter strip, so a list cut exactly
 * between two rows still says that it continues.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {scrollEdges} from '../src/components/admin/ui/scrollEdges.ts';

test('content that fits has no hidden edge', () => {
  assert.deepEqual(scrollEdges(0, 592, 592), {start: false, end: false});
  assert.deepEqual(scrollEdges(0, 592, 400), {start: false, end: false}, 'shorter than the box');
});

test('at the start, only the far edge hides something', () => {
  // The phone drawer at 390x844: 645px of sections in a 592px list.
  assert.deepEqual(scrollEdges(0, 592, 645), {start: false, end: true});
});

test('in the middle, both edges hide something', () => {
  assert.deepEqual(scrollEdges(20, 592, 645), {start: true, end: true});
});

test('at the end, only the near edge hides something', () => {
  assert.deepEqual(scrollEdges(53, 592, 645), {start: true, end: false});
});

test('a sub-pixel remainder is not "more"', () => {
  // Zoomed or fractional layouts leave scrollTop a fraction short of the end.
  assert.deepEqual(scrollEdges(52.4, 592, 645), {start: true, end: false});
  assert.deepEqual(scrollEdges(0.6, 592, 645), {start: false, end: true});
  assert.deepEqual(scrollEdges(0, 332, 333), {start: false, end: false});
});

test("the scroller's own padding is not \"more\"", () => {
  // Revealing the last option scrolls it into view, not the strip's 3px
  // padding after it: a fade there would sit on the option just chosen.
  assert.deepEqual(scrollEdges(142, 332, 477, 4, 4), {start: true, end: false});
  assert.deepEqual(scrollEdges(2, 332, 477, 4, 4), {start: false, end: true});
  // The drawer's list: 4px of padding above, 12px below.
  assert.deepEqual(scrollEdges(43, 592, 645, 5, 13), {start: true, end: false}, 'only the bottom padding is hidden');
  assert.deepEqual(scrollEdges(4, 592, 645, 5, 13), {start: false, end: true}, 'only the top padding is hidden');
  assert.deepEqual(scrollEdges(30, 592, 645, 5, 13), {start: true, end: true});
});

test('a strip that scrolls sideways reads the same way', () => {
  // The Stations filter strip at 390: 477px of options in 332px.
  assert.deepEqual(scrollEdges(0, 332, 477), {start: false, end: true});
  assert.deepEqual(scrollEdges(145, 332, 477), {start: true, end: false});
});
