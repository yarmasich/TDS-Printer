<script setup lang="ts">
/**
 * Legacy API keys: credentials for apps that print through the API without
 * FloorHub project routing. The page lists them, creates one (the key itself
 * is shown once and never again), disables, enables and revokes.
 *
 * Three reads, none of which waits for another:
 *   - the keys (GET /api/api-keys?kind=legacy), which is the page;
 *   - the print history summary of the last seven days, for the "Prints"
 *     column: quiet, a key without its count is still a key;
 *   - what prints where (GET /api/printers/usage), to put a real discipline
 *     into the request example: quiet as well.
 * All three run again whenever the page is returned to, since it lives in
 * <KeepAlive>. A failed refresh keeps the last good list under an error.
 */
import { computed, nextTick, onActivated, onDeactivated, onMounted, ref } from "vue";
import Button from "primevue/button";
import { useToast } from "primevue/usetoast";
import { api, ApiError } from "@/api/client";
import type { ApiKey, ApiKeyCreated, PrinterUsage } from "@/api/types";
import ApiKeyTable from "@/components/admin/apikeys/ApiKeyTable.vue";
import ApiReferencePanel from "@/components/admin/apikeys/ApiReferencePanel.vue";
import CreateKeyDialog, { type CreateFailure } from "@/components/admin/apikeys/CreateKeyDialog.vue";
import AdminPage from "@/components/admin/ui/AdminPage.vue";
import AdminPanel from "@/components/admin/ui/AdminPanel.vue";
import EmptyState from "@/components/admin/ui/EmptyState.vue";
import NoMatches from "@/components/admin/ui/NoMatches.vue";
import EntityLink from "@/components/admin/ui/EntityLink.vue";
import LoadError from "@/components/admin/ui/LoadError.vue";
import PageStamp from "@/components/admin/ui/PageStamp.vue";
import RefreshButton from "@/components/admin/ui/RefreshButton.vue";
import OneTimeKeyDialog from "@/components/admin/ui/OneTimeKeyDialog.vue";
import SearchField from "@/components/admin/ui/SearchField.vue";
import SegmentedControl from "@/components/admin/ui/SegmentedControl.vue";
import SkeletonRows from "@/components/admin/ui/SkeletonRows.vue";
import { confirmAction, confirmDanger } from "@/composables/adminConfirm";
import { useAdminRequests } from "@/composables/adminRequests";
import { useAdminTarget } from "@/composables/adminTarget";
import { formatWhen } from "@/data/adminTime";
import { exampleDiscipline, type ExampleDiscipline } from "@/data/apiKeyReference";
import { filterKeys, keyCounts, type KeyFilter, type OperatorPrints } from "@/data/apiKeys";
import { lastUsedLabel } from "@/data/integrationKeys";
import { useAdminNav } from "@/stores/adminNav";
import { useAdminOverview } from "@/stores/adminOverview";
import { usePrinters } from "@/stores/printers";

const toast = useToast();
const nav = useAdminNav();
const overview = useAdminOverview();
const printers = usePrinters();
// One request per action: a second tap on the same action is dropped.
const requests = useAdminRequests();

/** Why a request failed, in words an admin can act on. */
function reason(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  // `fetch` rejects with a TypeError when there was no answer at all.
  if (error instanceof TypeError) return "The server could not be reached";
  return error instanceof Error ? error.message : String(error);
}
/** A server message as a sentence of its own: capital first, full stop last. */
function sentence(text: string): string {
  const trimmed = text.trim();
  const capital = trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
  return /[.!?…]$/.test(capital) ? capital : `${capital}.`;
}

// ── the list ────────────────────────────────────────────────────────────────

const keys = ref<ApiKey[]>([]);
/** True once a load has succeeded: only then is an empty list really empty. */
const loaded = ref(false);
/** Why the latest load failed; empty after one that worked. */
const loadError = ref("");
/** Epoch ms of the read that produced `keys`. */
const loadedAt = ref<number | null>(null);

let listRequest: Promise<void> | null = null;

/** Reloads the keys. Overlapping calls share one request. Never throws. */
function refresh(): Promise<void> {
  if (listRequest) return listRequest;
  listRequest = requests
    .run("refresh", async () => {
      try {
        // Integration keys are managed on the Integrations page.
        keys.value = await api.get<ApiKey[]>("/api/api-keys?kind=legacy");
        loaded.value = true;
        loadedAt.value = Date.now();
        loadError.value = "";
        applyWanted();
      } catch (error) {
        loadError.value = reason(error);
      }
    })
    .finally(() => {
      listRequest = null;
    });
  return listRequest;
}

/**
 * Reloads after a change. A refresh that was already on its way may have
 * been answered before the change reached the server, so it is not trusted:
 * wait for it, then ask again.
 */
async function refreshAfterChange(): Promise<void> {
  if (listRequest) await listRequest;
  await refresh();
}

const loadedIso = computed(() => (loadedAt.value === null ? null : new Date(loadedAt.value).toISOString()));
const loadErrorMessage = computed(() =>
  loaded.value
    ? `The list could not be refreshed and is shown as of ${formatWhen(loadedIso.value)}. ${sentence(loadError.value)}`
    : `The API keys could not be loaded. ${sentence(loadError.value)}`,
);

// ── prints per key, and the discipline in the request example ───────────────

const PRINTS_DAYS = 7;
const operators = ref<OperatorPrints[] | null>(null);
const printsState = ref<"loading" | "ready" | "failed">("loading");
let printsRequest: Promise<void> | null = null;

/** Quiet: counts that could not be refreshed stay as they were. */
function loadPrints(): Promise<void> {
  if (printsRequest) return printsRequest;
  printsRequest = (async () => {
    try {
      const since = new Date(Date.now() - PRINTS_DAYS * 86_400_000).toISOString();
      const summary = await api.get<{ operators: OperatorPrints[] }>(
        `/api/history/summary?since=${encodeURIComponent(since)}`,
      );
      operators.value = summary.operators;
      printsState.value = "ready";
    } catch {
      if (!operators.value) printsState.value = "failed";
    } finally {
      printsRequest = null;
    }
  })();
  return printsRequest;
}

const example = ref<ExampleDiscipline | null>(null);
let exampleRequest: Promise<void> | null = null;

/** Quiet: without it the example names placeholders instead of a discipline. */
function loadExample(): Promise<void> {
  if (exampleRequest) return exampleRequest;
  exampleRequest = (async () => {
    try {
      example.value = exampleDiscipline(await api.get<PrinterUsage[]>("/api/printers/usage", { auth: "admin" }));
    } catch {
      // Keeps the discipline it had.
    } finally {
      exampleRequest = null;
    }
  })();
  return exampleRequest;
}

/** All three reads. Resolves when the keys have answered; the two quiet ones follow on their own. */
function reloadAll(): Promise<void> {
  void loadPrints();
  void loadExample();
  return refresh();
}

/**
 * The Refresh button spins only for a refresh somebody asked for, and only
 * until the keys have answered: a slow history summary must not hold the
 * button, or the "Try again" of a failed load, hostage.
 */
const refreshingByHand = ref(false);
async function refreshByHand() {
  if (refreshingByHand.value) return;
  refreshingByHand.value = true;
  try {
    await reloadAll();
  } finally {
    refreshingByHand.value = false;
  }
}

// ── search and filters ──────────────────────────────────────────────────────

const query = ref("");
const filter = ref<KeyFilter>("all");
/** Relative times are measured against the moment the list was read. */
const now = computed(() => loadedAt.value ?? Date.now());

const counts = computed(() => keyCounts(keys.value, now.value));
const FILTER_LABELS: [KeyFilter, string][] = [
  ["all", "All"],
  // "Enabled", the word Integrations uses for the same state ("Active" there means used lately).
  ["active", "Enabled"],
  ["disabled", "Disabled"],
  ["unused", "Unused"],
];
/** No counts until a list has loaded: "All 0" would claim there are no keys. */
const filterOptions = computed<{ value: KeyFilter; label: string; count?: number }[]>(() =>
  FILTER_LABELS.map(([value, label]) => ({ value, label, ...(loaded.value ? { count: counts.value[value] } : {}) })),
);
const shown = computed(() => filterKeys(keys.value, { filter: filter.value, query: query.value }, now.value));

/** The admin's one "nothing matches" state (NoMatches.vue). An empty "Unused" is good news. */
const noMatch = computed(() => ({
  things: { one: "key", many: "keys" },
  query: query.value,
  filter: filter.value === "all" ? "" : filterOptions.value.find(option => option.value === filter.value)?.label,
  filterOnly: filter.value === "unused"
    ? { title: "Every key is in use", text: "Every key has been used in the last 30 days." }
    : undefined,
}));
function clearFilters() {
  query.value = "";
  filter.value = "all";
}

const activeSummary = computed(() => {
  const active = counts.value.active;
  if (!active) return "No key is enabled, so no app can print with a legacy key right now. An enabled key prints on";
  return `${active === 1 ? "1 enabled key prints" : `${active.toLocaleString("en-US")} enabled keys print`} on`;
});
const printerPhrase = computed(() =>
  printers.printers.length ? `all ${printers.printers.length} printers` : "every printer",
);

// ── one key: reveal, enable or disable, revoke ──────────────────────────────

const table = ref<InstanceType<typeof ApiKeyTable> | null>(null);

/** Brings a key's row into view and flashes it, lifting a filter that hides it. */
async function reveal(id: number) {
  if (!shown.value.some(key => key.id === id)) clearFilters();
  await nextTick();
  table.value?.flash(id);
}

type WantedKey = { id: number } | { name: string };
/** The key a link asked for; kept until a list has loaded to look it up in. */
const wanted = ref<WantedKey | null>(null);

const findWanted = (want: WantedKey) =>
  keys.value.find(candidate => ("id" in want ? candidate.id === want.id : candidate.name === want.name));

/** Runs after every load that worked, and at once when a list is already here. */
function applyWanted() {
  const want = wanted.value;
  if (!want || !loaded.value) return;
  wanted.value = null;
  const key = findWanted(want);
  if (key) {
    void reveal(key.id);
    return;
  }
  toast.add({
    severity: "info",
    summary: "That key is not in the list",
    detail: "name" in want
      ? `There is no legacy key named “${want.name}”. It may have been revoked.`
      : "It may have been revoked.",
    life: 6000,
  });
}

/** A change is being saved: every action waits for it. */
const saving = computed(() => requests.busy("create") || requests.busy("toggle") || requests.busy("delete"));
const changingId = ref<number | null>(null);

async function toggle(key: ApiKey) {
  const enable = !key.enabled;
  if (!enable) {
    // Reversible, so not the red question: Enable brings the key back as it was.
    const sure = await confirmAction({
      icon: "pi pi-ban",
      header: `Disable key “${key.name}”?`,
      message: `Apps that send this key are refused until you enable it again.\n\n${lastUsedLabel(key.last_used_at)}.`,
      acceptLabel: "Disable key",
    });
    if (!sure) return;
  }
  await requests.run("toggle", async () => {
    changingId.value = key.id;
    try {
      const saved = await api.put<ApiKey>(`/api/api-keys/${key.id}`, { enabled: enable });
      keys.value = keys.value.map(row => (row.id === saved.id ? saved : row));
      toast.add({
        severity: "success",
        summary: `Key “${key.name}” ${enable ? "enabled" : "disabled"}`,
        detail: enable ? "Apps that send it can print again." : "Apps that send it are refused until it is enabled again.",
        life: 5000,
      });
    } catch (error) {
      toast.add({
        severity: "error",
        summary: `Key “${key.name}” was not ${enable ? "enabled" : "disabled"}`,
        detail: sentence(reason(error)),
        life: 8000,
      });
    }
    await refreshAfterChange();
    changingId.value = null;
    void overview.refresh();
  });
}

async function revoke(key: ApiKey) {
  const sure = await confirmDanger({
    header: `Revoke key “${key.name}”?`,
    message:
      "Apps that still send this key are refused at once. A revoked key cannot be restored: the app would need a new one.\n\n"
      + `${lastUsedLabel(key.last_used_at)}. Its entries in print history are kept.`,
    acceptLabel: "Revoke key",
  });
  if (!sure) return;
  await requests.run("delete", async () => {
    changingId.value = key.id;
    try {
      await api.delete(`/api/api-keys/${key.id}`);
      keys.value = keys.value.filter(row => row.id !== key.id);
      toast.add({
        severity: "success",
        summary: `Key “${key.name}” revoked`,
        detail: "Requests that send it are refused from now on.",
        life: 5000,
      });
    } catch (error) {
      toast.add({
        severity: "error",
        summary: `Key “${key.name}” was not revoked`,
        detail: sentence(reason(error)),
        life: 8000,
      });
    }
    await refreshAfterChange();
    changingId.value = null;
    void overview.refresh();
  });
}

// ── create ──────────────────────────────────────────────────────────────────

const createOpen = ref(false);
const createFailure = ref<CreateFailure | null>(null);
/** Integration keys: not listed here, but their names are taken all the same. */
const scopedKeys = ref<ApiKey[]>([]);
const knownKeys = computed(() => [...keys.value, ...scopedKeys.value]);

/** Quiet: without it a clash with an integration key is reported by the server instead. */
async function loadScopedKeys() {
  try {
    scopedKeys.value = await api.get<ApiKey[]>("/api/api-keys?kind=scoped");
  } catch {
    // Keeps the names it had.
  }
}

// The plaintext is returned once; we hold it only until the dialog closes.
const created = ref<ApiKeyCreated | null>(null);

const createButton = ref<{ $el: HTMLElement } | null>(null);
/** What had focus when the form was opened, to hand it back afterwards. */
let opener: HTMLElement | null = null;

/** After the dialogs: back to the control that opened them, or the header's Create key. */
async function restoreFocus() {
  await nextTick();
  const target = opener?.isConnected ? opener : createButton.value?.$el;
  opener = null;
  // The new row is being scrolled to; focusing must not pull the page back up.
  target?.focus({ preventScroll: true });
}

function openCreate() {
  // One key at a time: the one on screen has to be dealt with first.
  if (created.value || createOpen.value) return;
  const focused = document.activeElement;
  opener = focused instanceof HTMLElement && focused !== document.body ? focused : null;
  createFailure.value = null;
  createOpen.value = true;
  // The form checks the name against what exists, so read that afresh.
  void refresh();
  void loadScopedKeys();
}

/** Cancel, Escape and the close button; a successful create closes the form itself. */
function closeCreate(open: boolean) {
  if (open || !createOpen.value) return;
  createOpen.value = false;
  void restoreFocus();
}

async function create(name: string) {
  await requests.run("create", async () => {
    createFailure.value = null;
    try {
      const made = await api.post<ApiKeyCreated>("/api/api-keys", { name });
      created.value = made;
      createOpen.value = false;
      // The list keeps the row, never the key.
      const { key: _plaintext, ...row } = made;
      keys.value = [row, ...keys.value.filter(existing => existing.id !== row.id)];
      // Not awaited: the dialog that shows the key must not wait for the list.
      void refreshAfterChange();
      void overview.refresh();
    } catch (error) {
      const conflict = error instanceof ApiError && error.status === 409;
      createFailure.value = { name, conflict, message: reason(error) };
      // Somebody holds that name and this page did not know: find out who.
      if (conflict) void Promise.all([refreshAfterChange(), loadScopedKeys()]);
    }
  });
}

function closeCreated(open: boolean) {
  if (open || !created.value) return;
  const id = created.value.id;
  created.value = null;
  void reveal(id);
  void restoreFocus();
}

// ── arriving and leaving ────────────────────────────────────────────────────

useAdminTarget("api-keys", target => {
  if (target.action === "create") {
    openCreate();
    return;
  }
  // `#api-keys/<id>`, or a name: the print history knows a key only by name.
  const name = target.params?.name;
  let want: WantedKey;
  if (typeof target.id === "number") want = { id: target.id };
  else if (typeof target.id === "string") want = { name: target.id };
  else if (typeof name === "string" && name) want = { name };
  else return;
  wanted.value = want;
  // A key that is already on screen is shown at once. One that is not may be
  // new, so it is looked up in a fresh list (or, if that cannot be read, in
  // the one in hand) before the page says it does not exist.
  if (loaded.value && findWanted(want)) applyWanted();
  void refresh().then(applyWanted);
});

onMounted(reloadAll);
// Inside <KeepAlive> this also runs right after the mount, where the three
// reads above are already on their way and are simply shared.
onActivated(reloadAll);
// A dialog is teleported to <body>, so it would stay on screen over the next
// section. The form holds nothing worth keeping; the new key is protected by
// `canLeave` below and cannot be open here.
onDeactivated(() => {
  createOpen.value = false;
});

/**
 * The shell asks before every navigation away. A key that is on screen for
 * the only time it can be must not be lost to Back or to the command palette.
 */
async function canLeave(): Promise<boolean> {
  if (requests.busy("create")) {
    toast.add({ severity: "info", summary: "The key is being created", detail: "Wait for it to appear first.", life: 4000 });
    return false;
  }
  if (created.value) {
    toast.add({
      severity: "warn",
      summary: "Finish with the new key first",
      detail: "Copy it and choose Done. It cannot be shown again.",
      life: 6000,
    });
    return false;
  }
  return true;
}

defineExpose({ canLeave });
</script>

<template>
  <AdminPage
    title="Legacy API keys"
    :count="loaded ? keys.length : undefined"
    description="Keys for apps that print without FloorHub project routing."
  >
    <template #actions>
      <PageStamp :at="loadedAt" />
      <RefreshButton :loading="refreshingByHand" @click="refreshByHand" />
      <Button ref="createButton" label="Create key" icon="pi pi-plus" :disabled="saving" @click="openCreate" />
    </template>

    <template v-if="keys.length || (!loaded && !loadError)" #toolbar>
      <SearchField v-model="query" placeholder="Filter by name or key prefix" label="Filter API keys" />
      <SegmentedControl v-model="filter" :options="filterOptions" label="Show keys" />
    </template>

    <AdminPanel flush>
      <LoadError v-if="loadError" :message="loadErrorMessage" @retry="refreshByHand" />

      <SkeletonRows v-if="!loaded && !loadError" :rows="3" />

      <template v-else-if="loaded">
        <EmptyState
          v-if="!keys.length"
          icon="pi pi-key"
          title="No legacy API keys"
          text="Create one for an app that prints through the API without FloorHub project routing. Keys limited to FloorHub projects are issued under Integrations."
        >
          <template #actions>
            <Button label="Create key" icon="pi pi-plus" :disabled="saving" @click="openCreate" />
            <Button label="Open Integrations" severity="secondary" @click="nav.go({ section: 'integrations' })" />
          </template>
        </EmptyState>

        <NoMatches v-else-if="!shown.length" v-bind="noMatch" @clear="clearFilters" />

        <ApiKeyTable
          v-else
          ref="table"
          :keys="shown"
          :operators="operators"
          :prints="printsState"
          :now="now"
          :busy="saving"
          :changing-id="changingId"
          @toggle="toggle"
          @revoke="revoke"
        />
      </template>

      <template v-if="loaded && keys.length" #footer>
        <p class="keys-note">
          {{ activeSummary }}
          <EntityLink class="keys-note__first" section="printers">{{ printerPhrase }}</EntityLink>, with no project
          check. Keys limited to FloorHub projects are issued under
          <EntityLink class="keys-note__last" section="integrations">Integrations</EntityLink>.
        </p>
      </template>
    </AdminPanel>

    <ApiReferencePanel :printer-count="printers.printers.length" :discipline="example" />

    <CreateKeyDialog
      :visible="createOpen"
      :known="knownKeys"
      :creating="requests.busy('create')"
      :failure="createFailure"
      @update:visible="closeCreate"
      @create="create"
    />

    <!-- Plaintext shown exactly once -->
    <OneTimeKeyDialog
      :visible="!!created"
      :title="created ? `Key for ${created.name} created` : 'Key created'"
      :secret="created?.key ?? ''"
      description="Copy this key now and store it in the app that will send it. It is shown only this once: afterwards the list has just its first characters."
      @update:visible="closeCreated"
    />
  </AdminPage>
</template>

<style scoped>

.keys-note {
  margin: 0;
  font-size: 13.5px;
  color: var(--tds-ink-3);
}
/* Two links in one wrapping sentence. On a touch screen EntityLink centres a
   44px tap area on a link's text, and on a phone these two can land on
   neighbouring lines, one above the other. So each grows away from the
   other instead: the first upwards, the last downwards, and the note keeps
   enough room above and below for both (the panel clips what leaves it). */
@media (pointer: coarse) {
  .keys-note {
    margin: 8px 0 14px;
  }
  a.keys-note__first::after {
    top: auto;
    bottom: -1px;
    transform: none;
  }
  a.keys-note__last::after {
    top: -1px;
    transform: none;
  }
}
</style>
