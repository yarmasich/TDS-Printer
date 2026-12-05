<script setup lang="ts">
// The glass skin for every route: Print, Kiosk and both sign-in pages wear it
// too now, so it ships with the entry stylesheet instead of the admin's chunk
// (pages/Admin.vue still imports it; Vite keeps one copy). Imported before
// any component, so the shell's and the pages' own styles come after it.
import "@/admin.css";
import { computed, ref, watch } from "vue";
import { RouterLink, RouterView, useRoute, useRouter } from "vue-router";
import Toast from "primevue/toast";
import ConfirmDialog from "primevue/confirmdialog";
import BrandMark from "@/components/BrandMark.vue";
import OperatorBar from "@/components/operator/OperatorBar.vue";
import { useOperatorBar } from "@/composables/useOperatorBar";
import { barShown, routeClasses } from "@/data/operatorShell";
import { useAuth } from "@/stores/auth";
import { useTheme } from "@/stores/theme";

const route = useRoute();
const router = useRouter();
const auth = useAuth();
auth.load();
useTheme().load();

/**
 * `tds-admin` (the skin) is on <html> for every route, from index.html and
 * public/boot.js. The admin has its own shell (rail, top bar), so on that one
 * route this component renders no operator frame.
 *
 * The app mounts before the router has resolved the first route, and until it
 * has, `route` matches nothing. Until then the address decides: /admin with
 * an admin session is the shell (without one the router sends it to the
 * sign-in page).
 */
const opensOnAdmin = auth.isAuthenticated && /^\/admin\/?$/.test(window.location.pathname);
const isAdminShell = computed(() => (route.matched.length ? route.name === "admin" : opensOnAdmin));

/**
 * `tds-operator` (operator sizes: Print, Kiosk, both sign-in pages) and
 * `tds-kiosk` follow the route. boot.js set them for the first page from its
 * address, before first paint; nothing changes them until a route matches.
 */
watch(
  () => (route.matched.length ? String(route.name ?? "") : null),
  (name) => {
    if (name === null) return;
    const classes = routeClasses(name);
    const root = document.documentElement.classList;
    root.toggle("tds-operator", classes.operator);
    root.toggle("tds-kiosk", classes.kiosk);
  },
  { immediate: true, flush: "sync" },
);

/** Print and Kiosk stand in the operator frame: the bar, then the page. */
const isPage = computed(() => route.name === "print" || route.name === "kiosk");
const isKiosk = computed(() => route.name === "kiosk");
const bar = useOperatorBar();
const showBar = computed(() => barShown(route.name, { registered: bar.value.registered, hidden: bar.value.hidden }));

const routerReady = ref(false);
void router.isReady().then(() => (routerReady.value = true));
/** An address no route answers: say so, with the ways in (the old header was the only navigation there). */
const notFound = computed(() => routerReady.value && !route.matched.length && !isAdminShell.value);
</script>

<template>
  <!-- The admin shell brings its own <main>, around the section only. -->
  <div v-if="isAdminShell" class="admin-root">
    <RouterView />
  </div>
  <!-- Everything else stands on the admin's backdrop: a viewport-fixed glow
       layer, so this element must never get a transform, filter or contain. -->
  <div v-else class="op-shell admin-backdrop">
    <div v-if="isPage" class="op-frame">
      <OperatorBar v-if="showBar" :kiosk="isKiosk" />
      <main id="op-content" class="op-page">
        <RouterView />
      </main>
    </div>
    <!-- The sign-in pages: their own shell (LoginShell), no bar. -->
    <RouterView v-else-if="route.matched.length" />
    <main v-else-if="notFound" class="op-missing">
      <div class="op-missing__card">
        <BrandMark :size="44" />
        <h1 class="op-missing__title">Nothing here</h1>
        <p class="op-missing__text">No page lives at this address.</p>
        <div class="op-missing__links">
          <RouterLink to="/" class="op-missing__link op-missing__link--primary">Open Print</RouterLink>
          <RouterLink to="/admin" class="op-missing__link">Open Admin</RouterLink>
        </div>
      </div>
    </main>
  </div>

  <!-- One fixed corner on every route: moving it after mount is what left a
       dead strip on the kiosk. Operator pages do not toast; the admin does. -->
  <Toast position="bottom-right" />
  <ConfirmDialog class="tds-confirm-dialog" />
</template>

<style>
/* Kept from the old app shell, whose global `main:not(.kiosk-main)` rule
   gave every <main> this padding below 600px: the admin's content region
   was laid out with it. Now it is the admin's alone. */
@media (max-width: 600px) {
  .admin-root main {
    padding: 16px 12px;
  }
}
</style>

<style scoped>
.op-shell {
  min-height: 100vh;
  min-height: 100dvh;
  color: var(--tds-ink);
}

/* The bar and the page as one column. On a very wide window it stops at
   --op-page-max (as the admin's bar and page do) and stands in the middle;
   the backdrop is a fixed layer and still fills the window. The page never
   scrolls: the bar and the panes are rows of this 100dvh column and lists
   scroll inside their own panels. */
.op-frame {
  display: flex;
  flex-direction: column;
  gap: var(--op-gutter, 0px);
  box-sizing: border-box;
  width: 100%;
  max-width: calc(var(--op-page-max, 1840px) + 2 * var(--op-gutter, 0px));
  height: 100vh;
  height: 100dvh;
  margin-inline: auto;
  padding: var(--op-gutter, 0px);
}
/* The page's root fills this: `flex: 1 1 auto; min-height: 0` (or height 100%). */
.op-page {
  display: flex;
  flex: 1 1 0;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}

.op-missing {
  display: grid;
  min-height: 100vh;
  min-height: 100dvh;
  place-items: center;
  padding: 16px;
}
.op-missing__card {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  width: min(100%, 26rem);
  padding: 28px 24px 24px;
  border: 1px solid var(--tds-glass-edge);
  border-radius: 22px;
  background: var(--tds-glass-strong);
  box-shadow: inset 0 1px 0 var(--tds-glass-shine), var(--tds-glass-shadow);
  text-align: center;
}
.op-missing__title {
  margin: 6px 0 0;
  font: 600 26px/1.15 var(--admin-font-display);
}
.op-missing__text {
  margin: 0 0 8px;
  color: var(--tds-ink-2);
}
.op-missing__links {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
}
.op-missing__link {
  display: inline-flex;
  align-items: center;
  min-height: 48px;
  padding: 0 18px;
  border: 1px solid var(--admin-field-edge);
  border-radius: 11px;
  color: var(--tds-ink);
  font-weight: 600;
  text-decoration: none;
}
.op-missing__link--primary {
  border-color: transparent;
  background: var(--p-primary-color);
  color: var(--p-primary-contrast-color);
}
.op-missing__link:focus-visible {
  outline: 2px solid var(--tds-accent);
  outline-offset: 2px;
}
</style>
