<script setup lang="ts">
/**
 * The admin shell: backdrop, rail (or drawer), top bar, command palette and
 * the content region that holds one section at a time.
 *
 * Everything that changes what is on screen goes through `navigate()` below:
 * the rail, the palette, every `EntityLink`, tile and `store.go()` (it is the
 * handler registered with the nav store), the browser's Back and Forward, a
 * pasted address and `window.location.hash = …` from inside a section.
 */
// The glass skin, first: it ships in this chunk, not in the entry stylesheet Print and Kiosk load,
// and comes before the shell's and the sections' own styles, as it did there.
import "@/admin.css";
import {
  computed, defineAsyncComponent, nextTick, onMounted, onUnmounted, reactive, ref, watch,
  type AsyncComponentLoader, type Component,
} from "vue";
import { useRoute, useRouter } from "vue-router";
import AdminNavDrawer from "@/components/admin/shell/AdminNavDrawer.vue";
import AdminRail from "@/components/admin/shell/AdminRail.vue";
import AdminTopBar from "@/components/admin/shell/AdminTopBar.vue";
import CommandPalette from "@/components/admin/shell/CommandPalette.vue";
import SectionBoundary from "@/components/admin/shell/SectionBoundary.vue";
import SectionError from "@/components/admin/shell/SectionError.vue";
import SectionLoading from "@/components/admin/shell/SectionLoading.vue";
import { useRailState } from "@/components/admin/shell/railState";
import { dismissConfirm } from "@/composables/adminConfirm";
import {
  adminDocumentTitle, adminSection, adminTargetsEqual, formatAdminHash, navigationAddsHistoryEntry, parseAdminHash,
  type AdminSectionKey, type AdminTarget,
} from "@/data/adminNav";
import { startVisibleInterval } from "@/data/visibleInterval";
import { useAdminNav } from "@/stores/adminNav";
import { useAdminOverview } from "@/stores/adminOverview";
import { useAuth } from "@/stores/auth";

// ── sections ────────────────────────────────────────────────────────────────
// Each section is its own chunk, fetched the first time it is opened. One
// that fails to arrive, or throws while starting, is replaced by an error
// with a way to try again; the shell and the other sections carry on.

/** A section key, or the development-only kit gallery. */
type ViewKey = AdminSectionKey | "kit";

interface SectionProblem {
  kind: "load" | "crash";
  detail: string;
  retry: () => void;
}

const problems = reactive<Partial<Record<ViewKey, SectionProblem>>>({});
/** Bumped to remount a section that crashed; part of its `<KeepAlive>` key. */
const generation = reactive<Partial<Record<ViewKey, number>>>({});

const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * The address of the module a failed `import()` asked for, when the browser
 * names it in the error (Chromium and Firefox do) and it is ours.
 */
function failedModuleUrl(error: Error): string | null {
  const named = /dynamically imported module: (\S+)/.exec(error.message)?.[1];
  if (!named) return null;
  try {
    const url = new URL(named, window.location.href);
    return url.origin === window.location.origin ? url.href : null;
  } catch {
    return null;
  }
}

function lazySection(key: ViewKey, loader: AsyncComponentLoader): Component {
  let attempts = 0;
  let failedUrl: string | null = null;
  return defineAsyncComponent({
    // Chromium remembers a module that failed to download for as long as the
    // page lives, so asking for the same address again fails at once without
    // touching the network. A retry therefore asks for the same file under a
    // new query string, which nothing has cached.
    loader: () =>
      failedUrl
        ? import(/* @vite-ignore */ `${failedUrl}${failedUrl.includes("?") ? "&" : "?"}retry=${attempts}`)
        : loader(),
    loadingComponent: SectionLoading,
    delay: 150,
    // Holding on to `retry` instead of failing keeps the same component
    // instance waiting, so trying again needs no remount.
    onError(error, retry) {
      console.error(`[admin] ${key} could not be loaded`, error);
      attempts += 1;
      failedUrl = failedModuleUrl(error) ?? failedUrl;
      problems[key] = {
        kind: "load",
        detail: reason(error),
        retry: () => {
          delete problems[key];
          retry();
        },
      };
    },
  });
}

const SECTIONS: Record<AdminSectionKey, Component> = {
  overview: lazySection("overview", () => import("@/components/admin/OverviewSection.vue")),
  printers: lazySection("printers", () => import("@/components/admin/PrintersSection.vue")),
  templates: lazySection("templates", () => import("@/components/admin/TemplatesSection.vue")),
  projects: lazySection("projects", () => import("@/components/admin/ProjectsTree.vue")),
  stations: lazySection("stations", () => import("@/components/admin/StationsSection.vue")),
  lists: lazySection("lists", () => import("@/components/admin/ListsSection.vue")),
  import: lazySection("import", () => import("@/components/admin/ImportsSection.vue")),
  "qr-labels": lazySection("qr-labels", () => import("@/components/admin/QrLabelsSection.vue")),
  history: lazySection("history", () => import("@/components/admin/HistorySection.vue")),
  integrations: lazySection("integrations", () => import("@/components/admin/IntegrationsSection.vue")),
  "api-keys": lazySection("api-keys", () => import("@/components/admin/ApiKeysSection.vue")),
};

/** `/admin#kit`: every kit component in every state. Development builds only;
 *  a production build drops the import with the branch. */
const KIT: Component | null = import.meta.env.DEV
  ? lazySection("kit", () => import("@/components/admin/ui/KitGallery.vue"))
  : null;
const KIT_HASH = "#kit";

// ── where we are ────────────────────────────────────────────────────────────

const route = useRoute();
const router = useRouter();
const nav = useAdminNav();
const overview = useAdminOverview();
const auth = useAuth();

const shownTarget = () => parseAdminHash(window.location.hash);
const kitAddressed = () => KIT !== null && window.location.hash === KIT_HASH;

/** The location on screen. A bare /admin, and any key that is not one, is Overview. */
const current = ref<AdminTarget>(shownTarget());
const kitShown = ref(kitAddressed());
const active = computed(() => current.value.section);

const viewKey = computed<ViewKey>(() => (kitShown.value ? "kit" : active.value));
const viewComponent = computed(() => (kitShown.value && KIT ? KIT : SECTIONS[active.value]));
const viewLabel = computed(() => (kitShown.value ? "UI kit" : adminSection(active.value).label));
const viewTitle = () => (kitShown.value ? "UI kit — TDS Printer" : adminDocumentTitle(active.value));
const problem = computed(() => problems[viewKey.value]);

const sectionView = ref<{ canLeave?: () => boolean | Promise<boolean> } | null>(null);
const content = ref<HTMLElement | null>(null);

function onCrash(error: unknown) {
  const key = viewKey.value;
  console.error(`[admin] ${key} stopped working`, error);
  problems[key] = {
    kind: "crash",
    detail: reason(error),
    retry: () => {
      delete problems[key];
      generation[key] = (generation[key] ?? 0) + 1;
    },
  };
}

// ── navigation ──────────────────────────────────────────────────────────────

/** True while one navigation is being decided; a second one is refused. */
const navigating = ref(false);
/** Where that navigation is headed, so its own echo from the address bar is ignored. */
let deciding: AdminTarget | null = null;
/** The first call only publishes the address the page was opened on. */
let opened = false;

const address = (target: AdminTarget) => window.location.pathname + window.location.search + formatAdminHash(target);

/** The router numbers the entries of the browser's history; `null` if this one has no number. */
function historyPosition(): number | null {
  const position: unknown = window.history.state?.position;
  return typeof position === "number" ? position : null;
}
/** The history entry that shows `current`. */
let shownAt: number | null = null;

/**
 * After a refusal: when the address bar has already moved (Back, Forward, a
 * pasted hash, `location.hash = …`), put the current location back.
 *
 * Back and Forward moved to another entry of the history, so the way back is
 * to step to the entry we were on, as the browser does itself for a cancelled
 * navigation; overwriting the entry we landed on instead would throw the
 * previous section out of the history, and the next Back would skip it. A
 * typed or assigned hash made an entry of its own (the router gives it the
 * number of the one it came from), and that one is overwritten: through the
 * router, not `history.replaceState`, so its idea of the address stays true.
 */
function restoreUrl() {
  if (kitShown.value || adminTargetsEqual(shownTarget(), current.value)) return;
  const landedOn = historyPosition();
  if (shownAt !== null && landedOn !== null && landedOn !== shownAt) {
    window.history.go(shownAt - landedOn);
    return;
  }
  void router.replace(address(current.value)).catch(() => undefined);
}

/** Asks the section on screen whether it can be left (unsaved changes). */
async function mayLeave(): Promise<boolean> {
  const view = sectionView.value;
  return !view?.canLeave || (await view.canLeave());
}

function focusContent() {
  content.value?.focus({ preventScroll: true });
}

/**
 * The one way to change what the admin shows. Resolves `true` once the target
 * is on screen, `false` when it was refused (another navigation is being
 * decided, or the section kept its unsaved changes); a refusal leaves the
 * screen and the address as they were.
 */
async function navigate(target: AdminTarget): Promise<boolean> {
  // Through the address form and back: validates the key (unknown → Overview)
  // and gives the section exactly what a reload of that address would.
  const next = parseAdminHash(formatAdminHash(target));
  if (navigating.value) {
    restoreUrl();
    return false;
  }
  navigating.value = true;
  deciding = next;
  const first = !opened;
  opened = true;
  try {
    /** The section on screen before this navigation; `null` while the kit is. */
    const shown = kitShown.value ? null : current.value.section;
    const leaving = shown !== next.section;
    if (leaving && !(await mayLeave())) {
      restoreUrl();
      return false;
    }
    // A question the section left open (delete, revoke, disable) goes with
    // it, answered "no". The dialog is the app's, teleported to <body>, so
    // <KeepAlive> would leave it over the next page with its button still
    // acting. Withdrawn before the switch, so focus is not taken from an open
    // modal. A section that must keep its page for a question (Printers)
    // refuses in canLeave above; a "discard changes?" from canLeave is
    // already answered here.
    if (leaving) dismissConfirm();
    current.value = next;
    kitShown.value = false;
    // A new history entry, so Back returns to the previous section (the rules
    // are in navigationAddsHistoryEntry).
    if (navigationAddsHistoryEntry(kitAddressed() ? null : shownTarget(), shown, next)) {
      await router.push(address(next)).catch(() => undefined);
    }
    document.title = viewTitle();
    shownAt = historyPosition();
    if (first) return true;
    // Counts in the rail follow what was just created or deleted elsewhere.
    if (leaving) void overview.refresh();
    await nextTick();
    focusContent();
    if (leaving) window.scrollTo({ top: 0 });
    return true;
  } catch (error) {
    console.error("[admin] navigation failed", error);
    restoreUrl();
    return false;
  } finally {
    navigating.value = false;
    deciding = null;
  }
}

/**
 * The address changed without `navigate()`: the browser's Back or Forward, a
 * typed or pasted hash, a plain `<a href="#key">`, `location.hash = …` in a
 * section, or a router link. Runs for both the native `hashchange` event and
 * the router's own view of the address; whichever comes second finds the
 * work done.
 */
function onAddressChange() {
  if (route.name !== "admin") return; // the admin is being left; the hash is no longer ours
  if (kitAddressed()) {
    if (!kitShown.value) dismissConfirm(); // the section's question goes with it, as in navigate()
    kitShown.value = true;
    document.title = viewTitle();
    shownAt = historyPosition();
    return;
  }
  const next = shownTarget();
  if (deciding && adminTargetsEqual(next, deciding)) return;
  if (!kitShown.value && adminTargetsEqual(next, current.value)) return;
  void nav.go(next);
}

/**
 * A section has taken a create link (`#printers/new`): the address goes back
 * to the section, in place. The entry is rewritten, not added to, so Back
 * still leaves for wherever the admin came from.
 */
function settleAddress(place: AdminTarget) {
  if (kitShown.value || place.section !== current.value.section) return;
  current.value = place;
  if (!adminTargetsEqual(shownTarget(), place)) void router.replace(address(place)).catch(() => undefined);
}

const unregister = nav.register(navigate, settleAddress);
// The router sets "Admin — TDS Printer" after each of its navigations, hash
// changes included; this runs after it and names the section again.
const stopTitling = router.afterEach(to => {
  if (to.name === "admin") document.title = viewTitle();
});
watch(() => route.fullPath, onAddressChange);

// ── chrome: rail, drawer, palette ───────────────────────────────────────────

const { compact, collapsed, toggle: toggleRail } = useRailState();
const drawerOpen = ref(false);
const paletteOpen = ref(false);
const topBar = ref<{ focusMenu: () => void } | null>(null);

/** The drawer has gone. If nothing took focus meanwhile (no navigation, no
 *  palette), it goes back to the button that opened the drawer. */
function onDrawerHidden() {
  if (!document.activeElement || document.activeElement === document.body) topBar.value?.focusMenu();
}

watch(compact, isCompact => {
  if (!isCompact) drawerOpen.value = false; // the rail is back; the drawer has no button any more
});

function openPalette() {
  if (navigating.value) return; // a "discard changes?" question is open
  drawerOpen.value = false;
  paletteOpen.value = true;
}

/** A dialog or drawer of a section is open and holds the screen. (An empty
 *  mask is one a suspended tablet never finished closing; it holds nothing.) */
const sectionModalOpen = () => document.querySelector(".p-dialog-mask > *, .p-drawer-mask > *") !== null;

function onShortcut(event: KeyboardEvent) {
  // `code` as well: on a non-Latin layout the K key does not produce "k".
  const isK = event.code === "KeyK" || event.key?.toLowerCase() === "k";
  if (!isK || !(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
  event.preventDefault();
  if (event.repeat) return;
  if (paletteOpen.value) {
    paletteOpen.value = false;
    return;
  }
  // Modal means modal: going elsewhere from under an open form would leave
  // it floating over the next page. The shell's own drawer just gives way.
  if (!drawerOpen.value && sectionModalOpen()) return;
  openPalette();
}

/**
 * A focused PrimeVue Select keeps Escape to itself even while its list is
 * closed: it stops the event, so the dialog or drawer around it never hears
 * the key and cannot be closed from that field. Seen here first (capture):
 * with the list closed, the overlay gets a copy of the key on the document,
 * where PrimeVue's Dialog and Drawer listen, and closes the way it does from
 * any other field (through `update:visible`, so a section's "discard
 * changes?" question still runs). With the list open the key is the Select's.
 */
function onEscapeInSelect(event: KeyboardEvent) {
  if (event.key !== "Escape" || !event.isTrusted) return;
  const box = (event.target as Element | null)?.closest?.('[role="combobox"]');
  if (!box || box.getAttribute("aria-expanded") === "true") return;
  if (!box.closest(".p-dialog, .p-drawer")) return;
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true }));
}

/** The admin's name from the session token, for "Signed in as …". Display only. */
const user = computed(() => {
  try {
    const payload = JSON.parse(atob((auth.token ?? "").split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/")));
    return typeof payload.sub === "string" ? payload.sub : "";
  } catch {
    return "";
  }
});

async function signOut() {
  if (navigating.value) return;
  // Ask before the session is dropped: answering "keep editing" afterwards
  // would leave the editor open with nothing to save to.
  navigating.value = true;
  try {
    if (!(await mayLeave())) return;
  } finally {
    navigating.value = false;
  }
  auth.logout();
  await router.push("/admin/login");
}

// ── lifecycle ───────────────────────────────────────────────────────────────

let stopRefreshing = () => {};

function refreshOverview() {
  void overview.refresh();
  void overview.refreshPrinters();
}

onMounted(() => {
  window.addEventListener("hashchange", onAddressChange);
  window.addEventListener("keydown", onShortcut);
  window.addEventListener("keydown", onEscapeInSelect, true);
  document.title = viewTitle();
  shownAt = historyPosition();
  // Publishes the opening address to the store, and through it to the section.
  if (kitShown.value) opened = true;
  else void nav.go(current.value);
  refreshOverview();
  stopRefreshing = startVisibleInterval(refreshOverview, 60_000);
});
onUnmounted(() => {
  // The admin itself is left (Back past its first entry, Print, Kiosk, Sign
  // out, an expired session): a question still open must not follow.
  dismissConfirm();
  window.removeEventListener("hashchange", onAddressChange);
  window.removeEventListener("keydown", onShortcut);
  window.removeEventListener("keydown", onEscapeInSelect, true);
  stopRefreshing();
  stopTitling();
  unregister();
});
</script>

<template>
  <div class="admin-shell admin-backdrop" :data-rail="compact ? 'none' : collapsed ? 'collapsed' : 'expanded'">
    <button type="button" class="admin-skip" @click="focusContent">Skip to content</button>

    <AdminRail
      v-if="!compact"
      :active="kitShown ? null : active"
      :collapsed="collapsed"
      :counts="overview.counts"
      :badge="overview.badge"
      :user="user"
      @go="nav.go($event)"
      @toggle="toggleRail"
    />

    <div class="admin-main">
      <AdminTopBar
        ref="topBar"
        :compact="compact"
        :menu-open="drawerOpen"
        @menu="drawerOpen = true"
        @search="openPalette"
        @sign-out="signOut"
      />

      <main id="admin-content" ref="content" class="admin-content" tabindex="-1" :aria-label="viewLabel">
        <SectionError
          v-if="problem"
          :label="viewLabel"
          :kind="problem.kind"
          :detail="problem.detail"
          @retry="problem.retry()"
        />
        <SectionBoundary @crash="onCrash">
          <KeepAlive>
            <component
              :is="viewComponent"
              v-if="!problem"
              :key="`${viewKey}:${generation[viewKey] ?? 0}`"
              ref="sectionView"
            />
          </KeepAlive>
        </SectionBoundary>
      </main>
    </div>

    <!-- Always mounted (it renders nothing while closed): when the window grows
         past 900px the drawer is closed, not removed, so it slides away and
         cleans up after itself instead of being cut off in mid-animation. -->
    <AdminNavDrawer
      v-model:visible="drawerOpen"
      :active="kitShown ? null : active"
      :counts="overview.counts"
      :badge="overview.badge"
      :user="user"
      @go="nav.go($event)"
      @sign-out="signOut"
      @hidden="onDrawerHidden"
    />
    <CommandPalette v-model:visible="paletteOpen" @go="nav.go($event)" />
  </div>
</template>

<style scoped>
.admin-shell {
  --shell-gap: 16px;
  /* The widest the top bar and a page get (AdminPage and SectionLoading read
     it too). Past it, the space right of the rail is shared equally on both
     sides of the column. */
  --admin-page-max: 1840px;
  --rail-width: 248px;
  /* The top bar sticks one gap below the window's edge; what scrolls past
     it is hidden in that gap (see .admin-backdrop in style.css). */
  --admin-backdrop-cover: var(--shell-gap);
  display: grid;
  grid-template-columns: var(--rail-width) minmax(0, 1fr);
  gap: var(--shell-gap);
  min-height: 100vh;
  min-height: 100dvh;
  padding: var(--shell-gap);
  color: var(--tds-ink);
  transition: grid-template-columns 0.2s ease;
}
.admin-shell[data-rail="collapsed"] {
  --rail-width: 72px;
}
.admin-shell[data-rail="none"] {
  grid-template-columns: minmax(0, 1fr);
}

.admin-main {
  display: flex;
  flex-direction: column;
  gap: var(--shell-gap);
  min-width: 0;
  /* The rail stays at the window's left edge; on a wide screen the top bar
     and the page stand together as one column in the middle of the space
     right of it, both at the same limit, so the bar's edges line up with
     the page's panels. */
  width: 100%;
  max-width: var(--admin-page-max);
  margin-inline: auto;
}
/* Its own stacking context, so nothing a section positions can climb over
   the top bar or the rail. */
.admin-content {
  min-width: 0;
  isolation: isolate;
}
.admin-content:focus {
  outline: none;
}

/* First in the tab order; on screen only while it has focus. */
.admin-skip {
  position: fixed;
  top: 8px;
  left: 8px;
  z-index: 20;
  min-height: 44px;
  padding: 10px 14px;
  border-radius: var(--admin-radius-control);
  /* The admin's primary pair: AA in both themes (see style.css). */
  background: var(--p-primary-color);
  color: var(--p-primary-contrast-color);
  font-weight: 600;
  translate: 0 calc(-100% - 16px);
}
.admin-skip:focus-visible {
  outline: 2px solid var(--tds-ink);
  outline-offset: 2px;
  translate: 0 0;
}

@media (max-width: 639.98px) {
  .admin-shell {
    --shell-gap: 12px;
  }
}
@media (prefers-reduced-motion: reduce) {
  .admin-shell {
    transition: none;
  }
}
</style>
