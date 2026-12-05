<script setup lang="ts">
/**
 * The station menu at the end of the bar: the station's name with a chevron
 * on Print, with "…" on Kiosk, and a "…" button under 700px (where it also
 * holds Recent). It opens a sheet with who this device prints as and where,
 * the way between Print and Kiosk, the theme, full screen, the way into the
 * admin, and last "Sign out of this station…". On Kiosk: Change site,
 * full screen, theme, "Leave kiosk mode…" and sign-out; no admin link.
 *
 * Sign-out and leaving the kiosk ask first (focus starts on the safe
 * button; the confirm button ignores the pointer for 600 ms on these pages).
 * Signing out keeps the batch on the server and opens the sign-in page with
 * the reason and the way back to this mode.
 */
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { RouterLink, useRoute, useRouter } from "vue-router";
import OpSheet from "@/components/operator/OpSheet.vue";
import ThemeToggle from "@/components/ThemeToggle.vue";
import SegmentedControl from "@/components/admin/ui/SegmentedControl.vue";
import StatusLed from "@/components/admin/ui/StatusLed.vue";
import { confirmAction, confirmDanger } from "@/composables/adminConfirm";
import { LEAVE_KIOSK_QUESTION, ledFor, signOutQuestion, signOutTarget } from "@/data/operatorShell";
import { pillFor, stateWord } from "@/data/printerPill";
import { useAuth } from "@/stores/auth";
import { useCart } from "@/stores/cart";
import { usePrinterPings } from "@/stores/printerPings";
import { useStationAuth } from "@/stores/stationAuth";
import { useTheme, type ThemePreference } from "@/stores/theme";

const props = defineProps<{
  kiosk?: boolean;
  /** Desk Print: no button and no sheet; the same actions laid out in the bar. */
  inline?: boolean;
  /** Under 700px: a "…" button, and Recent lives in here. */
  narrow?: boolean;
  recent?: { attention: number; open: () => void };
  /** Kiosk: "Change site…" (the page asks and opens its setup). */
  changeSite?: () => void;
}>();

const route = useRoute();
const router = useRouter();
const auth = useAuth();
const stationAuth = useStationAuth();
const printers = usePrinterPings();
const theme = useTheme();
const cart = computed(() => useCart(props.kiosk ? "kiosk" : "print"));

const open = ref(false);
const station = computed(() => stationAuth.station);
const buttonLabel = computed(() => station.value?.display_name ?? "Menu");
const attention = computed(() => props.recent?.attention ?? 0);

const themeChoice = computed<ThemePreference>({
  get: () => theme.preference,
  set: (value) => theme.set(value),
});
const THEMES = [
  { value: "system" as const, label: "Auto" },
  { value: "light" as const, label: "Light" },
  { value: "dark" as const, label: "Dark" },
];

function printerState(id: number) {
  const pill = pillFor(printers.pingByPrinter[id]);
  return { ...ledFor(pill), word: stateWord(pill) };
}

const projectScope = computed(() => {
  const list = station.value?.projects ?? [];
  return list.length ? list.map((p) => p.name).join(", ") : "All projects";
});

// ── full screen ─────────────────────────────────────────────────────────
const canFullscreen = typeof document !== "undefined" && !!document.fullscreenEnabled;
const fullscreen = ref(typeof document !== "undefined" && !!document.fullscreenElement);
const onFullscreenChange = () => (fullscreen.value = !!document.fullscreenElement);
onMounted(() => document.addEventListener("fullscreenchange", onFullscreenChange));
onBeforeUnmount(() => document.removeEventListener("fullscreenchange", onFullscreenChange));
async function toggleFullscreen() {
  open.value = false;
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch {
    /* refused by the browser (iPad Safari, a locked-down kiosk browser) */
  }
}

// ── actions that leave ──────────────────────────────────────────────────
function openRecent() {
  open.value = false;
  props.recent?.open();
}
function changeSite() {
  open.value = false;
  props.changeSite?.();
}
async function leaveKiosk() {
  open.value = false;
  if (await confirmAction({ ...LEAVE_KIOSK_QUESTION, icon: "pi pi-sign-out" })) await router.push("/");
}
async function signOut() {
  open.value = false;
  if (!(await confirmDanger(signOutQuestion(cart.value.items.length)))) return;
  const target = signOutTarget(route.path);
  stationAuth.logout();
  await router.replace(target);
}
</script>

<template>
  <div v-if="inline" class="op-inline">
    <nav class="op-modes" aria-label="Mode">
      <RouterLink to="/" class="op-mode" title="Print" :aria-current="route.name === 'print' ? 'page' : undefined">
        <i class="pi pi-print" aria-hidden="true" /><span class="op-text">Print</span>
      </RouterLink>
      <RouterLink to="/kiosk" class="op-mode" title="Switch to Kiosk" aria-label="Switch to Kiosk" :aria-current="route.name === 'kiosk' ? 'page' : undefined">
        <i class="pi pi-tablet" aria-hidden="true" /><span class="op-text">Kiosk</span>
      </RouterLink>
    </nav>
    <RouterLink to="/admin" class="op-bar-link" title="Admin">
      <i class="pi pi-cog" aria-hidden="true" /><span class="op-text">Admin</span>
    </RouterLink>
    <ThemeToggle variant="glass" class="op-bar-theme" />
    <button
      v-if="canFullscreen"
      type="button"
      class="op-icon"
      :aria-label="fullscreen ? 'Exit full screen' : 'Full screen'"
      :title="fullscreen ? 'Exit full screen' : 'Full screen'"
      @click="toggleFullscreen"
    >
      <i :class="fullscreen ? 'pi pi-window-minimize' : 'pi pi-window-maximize'" aria-hidden="true" />
    </button>
    <template v-if="station">
      <span class="op-who" :title="`Station ${station.username}`">{{ station.display_name }}</span>
      <button type="button" class="op-bar-link op-signout" :title="`Sign out of ${station.display_name}`" @click="signOut">
        <i class="pi pi-power-off" aria-hidden="true" /><span class="op-text">Sign out</span>
      </button>
    </template>
  </div>
  <template v-else>
  <button
    type="button"
    class="op-station"
    :class="{ 'op-station--icon': narrow }"
    aria-haspopup="dialog"
    :aria-expanded="open ? 'true' : 'false'"
    :aria-label="narrow ? (attention ? `Menu, ${attention} recent to check` : 'Menu') : `${buttonLabel}: station menu`"
    data-shell="station-menu"
    @click="open = !open"
  >
    <span v-if="!narrow" class="op-station__name">{{ buttonLabel }}</span>
    <i :class="kiosk || narrow || !station ? 'pi pi-ellipsis-h' : 'pi pi-chevron-down'" aria-hidden="true" />
    <span v-if="narrow && attention" class="op-flag op-flag--dot" aria-hidden="true">{{ attention }}</span>
  </button>

  <OpSheet v-model:visible="open" placement="menu" anchor="[data-shell='station-menu']" :title="station ? station.display_name : kiosk ? 'Kiosk' : 'Print'" :description="station ? `Station ${station.username}` : 'This server does not use station sign-in.'" width="24rem">
    <div class="station-menu">
      <section v-if="station && !kiosk" class="sm-section">
        <h3 class="sm-heading">Prints on</h3>
        <p v-if="!station.allowed_printers.length" class="sm-note">No printer is allowed on this station. Ask an administrator.</p>
        <ul v-else class="sm-printers">
          <li v-for="p in station.allowed_printers" :key="p.id">
            <StatusLed :tone="printerState(p.id).tone" :label="printerState(p.id).word" :pulse="printerState(p.id).pulse" />
            <b>{{ p.name }}</b>
            <span class="sm-dim">{{ printerState(p.id).word }}</span>
          </li>
        </ul>
        <p class="sm-note"><span class="sm-dim">Projects:</span> {{ projectScope }}</p>
      </section>

      <nav class="sm-actions" aria-label="Station menu">
        <button v-if="narrow && recent" type="button" class="sm-item" @click="openRecent">
          <i class="pi pi-clock" aria-hidden="true" />Recent
          <span v-if="attention" class="op-flag">{{ attention }}</span>
        </button>
        <button v-if="kiosk && changeSite" type="button" class="sm-item" @click="changeSite">
          <i class="pi pi-map-marker" aria-hidden="true" />Change site…
        </button>
        <div v-if="!kiosk" class="sm-modes" role="group" aria-label="Mode">
          <RouterLink to="/" class="sm-mode" :aria-current="route.name === 'print' ? 'page' : undefined" @click="open = false">
            <i class="pi pi-print" aria-hidden="true" />Print
          </RouterLink>
          <RouterLink to="/kiosk" class="sm-mode" aria-label="Switch to Kiosk" :aria-current="route.name === 'kiosk' ? 'page' : undefined" @click="open = false">
            <i class="pi pi-tablet" aria-hidden="true" />Kiosk
          </RouterLink>
        </div>
        <div class="sm-theme">
          <span class="sm-label">Theme</span>
          <SegmentedControl v-model="themeChoice" :options="THEMES" label="Theme" />
        </div>
        <button v-if="canFullscreen" type="button" class="sm-item" @click="toggleFullscreen">
          <i :class="fullscreen ? 'pi pi-window-minimize' : 'pi pi-window-maximize'" aria-hidden="true" />{{ fullscreen ? "Exit full screen" : "Full screen" }}
        </button>
        <template v-if="!kiosk">
          <RouterLink v-if="auth.isAuthenticated" to="/admin" class="sm-item" @click="open = false">
            <i class="pi pi-cog" aria-hidden="true" />Admin
          </RouterLink>
          <RouterLink v-else to="/admin/login" class="sm-item" @click="open = false">
            <i class="pi pi-cog" aria-hidden="true" />Admin sign-in
          </RouterLink>
        </template>
        <button v-if="kiosk" type="button" class="sm-item" @click="leaveKiosk">
          <i class="pi pi-sign-out" aria-hidden="true" />Leave kiosk mode…
        </button>
        <button v-if="station" type="button" class="sm-item sm-item--danger" @click="signOut">
          <i class="pi pi-power-off" aria-hidden="true" />Sign out of this station…
        </button>
      </nav>
    </div>
  </OpSheet>
  </template>
</template>

<style scoped>
.op-inline {
  display: flex;
  flex: none;
  align-items: center;
  gap: 4px;
}
.op-modes {
  display: inline-flex;
  gap: 2px;
  margin-right: 4px;
  padding: 3px;
  border: 1px solid var(--tds-glass-edge);
  border-radius: 12px;
  background: var(--tds-glass-sunken);
}
.op-mode {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: 32px;
  padding: 0 11px;
  border-radius: 9px;
  color: var(--tds-ink-2);
  font-weight: 500;
  text-decoration: none;
  white-space: nowrap;
}
.op-mode > i {
  font-size: 14px;
}
.op-mode:hover:not([aria-current]) {
  background: var(--admin-hover);
  color: var(--tds-ink);
}
.op-mode[aria-current="page"] {
  background: var(--tds-surface);
  color: var(--tds-ink);
  box-shadow: 0 1px 2px color-mix(in srgb, var(--tds-ink) 14%, transparent);
}
.op-mode:focus-visible,
.op-icon:focus-visible {
  outline: 2px solid var(--tds-accent);
  outline-offset: -2px;
}
.op-icon {
  display: grid;
  flex: none;
  place-items: center;
  width: 40px;
  height: 40px;
  border-radius: 10px;
  color: var(--tds-ink-2);
  cursor: pointer;
}
.op-icon:hover {
  background: var(--admin-hover);
  color: var(--tds-ink);
}
.op-who {
  min-width: 0;
  max-width: 11rem;
  margin-left: 4px;
  padding-left: 12px;
  border-left: 1px solid var(--tds-glass-edge);
  overflow: hidden;
  color: var(--tds-ink);
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}
/* Under 1600px the bar keeps the site and the printer readable: the actions
   here become icons (their words stay for screen readers and in tooltips) and
   the station's name moves into Sign out's tooltip. */
@media (max-width: 1599.98px) {
  .op-text {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  .op-mode {
    padding: 0 9px;
  }
  .op-who {
    display: none;
  }
}
.op-station {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 8px;
  height: 40px;
  max-width: 220px;
  padding: 0 10px 0 12px;
  border-radius: 10px;
  background: var(--admin-hover);
  color: var(--tds-ink);
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
  touch-action: manipulation;
}
.op-station:hover {
  background: var(--admin-press);
}
.op-station:focus-visible {
  outline: 2px solid var(--tds-accent);
  outline-offset: -2px;
}
.op-station__name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}
.op-station > i {
  flex: none;
  font-size: 13px;
  color: var(--tds-ink-2);
}
.op-station--icon {
  position: relative;
  justify-content: center;
  width: 44px;
  padding: 0;
}
.op-station--icon > i {
  font-size: 16px;
}
.op-flag {
  min-width: 20px;
  padding: 0 6px;
  border-radius: 999px;
  background: var(--tds-selected);
  color: var(--tds-selected-ink);
  font-size: 12px;
  font-weight: 600;
  line-height: 20px;
  text-align: center;
  font-variant-numeric: tabular-nums;
}
.op-flag--dot {
  position: absolute;
  top: -2px;
  right: -4px;
}
@media (pointer: coarse) {
  .op-station {
    height: 44px;
  }
}
</style>

<!-- The sheet is teleported to <body>: its rules are unscoped, under the skin scope. -->
<style>
html.tds-admin .station-menu {
  display: flex;
  flex-direction: column;
  gap: 18px;
}
html.tds-admin .sm-section {
  padding: 12px 14px;
  border: 1px solid var(--tds-glass-edge);
  border-radius: 14px;
  background: var(--tds-glass-sunken);
}
html.tds-admin .sm-heading,
html.tds-admin .sm-label {
  margin: 0 0 6px;
  font: 500 14px/1.3 var(--admin-font);
  color: var(--tds-ink-2);
}
html.tds-admin .sm-printers {
  margin: 0 0 8px;
  padding: 0;
  list-style: none;
}
html.tds-admin .sm-printers li {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 36px;
}
html.tds-admin .sm-printers b {
  font-weight: 600;
}
html.tds-admin .sm-dim {
  color: var(--tds-ink-2);
}
html.tds-admin .sm-note {
  margin: 0;
  line-height: 1.4;
}
html.tds-admin .sm-actions {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
html.tds-admin .sm-item,
html.tds-admin .sm-mode {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: var(--op-row, 48px);
  padding: 0 12px;
  border-radius: var(--admin-radius-control, 11px);
  color: var(--tds-ink);
  font-weight: 500;
  text-align: left;
  text-decoration: none;
  cursor: pointer;
  touch-action: manipulation;
}
html.tds-admin .sm-item > i,
html.tds-admin .sm-mode > i {
  width: 18px;
  color: var(--tds-ink-2);
  text-align: center;
}
html.tds-admin .sm-item:hover,
html.tds-admin .sm-mode:hover {
  background: var(--admin-hover);
}
html.tds-admin .sm-item:focus-visible,
html.tds-admin .sm-mode:focus-visible {
  outline: 2px solid var(--tds-accent);
  outline-offset: -2px;
}
html.tds-admin .sm-item .op-flag {
  margin-left: auto;
  min-width: 20px;
  padding: 0 6px;
  border-radius: 999px;
  background: var(--tds-selected);
  color: var(--tds-selected-ink);
  font-size: 12px;
  font-weight: 600;
  line-height: 20px;
  text-align: center;
}
html.tds-admin .sm-modes {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 4px;
  padding: 4px;
  border: 1px solid var(--tds-glass-edge);
  border-radius: 14px;
}
html.tds-admin .sm-mode[aria-current="page"] {
  background: var(--admin-accent-tint-strong);
  color: var(--tds-accent-ink);
  font-weight: 600;
}
html.tds-admin .sm-mode[aria-current="page"] > i {
  color: inherit;
}
html.tds-admin .sm-theme {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 12px;
  min-height: var(--op-row, 48px);
  padding: 4px 4px 4px 12px;
}
html.tds-admin .sm-theme .sm-label {
  margin: 0;
  font-size: inherit;
  color: var(--tds-ink);
}
html.tds-admin .sm-item--danger,
html.tds-admin .sm-item--danger > i {
  color: var(--tds-danger);
}
html.tds-admin .sm-item--danger {
  margin-top: 8px;
  border-top: 1px solid var(--tds-glass-edge);
  border-radius: 0 0 var(--admin-radius-control, 11px) var(--admin-radius-control, 11px);
  padding-top: 8px;
}
</style>
