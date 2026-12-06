/**
 * One way to move around the admin.
 *
 * The rail, the command palette, Overview tiles and every `EntityLink` call
 * `go(target)`. The shell (pages/Admin.vue) registers the function that
 * actually performs a navigation: it validates the target, holds the
 * single-flight lock, awaits the active section's `canLeave()`, rewrites the
 * URL and moves focus. This store only carries the request to the shell and
 * the accepted target on to the section that should act on it, so a section
 * never has to know who the shell is, and the shell never has to know what a
 * section does with an id.
 *
 * No `.vue` import and no `window` access at module level: the store loads in
 * Node for the tests and before the shell exists.
 */
import { defineStore } from "pinia";
import { ref } from "vue";
import {
  DEFAULT_ADMIN_SECTION,
  formatAdminHash,
  parseAdminHash,
  type AdminSectionKey,
  type AdminTarget,
} from "@/data/adminNav";

/** The shell's navigate function: resolves `true` once the target is on screen. */
export type AdminNavigateHandler = (target: AdminTarget) => boolean | Promise<boolean>;
/** The shell's way to make the address bar say `place` without navigating. */
export type AdminSettleHandler = (place: AdminTarget) => void;

/** A target that asks its section to do something beyond being shown. */
function carriesRequest(target: AdminTarget): boolean {
  return target.id !== undefined || target.action !== undefined || target.params !== undefined;
}

export const useAdminNav = defineStore("adminNav", () => {
  /** The last location the shell accepted. */
  const current = ref<AdminTarget>({ section: DEFAULT_ADMIN_SECTION });
  /** An accepted target its section has not acted on yet; see `take()`. */
  const pending = ref<AdminTarget | null>(null);
  /** Deliberately not reactive state: a function has no business in devtools. */
  let handler: AdminNavigateHandler | null = null;
  let addressSettler: AdminSettleHandler | null = null;

  /** `#key/id?params` for a real `<a href>`; relative, so it also opens in a new tab. */
  function href(target: AdminTarget): string {
    return formatAdminHash(target);
  }

  /**
   * Navigate. Resolves `false` when the shell refuses (unsaved changes kept,
   * another navigation in flight) and leaves `current` and `pending` alone.
   */
  async function go(target: AdminTarget): Promise<boolean> {
    // Through the URL form and back, so what a section receives is exactly
    // what it would receive from a reload of the same address.
    const canonical = parseAdminHash(formatAdminHash(target));
    let accepted: boolean;
    if (handler) {
      try {
        accepted = await handler(canonical);
      } catch (error) {
        console.error("[admin] navigation failed", error);
        accepted = false;
      }
    } else {
      // No shell is mounted: do what the plain link this call replaces would do.
      if (typeof window !== "undefined") window.location.hash = formatAdminHash(canonical);
      accepted = true;
    }
    if (!accepted) return false;
    current.value = canonical;
    // A plain section change also clears an older request, so "printer 7"
    // cannot fire the next time Printers happens to be shown.
    pending.value = carriesRequest(canonical) ? canonical : null;
    return true;
  }

  /**
   * Hands the pending target to `section` once; `null` if there is none for it.
   *
   * A create link (`#printers/new`) is a command, not a place. Once its
   * section has it, the location becomes the section itself and the shell is
   * told to say so in the address: otherwise a reload, or Back to that entry,
   * would open the form again long after it was closed. A link to one entity
   * (`#printers/7`) stays: opening it twice shows the same thing.
   */
  function take(section: AdminSectionKey): AdminTarget | null {
    const target = pending.value;
    if (!target || target.section !== section) return null;
    pending.value = null;
    if (target.action === "create") {
      const place: AdminTarget = { section };
      current.value = place;
      addressSettler?.(place);
    }
    return target;
  }

  /**
   * The section on screen makes the address say what it shows (a choice the
   * admin made on the page, e.g. `#printers?group=project`), so a reload or a
   * copied link shows the same. The address is rewritten in place: no
   * navigation, no history entry, nothing pending. Ignored for any section
   * but the current one.
   */
  function settle(place: AdminTarget): void {
    const canonical = parseAdminHash(formatAdminHash(place));
    if (canonical.section !== current.value.section) return;
    current.value = canonical;
    addressSettler?.(canonical);
  }

  /**
   * Shell only. Returns the function that removes the handler again (call it
   * in `onUnmounted`); it also drops a target nobody collected, so it cannot
   * fire on the next visit to the admin.
   */
  function register(next: AdminNavigateHandler, settleAddress?: AdminSettleHandler): () => void {
    handler = next;
    addressSettler = settleAddress ?? null;
    return () => {
      if (handler !== next) return; // a newer shell has already taken over
      handler = null;
      addressSettler = null;
      pending.value = null;
    };
  }

  return { current, pending, go, take, settle, href, register };
});
