import { computed, ref, type ComputedRef } from "vue";
import { useMediaQuery } from "./mediaQuery";

/** Where the admin's choice of rail width is remembered. */
export const RAIL_STORAGE_KEY = "tds-admin-rail";

type RailChoice = "expanded" | "collapsed";

function storedChoice(): RailChoice | null {
  try {
    const value = localStorage.getItem(RAIL_STORAGE_KEY);
    return value === "expanded" || value === "collapsed" ? value : null;
  } catch {
    return null; // storage blocked: the rail still works, it just forgets
  }
}

/**
 * How the shell lays out its navigation.
 *
 * Below 900px there is no rail: a menu button opens the same navigation in a
 * drawer. From 900px the rail is expanded (icons, labels, counts) or
 * collapsed (icons with tooltips). Until the admin picks one, it follows the
 * window: collapsed below 1280px, where the content needs the width more.
 * The first press of the toggle is remembered and wins from then on.
 */
export function useRailState(): {
  /** No rail at all: navigation lives in the drawer. */
  compact: ComputedRef<boolean>;
  collapsed: ComputedRef<boolean>;
  toggle: () => void;
} {
  const narrow = useMediaQuery("(max-width: 899.98px)");
  const roomy = useMediaQuery("(min-width: 1280px)");
  const choice = ref(storedChoice());

  const compact = computed(() => narrow.value);
  const collapsed = computed(() => (choice.value ? choice.value === "collapsed" : !roomy.value));

  function toggle() {
    choice.value = collapsed.value ? "expanded" : "collapsed";
    try {
      localStorage.setItem(RAIL_STORAGE_KEY, choice.value);
    } catch {
      // Kept for this visit only.
    }
  }

  return { compact, collapsed, toggle };
}
