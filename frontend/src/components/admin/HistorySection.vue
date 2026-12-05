<script setup lang="ts">
/**
 * Print history: every print attempt and how it went. Top to bottom: what is
 * being counted (period, project, station, operator), the totals as tiles
 * that filter by result, then the log, with the per-operator totals as its
 * second view.
 *
 * This script is also run by tests/history-date-range.test.mjs, which reads
 * it as text. Keep the opening tag as it is, every import on one line ending
 * in a semicolon, and the top-level names `load`, `since`, `until`, `logs`,
 * `error` and `loading`; whatever is called at the top level or in `load()`
 * before the dates are checked has to be in that test's list of injected
 * names. So there is no `computed` here: what is derived is derived in the
 * components under history/ and in data/history.ts.
 */
import { onActivated, onBeforeUnmount, onDeactivated, onMounted, ref } from "vue";
import { api } from "@/api/client";
import HistoryEntries from "@/components/admin/history/HistoryEntries.vue";
import HistoryEntryDrawer from "@/components/admin/history/HistoryEntryDrawer.vue";
import HistoryExport from "@/components/admin/history/HistoryExport.vue";
import HistoryFilters from "@/components/admin/history/HistoryFilters.vue";
import HistoryOperators from "@/components/admin/history/HistoryOperators.vue";
import HistoryTiles from "@/components/admin/history/HistoryTiles.vue";
import type { NamedId } from "@/components/admin/history/lookups";
import AdminPage from "@/components/admin/ui/AdminPage.vue";
import AdminPanel from "@/components/admin/ui/AdminPanel.vue";
import LoadError from "@/components/admin/ui/LoadError.vue";
import PageStamp from "@/components/admin/ui/PageStamp.vue";
import RefreshButton from "@/components/admin/ui/RefreshButton.vue";
import SearchField from "@/components/admin/ui/SearchField.vue";
import SegmentedControl from "@/components/admin/ui/SegmentedControl.vue";
import { useAdminTarget } from "@/composables/adminTarget";
import { formatWhen } from "@/data/adminTime";
import { HISTORY_PAGE_LIMIT, bucketTotal, historyEntriesQuery, historyQuery, historyTargetFilters, periodSince } from "@/data/history";
import type { HistoryEntry, HistoryPeriod, HistoryStatus, HistoryTotals, OperatorSummary } from "@/data/history";
import { historyDateRange } from "@/utils/historyDateRange";

// ── what is on screen ───────────────────────────────────────────────────────

const logs = ref<HistoryEntry[]>([]);
const summary = ref<{ totals: HistoryTotals } | null>(null);
const people = ref<OperatorSummary[]>([]);
/** Why the last load did not happen: a failed request, or dates that could not be applied. */
const error = ref("");
/** True when `error` is about the dates; the results on screen are then simply the previous ones. */
const rangeRejected = ref(false);
const loading = ref(false);
/** When the entries on screen were read, epoch ms; `null` until a load has succeeded. */
const loadedAt = ref<number | null>(null);
/**
 * The request those entries answered. The controls change at once and the
 * results a moment later (or not at all, when the load fails), so whatever
 * describes the results (the footer, the empty state, the export) reads this
 * and not the controls.
 */
const shown = ref<{ period: HistoryPeriod; status: HistoryStatus | null; limit: number; filtered: boolean; scoped: boolean }>({ period: "7d", status: null, limit: HISTORY_PAGE_LIMIT, filtered: false, scoped: false });

// ── what is asked for ───────────────────────────────────────────────────────

const period = ref<HistoryPeriod>("7d");
/** `datetime-local` values. A preset writes them on every refresh; Custom leaves them to the admin. */
const since = ref("");
const until = ref("");
const projectId = ref<number | null>(null);
const stationId = ref<number | null>(null);
/** `null` is everyone; an empty string is "no operator recorded". */
const operator = ref<string | null>(null);
const status = ref<HistoryStatus | null>(null);
const limit = ref(HISTORY_PAGE_LIMIT);

const view = ref<"entries" | "operators">("entries");
const search = ref("");
const page = ref(1);

/** The operators of the period, kept while one of them is the filter (the summary then lists only that one). */
const operatorChoices = ref<OperatorSummary[]>([]);

// ── what the rows link to, and what the filters offer ───────────────────────

const projects = ref<NamedId[] | null>(null);
const stations = ref<NamedId[] | null>(null);
const templates = ref<NamedId[]>([]);
const optionsError = ref("");

const opened = ref<HistoryEntry | null>(null);
/** The number of the entry in the sheet; set before the entry itself when a link asked for it. */
const openedId = ref<number | null>(null);
/** Why that entry could not be fetched; empty when it could. */
const openProblem = ref("");
const drawerOpen = ref(false);

let generation = 0;
let optionsGeneration = 0;
let entryGeneration = 0;
let refreshQueued = false;
let optionsQueued = false;
/** False while the section sits deactivated in <KeepAlive>. */
let onScreen = false;

async function load() {
  const seq = ++generation;
  const range = historyDateRange(since.value, until.value);
  if (range.error) {
    error.value = `Filters were not applied. ${range.error}`;
    rangeRejected.value = true;
    loading.value = false;
    return;
  }
  loading.value = true;
  error.value = "";
  rangeRejected.value = false;
  const filters = { projectId: projectId.value, stationId: stationId.value, operator: operator.value, status: status.value };
  const asked = { period: period.value, status: filters.status, limit: limit.value, filtered: filtered(), scoped: scoped() };
  try {
    const [entries, totals] = await Promise.all([
      api.get<HistoryEntry[]>(`/api/history?${historyEntriesQuery(range, filters, limit.value)}`),
      api.get<{ totals: HistoryTotals; operators: OperatorSummary[] }>(`/api/history/summary?${historyQuery(range, filters)}`),
    ]);
    if (seq !== generation) return;
    logs.value = entries;
    summary.value = { totals: totals.totals };
    people.value = totals.operators;
    if (filters.operator === null) operatorChoices.value = totals.operators;
    shown.value = asked;
    loadedAt.value = Date.now();
  } catch (e) {
    // The last good results stay on screen under the error, which says so.
    if (seq === generation) error.value = e instanceof Error ? e.message : String(e);
  } finally {
    if (seq === generation) loading.value = false;
  }
}

/** A preset counts back from now, so every refresh moves its start; Custom keeps the admin's dates. */
function anchorPeriod() {
  const start = periodSince(period.value);
  if (start === null) return;
  since.value = start;
  until.value = "";
}

function refresh() {
  anchorPeriod();
  return load();
}

/**
 * One load however many things asked for it in the same tick: mounting,
 * activation and a link's filters all arrive together when the page is
 * opened from another section. `withOptions` also reads the project, station
 * and template lists again.
 */
function requestRefresh(withOptions = false) {
  optionsQueued ||= withOptions;
  if (refreshQueued) return;
  refreshQueued = true;
  queueMicrotask(() => {
    refreshQueued = false;
    if (optionsQueued) {
      optionsQueued = false;
      void loadOptions();
    }
    void refresh();
  });
}

/** A filter changed: back to the first page of a list of the starting length. */
function changed() {
  limit.value = HISTORY_PAGE_LIMIT;
  page.value = 1;
  requestRefresh();
}

function choosePeriod(next: HistoryPeriod) {
  period.value = next;
  // Custom starts from the dates on screen and waits for "Apply dates".
  if (next !== "custom") changed();
}

function clearFilters() {
  projectId.value = null;
  stationId.value = null;
  operator.value = null;
  status.value = null;
  changed();
}

function showOperator(name: string) {
  operator.value = name;
  view.value = "entries";
  search.value = "";
  drawerOpen.value = false;
  changed();
}

function loadMore(next: number) {
  limit.value = next;
  requestRefresh();
}

async function loadOptions() {
  const seq = ++optionsGeneration;
  // The admin token on purpose: a tablet that also holds a station session
  // would otherwise be given only that station's projects.
  const [projectList, stationList, templateList] = await Promise.allSettled([
    api.get<{ id: number; name: string }[]>("/api/projects", { auth: "admin" }),
    api.get<{ id: number; display_name: string; username: string }[]>("/api/stations"),
    api.get<{ id: number; name: string }[]>("/api/templates"),
  ]);
  if (seq !== optionsGeneration) return;
  if (projectList.status === "fulfilled") projects.value = projectList.value.map(p => ({ id: p.id, name: p.name }));
  if (stationList.status === "fulfilled") stations.value = stationList.value.map(s => ({ id: s.id, name: s.display_name || s.username }));
  // Templates only turn a name into a link; without them the name is plain text.
  if (templateList.status === "fulfilled") templates.value = templateList.value.map(t => ({ id: t.id, name: t.name }));
  const missing = [projectList.status === "rejected" && !projects.value ? "projects" : "", stationList.status === "rejected" && !stations.value ? "stations" : ""].filter(Boolean);
  optionsError.value = missing.length
    ? `The list of ${missing.join(" and ")} could not be loaded, so ${missing.length > 1 ? "those filters offer" : "that filter offers"} only what the entries below name.`
    : "";
}

/** Entering the page and the Refresh button: the history and the lists beside it. */
function refreshAll() {
  requestRefresh(true);
}

// ── one entry ───────────────────────────────────────────────────────────────

function openEntry(entry: HistoryEntry) {
  entryGeneration++;
  opened.value = entry;
  openedId.value = entry.id;
  openProblem.value = "";
  drawerOpen.value = true;
}

/**
 * `#history/514`: the entry other screens quote as "History #514". It opens
 * over the list as it is, whatever the filters, so an entry that is not
 * among the loaded ones is fetched on its own.
 */
async function openEntryById(id: number) {
  const known = logs.value.find(entry => entry.id === id);
  if (known) return openEntry(known);
  const seq = ++entryGeneration;
  opened.value = null;
  openedId.value = id;
  openProblem.value = "";
  drawerOpen.value = true;
  try {
    const entry = await api.get<HistoryEntry>(`/api/history/${id}`);
    if (seq === entryGeneration) opened.value = entry;
  } catch (e) {
    if (seq === entryGeneration) openProblem.value = e instanceof Error ? e.message : String(e);
  }
}

/**
 * Focus goes back to the row the sheet was opened from; without one on the
 * page, to the page itself. Not when the sheet closed because a link in it
 * left for another section: focus is that section's by then.
 */
function entryClosed() {
  if (!onScreen) return;
  const row = openedId.value === null ? null : document.querySelector<HTMLElement>(`[data-history-entry="${openedId.value}"] button`);
  (row ?? document.getElementById("admin-content"))?.focus();
}

// ── states ──────────────────────────────────────────────────────────────────

/** A project, station or operator filter is on: what narrows the operator totals. */
function scoped() {
  return projectId.value !== null || stationId.value !== null || operator.value !== null;
}

/** Any filter is on, the result included (the period is not a filter to clear). */
function filtered() {
  return scoped() || status.value !== null;
}

/** Nothing has loaded yet and something still may: skeletons. */
function pending() {
  return loadedAt.value === null && (loading.value || !error.value);
}

function stamp() {
  return loadedAt.value === null ? null : new Date(loadedAt.value).toISOString();
}

function loadErrorMessage() {
  const reason = /[.!?…]$/.test(error.value.trim()) ? error.value.trim() : `${error.value.trim()}.`;
  return loadedAt.value === null
    ? `Print history could not be loaded. ${reason}`
    : `Print history could not be refreshed. ${reason} The numbers and entries below are from ${formatWhen(stamp())} and may not match the filters above.`;
}

// ── links into the page ─────────────────────────────────────────────────────

// `#history?status=error&project=3&station=10&operator=Alex&period=30d`. A
// link describes a whole view, so it replaces the filters instead of adding
// to whatever was left from the last visit. `#history/514` opens one entry.
useAdminTarget("history", target => {
  if (target.params) {
    const wanted = historyTargetFilters(target.params);
    period.value = wanted.period ?? "7d";
    projectId.value = wanted.projectId;
    stationId.value = wanted.stationId;
    operator.value = wanted.operator;
    status.value = wanted.status;
    search.value = "";
    view.value = "entries";
    changed();
  }
  if (typeof target.id === "number") void openEntryById(target.id);
});

// The section lives in <KeepAlive>: mounted once, activated on every return.
// Both ask for fresh data (and are one request on the first visit).
function enter() {
  onScreen = true;
  refreshAll();
}
onMounted(enter);
onActivated(enter);
// A teleported sheet is not hidden with its section, and an entry still on
// its way must not open over the next one.
onDeactivated(() => {
  onScreen = false;
  entryGeneration++;
  drawerOpen.value = false;
});
onBeforeUnmount(() => {
  generation++;
  optionsGeneration++;
  entryGeneration++;
});
</script>

<template>
  <AdminPage
    title="Print history"
    description="Every print attempt and how it went. One attempt is normally a pair of labels. Sent means handed to the printer: a printer does not confirm that the label came out."
  >
    <template #actions>
      <PageStamp :at="loadedAt" />
      <RefreshButton :loading="loading" @click="refreshAll" />
      <HistoryExport :view="view" :entries="logs" :search="search" :people="people" :total="bucketTotal(summary?.totals, shown.status)" :limit="shown.limit" />
    </template>

    <template #toolbar>
      <HistoryFilters
        v-model:since="since"
        v-model:until="until"
        v-model:project-id="projectId"
        v-model:station-id="stationId"
        v-model:operator="operator"
        :period="period"
        :projects="projects"
        :stations="stations"
        :entries="logs"
        :operators="operatorChoices"
        :range-error="rangeRejected ? error : ''"
        :options-error="optionsError"
        :busy="loading"
        :clearable="filtered()"
        @update:period="choosePeriod"
        @update:project-id="changed"
        @update:station-id="changed"
        @update:operator="changed"
        @apply="changed"
        @clear="clearFilters"
        @retry-options="loadOptions"
      />
    </template>

    <div class="history">
      <LoadError v-if="error && !rangeRejected" :message="loadErrorMessage()" @retry="refreshAll" />

      <HistoryTiles v-model:status="status" :totals="summary?.totals ?? null" @update:status="changed" />

      <template v-if="pending() || loadedAt !== null">
        <div class="history__bar">
          <SegmentedControl
            v-model="view"
            :options="[
              { value: 'entries', label: 'Entries', count: loadedAt === null ? undefined : Math.max(logs.length, bucketTotal(summary?.totals, shown.status) ?? 0) },
              { value: 'operators', label: 'Operator totals', count: loadedAt === null ? undefined : people.length },
            ]"
            label="Show"
          />
          <SearchField
            v-if="view === 'entries' && logs.length"
            v-model="search"
            placeholder="Find a label, operator, printer or #entry"
            label="Search the loaded entries"
            @update:model-value="page = 1"
          />
        </div>

        <AdminPanel flush>
          <HistoryEntries
            v-if="view === 'entries'"
            v-model:page="page"
            :entries="logs"
            :search="search"
            :pending="pending()"
            :refreshing="loading && loadedAt !== null"
            :total="bucketTotal(summary?.totals, shown.status)"
            :limit="shown.limit"
            :period="shown.period"
            :filtered="shown.filtered"
            :projects="projects"
            :stations="stations"
            :templates="templates"
            @open="openEntry"
            @more="loadMore"
            @clear-filters="clearFilters"
            @clear-search="search = ''"
            @all-time="choosePeriod('all')"
          />
          <HistoryOperators
            v-else
            :people="people"
            :pending="pending()"
            :refreshing="loading && loadedAt !== null"
            :period="shown.period"
            :filtered="shown.scoped"
            @show="showOperator"
            @clear-filters="clearFilters"
            @all-time="choosePeriod('all')"
          />
        </AdminPanel>
      </template>
    </div>

    <HistoryEntryDrawer
      v-model:visible="drawerOpen"
      :entry="opened"
      :entry-id="openedId"
      :problem="openProblem"
      :projects="projects"
      :stations="stations"
      :templates="templates"
      @closed="entryClosed"
      @show-operator="showOperator"
      @retry="openedId !== null && openEntryById(openedId)"
    />
  </AdminPage>
</template>

<style scoped>
/* A size container: the tiles follow the width this page really has, which
   the rail changes by 176px in the same window. */
.history {
  container: history / inline-size;
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
}

/* The view switch and the search of the list under them. */
.history__bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  min-width: 0;
}

</style>
