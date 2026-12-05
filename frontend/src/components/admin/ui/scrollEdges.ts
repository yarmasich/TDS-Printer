/**
 * Whether a scroller has more to show before or after what is visible, so
 * the edge that hides something can fade and say so. Without it a list cut
 * exactly between two rows looks complete (the phone menu ended on
 * "Integrations" with "Legacy API keys" out of sight) and a filter strip
 * looks cut off by mistake.
 *
 * Used by the navigation drawer's list and by `SegmentedControl`. The element
 * gets `data-more-start` / `data-more-end`, and its own CSS draws the fade
 * with a mask (only the mask's alpha counts, so it works on glass in both
 * themes).
 */
import { onBeforeUnmount, reactive, watch, type WatchSource } from "vue";

export interface ScrollEdges {
  /** Something is hidden before the visible part (above, or to the left). */
  start: boolean;
  /** Something is hidden after it (below, or to the right). */
  end: boolean;
}

/**
 * `position` is scrollTop or scrollLeft, `visible` the client size and
 * `total` the scroll size, all in px. A remainder within the slack of that
 * side does not count: zoomed and fractional layouts stop a fraction short
 * of the end, and scrolling an item into view does not scroll the
 * scroller's own padding after it. Pass the side's padding plus 1.
 */
export function scrollEdges(
  position: number,
  visible: number,
  total: number,
  slackStart = 1,
  slackEnd = slackStart,
): ScrollEdges {
  return { start: position > slackStart, end: position + visible < total - slackEnd };
}

/**
 * Keeps the edges of `element` current while it exists: on scroll, when it
 * or one of its children changes size, and when children come or go. The
 * element may appear and disappear (a drawer renders its body only while
 * open); with none, both edges are false.
 */
export function useScrollEdges(
  element: WatchSource<HTMLElement | null | undefined>,
  axis: "x" | "y" = "y",
): ScrollEdges {
  const edges = reactive<ScrollEdges>({ start: false, end: false });
  let detach = () => {};

  function attach(el: HTMLElement) {
    const measure = () => {
      const style = getComputedStyle(el);
      const pad = (value: string) => (Number.parseFloat(value) || 0) + 1;
      const next = axis === "x"
        ? scrollEdges(el.scrollLeft, el.clientWidth, el.scrollWidth, pad(style.paddingLeft), pad(style.paddingRight))
        : scrollEdges(el.scrollTop, el.clientHeight, el.scrollHeight, pad(style.paddingTop), pad(style.paddingBottom));
      edges.start = next.start;
      edges.end = next.end;
    };
    el.addEventListener("scroll", measure, { passive: true });
    const resized = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    const observeAll = () => {
      if (!resized) return;
      resized.disconnect();
      resized.observe(el);
      for (const child of el.children) resized.observe(child);
    };
    const changed = typeof MutationObserver === "undefined"
      ? null
      : new MutationObserver(() => { observeAll(); measure(); });
    observeAll();
    changed?.observe(el, { childList: true });
    measure();
    detach = () => {
      el.removeEventListener("scroll", measure);
      resized?.disconnect();
      changed?.disconnect();
    };
  }

  watch(element, el => {
    detach();
    detach = () => {};
    edges.start = false;
    edges.end = false;
    if (el) attach(el);
  }, { immediate: true, flush: "post" });
  onBeforeUnmount(() => detach());

  return edges;
}
