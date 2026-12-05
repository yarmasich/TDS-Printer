import { onActivated, onBeforeUnmount, onDeactivated, onMounted, watch } from "vue";
import type { AdminSectionKey, AdminTarget } from "@/data/adminNav";
import { useAdminNav } from "@/stores/adminNav";

/**
 * Lets a section act on the target that addressed it: `id` (reveal, highlight
 * or open one entity), `action: 'create'` (open the create form) and `params`
 * (apply filters).
 *
 * `handler` runs when the section is mounted, re-entered from `<KeepAlive>`,
 * or targeted while it is already on screen, and only when a target for this
 * section is waiting. Each target is delivered once. The handler is called as
 * soon as the section is on screen, which is usually before its data has
 * loaded, so a handler that needs a row keeps the target and applies it when
 * the list arrives.
 */
export function useAdminTarget(
  section: AdminSectionKey,
  handler: (target: AdminTarget) => void | Promise<void>,
): void {
  const nav = useAdminNav();
  /** False while the section sits deactivated in `<KeepAlive>`. */
  let onScreen = false;

  const report = (error: unknown) => console.error(`[admin] ${section} could not open its target`, error);

  function deliver() {
    if (!onScreen) return;
    const target = nav.take(section);
    if (!target) return;
    try {
      void Promise.resolve(handler(target)).catch(report);
    } catch (error) {
      report(error);
    }
  }

  onMounted(() => { onScreen = true; deliver(); });
  onActivated(() => { onScreen = true; deliver(); });
  onDeactivated(() => { onScreen = false; });
  onBeforeUnmount(() => { onScreen = false; });
  // "Targeted while already on screen": the shell accepts, then the store
  // publishes the target. `post` so the section's DOM is current when we run.
  watch(() => nav.pending, deliver, { flush: "post" });
}

const FLASH_CLASS = "admin-target-flash";
const FLASH_MS = 2400;
const flashTimers = new WeakMap<Element, ReturnType<typeof setTimeout>>();

/**
 * Brings a targeted row or card into view and flashes it (`.admin-target-flash`
 * in style.css). Safe to call again on the same element: the flash restarts.
 * With `prefers-reduced-motion` the element is scrolled to without animation
 * and held highlighted for the same time instead of pulsing.
 */
export function flashAdminTarget(element: Element | null | undefined, options: { scroll?: boolean } = {}): void {
  if (!element) return;
  const reduced = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  if (options.scroll !== false) {
    element.scrollIntoView({ block: "center", behavior: reduced ? "auto" : "smooth" });
  }
  const running = flashTimers.get(element);
  if (running !== undefined) {
    clearTimeout(running);
    element.classList.remove(FLASH_CLASS);
    void (element as HTMLElement).offsetWidth; // restart the CSS animation
  }
  element.classList.add(FLASH_CLASS);
  flashTimers.set(element, setTimeout(() => {
    element.classList.remove(FLASH_CLASS);
    flashTimers.delete(element);
  }, FLASH_MS));
}
