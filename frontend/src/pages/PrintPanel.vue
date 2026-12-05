<script lang="ts">
import { reactive } from "vue";

/** Supply warnings dismissed in this tab ("Dismiss", for this session). */
const dismissedNotices = reactive(new Set<string>());
/** How long a search may run before "Still searching…" offers Stop. */
const SLOW_SEARCH_MS = 2000;
/** While the print server does not answer, the page tries again this often. */
const RETRY_MS = 5000;
</script>

<script setup lang="ts">
/**
 * Print (`/`), and the kiosk's page (KioskPanel mounts
 * `<PrintPanel kiosk class="kiosk-print" />`): the Find pane and "This batch".
 * Two panes when the window is 1000 px or wider and wider than tall (the
 * batch pane on the right); otherwise one column with the batch as a bar at
 * the bottom (BatchPane decides how it draws itself).
 *
 * The print session (usePrintSession) is created and provided here: it is the
 * only interface between the Find pane and the batch pane. Everything that
 * adds goes through it; nothing on this side prints. Enter finds, a second
 * Enter may add what was found and never more (owner decision 1); Print is
 * the batch's button or Ctrl/Cmd+Enter, which the batch pane handles.
 *
 * Print asks for a site first (owner decision 4): the site is remembered per
 * station (`tds-print-context.station.<id>`), checked against the catalogue on
 * load, and chosen in the site switcher (the bar's site chip, Ctrl/Cmd+K).
 * The kiosk's site is KioskPanel's (`tds-kiosk-context`), read here through
 * the kiosk store.
 *
 * The page puts its part into the bar (provideOperatorBar): where the site
 * prints and its printer sheet, the notice row, and on Print the site chip.
 * Recent is the batch pane's.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, useTemplateRef, watch } from "vue";
import { RouterLink } from "vue-router";
import type { Bundle, SearchHit } from "@/api/types";
import { api } from "@/api/client";
import LoadError from "@/components/admin/ui/LoadError.vue";
import SkeletonRows from "@/components/admin/ui/SkeletonRows.vue";
import PrinterSheet from "@/components/operator/PrinterSheet.vue";
import SiteSwitcher from "@/components/operator/SiteSwitcher.vue";
import BatchPane from "@/components/print/BatchPane.vue";
import CableKeypad from "@/components/print/CableKeypad.vue";
import LastBatchStrip from "@/components/print/LastBatchStrip.vue";
import PreviewSheet from "@/components/print/PreviewSheet.vue";
import ReadbackLine from "@/components/print/ReadbackLine.vue";
import ResultHero from "@/components/print/ResultHero.vue";
import ResultList from "@/components/print/ResultList.vue";
import SearchBar from "@/components/print/SearchBar.vue";
import StartPanel from "@/components/print/StartPanel.vue";
import { confirmDanger } from "@/composables/adminConfirm";
import { useLatestResource } from "@/composables/latestResource";
import { useHitActions } from "@/composables/useHitActions";
import { provideOperatorBar } from "@/composables/useOperatorBar";
import { useOperatorCatalogue } from "@/composables/useOperatorCatalogue";
import { useOperatorLayout } from "@/composables/useOperatorLayout";
import { NO_SITE, providePrintSession, usePrintSession, type PrintSession } from "@/composables/usePrintSession";
import { usePrinterWatch } from "@/composables/usePrinterWatch";
import { showBatch } from "@/data/batchPane";
import type { KeypadKey } from "@/data/cableKeypad";
import {
  findBody, hintParts, hintWarn, keypadPlace, nothingFound, offline, printerChoices, readbackHint, readbackLeft,
  returnSite, searchFailure, siteDestination, sitePanel, stripShown, typeAnywhere, looksOffline, type FieldKey,
} from "@/data/findPane";
import { barSite, checkSite, choiceMemory, pickerMemory, readSite, sessionSite, writeSite, type SiteChoice } from "@/data/operatorContext";
import { noticeFor } from "@/data/operatorShell";
import { readReturn, saveReturn } from "@/data/signIn";
import type { TrunkMode } from "@/data/trunks";
import { useAuth } from "@/stores/auth";
import { useCart } from "@/stores/cart";
import { useKiosk } from "@/stores/kiosk";
import { useStationAuth } from "@/stores/stationAuth";

const props = defineProps<{ kiosk?: boolean }>();
const kiosk = !!props.kiosk;

const stationAuth = useStationAuth();
const station = computed(() => stationAuth.station);
const stationId = stationAuth.station?.id ?? null;
const auth = useAuth();
const catalogue = useOperatorCatalogue();
const layout = useOperatorLayout();
const cart = useCart(kiosk ? "kiosk" : "print");
const kioskStore = useKiosk();
if (kiosk) kioskStore.load();

const choices = choiceMemory(stationId);
const pickers = pickerMemory(kiosk ? "kiosk" : "print", stationId);
const mac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

function localStore() {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

// ── the site ────────────────────────────────────────────────────────────

const saved = ref<SiteChoice | null>(kiosk ? null : readSite(stationId));
const choice = computed<SiteChoice | null>(() => {
  if (!kiosk) return saved.value;
  return kioskStore.projectId != null && kioskStore.disciplineId != null
    ? { projectId: kioskStore.projectId, disciplineId: kioskStore.disciplineId }
    : null;
});
const check = computed(() => checkSite(choice.value, {
  projects: catalogue.state.projects, halls: catalogue.state.halls, disciplines: catalogue.state.disciplines,
}));
const siteState = computed<"loading" | "failed" | "none" | "gone" | "ready">(() => {
  if (!catalogue.state.ready) return catalogue.state.error && !catalogue.state.loading ? "failed" : "loading";
  if (check.value.state === "none") return "none";
  if (check.value.state === "gone") return "gone";
  return "ready";
});
const site = computed(() => (siteState.value === "ready"
  ? sessionSite(check.value, { disciplines: catalogue.state.disciplines, station: station.value })
  : null));
const siteReady = computed(() => site.value !== null);
const siteDiscipline = computed(() => (siteReady.value ? check.value.discipline : null));

// A saved site that is gone when the page loads is dropped: the chip reads
// "Choose site". One that goes while the page is open reads "Site unavailable".
let checkedOnLoad = false;
watch(
  () => catalogue.state.ready,
  (ready) => {
    if (!ready || checkedOnLoad) return;
    checkedOnLoad = true;
    if (!kiosk && check.value.state === "gone") {
      writeSite(stationId, null);
      saved.value = null;
    }
  },
  { immediate: true },
);

// ── printers ────────────────────────────────────────────────────────────

const sessionRef = shallowRef<PrintSession | null>(null);
/** The printer chosen per template: remembered for this station, and what this page chose since. */
const remembered = computed<Record<number, number>>(() => ({ ...choices.read(), ...(sessionRef.value?.print.choices.value ?? {}) }));
const sitePrinterId = computed(() => {
  const dest = siteDestination(station.value, siteDiscipline.value, remembered.value, {});
  return dest?.kind === "printer" ? dest.printerId : null;
});
const printerWatch = usePrinterWatch({
  ids: () => [sitePrinterId.value, ...(sessionRef.value?.view.value.destinations.map((d) => d.printer.id) ?? [])],
});
const destination = computed(() => siteDestination(station.value, siteDiscipline.value, remembered.value, printerWatch.pings.value));

/** Without station sign-in each template prints on its own printer. */
const templatePrinter = computed<Record<number, number>>(() => Object.fromEntries(
  catalogue.state.disciplines
    .filter((d) => d.template_id != null && d.printer_id != null)
    .map((d) => [d.template_id!, d.printer_id!]),
));
const templatePrinters = computed(() => {
  const seen = new Map<number, string>();
  for (const d of catalogue.state.disciplines) if (d.printer_id != null && !seen.has(d.printer_id)) seen.set(d.printer_id, d.printer_name ?? "");
  return [...seen].map(([id, name]) => ({ id, name }));
});

// ── the print session: the only interface with the batch pane ───────────

const searchBar = useTemplateRef<InstanceType<typeof SearchBar>>("searchBar");
const resultList = useTemplateRef<InstanceType<typeof ResultList>>("resultList");
const hero = useTemplateRef<InstanceType<typeof ResultHero>>("hero");

const session = providePrintSession(usePrintSession({
  kiosk,
  choiceMemory: choices,
  pickerMemory: pickers,
  printers: () => station.value?.allowed_printers ?? templatePrinters.value,
  pings: () => printerWatch.pings.value,
  disciplines: () => catalogue.state.disciplines,
  templatePrinter: () => templatePrinter.value,
  recentStorage: localStore(),
  confirm: confirmDanger,
  focusSearch: () => focusSearch(),
  focusRows: () => focusRows(),
  focusScan: () => document.getElementById("rfid-scan")?.focus(),
}));
sessionRef.value = session;

// Guard 11 lives in the session: a change of site clears what is on screen.
watch(
  () => (site.value ? JSON.stringify(site.value) : "none"),
  () => session.setSite(site.value ?? NO_SITE),
  { immediate: true },
);

const actions = useHitActions({ station: () => station.value, disciplines: () => catalogue.state.disciplines, session });

// ── what the Find pane shows ────────────────────────────────────────────

const query = computed(() => session.query.value);
const response = computed(() => session.results.data.value);
const searching = computed(() => session.results.loading.value);
const searchError = computed(() => session.results.error.value);
const stale = computed(() => query.value.trim() !== session.searchedText.value);
const body = computed(() => findBody({ site: siteState.value, searching: searching.value, error: searchError.value, response: response.value }));
const touch = computed(() => kiosk || layout.touch);
const twoPanes = computed(() => layout.twoPanes);
const badgeStep = computed(() => session.print.rfid.open.value && twoPanes.value);
const wide = computed(() => !!site.value && site.value.scope !== "discipline");
const trunked = computed(() => siteDiscipline.value?.trunk_discipline_id != null);
const cannotPrint = computed(() => (siteDiscipline.value ? sitePanel(station.value, siteDiscipline.value) : null));
const failure = computed(() => (searchError.value ? searchFailure(searchError.value) : null));
const nothing = computed(() => {
  const data = response.value;
  if (body.value !== "nothing" || !data || !site.value) return null;
  return nothingFound(data, { scope: site.value.scope, name: site.value.name, projectName: check.value.projectName, locked: kiosk });
});
const oneHit = computed(() => (body.value === "hero" ? response.value?.hits[0] ?? null : null));
const lastBatch = computed(() => session.lastBatch.value);
const strip = computed(() => stripShown({ kiosk, phone: layout.phone, body: body.value, hasLast: !!lastBatch.value }));

const readback = computed(() => readbackLeft({
  reading: session.readback.value,
  text: query.value,
  found: session.found.value,
  site: site.value ? { scope: site.value.scope, name: site.value.name } : null,
  bundle: session.bundle.value,
}));
const hintSentence = computed(() => readbackHint({
  desk: !touch.value, siteReady: siteReady.value, hasText: !!query.value.trim(), stale: stale.value, hint: session.hint.value,
}));
const hint = computed(() => hintParts(hintSentence.value, mac));
const hintIsWarn = computed(() => hintWarn(hintSentence.value));
const printKey = mac ? "⌘ Enter" : "Ctrl+Enter";
const searched = computed(() => !stale.value && !!query.value.trim() && (!!response.value || searching.value));

// "Still searching…" with Stop after two seconds.
const slow = ref(false);
let slowTimer: ReturnType<typeof setTimeout> | null = null;
watch(searching, (on) => {
  if (slowTimer) clearTimeout(slowTimer);
  slowTimer = null;
  slow.value = false;
  if (on) slowTimer = setTimeout(() => (slow.value = true), SLOW_SEARCH_MS);
});

// Earlier searches, for Up in an empty field.
const history: string[] = [];
watch(() => session.searchedText.value, (text) => {
  if (!text || session.bundle.value) return;
  const at = history.indexOf(text);
  if (at !== -1) history.splice(at, 1);
  history.unshift(text);
  history.length = Math.min(history.length, 20);
});

// ── bundles (bundle-mode disciplines) ───────────────────────────────────

const bundles = useLatestResource<Bundle[]>();
const bundleMode = computed(() => !!siteDiscipline.value?.bundle_mode);
watch(
  () => (bundleMode.value ? siteDiscipline.value!.id : null),
  (id) => {
    bundles.clear();
    if (id != null) void bundles.run(() => api.get<Bundle[]>(`/api/labels/bundles?discipline_id=${id}`));
  },
  { immediate: true },
);
function retryBundles() {
  const id = siteDiscipline.value?.id;
  if (id != null) void bundles.run(() => api.get<Bundle[]>(`/api/labels/bundles?discipline_id=${id}`));
}

// ── the cable keypad (touch) ────────────────────────────────────────────

const raised = ref(false);
const textMode = ref(false);
const place = computed(() => keypadPlace({ touch: touch.value, twoPanes: twoPanes.value, body: body.value, raised: raised.value }));
const inputmode = computed(() => (touch.value ? (textMode.value ? "text" : "none") : undefined));
const keypadButton = computed(() => touch.value && (textMode.value || ((body.value === "list" || body.value === "hero") && !raised.value)));
watch(response, () => (raised.value = false));

function onKeypad(key: KeypadKey) {
  if (key === "abc") {
    textMode.value = true;
    searchBar.value?.refocus();
    return;
  }
  searchBar.value?.applyKey(key);
}

/** "123": back to the keypad, raised over results if there are any. */
function showKeypad() {
  textMode.value = false;
  raised.value = true;
  searchBar.value?.refocus();
}

/** A tap in the field on touch with results on screen raises the keypad. */
function onFieldTap() {
  if (touch.value && !textMode.value && (body.value === "list" || body.value === "hero")) raised.value = true;
}

// ── searching, the keys of the field ────────────────────────────────────

const siteOpen = ref(false);
const printerOpen = ref(false);
const previewOpen = ref(false);
const previewHit = shallowRef<SearchHit | null>(null);

/**
 * The site switcher. On a desk it drops from the bar's site chip as a popup:
 * a button elsewhere opens it with `@click.stop`, or the popup would take
 * that same click for one outside it and close again.
 */
function openSite() {
  if (!kiosk) siteOpen.value = true;
}

/** Find: searches the text on screen. The field keeps the focus, so Enter, Down and the keypad go on from there. */
function find() {
  if (!siteReady.value) {
    openSite();
    return;
  }
  raised.value = false;
  focusSearch();
  void session.search();
}

function onFieldKey(key: FieldKey, event: KeyboardEvent) {
  switch (key) {
    case "enter":
      if (!siteReady.value) {
        if (!event.repeat) openSite();
        return;
      }
      raised.value = false;
      session.enter(event);
      return;
    case "clear":
      // Escape lowers a raised keypad first; the next one clears the text.
      if (raised.value && (body.value === "list" || body.value === "hero")) raised.value = false;
      else session.clearQuery();
      return;
    case "rows":
      focusRows();
      return;
    case "recall":
      if (history[0]) session.setQuery(history[0]);
      return;
  }
}

function clearSearch() {
  session.clearQuery();
  focusSearch();
}

async function searchGroup(text: string) {
  session.setQuery(text);
  await session.search();
}

// ── focus ───────────────────────────────────────────────────────────────

/**
 * The search field takes the focus: on load, after an add, a print, a closed
 * sheet. Never while the badge step waits for a scan, and never out of an
 * open dialog (a sheet that has just closed hands it over: `afterSheet`).
 */
function focusSearch({ afterSheet = false }: { afterSheet?: boolean } = {}) {
  if (session.print.rfid.open.value) return;
  void nextTick(() => {
    const active = document.activeElement;
    const inDialog = !!active && active !== document.body && !!active.closest('[role="dialog"], [role="alertdialog"], .p-drawer');
    if (inDialog && !afterSheet) return;
    searchBar.value?.focus();
  });
}
const focusAfterSheet = () => focusSearch({ afterSheet: true });

function focusRows() {
  if (body.value === "list") resultList.value?.focusFirst();
  else if (body.value === "hero") hero.value?.focus();
}

// ── results ─────────────────────────────────────────────────────────────

function openSticker(hit: SearchHit) {
  previewHit.value = hit;
  previewOpen.value = true;
}
watch(response, () => (previewOpen.value = false));

async function addHit(hit: SearchHit, trunk: TrunkMode) {
  const result = await actions.add(hit, trunk);
  if (result.ok) focusSearch();
}

/** "Resolve": the answer is in the batch's pinned block; the pane shows it and moves the focus there. */
function resolve() {
  showBatch("unconfirmed");
}

const previewAction = computed(() => (previewHit.value ? actions.actionFor(previewHit.value) : null));
const previewNote = computed(() => (previewHit.value ? actions.noteFor(previewHit.value) : null));

// ── choosing the site ───────────────────────────────────────────────────

async function chooseSite(next: SiteChoice, options: { search?: boolean } = {}) {
  writeSite(stationId, next);
  saved.value = { ...next };
  if (options.search && query.value.trim()) {
    await nextTick();
    if (siteReady.value) await session.search();
  }
}

/** "Search all of Nscale" after nothing was found: the wider scope is an explicit choice. */
function searchWider() {
  const projectId = site.value?.projectId ?? check.value.project?.id ?? null;
  if (projectId == null) return;
  const text = session.searchedText.value || query.value;
  session.setQuery(text);
  void chooseSite({ projectId, disciplineId: null }, { search: true });
}

const sheetChoices = computed(() => printerChoices({
  station: station.value,
  discipline: siteDiscipline.value,
  needed: session.print.choicesNeeded.value,
  remembered: remembered.value,
  current: session.print.choices.value,
}));

// ── connection and the notice row ───────────────────────────────────────

const pingFailure = computed(() => (sitePrinterId.value != null ? printerWatch.failed[sitePrinterId.value] ?? "" : ""));
const connected = computed(() => !offline([cart.error, catalogue.state.error, searchError.value, pingFailure.value]));

/** "Try now", and the quiet retry while there is no answer. A print is never retried: only reads. */
async function tryNow(auto = false) {
  let answered = true;
  try {
    await cart.fetch();
  } catch {
    answered = false;
  }
  if (auto && !answered) return;
  if (catalogue.state.error) void catalogue.load({ force: true });
  if (looksOffline(searchError.value) && query.value.trim() && siteReady.value) void session.search();
  if (sitePrinterId.value != null && printerWatch.failed[sitePrinterId.value]) void printerWatch.checkNow(sitePrinterId.value);
}

let retryTimer: ReturnType<typeof setTimeout> | null = null;
function stopRetry() {
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = null;
}
function scheduleRetry() {
  stopRetry();
  retryTimer = setTimeout(async () => {
    retryTimer = null;
    await tryNow(true);
    if (!connected.value) scheduleRetry();
  }, RETRY_MS);
}
watch(connected, (ok) => (ok ? stopRetry() : scheduleRetry()));

const sitePrinter = computed(() => (destination.value?.kind === "printer" ? { id: destination.value.printerId, name: destination.value.name } : null));
const noticeView = computed(() => {
  const printer = sitePrinter.value;
  return noticeFor({
    connected: connected.value,
    printer,
    ping: printer ? printerWatch.pings.value[printer.id] : undefined,
    dismissed: dismissedNotices,
  });
});
/** The printer whose fault the notice row states, with its "Check again": the batch says it once (owner decision 7). */
const noticedPrinter = computed(() => (noticeView.value?.kind === "fault" ? noticeView.value.printerId ?? null : null));
const notice = computed(() => {
  const view = noticeView.value;
  if (!view) return null;
  const onAction = view.kind === "connection"
    ? () => void tryNow()
    : view.kind === "fault"
      ? () => void (view.printerId != null && printerWatch.checkNow(view.printerId))
      : () => dismissedNotices.add(view.key);
  return { tone: view.tone, text: view.text, actionLabel: view.actionLabel, onAction };
});

provideOperatorBar(() => ({
  destination: destination.value,
  openPrinter: () => (printerOpen.value = true),
  notice: notice.value,
  ...(kiosk ? {} : { site: catalogue.state.ready ? barSite(check.value) : undefined, openSite }),
}));

// ── where Print was, for the sign-in page and after it ──────────────────

/**
 * The typed query, the site and the batch count, for the sign-in page's line
 * ("After sign-in: Print · Nscale · 16K-EW-LS. The 3 labels in the batch are
 * kept.") and for this page after sign-in (tds-op-return, sessionStorage).
 * The kiosk writes its own (KioskPanel). Signing out empties the local batch
 * first: nothing is written once the station is gone.
 */
if (!kiosk) {
  watch(
    () => [query.value, siteState.value === "ready" ? returnSite(check.value) : "", cart.items.length] as const,
    ([text, where, batch]) => {
      if (!stationAuth.station) return;
      try {
        saveReturn(sessionStorage, { mode: "print", query: text, site: where, batch, stationId });
      } catch {
        /* storage refused: the sign-in page just says "Print" */
      }
    },
  );
}

/** After sign-in the typed query comes back, not searched; the batch is on the server. */
function restoreQuery() {
  if (kiosk) return;
  let back = null;
  try {
    back = readReturn(sessionStorage);
  } catch {
    back = null;
  }
  if (back?.mode === "print" && back.stationId === stationId && back.query && !query.value) session.setQuery(back.query);
}

// ── type-anywhere ───────────────────────────────────────────────────────

function onDocumentKey(event: KeyboardEvent) {
  if (session.print.rfid.open.value) return;
  if (!typeAnywhere(event, event.target instanceof Element ? event.target : null)) return;
  if (document.querySelector(".p-drawer-mask, .p-dialog-mask")) return;
  event.preventDefault();
  searchBar.value?.typeChar(event.key);
}

onMounted(() => {
  restoreQuery();
  document.addEventListener("keydown", onDocumentKey);
  void catalogue.load();
  cart.fetch().catch(() => {
    /* the notice row says when there is no answer */
  });
  void session.refreshRecent();
  focusSearch();
});

/**
 * For KioskPanel, which mounts this page as a child and cannot inject what it
 * provides: the print session (idle reset, leftovers) and the field's focus.
 *   <PrintPanel ref="panel" kiosk class="kiosk-print" />   panel.value?.session.idleReset()
 */
defineExpose({ session, focusSearch: () => focusSearch() });

onBeforeUnmount(() => {
  document.removeEventListener("keydown", onDocumentKey);
  stopRetry();
  if (slowTimer) clearTimeout(slowTimer);
});
</script>

<template>
  <div class="print-panel" :class="{ 'print-panel--kiosk': kiosk, 'print-panel--one': !twoPanes }">
    <section class="find" :class="{ 'find--dimmed': badgeStep }" :inert="badgeStep ? true : undefined" aria-label="Find">
      <SearchBar
        ref="searchBar"
        :kiosk="kiosk"
        :inputmode="inputmode"
        :keypad-button="keypadButton"
        :searched="searched"
        :searching="searching"
        :disabled-reason="connected ? '' : 'No connection to the print server'"
        :bundles="bundleMode ? bundles.data.value ?? [] : null"
        :bundles-loading="bundles.loading.value"
        :bundles-error="bundles.error.value"
        @find="find"
        @key="onFieldKey"
        @clear="clearSearch"
        @keypad="showKeypad"
        @tap="onFieldTap"
        @bundle="(name) => session.loadBundle(name)"
        @retry-bundles="retryBundles"
      />
      <ReadbackLine :left="readback" :hint="hint" :hint-warn="hintIsWarn" />

      <div v-if="cannotPrint" class="find__note" role="status">
        <i class="pi pi-exclamation-circle" aria-hidden="true" />
        <p>
          <b>{{ cannotPrint.title }}</b><span>{{ cannotPrint.text }}</span>
        </p>
        <RouterLink v-if="auth.isAuthenticated && cannotPrint.kind === 'noTemplate'" to="/admin" class="find__link">Open Admin</RouterLink>
      </div>

      <div class="find__body">
        <div v-if="body === 'loading'" class="find__panel find__panel--list admin-glass" aria-busy="true" aria-label="Loading">
          <SkeletonRows :rows="4" />
        </div>

        <LoadError v-else-if="body === 'catalogueFailed'" :message="catalogue.state.error" @retry="catalogue.load({ force: true })" />

        <div v-else-if="body === 'choose'" class="find__panel find__panel--ask admin-glass">
          <i class="pi pi-map-marker find__ask-icon" aria-hidden="true" />
          <h2 class="find__title">{{ kiosk ? "This kiosk has no site yet" : "Choose a site to search" }}</h2>
          <p class="find__text">
            {{ kiosk ? "Set the kiosk up from its menu." : "Print searches one discipline at a time. Choose it once: this device remembers it for this station." }}
          </p>
          <div v-if="!kiosk" class="find__acts">
            <button type="button" class="find__btn find__btn--primary" @click.stop="openSite">Choose site</button>
            <span v-if="!touch" class="find__kbd"><kbd>{{ mac ? "⌘ K" : "Ctrl+K" }}</kbd></span>
          </div>
        </div>

        <div v-else-if="body === 'gone'" class="find__panel find__panel--ask find__panel--danger admin-glass" role="alert">
          <i class="pi pi-ban find__ask-icon" aria-hidden="true" />
          <h2 class="find__title">{{ kiosk ? "This kiosk's site is no longer available" : "This site is no longer available" }}</h2>
          <p class="find__text">The discipline was removed, or this station no longer has its project.</p>
          <div v-if="!kiosk" class="find__acts">
            <button type="button" class="find__btn find__btn--primary" @click.stop="openSite">Choose site</button>
          </div>
        </div>

        <template v-else-if="body === 'failed' && failure">
          <div v-if="!failure.retry" class="find__panel find__panel--warn" role="alert">
            <i class="pi pi-exclamation-triangle" aria-hidden="true" />
            <p>{{ failure.text }}</p>
          </div>
          <LoadError v-else :message="failure.text" @retry="session.search()" />
        </template>

        <div v-else-if="body === 'searching'" class="find__panel find__panel--list admin-glass" aria-busy="true" aria-label="Searching">
          <div v-if="slow" class="find__slow" role="status">
            <i class="pi pi-spin pi-spinner" aria-hidden="true" /><span>Still searching…</span>
            <button type="button" class="find__btn" @click="session.stopSearch()">Stop</button>
          </div>
          <SkeletonRows :rows="5" />
        </div>

        <div v-else-if="body === 'nothing' && nothing" class="find__panel find__panel--nothing admin-glass" role="status">
          <h2 class="find__title">{{ nothing.text }}</h2>
          <div class="find__acts">
            <button v-if="nothing.group" type="button" class="find__btn find__btn--tint" @click="searchGroup(nothing.group.query)">{{ nothing.group.label }}</button>
            <button v-if="nothing.wider" type="button" class="find__btn" @click="searchWider">{{ nothing.wider.label }}</button>
            <button type="button" class="find__btn" @click="clearSearch">Clear</button>
          </div>
        </div>

        <ResultHero
          v-else-if="body === 'hero' && oneHit"
          ref="hero"
          :hit="oneHit"
          :action="actions.actionFor(oneHit)"
          :note="actions.noteFor(oneHit)"
          :sent-today="actions.sentTodayAt(oneHit)"
          @add="(t) => addHit(oneHit!, t)"
          @copy="session.add.copy(oneHit!.label_id)"
          @step-down="session.add.stepDown(oneHit!.label_id)"
          @resolve="resolve"
          @leg-only="addHit(oneHit!, 'none')"
          @hint="(text) => actions.hint(oneHit!.label_id, text)"
          @field="focusSearch()"
        />

        <ResultList
          v-else-if="body === 'list'"
          ref="resultList"
          :actions="actions"
          :wide="wide"
          :touch="touch"
          @sticker="openSticker"
          @field="focusSearch"
          @resolve="resolve"
          @added="focusSearch"
        />

        <StartPanel v-else-if="body === 'start'" :kiosk="kiosk" :touch="touch" :trunked="trunked" :print-key="printKey">
          <template v-if="place === 'start'" #keypad>
            <CableKeypad @key="onKeypad" />
          </template>
        </StartPanel>

        <CableKeypad v-if="place === 'below'" class="find__below" @key="onKeypad" />

        <div v-if="place === 'over'" class="find__over" role="group" aria-label="Cable keypad over the results">
          <CableKeypad @key="onKeypad" />
          <button type="button" class="find__btn find__hide" @click="raised = false">Hide keypad</button>
        </div>
      </div>

      <LastBatchStrip v-if="strip && lastBatch" :batch="lastBatch" @details="showBatch('recent')" />

      <div v-if="place === 'dock'" class="find__dock">
        <CableKeypad @key="onKeypad" />
      </div>
    </section>

    <BatchPane :watch="printerWatch" :offline="!connected" :noticed="noticedPrinter" />

    <SiteSwitcher
      v-if="!kiosk"
      v-model:visible="siteOpen"
      :projects="catalogue.state.projects"
      :halls="catalogue.state.halls"
      :disciplines="catalogue.state.disciplines"
      :station="station"
      :pings="printerWatch.pings.value"
      :current="saved"
      :loading="catalogue.state.loading"
      :error="catalogue.state.error"
      @choose="(c) => chooseSite(c)"
      @retry="catalogue.load({ force: true })"
      @hide="focusAfterSheet"
    />
    <PrinterSheet
      v-model:visible="printerOpen"
      :destination="destination"
      :watch="printerWatch"
      :printers="station?.allowed_printers ?? templatePrinters"
      :choices="sheetChoices"
      :station-name="station?.display_name"
      @choose="(t, p) => session.print.choose(t, p)"
      @hide="focusAfterSheet"
    />
    <PreviewSheet
      v-model:visible="previewOpen"
      :hit="previewHit"
      :action="previewAction"
      :note="previewNote"
      @add="(t) => previewHit && addHit(previewHit, t)"
      @copy="previewHit && session.add.copy(previewHit.label_id)"
      @step-down="previewHit && session.add.stepDown(previewHit.label_id)"
      @resolve="resolve"
      @leg-only="previewHit && addHit(previewHit, 'none')"
      @hide="focusAfterSheet"
    />
  </div>
</template>

<style scoped>
/* The page root fills the operator frame (App.vue: .op-page) and never
   scrolls: the panes scroll inside themselves. No background of its own:
   the admin's backdrop shows through. */
.print-panel {
  display: flex;
  flex: 1 1 auto;
  gap: var(--op-gutter, 0px);
  min-width: 0;
  min-height: 0;
}
.print-panel--one {
  flex-direction: column;
  gap: 0;
}

/* The Find pane. Floating chrome has the frame's 16px gutter around it;
   docked chrome (touch, kiosk, under 1200px) gets the same 16px inside. */
.find {
  position: relative;
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
  min-height: 0;
  padding: max(0px, calc(16px - var(--op-gutter, 0px)));
}
.print-panel--kiosk .find {
  gap: 8px;
}
.find--dimmed {
  opacity: 0.42;
  filter: saturate(0.6);
  transition: opacity 0.2s;
}
@media (max-width: 599.98px) {
  .find {
    gap: 8px;
    padding: 12px 12px 8px;
  }
}

.find__body {
  position: relative;
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 10px;
  min-height: 0;
}

/* A site whose labels cannot print here: said once, above whatever is shown. */
.find__note {
  display: flex;
  flex: none;
  align-items: center;
  gap: 10px;
  padding: 10px 14px;
  border-radius: 14px;
  background: var(--tds-danger-soft);
  box-shadow: inset 0 0 0 1px var(--tds-danger-edge, transparent);
  color: var(--tds-danger);
}
.find__note p {
  display: flex;
  flex-wrap: wrap;
  gap: 2px 10px;
  min-width: 0;
  margin: 0;
}
.find__note b {
  font-weight: 600;
}
.find__note span {
  color: var(--tds-ink);
}
.find__link {
  flex: none;
  margin-left: auto;
  padding: 8px 10px;
  border-radius: 9px;
  color: var(--tds-accent-ink);
  font-weight: 600;
  text-decoration: none;
}
.find__link:hover {
  background: var(--admin-accent-tint);
}

.find__panel {
  flex: none;
  min-width: 0;
  padding: 18px 20px;
  border-radius: 18px;
}
.find__panel--list {
  flex: 1 1 auto;
  min-height: 0;
  padding: 8px 20px;
  overflow: hidden;
}
html.tds-kiosk .find__panel {
  background: var(--tds-glass-strong);
}
.find__panel--ask {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  max-width: 34rem;
  margin: 24px auto 0;
  padding: 28px 28px 24px;
  text-align: center;
}
.find__panel--danger {
  box-shadow: inset 0 3px 0 var(--tds-danger), inset 0 1px 0 var(--tds-glass-shine), var(--tds-glass-shadow);
}
.find__ask-icon {
  color: var(--tds-selected);
  font-size: 26px;
}
.find__panel--danger .find__ask-icon {
  color: var(--tds-danger);
}
.find__title {
  margin: 0;
  font: 600 20px/1.25 var(--admin-font);
}
.find__panel--nothing .find__title {
  font: 600 21px/1.2 var(--admin-font-display);
  font-variant-numeric: tabular-nums;
}
.find__text {
  margin: 0;
  color: var(--tds-ink-2);
  line-height: 1.45;
}
.find__acts {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: 10px;
}
.find__panel--ask .find__acts {
  justify-content: center;
}
.find__kbd kbd {
  padding: 4px 6px;
  border: 1px solid var(--tds-glass-edge);
  border-radius: 6px;
  background: var(--tds-glass-sunken);
  color: var(--tds-ink-2);
  font: 500 12px/1 var(--admin-font);
}
.find__panel--warn {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 16px;
  background: var(--tds-warn-soft);
  box-shadow: inset 0 0 0 1px var(--tds-warn-edge);
  color: var(--tds-warn);
  font-weight: 600;
}
.find__panel--warn p {
  margin: 0;
}
.find__btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-height: var(--op-ctl, 48px);
  padding: 0 16px;
  border: 1px solid var(--admin-field-edge);
  border-radius: 11px;
  background: var(--tds-glass);
  color: var(--tds-ink);
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
  touch-action: manipulation;
}
.find__btn:hover {
  background: var(--tds-glass-strong);
}
.find__btn--primary {
  border-color: transparent;
  background: var(--p-primary-color);
  color: var(--p-primary-contrast-color);
}
.find__btn--primary:hover {
  background: var(--p-primary-hover-color);
}
.find__btn--tint {
  border-color: transparent;
  background: var(--admin-accent-tint-strong);
  color: var(--tds-accent-ink);
}
.find__btn--tint:hover {
  background: color-mix(in srgb, var(--tds-accent) 28%, transparent);
}
.find__btn:focus-visible,
.find__link:focus-visible {
  outline: 2px solid var(--tds-accent);
  outline-offset: 2px;
}
.find__slow {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 6px 0 10px;
  color: var(--tds-ink);
  font-weight: 600;
}
.find__slow .find__btn {
  margin-left: auto;
}

/* The keypad: under a "nothing found" panel, raised over results, or docked
   at the bottom of the pane in one column. */
.find__below {
  margin-top: 4px;
}
.find__over {
  position: absolute;
  z-index: 2;
  top: 0;
  left: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px;
  border: 1px solid var(--tds-glass-edge);
  border-radius: 18px;
  background: var(--admin-overlay, var(--tds-surface));
  box-shadow: var(--tds-glass-shadow), 0 18px 40px -18px rgb(0 0 0 / 0.45);
}
.find__hide {
  align-self: stretch;
}
.find__dock {
  display: flex;
  flex: none;
  justify-content: center;
  padding-top: 2px;
}

@media (prefers-reduced-motion: reduce) {
  .find--dimmed {
    transition: none;
  }
}
</style>
