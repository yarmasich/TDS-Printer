<script setup lang="ts">
/**
 * Kiosk (`/kiosk`): the Print page with its site locked, the kiosk's sizes,
 * and a tablet that looks after itself.
 *
 * - The site is this tablet's (`tds-kiosk-context` in stores/kiosk.ts, shape
 *   unchanged), checked against the catalogue this station sees. A first run
 *   (no site yet) is the full-screen setup with no bar; with no answer from
 *   the server it is the connection screen, never the setup with a raw error.
 * - Whenever a site is saved, `<PrintPanel kiosk class="kiosk-print" />` is
 *   mounted and stays mounted: changing site opens the setup as a sheet over
 *   it, so the search, the results and the pickers survive a look at the
 *   chooser. PrintPanel follows the kiosk store by itself.
 * - A saved site that is gone covers the Find pane with a notice and
 *   "Choose site" (the batch stays in view).
 * - Changing site with labels in the batch asks first. Leaving kiosk mode and
 *   signing out ask too: those live in the bar's station menu.
 * - After two minutes without a touch or a key (useIdleReset) the next
 *   person starts clean: query, results, Operator and Reason are cleared and
 *   open sheets close; a badge step that waits closes. The batch is never
 *   printed or cleared: it is flagged as leftover (usePrintSession).
 * - The screen is kept on while the kiosk is open (useWakeLock).
 *
 * One data path: the catalogue (projects, halls, disciplines) is the one
 * PrintPanel loads (useOperatorCatalogue); PrintPanel owns the one printer
 * watch. This page puts the site, the lock and "Change site…" into the bar.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from "vue";
import { RouterLink, useRouter } from "vue-router";
import BrandMark from "@/components/BrandMark.vue";
import ThemeToggle from "@/components/ThemeToggle.vue";
import ConnectionGate from "@/components/operator/ConnectionGate.vue";
import OpSheet from "@/components/operator/OpSheet.vue";
import KioskNotice from "@/components/kiosk/KioskNotice.vue";
import KioskSetup from "@/components/kiosk/KioskSetup.vue";
import PrintPanel from "@/pages/PrintPanel.vue";
import { confirmDanger, dismissConfirm } from "@/composables/adminConfirm";
import { idleStep, useIdleReset } from "@/composables/useIdleReset";
import { provideOperatorBar } from "@/composables/useOperatorBar";
import { useOperatorCatalogue } from "@/composables/useOperatorCatalogue";
import { useOperatorLayout } from "@/composables/useOperatorLayout";
import { useWakeLock } from "@/composables/useWakeLock";
import { hideBatch } from "@/data/batchPane";
import {
  barSiteFor, canStart, changeSiteQuestion, checkSite, kioskView, setupDisciplines, siteLine, type KioskSaved,
} from "@/data/kioskSite";
import { signOutQuestion, signOutTarget } from "@/data/operatorShell";
import { readReturn, saveReturn } from "@/data/signIn";
import { useCart } from "@/stores/cart";
import { useKiosk } from "@/stores/kiosk";
import { usePrinterPings } from "@/stores/printerPings";
import { useStationAuth } from "@/stores/stationAuth";

const router = useRouter();
const kiosk = useKiosk();
kiosk.load();
const stationAuth = useStationAuth();
const station = computed(() => stationAuth.station);
const stationId = stationAuth.station?.id ?? null;
const catalogue = useOperatorCatalogue();
const printers = usePrinterPings();
const layout = useOperatorLayout();
const cart = useCart("kiosk");

const root = useTemplateRef<HTMLElement>("root");
const panel = useTemplateRef<InstanceType<typeof PrintPanel>>("panel");
const session = computed(() => panel.value?.session ?? null);

// ── the site ────────────────────────────────────────────────────────────

const saved = computed<KioskSaved | null>(() =>
  kiosk.projectId != null && kiosk.disciplineId != null ? { projectId: kiosk.projectId, disciplineId: kiosk.disciplineId } : null,
);
/** The lists as the site check reads them: null until they have answered for this station. */
const projects = computed(() => (catalogue.state.ready ? catalogue.state.projects : null));
const disciplines = computed(() => (catalogue.state.ready ? catalogue.state.disciplines : null));
const halls = computed(() => (catalogue.state.ready ? catalogue.state.halls : null));

const siteState = computed(() => checkSite(saved.value, projects.value, disciplines.value, halls.value));
const view = computed(() => kioskView({ state: siteState.value, error: catalogue.state.ready ? "" : catalogue.state.error }));
/** PrintPanel is mounted whenever a site is saved, and stays mounted under the setup sheet. */
const running = computed(() => saved.value !== null);
const firstRun = computed(() => view.value === "setup" || view.value === "offline");
const siteName = computed(() =>
  siteState.value === "ok" ? catalogue.state.disciplines.find((d) => d.id === kiosk.disciplineId)?.name ?? "" : "",
);

provideOperatorBar(() => ({
  site: barSiteFor(saved.value, projects.value, disciplines.value, halls.value),
  siteLocked: true,
  changeSite: () => void askChangeSite(),
  // The first-run setup fills the screen; it carries its own way out.
  hidden: firstRun.value,
}));

// ── the setup: first run full screen, later a sheet over the running kiosk ──

const setupOpen = ref(false);
const draftProject = ref<number | null>(null);
const draftDiscipline = ref<number | null>(null);
const pings = computed(() => printers.pingByPrinter);
const draftGroups = computed(() => setupDisciplines({
  projectId: draftProject.value, halls: catalogue.state.halls, disciplines: catalogue.state.disciplines,
  station: station.value, pings: pings.value, current: saved.value,
}));
const startable = computed(() => canStart(draftProject.value, draftDiscipline.value, draftGroups.value));
const setupShown = computed(() => setupOpen.value || view.value === "setup");

/** The setup opens on the site in use, or on the one project there is. */
function resetDraft() {
  const only = catalogue.state.projects.length === 1 ? catalogue.state.projects[0]?.id ?? null : null;
  draftProject.value = saved.value?.projectId ?? only;
  draftDiscipline.value = saved.value?.disciplineId ?? null;
}
watch(() => catalogue.state.ready, (ready) => {
  if (ready && draftProject.value == null) resetDraft();
}, { immediate: true });

// One reading of each printer the setup lists, so its rows say "Ready" or "Cover open".
watch(
  () => (setupShown.value ? [...new Set(draftGroups.value.flatMap((g) => g.rows.map((r) => r.printer?.id ?? null)))] : []),
  (ids) => {
    for (const id of ids) if (id != null && printers.pingByPrinter[id] === undefined) void printers.pingOne(id, { quiet: true }).catch(() => undefined);
  },
);

function openSetup() {
  resetDraft();
  void catalogue.load();
  setupOpen.value = true;
}

function start() {
  if (!startable.value) return;
  try {
    kiosk.save(draftProject.value!, draftDiscipline.value!);
  } catch {
    /* storage refused: the store holds the site for this visit, PrintPanel follows it */
  }
  setupOpen.value = false;
}

/** The sheet has closed: the field takes the focus (the button that closed it is on its way out). */
function afterSetup() {
  focusWhenClear();
}

/** "Change site…" (the bar's menu, the notice): labels in the batch are answered for first. */
let asking = false;
async function askChangeSite() {
  if (asking) return;
  asking = true;
  try {
    const current = session.value;
    const question = changeSiteQuestion(cart.items.length, siteName.value);
    if (question && current) {
      // One question, asked by the print session's guarded clear (never while sending): "Labels are
      // waiting", or guard 9's own sentence when a label may have printed. A leftover flag goes with
      // the labels it was about.
      const cleared = current.leftover.value ? await current.clearLeftover(question) : await current.print.clearBatch(question);
      if (!cleared) return;
    }
    openSetup();
  } finally {
    asking = false;
  }
}

// ── a saved site that is gone: a notice over the Find pane ──────────────

const noticeBox = ref<{ left: number; top: number; width: number; height: number } | null>(null);
let observer: ResizeObserver | null = null;
let covered: HTMLElement | null = null;

const findPane = () => root.value?.querySelector<HTMLElement>(".print-panel .find") ?? null;
function uncover() {
  covered?.removeAttribute("inert");
  covered = null;
}
/** The notice takes the Find pane's box; what it covers cannot be reached by keys or taps. */
function measure() {
  const box = root.value;
  const find = findPane();
  if (!box || !find) {
    noticeBox.value = null;
    return;
  }
  const a = box.getBoundingClientRect();
  const b = find.getBoundingClientRect();
  noticeBox.value = { left: b.left - a.left, top: b.top - a.top, width: b.width, height: b.height };
  if (covered !== find) uncover();
  find.setAttribute("inert", "");
  covered = find;
}
const gone = computed(() => running.value && view.value === "gone");
watch(gone, async (on) => {
  observer?.disconnect();
  observer = null;
  if (!on) {
    uncover();
    noticeBox.value = null;
    return;
  }
  await nextTick();
  measure();
  if (typeof ResizeObserver === "undefined") return;
  observer = new ResizeObserver(() => measure());
  if (root.value) observer.observe(root.value);
  const find = findPane();
  if (find) observer.observe(find);
}, { immediate: true, flush: "post" });
// The badge step dims the Find pane through the same attribute and lifts it when it closes.
watch(() => session.value?.print.rfid.open.value, () => {
  if (gone.value) void nextTick(measure);
}, { flush: "post" });

// ── idle reset, wake lock ───────────────────────────────────────────────

function resetForNextPerson() {
  const current = session.value;
  if (!current) return;
  dismissConfirm();
  setupOpen.value = false;
  current.idleReset();
  hideBatch();
  // What drops from the bar (station menu, printer details) and the pickers' lists close on Escape;
  // a sheet the page has made unclosable (a busy step) ignores it. Script-made, so it is not activity.
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true }));
  focusWhenClear();
}

/**
 * The field takes the focus once what was open has gone: a sheet that is
 * leaving still holds the focus (and its mask) for its closing animation.
 */
function focusWhenClear(tries = 20) {
  const leaving = document.querySelector(".p-drawer-mask, .p-dialog-mask");
  if (leaving && tries > 0) {
    setTimeout(() => focusWhenClear(tries - 1), 50);
    return;
  }
  const active = document.activeElement;
  if (active instanceof HTMLElement && active.closest(".op-sheet, [role='dialog'], [role='alertdialog']")) active.blur();
  panel.value?.focusSearch();
}

useIdleReset({
  onIdle: resetForNextPerson,
  step: () => {
    const current = session.value;
    return idleStep({
      running: !!current,
      phase: current?.print.phase.value,
      busy: current?.print.rfid.busy.value,
      printing: cart.hasPrinting,
    });
  },
});
useWakeLock();

// ── where the operator was, for the sign-in page and after it ────────────

const siteText = computed(() => siteLine(saved.value, projects.value, disciplines.value, halls.value));
watch(
  () => [session.value?.query.value ?? "", siteText.value, cart.items.length] as const,
  ([query, site, batch]) => {
    // Signing out empties the local batch first: what the sign-in page says is what was there before.
    if (!running.value || !stationAuth.station) return;
    try {
      saveReturn(sessionStorage, { mode: "kiosk", query, site, batch, stationId });
    } catch {
      /* storage refused: the sign-in page just says "Kiosk" */
    }
  },
);
let restored = false;
/** After sign-in the typed query comes back (not searched); the batch is on the server. */
function restoreQuery() {
  const current = session.value;
  if (restored || !current) return;
  restored = true;
  let back = null;
  try {
    back = readReturn(sessionStorage);
  } catch {
    back = null;
  }
  if (back?.mode === "kiosk" && back.stationId === stationId && back.query && !current.query.value) current.setQuery(back.query);
}
watch(session, restoreQuery);

// ── first run ───────────────────────────────────────────────────────────

/**
 * The connection screen says when the server answers again; the lists are
 * then read again. Still no answer: a fresh screen, which keeps trying.
 */
const gateRound = ref(0);
async function reloadAfterGate() {
  await catalogue.load({ force: true });
  if (view.value === "offline") gateRound.value++;
}

async function signOut() {
  if (!(await confirmDanger(signOutQuestion(cart.items.length)))) return;
  const target = signOutTarget("/kiosk");
  stationAuth.logout();
  await router.replace(target);
}

onMounted(() => {
  // PrintPanel loads it too when it is mounted; one load serves both.
  void catalogue.load();
  restoreQuery();
});
onBeforeUnmount(() => {
  observer?.disconnect();
  uncover();
});
</script>

<template>
  <div ref="root" class="kiosk" :class="{ 'kiosk--first': firstRun }">
    <PrintPanel v-if="running" ref="panel" kiosk class="kiosk-print" />
    <KioskNotice
      v-if="gone && noticeBox"
      class="kiosk__notice"
      :style="{ left: `${noticeBox.left}px`, top: `${noticeBox.top}px`, width: `${noticeBox.width}px`, height: `${noticeBox.height}px` }"
      title="This kiosk's site is no longer available"
      text="The discipline was removed, or this station no longer has its project."
      action-label="Choose site"
      @action="askChangeSite"
    />

    <ConnectionGate v-if="view === 'offline'" :key="gateRound" @recovered="reloadAfterGate" />
    <section v-else-if="view === 'setup'" class="kiosk-first" aria-labelledby="kiosk-first-title">
      <div class="kiosk-first__card">
        <header class="kiosk-first__head">
          <BrandMark :size="40" />
          <span class="kiosk-first__brand"><b>TDS Printer</b><span>Kiosk</span></span>
          <ThemeToggle variant="glass" class="kiosk-first__theme" />
        </header>
        <div class="kiosk-first__intro">
          <h1 id="kiosk-first-title" class="kiosk-first__title">Set up this kiosk</h1>
          <p class="kiosk-first__lead">Choose the site once for this tablet. After that, operators only search and print.</p>
        </div>
        <div class="kiosk-first__body">
          <KioskSetup
            v-model:project="draftProject"
            v-model:discipline="draftDiscipline"
            :projects="catalogue.state.projects"
            :halls="catalogue.state.halls"
            :disciplines="catalogue.state.disciplines"
            :station="station"
            :pings="pings"
            :loading="catalogue.state.loading"
            :error="catalogue.state.error"
            :layout="layout.twoPanes ? 'columns' : 'stack'"
            @retry="catalogue.load({ force: true })"
          />
        </div>
        <footer class="kiosk-first__foot">
          <div class="kiosk-first__ways">
            <p v-if="station" class="kiosk-first__who">
              <span>Signed in as <b>{{ station.display_name }}</b></span>
              <button type="button" class="kiosk-link" @click="signOut">Sign out…</button>
            </p>
            <RouterLink to="/" class="kiosk-link">Open Print instead</RouterLink>
          </div>
          <button type="button" class="kiosk-start" :disabled="!startable" @click="start">
            <i class="pi pi-play" aria-hidden="true" />Start kiosk
          </button>
        </footer>
      </div>
    </section>

    <OpSheet
      v-model:visible="setupOpen"
      title="Change site"
      description="This tablet searches and prints in the site chosen here."
      width="34rem"
      :return-focus="false"
      @hide="afterSetup"
    >
      <KioskSetup
        v-model:project="draftProject"
        v-model:discipline="draftDiscipline"
        :projects="catalogue.state.projects"
        :halls="catalogue.state.halls"
        :disciplines="catalogue.state.disciplines"
        :station="station"
        :pings="pings"
        :current="saved"
        :loading="catalogue.state.loading"
        :error="catalogue.state.error"
        layout="stack"
        @retry="catalogue.load({ force: true })"
      />
      <template #footer>
        <button type="button" class="kiosk-cancel" @click="setupOpen = false">Cancel</button>
        <button type="button" class="kiosk-start kiosk-start--sheet" :disabled="!startable" @click="start">
          <i class="pi pi-play" aria-hidden="true" />Start kiosk
        </button>
      </template>
    </OpSheet>
  </div>
</template>

<style scoped>
/* The page root fills the operator frame (App.vue: .op-page) and never
   scrolls. No background: the admin's backdrop shows through. */
.kiosk {
  position: relative;
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}
.kiosk-print {
  flex: 1 1 auto;
  min-height: 0;
}
.kiosk__notice {
  position: absolute;
  z-index: 3;
}

/* ── first run: the setup fills the screen ─────────────────────────── */
/* As tall as its content and top-aligned (never stretched down a tall
   screen); past the window's height its lists scroll inside the card. */
.kiosk-first {
  display: flex;
  flex: 1 1 auto;
  align-items: flex-start;
  justify-content: center;
  min-height: 0;
  padding:
    max(16px, env(safe-area-inset-top)) max(16px, env(safe-area-inset-right))
    max(16px, env(safe-area-inset-bottom)) max(16px, env(safe-area-inset-left));
}
.kiosk-first__card {
  display: flex;
  flex: 0 1 1120px;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
  max-height: 100%;
  min-height: 0;
  padding: 20px 24px;
  border: 1px solid var(--tds-glass-edge);
  border-radius: var(--admin-radius-rail, 22px);
  background: var(--tds-glass-strong);
  box-shadow: inset 0 1px 0 var(--tds-glass-shine), var(--tds-glass-shadow);
}
.kiosk-first__head {
  display: flex;
  flex: none;
  align-items: center;
  gap: 12px;
}
.kiosk-first__brand {
  display: flex;
  flex-direction: column;
  line-height: 1.15;
}
.kiosk-first__brand b {
  font: 600 19px/1.15 var(--admin-font-display);
  letter-spacing: 0.01em;
}
.kiosk-first__brand span {
  color: var(--tds-ink-2);
  font-size: 13.5px;
}
.kiosk-first__theme {
  margin-left: auto;
}
.kiosk-first__intro {
  flex: none;
}
.kiosk-first__title {
  margin: 0;
  font: 600 30px/1.15 var(--admin-font-display);
  letter-spacing: 0.005em;
}
.kiosk-first__lead {
  margin: 6px 0 0;
  color: var(--tds-ink-2);
  line-height: 1.45;
}
.kiosk-first__body {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
}
.kiosk-first__foot {
  display: flex;
  flex: none;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px 20px;
  padding-top: 14px;
  border-top: 1px solid var(--tds-glass-edge);
}
.kiosk-first__ways {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 18px;
  min-width: 0;
}
.kiosk-first__who {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 10px;
  margin: 0;
  color: var(--tds-ink-2);
}
.kiosk-first__who b {
  color: var(--tds-ink);
  font-weight: 600;
}

.kiosk-link {
  display: inline-flex;
  align-items: center;
  min-height: 48px;
  padding: 0 10px;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: var(--tds-accent-ink);
  font: inherit;
  font-weight: 600;
  text-decoration: none;
  cursor: pointer;
  touch-action: manipulation;
}
.kiosk-link:hover {
  background: var(--admin-accent-tint);
}

/* Start kiosk: 72 px, the one filled button on the screen. */
.kiosk-start {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 12px;
  min-width: min(100%, 18rem);
  min-height: 72px;
  padding: 0 32px;
  border: 0;
  border-radius: 16px;
  background: var(--p-primary-color);
  color: var(--p-primary-contrast-color);
  font: 600 24px/1 var(--admin-font-display);
  letter-spacing: 0.01em;
  cursor: pointer;
  touch-action: manipulation;
}
.kiosk-start:hover:not(:disabled) {
  background: var(--p-primary-hover-color);
}
.kiosk-start:disabled {
  background: var(--tds-glass-sunken);
  color: var(--tds-ink-3);
  box-shadow: inset 0 0 0 1px var(--tds-glass-edge);
  cursor: default;
}
.kiosk-start--sheet {
  flex: 1 1 auto;
  min-width: 0;
}
.kiosk-cancel {
  flex: none;
  min-width: 8rem;
  min-height: 72px;
  padding: 0 20px;
  border: 1px solid var(--admin-field-edge);
  border-radius: 16px;
  background: var(--tds-glass);
  color: var(--tds-ink);
  font: 600 18px/1 var(--admin-font);
  cursor: pointer;
  touch-action: manipulation;
}
.kiosk-cancel:hover {
  background: var(--tds-glass-strong);
}
.kiosk-start:focus-visible,
.kiosk-cancel:focus-visible,
.kiosk-link:focus-visible {
  outline: 2px solid var(--tds-accent);
  outline-offset: 2px;
}

@media (max-width: 599.98px) {
  .kiosk-first {
    padding: 12px;
  }
  .kiosk-first__card {
    padding: 16px;
    gap: 12px;
  }
  .kiosk-first__title {
    font-size: 25px;
  }
  .kiosk-start {
    flex: 1 1 100%;
  }
}
</style>
