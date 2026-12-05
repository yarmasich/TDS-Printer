/**
 * Which button a "menu" sheet drops from (components/operator/OpSheet.vue):
 * the button that was just pressed to open it, else the focused button (a
 * keyboard press), else the sheet's own anchor in the bar (Ctrl/Cmd+K from
 * the search field). So "Choose site" in the Find pane opens the switcher
 * under itself, and the site chip opens it under the chip.
 *
 * One capture listener for the app records the last press; a press counts
 * for PRESS_MS, which covers a sheet opened after a short await.
 */
const PRESS_MS = 1500;
const PRESSABLE = 'button, a, [role="button"]';

let last: { el: HTMLElement; at: number } | null = null;
let tracking = false;

export function trackPresses(): void {
  if (tracking || typeof document === "undefined") return;
  tracking = true;
  document.addEventListener(
    "pointerdown",
    (event) => {
      const target = event.target instanceof Element ? event.target.closest(PRESSABLE) : null;
      last = target instanceof HTMLElement ? { el: target, at: performance.now() } : null;
    },
    true,
  );
}

function shown(el: Element | null | undefined): el is HTMLElement {
  return el instanceof HTMLElement && el.isConnected && el.getClientRects().length > 0;
}

export function openerFor(anchor?: string): HTMLElement | null {
  const pressed = last && performance.now() - last.at < PRESS_MS ? last.el : null;
  if (shown(pressed)) return pressed;
  const focused = typeof document === "undefined" ? null : document.activeElement;
  if (shown(focused) && focused.matches(PRESSABLE)) return focused;
  const fromBar = anchor && typeof document !== "undefined" ? document.querySelector(anchor) : null;
  return shown(fromBar) ? fromBar : null;
}
