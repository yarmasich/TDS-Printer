/**
 * The operator layout as reactive flags, from the MEDIA queries in
 * data/operatorShell.ts (the same strings the operator block of style.css
 * sizes by). Sizes come from the CSS variables; these flags are for what
 * script has to decide: which component to render (BatchPane or BatchBar),
 * where a sheet opens, what the bar folds into its "…" menu.
 *
 *   const layout = useOperatorLayout();
 *   layout.twoPanes   // Find and This batch side by side
 *   layout.narrow     // under 700px: the bar keeps the mark, the discipline, the LED
 *
 * `floating` is the raw query: on Kiosk the chrome is docked whatever it says.
 * One set of listeners serves the whole app.
 */
import { reactive, readonly } from "vue";
import { MEDIA } from "@/data/operatorShell";

export type OperatorLayout = { -readonly [K in keyof typeof MEDIA]: boolean };
type Match = (query: string) => Pick<MediaQueryList, "matches" | "addEventListener" | "removeEventListener">;

export function createOperatorLayout(match: Match | null) {
  const state = reactive(Object.fromEntries(Object.keys(MEDIA).map((k) => [k, false])) as OperatorLayout);
  const stops: (() => void)[] = [];
  for (const [key, query] of Object.entries(MEDIA) as [keyof OperatorLayout, string][]) {
    let list: ReturnType<Match>;
    try {
      if (!match) continue;
      list = match(query);
    } catch {
      continue;
    }
    const update = () => {
      state[key] = list.matches;
    };
    update();
    list.addEventListener("change", update);
    stops.push(() => list.removeEventListener("change", update));
  }
  return { state: readonly(state), stop: () => stops.splice(0).forEach((s) => s()) };
}

let shared: ReturnType<typeof createOperatorLayout> | null = null;

export function useOperatorLayout(): Readonly<OperatorLayout> {
  if (!shared) {
    const match = typeof window !== "undefined" && typeof window.matchMedia === "function" ? (q: string) => window.matchMedia(q) : null;
    shared = createOperatorLayout(match);
  }
  return shared.state;
}
