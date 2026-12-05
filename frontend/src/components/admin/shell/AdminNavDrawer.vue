<script setup lang="ts">
/**
 * The navigation below 900px: the same list as the rail, in a drawer the top
 * bar's menu button opens. It also holds the way out (Print, Kiosk, Sign
 * out), which the top bar has no room for on a phone. On a short screen the
 * list gets the height instead: the footer goes where the top bar shows the
 * same links, and scrolls with the list where it does not.
 *
 * A choice acts at once and the drawer slides away over the new page; the
 * shell moves focus into that page. Closed any other way (Escape, the close
 * button, a tap outside) it reports `hidden`, so the shell can put focus back
 * on the menu button: the drawer itself leaves it nowhere.
 */
import { onBeforeUnmount, ref, watch } from "vue";
import Drawer from "primevue/drawer";
import { blockBodyScroll, unblockBodyScroll } from "primevue/utils";
import { RouterLink } from "vue-router";
import type { AdminSectionKey, AdminTarget } from "@/data/adminNav";
import { useScrollEdges } from "@/components/admin/ui/scrollEdges";
import AdminBrand from "./AdminBrand.vue";
import AdminNavList from "./AdminNavList.vue";

const visible = defineModel<boolean>("visible", { required: true });

defineProps<{
  active: AdminSectionKey | null;
  counts?: Partial<Record<AdminSectionKey, number>>;
  badge?: number;
  user?: string;
}>();

const emit = defineEmits<{ go: [target: AdminTarget]; "sign-out": []; hidden: [] }>();

// The page behind must not scroll while the menu is open. PrimeVue's own
// `block-scroll` is not used for it: that locks the page only once the 0.5s
// slide-in has finished, and does so even when the drawer has been removed in
// the meantime (a link in the menu left the admin, Back was pressed). The
// page it leaves behind, Print included, could then not be scrolled at all.
// So the lock follows `visible` here, at once and in both directions.
watch(visible, open => (open ? blockBodyScroll() : unblockBodyScroll()), { flush: "sync" });

/** PrimeVue binds an Escape listener on the document when a drawer opens and
 *  takes it off when the drawer has slid away; a drawer removed while it is
 *  open or still sliding never gets that far. Its instance is asked to take
 *  it off here (nothing happens if there is none). */
const drawer = ref<{ unbindDocumentKeyDownListener?: () => void } | null>(null);
onBeforeUnmount(() => {
  if (visible.value) unblockBodyScroll();
  drawer.value?.unbindDocumentKeyDownListener?.();
});

/** The list scrolls between the header and the footer. Whichever end hides
 *  sections fades (see the styles below), so a list cut exactly between two
 *  rows still says it goes on. The drawer renders its body only while open. */
const navList = ref<HTMLElement | null>(null);
const listEdges = useScrollEdges(() => navList.value?.parentElement);

function go(target: AdminTarget) {
  visible.value = false;
  emit("go", target);
}
function signOut() {
  visible.value = false;
  emit("sign-out");
}
</script>

<template>
  <Drawer
    ref="drawer"
    v-model:visible="visible"
    position="left"
    class="admin-drawer admin-touch admin-nav-drawer"
    style="--admin-drawer-width: 19rem"
    aria-label="Admin menu"
    :pt="{
      header: { class: 'admin-nav-drawer__header' },
      content: {
        class: 'admin-nav-drawer__content',
        'data-more-start': listEdges.start ? '' : undefined,
        'data-more-end': listEdges.end ? '' : undefined,
      },
      footer: { class: 'admin-nav-drawer__footer' },
    }"
    @after-hide="emit('hidden')"
  >
    <template #header>
      <AdminBrand />
    </template>

    <nav ref="navList" aria-label="Admin sections">
      <AdminNavList
        :active="active"
        :counts="counts"
        :badge="badge"
        focus-current
        @go="go"
      />
    </nav>

    <template #footer>
      <div class="drawer-leave">
        <RouterLink to="/" class="drawer-leave__link">
          <i class="pi pi-print" aria-hidden="true" /><span>Print</span>
        </RouterLink>
        <RouterLink to="/kiosk" class="drawer-leave__link">
          <i class="pi pi-tablet" aria-hidden="true" /><span>Kiosk</span>
        </RouterLink>
        <button type="button" class="drawer-leave__link" data-shell="drawer-sign-out" @click="signOut">
          <i class="pi pi-sign-out" aria-hidden="true" /><span>Sign out</span>
        </button>
      </div>
      <p class="drawer-who">{{ user ? `Signed in as ${user}` : "Signed in" }}</p>
    </template>
  </Drawer>
</template>

<style scoped>
.drawer-leave {
  display: flex;
  flex-direction: column;
}
.drawer-leave__link {
  display: flex;
  align-items: center;
  gap: 11px;
  min-height: 44px;
  padding: 0 12px;
  border-radius: var(--admin-radius-control);
  color: var(--tds-ink-2);
  font-weight: 500;
  text-align: left;
  text-decoration: none;
  cursor: pointer;
}
.drawer-leave__link > i {
  flex: none;
  width: 18px;
  font-size: 15px;
  text-align: center;
  color: var(--tds-ink-3);
}
.drawer-leave__link:hover {
  background: var(--admin-hover);
}
.drawer-leave__link:active {
  background: var(--admin-press);
}
.drawer-leave__link:focus-visible {
  outline: 2px solid var(--tds-accent);
  outline-offset: -2px;
}
.drawer-who {
  margin: 8px 12px 0;
  font-size: 13px;
  color: var(--tds-ink-3);
}
</style>

<!-- The drawer's own parts are PrimeVue's elements, teleported to <body>:
     a scoped rule cannot reach them, so these are global and anchored on the
     classes this component puts there. They only override the paddings the
     `.admin-drawer` skin gives a form sheet. -->
<style>
html.tds-admin .admin-nav-drawer__header {
  padding: 16px 12px 8px 20px;
}
html.tds-admin .admin-nav-drawer__content {
  --nav-gutter: 10px;
  padding: 4px 10px 12px;
}
html.tds-admin .admin-nav-drawer__footer {
  display: block;
  padding: 10px 10px 14px;
}
/* The end that hides sections fades out. Only the mask's alpha counts. */
html.tds-admin .admin-nav-drawer__content[data-more-end] {
  -webkit-mask-image: linear-gradient(to bottom, #000 calc(100% - 36px), transparent);
  mask-image: linear-gradient(to bottom, #000 calc(100% - 36px), transparent);
}
html.tds-admin .admin-nav-drawer__content[data-more-start] {
  -webkit-mask-image: linear-gradient(to bottom, transparent, #000 36px);
  mask-image: linear-gradient(to bottom, transparent, #000 36px);
}
html.tds-admin .admin-nav-drawer__content[data-more-start][data-more-end] {
  -webkit-mask-image: linear-gradient(to bottom, transparent, #000 36px, #000 calc(100% - 36px), transparent);
  mask-image: linear-gradient(to bottom, transparent, #000 36px, #000 calc(100% - 36px), transparent);
}
/* A phone held sideways: the top bar is wide enough to show Print, Kiosk and
   Sign out itself (from 640px), so the footer would only repeat them and
   leave the list about two rows. */
@media (max-height: 520px) and (min-width: 640px) {
  html.tds-admin .admin-nav-drawer__footer {
    display: none;
  }
}
/* Short and narrow, the footer is the only way out: the whole drawer scrolls
   instead, so the footer no longer takes its height from the list. */
@media (max-height: 520px) and (max-width: 639.98px) {
  html.tds-admin .admin-nav-drawer {
    overflow-y: auto;
  }
  html.tds-admin .admin-nav-drawer__content {
    flex: none;
    height: auto; /* PrimeVue's is 100% of the drawer */
    overflow: visible;
  }
}
</style>
