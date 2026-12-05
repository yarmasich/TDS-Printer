/**
 * How a page puts its context into the bar. App.vue draws one OperatorBar
 * above Print and Kiosk; the page cannot pass it props, so each component that
 * knows part of what the bar shows registers that part for as long as it is
 * mounted:
 *
 *   // KioskPanel (site locked, its own "Change site…", no bar in first-run setup)
 *   provideOperatorBar(() => ({ site: siteForBar.value, siteLocked: true, changeSite, hidden: firstRun.value }));
 *   // PrintPanel (both modes): where the site prints, Recent, the notice row;
 *   // on Print also the site chip and Ctrl/Cmd+K
 *   provideOperatorBar(() => ({ destination: dest.value, openPrinter, recent: {...}, notice: notice.value,
 *                               ...(kiosk ? {} : { site: site.value, openSite }) }));
 *
 * The getter is reactive: the bar follows whatever it reads. Parts merge in
 * the order they were registered (a parent before its child); a later part
 * wins a key it sets, and a key left undefined erases nothing. Registered in
 * a component's setup, a part goes with the component; elsewhere, call the
 * function provideOperatorBar returns.
 *
 * On Kiosk the bar is drawn only once a part is registered, because the old
 * kiosk page draws a bar of its own (see barShown() in data/operatorShell.ts).
 */
import { computed, getCurrentScope, onScopeDispose, shallowReactive, type ComputedRef } from "vue";
import type { BarDestination, BarSite } from "@/data/operatorShell";

export interface OperatorBarNotice {
  /** Drawn on the opaque soft tint of this tone. */
  tone: "danger" | "warn";
  text: string;
  /** The one button ("Try now", "Check again", "Dismiss"); none without it. */
  actionLabel?: string;
  onAction?: () => void;
}

export interface OperatorBarContext {
  /** The site chip; no chip without it. */
  site?: BarSite;
  /** Kiosk: the site is plain text with a lock, not a button. */
  siteLocked?: boolean;
  /** Print: what the site chip and Ctrl/Cmd+K do (open the SiteSwitcher). */
  openSite?: () => void;
  /** The destination chip; no chip without it. */
  destination?: BarDestination;
  /** What tapping the destination chip does (open the PrinterSheet). */
  openPrinter?: () => void;
  /** Recent in the bar (in the "…" menu when narrow); its count is orange while above 0. */
  recent?: { attention: number; open: () => void };
  /** The notice row under the bar, while something is wrong with the place. */
  notice?: OperatorBarNotice | null;
  /** Kiosk menu: "Change site…" (the page asks first and opens its setup). */
  changeSite?: () => void;
  /** No bar at all, e.g. while the kiosk's first-run setup fills the screen. */
  hidden?: boolean;
}

export type OperatorBarState = OperatorBarContext & {
  /** Whether any page has registered a part. */
  registered: boolean;
};

const parts = shallowReactive(new Map<symbol, () => OperatorBarContext>());

const merged = computed<OperatorBarState>(() => {
  const state: OperatorBarContext = {};
  for (const part of parts.values()) {
    for (const [key, value] of Object.entries(part())) {
      if (value !== undefined) (state as Record<string, unknown>)[key] = value;
    }
  }
  return { ...state, registered: parts.size > 0 };
});

/** Registers what this component knows for the bar; returns the function that removes it. */
export function provideOperatorBar(part: () => OperatorBarContext): () => void {
  const key = Symbol("operator-bar");
  parts.set(key, part);
  const remove = () => {
    parts.delete(key);
  };
  if (getCurrentScope()) onScopeDispose(remove);
  return remove;
}

/** What the bar shows: every registered part, merged. */
export function useOperatorBar(): ComputedRef<OperatorBarState> {
  return merged;
}
