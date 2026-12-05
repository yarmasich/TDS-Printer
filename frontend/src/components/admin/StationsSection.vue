<script setup lang="ts">
/**
 * Stations: one sign-in per workstation or tablet, the cable printers it may
 * use and the projects it sees.
 *
 * The page lists the stations and opens one form, in a dialog, to create or
 * edit them. Three things it is careful about:
 *   - the first station switches the whole install to station sign-in, so
 *     the page says so while there are none and asks before creating that
 *     first one; the last station cannot be deleted (its menu item says why),
 *     so sign-in is never switched off by accident;
 *   - a new password or disabling a station signs the workstation out at
 *     once, so both say it before the request is sent; deleting one asks,
 *     naming what goes with it (its waiting batches) and what stays (its
 *     print history, under its name);
 *   - the list is read again every time the page is returned to, but never
 *     under an open form.
 *
 * The rules themselves (the request body, the filters, the wording of each
 * outcome, what a station can print) are in data/stationAdmin.ts and
 * data/stationCoverage.ts.
 */
import { computed, nextTick, onActivated, onDeactivated, onMounted, onUnmounted, ref, useTemplateRef } from "vue";
import { onBeforeRouteLeave } from "vue-router";
import Button from "primevue/button";
import { useToast } from "primevue/usetoast";
import { api } from "@/api/client";
import type { PrinterUsage, Project } from "@/api/types";
import StationDialog from "@/components/admin/stations/StationDialog.vue";
import StationList from "@/components/admin/stations/StationList.vue";
import AdminPage from "@/components/admin/ui/AdminPage.vue";
import AdminPanel from "@/components/admin/ui/AdminPanel.vue";
import EmptyState from "@/components/admin/ui/EmptyState.vue";
import NoMatches from "@/components/admin/ui/NoMatches.vue";
import LoadError from "@/components/admin/ui/LoadError.vue";
import PageStamp from "@/components/admin/ui/PageStamp.vue";
import RefreshButton from "@/components/admin/ui/RefreshButton.vue";
import SearchField from "@/components/admin/ui/SearchField.vue";
import SegmentedControl from "@/components/admin/ui/SegmentedControl.vue";
import SkeletonRows from "@/components/admin/ui/SkeletonRows.vue";
import StatusChip from "@/components/admin/ui/StatusChip.vue";
import { confirmAction, confirmDanger } from "@/composables/adminConfirm";
import { flashAdminTarget, useAdminTarget } from "@/composables/adminTarget";
import type { AdminTarget } from "@/data/adminNav";
import {
  deleteBlocked, deleteFailure, deleteOutcome, deleteQuestion, filterStations, filtersFromParams, saveOutcome, stationCounts,
  toggleOutcome, type StationBody, type StationStatusFilter,
} from "@/data/stationAdmin";
import { needsAttention, stationCoverage, type StationCoverage } from "@/data/stationCoverage";
import { singleLeaveDecision } from "@/data/templateEditorSafety";
import { useAdminNav } from "@/stores/adminNav";
import { useAdminOverview } from "@/stores/adminOverview";
import { usePrinters } from "@/stores/printers";
import type { Station } from "@/stores/stationAuth";

const toast = useToast();
const nav = useAdminNav();
const overview = useAdminOverview();
const printers = usePrinters();

const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));
const sentence = (text: string) => (/[.!?…]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`);

// ── data ────────────────────────────────────────────────────────────────────

const stations = ref<Station[]>([]);
const projects = ref<Project[]>([]);
/** What prints on each printer; `null` until it has loaded once. Only the coverage line needs it. */
const usage = ref<PrinterUsage[] | null>(null);
/** True once one load has succeeded: from then on an empty list really is empty. */
const loaded = ref(false);
/** Epoch ms of the read the list on screen came from. */
const loadedAt = ref<number | null>(null);
const loading = ref(false);
const loadError = ref("");
/** Only the newest load may write its answer. */
let loadGeneration = 0;
let usageGeneration = 0;

/** Brother QL printers print QR labels through integrations; a station cannot use them. */
const cablePrinters = computed(() => printers.printers.filter(printer => printer.protocol !== "brother_ql"));

/**
 * Reads the stations, the printers and the projects. One load at a time,
 * unless `force` (after a save): that one supersedes a load already under
 * way, whose answer would be older than the change just made.
 */
async function load(force = false): Promise<void> {
  if (loading.value && !force) return;
  const generation = ++loadGeneration;
  loading.value = true;
  try {
    const [, stationRows, projectRows] = await Promise.all([
      printers.loadAll(),
      api.get<Station[]>("/api/stations"),
      // With the admin token: a tablet that also holds a station session
      // would otherwise get only that station's projects.
      api.get<Project[]>("/api/projects", { auth: "admin" }),
    ]);
    if (generation !== loadGeneration) return;
    stations.value = stationRows;
    projects.value = projectRows;
    loaded.value = true;
    loadedAt.value = Date.now();
    loadError.value = "";
  } catch (error) {
    if (generation === loadGeneration) loadError.value = reason(error) || "The server did not answer.";
  } finally {
    if (generation === loadGeneration) {
      loading.value = false;
      void applyTarget();
    }
  }
}

/** Quiet: without it the rows simply do not say what the station can print. */
async function loadUsage(): Promise<void> {
  const generation = ++usageGeneration;
  try {
    const rows = await api.get<PrinterUsage[]>("/api/printers/usage", { auth: "admin" });
    if (generation === usageGeneration) usage.value = rows;
  } catch {
    // Keeps the usage it had.
  }
}

/** Everything the page shows. Skipped while a load is under way, unless `force`. */
function refresh(force = false) {
  if (loading.value && !force) return;
  void load(force);
  void loadUsage();
}

/** The Refresh button: the lists, and a fresh check of the printers behind the LEDs. Pressed, so `asked`. */
function refreshAll() {
  refresh();
  void overview.refreshPrinters({ asked: true });
}

const coverage = computed(() => {
  const byStation = new Map<number, StationCoverage>();
  if (usage.value) for (const station of stations.value) byStation.set(station.id, stationCoverage(station, usage.value));
  return byStation;
});

// ── the list: search and filters ────────────────────────────────────────────

const query = ref("");
const status = ref<StationStatusFilter>("all");

/** Enabled stations that cannot print something, or ask which printer to use. */
const attention = computed(
  () => new Set(stations.value.filter(station => needsAttention(station, coverage.value.get(station.id))).map(station => station.id)),
);
const counts = computed(() => stationCounts(stations.value, attention.value));
const statusOptions = computed(() => [
  { value: "all" as const, label: "All", count: counts.value.all },
  // No count until the printers' usage has loaded: "0" would claim all is well.
  { value: "attention" as const, label: "Needs attention", count: usage.value ? counts.value.attention : undefined },
  { value: "disabled" as const, label: "Disabled", count: counts.value.disabled },
  { value: "limited" as const, label: "Limited to projects", count: counts.value.limited },
]);
const shown = computed(() => filterStations(stations.value, query.value, status.value, attention.value));
const filtered = computed(() => query.value.trim() !== "" || status.value !== "all");

function clearFilters() {
  query.value = "";
  status.value = "all";
}

/** Brings a station's row into view and flashes it, dropping filters that hide it. */
async function reveal(id: number) {
  if (!shown.value.some(station => station.id === id)) clearFilters();
  await nextTick();
  flashAdminTarget(document.getElementById(`station-${id}`));
}

const loadMessage = computed(() =>
  loaded.value
    ? `The station list could not be refreshed, so it may be out of date. ${sentence(loadError.value)}`
    : `Stations could not be loaded. ${sentence(loadError.value)}`,
);

// ── create and edit ─────────────────────────────────────────────────────────

const dialogOpen = ref(false);
/** The station the dialog edits, as it was when the dialog opened; `null` creates one. */
const editing = ref<Station | null>(null);
const saving = ref(false);
const saveError = ref("");
const dialog = useTemplateRef<InstanceType<typeof StationDialog>>("dialog");

const dirty = computed(() => dialogOpen.value && (dialog.value?.dirty ?? false));
/** A station needs a printer, and the pickers need the lists. */
const canCreate = computed(() => loaded.value && cablePrinters.value.length > 0);

function open(station: Station | null) {
  editing.value = station;
  saveError.value = "";
  dialogOpen.value = true;
}

function openCreate() {
  if (canCreate.value) open(null);
}

/** Replaces or adds one row with the server's answer, ahead of the reload. */
function keep(saved: Station) {
  const at = stations.value.findIndex(station => station.id === saved.id);
  if (at === -1) stations.value = [...stations.value, saved];
  else stations.value = stations.value.map(station => (station.id === saved.id ? saved : station));
}

async function save(payload: { body: StationBody; passwordChanged: boolean }) {
  if (saving.value || !payload.body.printer_ids.length) return;
  const before = editing.value;
  // The list has loaded and holds none: this one flips the install to station sign-in.
  const first = !before && loaded.value && stations.value.length === 0;
  saving.value = true;
  saveError.value = "";
  try {
    if (first) {
      const agreed = await confirmDanger({
        header: "Turn on station sign-in?",
        message:
          `${payload.body.display_name} is the first station. Once it exists, Print and Kiosk stop opening without a sign-in: ` +
          "every workstation has to sign in with a station account before it can print.\n\n" +
          "Sign-in stays required from then on: a disabled station keeps it on, and the last station cannot be deleted.",
        acceptLabel: "Add station and require sign-in",
      });
      if (!agreed) return;
    }
    const saved = before
      ? await api.patch<Station>(`/api/stations/${before.id}`, payload.body)
      : await api.post<Station>("/api/stations", payload.body);
    keep(saved);
    dialogOpen.value = false;
    const outcome = saveOutcome({ before, saved, passwordChanged: payload.passwordChanged, first });
    toast.add({ severity: "success", summary: outcome.summary, detail: outcome.detail, life: first ? 14_000 : 8_000 });
    void overview.refresh();
    refresh(true);
    void reveal(saved.id);
  } catch (error) {
    saveError.value = `The station was not ${before ? "saved" : "created"}. ${sentence(reason(error))}`;
  } finally {
    saving.value = false;
  }
}

// ── disable / enable from the row ───────────────────────────────────────────

const toggling = ref<number | null>(null);
/** The station whose delete is in flight (the row's menu). */
const removing = ref<number | null>(null);
/** A save, a switch or a delete holds the page; the row buttons wait for it. */
const busy = computed(() => saving.value || toggling.value !== null || removing.value !== null);

async function toggle(station: Station) {
  if (busy.value) return;
  toggling.value = station.id;
  try {
    if (station.enabled) {
      // Reversible, so not the red question: Enable lets the workstation sign in again.
      const agreed = await confirmAction({
        icon: "pi pi-ban",
        header: `Disable ${station.display_name}?`,
        message:
          `The workstation signed in as ${station.username} is signed out at once and cannot sign in until the station is enabled again.\n\n` +
          "Its printers, projects and print history are kept. Print and Kiosk keep asking for a station sign-in.",
        acceptLabel: "Disable station",
      });
      if (!agreed) return;
    }
    // Only the switch: the API takes a partial body, and an unknown key is refused.
    const saved = await api.patch<Station>(`/api/stations/${station.id}`, { enabled: !station.enabled });
    keep(saved);
    const outcome = toggleOutcome(saved);
    toast.add({ severity: "success", summary: outcome.summary, detail: outcome.detail, life: 8_000 });
    void overview.refresh();
    refresh(true);
  } catch (error) {
    toast.add({
      severity: "error",
      summary: `${station.display_name} was not ${station.enabled ? "disabled" : "enabled"}`,
      detail: sentence(reason(error)),
      life: 10_000,
    });
  } finally {
    toggling.value = null;
  }
}

// ── delete from the row's menu ──────────────────────────────────────────────

async function remove(station: Station) {
  if (busy.value) return;
  // Of all stations, not only the ones the filters leave on screen. The menu
  // item is disabled for the last one; this guards a stale menu.
  const blocked = deleteBlocked(stations.value, station);
  if (blocked) {
    toast.add({ severity: "warn", summary: `Station “${station.display_name}” was not deleted`, detail: blocked, life: 10_000 });
    return;
  }
  if (!(await confirmDanger(deleteQuestion(station)))) return;
  if (busy.value) return;
  removing.value = station.id;
  try {
    await api.delete(`/api/stations/${station.id}`);
    stations.value = stations.value.filter(row => row.id !== station.id);
    const outcome = deleteOutcome(station);
    toast.add({ severity: "success", summary: outcome.summary, detail: outcome.detail, life: 8_000 });
  } catch (error) {
    const failure = deleteFailure(station, error);
    toast.add({ severity: failure.severity, summary: failure.summary, detail: failure.detail, life: 10_000 });
  } finally {
    removing.value = null;
    // Whatever the answer: the rail and Overview count stations, and the list settles what happened.
    void overview.refresh();
    refresh(true);
  }
}

// ── leaving: unsaved changes ────────────────────────────────────────────────

/**
 * The shell asks before it shows another section, on Back and Forward and on
 * Sign out; the dialog asks before it closes. One question at a time, and
 * never while a save is running.
 */
const canLeave = singleLeaveDecision(async (): Promise<boolean> => {
  if (saving.value) return false;
  if (dirty.value) {
    const discard = await confirmDanger({
      header: "Discard unsaved changes?",
      message: editing.value
        ? `Your changes to ${editing.value.display_name} have not been saved.`
        : "The new station has not been created.",
      acceptLabel: "Discard changes",
      rejectLabel: "Keep editing",
    });
    if (!discard) return false;
  }
  dialogOpen.value = false;
  return true;
});
defineExpose({ canLeave });
onBeforeRouteLeave(canLeave);

function beforeUnload(event: BeforeUnloadEvent) {
  if (dirty.value || saving.value) {
    event.preventDefault();
    event.returnValue = "";
  }
}

// ── targets: #stations/<id>, #stations/new, #stations?printer=… ─────────────

/** The target that addressed this page, kept until the list it needs has arrived. */
let waiting: AdminTarget | null = null;
/** The target the list was already re-read for, so a station that is really gone is looked up twice at most. */
let reloadedFor: AdminTarget | null = null;

async function applyTarget() {
  const target = waiting;
  if (!target || !loaded.value || loading.value) return;
  waiting = null;

  const filters = filtersFromParams(target.params, cablePrinters.value, projects.value);
  if (filters.query !== undefined) query.value = filters.query;
  if (filters.status) status.value = filters.status;

  if (target.action === "create") {
    if (dialogOpen.value && !editing.value) return; // already there
    if (dialogOpen.value && !(await canLeave())) return;
    openCreate();
    return;
  }
  if (target.id === undefined) return;

  const station = stations.value.find(row => row.id === Number(target.id));
  if (!station) {
    // It may have been created since this list was read (the command palette
    // has its own, newer list): read again once before saying it is not there.
    if (reloadedFor !== target && !dialogOpen.value) {
      reloadedFor = target;
      waiting = target;
      void load(true);
      return;
    }
    toast.add({
      severity: "warn",
      summary: "Station not found",
      detail: `There is no station with the id ${target.id}. It may have been deleted, or the link is from another install. The list is up to date.`,
      life: 8_000,
    });
    return;
  }
  if (dialogOpen.value && editing.value?.id === station.id) return; // already there
  if (dialogOpen.value && !(await canLeave())) return;
  await reveal(station.id);
  open(station);
}

// ── lifecycle ───────────────────────────────────────────────────────────────
// The refresh hooks are registered before `useAdminTarget`, so on arrival the
// reload has started by the time a target is delivered and the target waits
// for the fresh list.

onMounted(() => {
  window.addEventListener("beforeunload", beforeUnload);
  refresh();
});
onActivated(() => {
  // Not under an open form (the pickers would change in the admin's hands)
  // and not across a request that is about to reload anyway.
  if (dialogOpen.value || busy.value) return;
  refresh();
});
onDeactivated(() => {
  // A dialog is teleported to <body>: it would stay over the next section.
  dialogOpen.value = false;
  // A link still waiting for the list is dropped: the admin has gone
  // elsewhere, and its dialog must not open over that page.
  waiting = null;
});
onUnmounted(() => window.removeEventListener("beforeunload", beforeUnload));

useAdminTarget("stations", target => {
  waiting = target;
  void applyTarget();
});
</script>

<template>
  <AdminPage
    title="Stations"
    description="One sign-in per workstation: the printers it may use and the projects it sees."
    :count="stations.length || undefined"
  >
    <template #actions>
      <PageStamp :at="loadedAt" />
      <RefreshButton :loading="loading" :disabled="busy" @click="refreshAll" />
      <Button
        label="Add station"
        icon="pi pi-plus"
        :disabled="!canCreate || saving"
        :title="loaded && !cablePrinters.length ? 'Add a cable printer first' : undefined"
        @click="openCreate"
      />
    </template>

    <template v-if="stations.length" #toolbar>
      <SearchField v-model="query" placeholder="Filter by name, printer or project" label="Filter stations" />
      <SegmentedControl v-model="status" :options="statusOptions" label="Show stations" />
      <StatusChip
        class="stations-mode"
        tone="muted"
        icon="pi pi-lock"
        title="At least one station exists, so every workstation signs in with a station account before it can use Print or Kiosk. Disabled stations count too."
      >
        Station sign-in is required
      </StatusChip>
    </template>

    <AdminPanel v-if="loaded && !stations.length" title="The first station turns on station sign-in" tone="warn">
      <p class="stations-note">
        Print and Kiosk open on any workstation without a sign-in for now. As soon as one station exists, every
        workstation has to sign in with a station account before it can print, from then on: the last station cannot
        be deleted.
      </p>
    </AdminPanel>

    <AdminPanel flush>
      <LoadError v-if="loadError" :message="loadMessage" @retry="refresh()" />

      <SkeletonRows v-if="!loaded && !loadError" :rows="3" />

      <template v-else-if="loaded">
        <EmptyState
          v-if="!stations.length && cablePrinters.length"
          icon="pi pi-desktop"
          title="No stations yet"
          text="A station is the sign-in for one workstation or tablet. Give it the cable printers it may use and, if needed, the projects it may work on."
        >
          <template #actions>
            <Button label="Add station" icon="pi pi-plus" :disabled="saving" @click="openCreate" />
          </template>
        </EmptyState>
        <EmptyState
          v-else-if="!stations.length"
          icon="pi pi-print"
          title="Add a cable printer first"
          text="A station needs at least one cable label printer. QR label printers are not assigned to stations."
        >
          <template #actions>
            <Button label="Add printer" icon="pi pi-plus" @click="nav.go({ section: 'printers', action: 'create' })" />
          </template>
        </EmptyState>
        <NoMatches
          v-else-if="!shown.length"
          :things="{ one: 'station', many: 'stations' }"
          :query="query"
          :filter="status === 'all' ? '' : statusOptions.find(option => option.value === status)?.label"
          :filter-only="status === 'attention' ? { title: 'Nothing needs attention', text: 'Every enabled station can print all its disciplines without asking which printer to use.' } : undefined"
          @clear="clearFilters"
        />
        <StationList
          v-else
          :stations="shown"
          :pings="printers.statusByPrinter"
          :coverage="coverage"
          :usage="usage"
          :toggling="toggling"
          :removing="removing"
          :locked="busy"
          @edit="open"
          @toggle="toggle"
          @remove="remove"
        />
      </template>

      <!-- For a screen reader: what the search and the filter left. -->
      <p class="visually-hidden" role="status">
        <template v-if="loaded && filtered">Showing {{ shown.length }} of {{ stations.length }} stations.</template>
      </p>
    </AdminPanel>

    <StationDialog
      ref="dialog"
      :visible="dialogOpen"
      :station="editing"
      :printers="cablePrinters"
      :projects="projects"
      :saving="saving"
      :error="saveError"
      @submit="save"
      @close="canLeave"
    />
  </AdminPage>
</template>

<style scoped>
/* On the backdrop, pushed to the end of the toolbar; it wraps under the
   filters on a narrow screen. */
.stations-mode {
  margin-left: auto;
}
@media (max-width: 640px) {
  .stations-mode {
    margin-left: 0;
  }
}

.stations-note {
  max-width: 78ch;
  margin: 0;
  color: var(--tds-ink-2);
}

/* A banner above the rows it could not refresh. */
.visually-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
</style>
