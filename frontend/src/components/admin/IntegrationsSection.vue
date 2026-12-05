<script setup lang="ts">
/**
 * Integrations: the systems that print through the API with their own scoped
 * keys (in practice one per FloorHub installation), the keys of each, and the
 * printers each has assigned to its projects.
 *
 * This file owns the data and every request. One list is read from
 * GET /api/integrations (plus the project names, for the links); a create,
 * enable, disable or revoke applies the server's answer to that list and then
 * reads it again, so the page is right even when the second read fails.
 * Changes are single-flight (`busy`); reads are not blocked by them and only
 * the newest read is applied.
 */
import { computed, nextTick, onActivated, onDeactivated, onMounted, ref, useTemplateRef, watch } from "vue";
import Button from "primevue/button";
import { useToast } from "primevue/usetoast";
import { api } from "@/api/client";
import type { Project } from "@/api/types";
import IntegrationAssignments from "@/components/admin/integrations/IntegrationAssignments.vue";
import IntegrationCard from "@/components/admin/integrations/IntegrationCard.vue";
import IntegrationKeys from "@/components/admin/integrations/IntegrationKeys.vue";
import IntegrationPrinters from "@/components/admin/integrations/IntegrationPrinters.vue";
import NewIntegrationDialog from "@/components/admin/integrations/NewIntegrationDialog.vue";
import NewKeyDialog from "@/components/admin/integrations/NewKeyDialog.vue";
import AdminPage from "@/components/admin/ui/AdminPage.vue";
import AdminPanel from "@/components/admin/ui/AdminPanel.vue";
import EmptyState from "@/components/admin/ui/EmptyState.vue";
import LoadError from "@/components/admin/ui/LoadError.vue";
import PageStamp from "@/components/admin/ui/PageStamp.vue";
import RefreshButton from "@/components/admin/ui/RefreshButton.vue";
import OneTimeKeyDialog from "@/components/admin/ui/OneTimeKeyDialog.vue";
import SkeletonRows from "@/components/admin/ui/SkeletonRows.vue";
import { confirmAction, confirmDanger } from "@/composables/adminConfirm";
import { flashAdminTarget, useAdminTarget } from "@/composables/adminTarget";
import { formatWhen } from "@/data/adminTime";
import { integrationFailure, keyActionFailure } from "@/data/integrationErrors";
import { keyRequest, type IntegrationScope } from "@/data/integrationKeys";
import {
  pickSelection, withIntegration, withKey, withKeyEnabled, withoutKey,
  type Integration, type IntegrationKey,
} from "@/data/integrationView";
import { useAdminOverview } from "@/stores/adminOverview";

const toast = useToast();
const overview = useAdminOverview();

// ── the list ────────────────────────────────────────────────────────────────

const integrations = ref<Integration[]>([]);
/** TDS projects, for the name behind a linked project's number. */
const projects = ref<Project[]>([]);
const selectedId = ref("");
const selected = computed(() => integrations.value.find(item => item.id === selectedId.value));
/** The same list is attached to every integration. */
const printers = computed(() => integrations.value[0]?.printers ?? []);

/** True once a read has succeeded: an empty list then really is empty. */
const loaded = ref(false);
const loading = ref(false);
const loadError = ref("");
const loadedAt = ref<number | null>(null);
/** A create, enable, disable or revoke is in flight; a second one is not started. */
const busy = ref(false);
/** The key that change is about, for the spinner on its button. */
const acting = ref<{ key: number; what: "toggle" | "revoke" } | null>(null);

/** False while the section sits deactivated in <KeepAlive>. */
let onScreen = false;
/** Only the newest read is applied: an older answer arriving late changes nothing. */
let readNumber = 0;

/**
 * Runs `action` once no change is in flight. Used to move focus: the buttons
 * it could land on are disabled until the change and its reload have finished.
 */
function whenIdle(action: () => void) {
  const run = () => void nextTick(() => {
    if (onScreen) action();
  });
  if (!busy.value) {
    run();
    return;
  }
  const stop = watch(busy, value => {
    if (value) return;
    stop();
    run();
  });
}

/** Reads the list. Never throws: a failure is shown above the last good data. */
async function reload(): Promise<void> {
  const mine = ++readNumber;
  loading.value = true;
  // With the admin token: a tablet that also holds a station session would
  // otherwise be given only that station's projects. A nicety, so its failure
  // is not the page's: a linked project then shows as its number.
  const projectList = api.get<Project[]>("/api/projects", { auth: "admin" }).catch(() => null);
  try {
    const list = await api.get<Integration[]>("/api/integrations");
    const names = await projectList;
    if (mine !== readNumber) return;
    integrations.value = list;
    if (names) projects.value = names;
    // The selection survives a reload while its integration does.
    selectedId.value = pickSelection(list, selectedId.value);
    loaded.value = true;
    loadedAt.value = Date.now();
    loadError.value = "";
    applyWanted(true);
  } catch (error) {
    if (mine !== readNumber) return;
    loadError.value = integrationFailure("load", error).message;
  } finally {
    if (mine === readNumber) loading.value = false;
  }
}

/** The Refresh button, the retry of a failed load and every return to the page. */
function refresh() {
  if (loading.value || busy.value) return;
  void reload();
}

const loadedAtIso = computed(() => (loadedAt.value === null ? null : new Date(loadedAt.value).toISOString()));
const loadErrorMessage = computed(() =>
  loaded.value && loadedAtIso.value
    ? `${loadError.value} This page still shows what was loaded at ${formatWhen(loadedAtIso.value)}.`
    : loadError.value,
);

// ── targets: #integrations/<id> selects, #integrations/new opens the form ───

const layout = useTemplateRef<HTMLElement>("layout");
const keysPanel = useTemplateRef<InstanceType<typeof IntegrationKeys>>("keysPanel");

function cardOf(id: string): HTMLElement | null {
  return layout.value?.querySelector<HTMLElement>(`[data-integration="${CSS.escape(id)}"]`) ?? null;
}

/** An integration a link asked for, kept until the list that can answer it is here. */
let wantedId: string | null = null;

/** `fresh`: the list has just been read, so an id it does not have is gone, not merely unknown yet. */
function applyWanted(fresh: boolean) {
  const id = wantedId;
  if (id === null) return;
  if (integrations.value.some(item => item.id === id)) {
    wantedId = null;
    selectedId.value = id;
    void nextTick(() => {
      if (onScreen) flashAdminTarget(cardOf(id));
    });
  } else if (fresh) {
    wantedId = null;
    toast.add({
      severity: "warn",
      summary: "Integration not found",
      detail: "The link points to an integration that no longer exists.",
      life: 6000,
    });
  }
}

useAdminTarget("integrations", target => {
  if (target.action === "create") {
    openIntegrationDialog();
    return;
  }
  if (target.id === undefined) return;
  wantedId = String(target.id);
  applyWanted(false);
  // Not in the list in hand: it may have been created since. Ask again
  // (a read already under way will answer).
  if (wantedId !== null && !loading.value) void reload();
});

// ── create an integration ───────────────────────────────────────────────────

type FormError = { message: string; field: boolean };

const integrationDialog = ref(false);
const integrationError = ref<FormError | null>(null);
/** Where focus goes once the dialog that is closing has gone. */
let afterDialog: (() => void) | null = null;

function openIntegrationDialog() {
  if (integrationDialog.value || keyShown.value) return;
  integrationError.value = null;
  keyDialog.value = false;
  integrationDialog.value = true;
}

async function createIntegration(typed: string) {
  const name = typed.trim();
  if (!name) {
    integrationError.value = { message: "Enter an integration name.", field: true };
    return;
  }
  if (busy.value) return;
  busy.value = true;
  integrationError.value = null;
  try {
    const added = await api.post<{ id: string; name: string }>("/api/integrations", { name });
    // On screen and selected at once; the reload below fills in the rest.
    integrations.value = withIntegration(integrations.value, added);
    selectedId.value = added.id;
    // The next step is its first key: that is where focus goes.
    afterDialog = () => whenIdle(() => {
      flashAdminTarget(cardOf(added.id));
      keysPanel.value?.focusCreate();
    });
    integrationDialog.value = false;
    toast.add({
      severity: "success",
      summary: "Integration created",
      detail: `“${added.name}” can’t connect until it has a key.`,
      life: 6000,
    });
    void overview.refresh();
    await reload();
  } catch (error) {
    integrationError.value = integrationFailure("createIntegration", error, name);
  } finally {
    busy.value = false;
  }
}

// ── create a key ────────────────────────────────────────────────────────────

const keyDialog = ref(false);
const keyError = ref<FormError | null>(null);
/** The integration the key dialog was opened for; the selection may not change under it. */
const keyFor = ref<{ id: string; name: string } | null>(null);

/** A key that has just been created: its plaintext exists only here, and only until "Done". */
const newKey = ref<{ id: number; name: string; integration: string; secret: string } | null>(null);
const keyShown = ref(false);
/** The request that will answer with that plaintext is in flight. */
let creatingKey = false;

function openKeyDialog() {
  const integration = selected.value;
  if (!integration || keyDialog.value || keyShown.value) return;
  keyFor.value = { id: integration.id, name: integration.name };
  keyError.value = null;
  integrationDialog.value = false;
  keyDialog.value = true;
}

async function createKey(form: { name: string; scopes: IntegrationScope[] }) {
  const integration = keyFor.value;
  if (!integration) return;
  let body: ReturnType<typeof keyRequest>;
  try {
    body = keyRequest(form.name, form.scopes);
  } catch (problem) {
    keyError.value = {
      message: problem instanceof Error ? problem.message : "Check the key settings.",
      field: !form.name.trim(),
    };
    return;
  }
  if (busy.value) return;
  busy.value = true;
  creatingKey = true;
  keyError.value = null;
  try {
    const created = await api.post<IntegrationKey & { key: string }>(
      `/api/integrations/${encodeURIComponent(integration.id)}/keys`,
      body,
    );
    // First of all, before anything else can fail: the server keeps only a
    // hash, so this answer is the one chance to show the key.
    newKey.value = { id: created.id, name: created.name, integration: integration.name, secret: created.key };
    keyShown.value = true;
    creatingKey = false;
    keyDialog.value = false;
    integrations.value = withKey(integrations.value, integration.id, {
      id: created.id, name: created.name, prefix: created.prefix, enabled: created.enabled,
      scopes: created.scopes, created_at: created.created_at, last_used_at: created.last_used_at,
    });
    void overview.refresh();
    await reload();
  } catch (error) {
    const failure = integrationFailure("createKey", error, body.name);
    if (failure.gone) {
      // Deleted elsewhere: there is nothing left to create a key for.
      keyDialog.value = false;
      toast.add({ severity: "error", summary: "Key not created", detail: failure.message, life: 8000 });
      void reload();
    } else {
      keyError.value = failure;
    }
  } finally {
    creatingKey = false;
    busy.value = false;
  }
}

/** "Done" in the one-time dialog. The plaintext is dropped once the dialog has gone. */
function onKeyDialogGone() {
  const shown = newKey.value;
  newKey.value = null;
  if (!shown || !onScreen) return;
  void nextTick(() => {
    if (!keysPanel.value?.focusKey(shown.id)) keysPanel.value?.focusCreate();
  });
}

// ── enable, disable, revoke ─────────────────────────────────────────────────

/** The integration a key belongs to, in the list as it is now. */
function ownerOf(key: IntegrationKey): Integration | undefined {
  return integrations.value.find(item => item.keys.some(candidate => candidate.id === key.id));
}

/** Said in a confirmation when the key is the last one the integration can connect with. */
function lastEnabledNote(key: IntegrationKey, owner: Integration | undefined, then: string): string {
  if (!owner || !key.enabled || owner.keys.some(other => other.id !== key.id && other.enabled)) return "";
  return `\n\nIt is the only enabled key of ${owner.name}: ${then}`;
}

async function setKeyEnabled(key: IntegrationKey, enabled: boolean) {
  if (busy.value) return;
  const owner = ownerOf(key);
  const who = owner?.name ?? "The integration";
  if (!enabled) {
    // For the connected system this is the same as revoking, until it is undone.
    const confirmed = await confirmAction({
      icon: "pi pi-ban",
      header: `Disable key “${key.name}”?`,
      message:
        `“${key.name}” stops working immediately. ${who} can’t read assignments or print with it until it is enabled again.`
        + lastEnabledNote(key, owner, "nothing can connect while it is off."),
      acceptLabel: "Disable key",
    });
    if (!confirmed || busy.value) return;
  }
  busy.value = true;
  acting.value = { key: key.id, what: "toggle" };
  try {
    // Scoped and legacy keys share one admin key store; only the listing is split.
    await api.put(`/api/api-keys/${key.id}`, { enabled });
    integrations.value = withKeyEnabled(integrations.value, key.id, enabled);
    // Worded as on Legacy API keys: the key by name in the title, what it means in the detail.
    toast.add({
      severity: "success",
      summary: `Key “${key.name}” ${enabled ? "enabled" : "disabled"}`,
      detail: enabled ? `${who} can connect with it again.` : "Requests that send it are refused until it is enabled again.",
      life: 5000,
    });
    void overview.refresh();
    await reload();
  } catch (error) {
    const failure = keyActionFailure(enabled ? "enableKey" : "disableKey", error, key.name);
    toast.add({ severity: "error", summary: failure.summary, detail: failure.detail, life: 8000 });
    if (failure.gone) void reload();
  } finally {
    busy.value = false;
    acting.value = null;
  }
}

async function revokeKey(key: IntegrationKey) {
  if (busy.value) return;
  const owner = ownerOf(key);
  const who = owner?.name ?? "The integration";
  const confirmed = await confirmDanger({
    header: `Revoke key “${key.name}”?`,
    message:
      `“${key.name}” is deleted and stops working immediately. This can’t be undone: ${who} would need a new key.`
      + lastEnabledNote(key, owner, "create its replacement first if it should keep printing.")
      + "\n\nProject assignments stay in place.",
    acceptLabel: "Revoke key",
  });
  if (!confirmed || busy.value) return;
  busy.value = true;
  acting.value = { key: key.id, what: "revoke" };
  try {
    await api.delete(`/api/api-keys/${key.id}`);
    integrations.value = withoutKey(integrations.value, key.id);
    toast.add({ severity: "success", summary: `Key “${key.name}” revoked`, detail: "Requests that send it are refused from now on.", life: 5000 });
    // The row is gone, and with it the button that had focus.
    whenIdle(() => {
      if (!document.activeElement || document.activeElement === document.body) keysPanel.value?.focusCreate();
    });
    void overview.refresh();
    await reload();
  } catch (error) {
    const failure = keyActionFailure("revokeKey", error, key.name);
    toast.add({ severity: "error", summary: failure.summary, detail: failure.detail, life: 8000 });
    if (failure.gone) void reload();
  } finally {
    busy.value = false;
    acting.value = null;
  }
}

// ── lifecycle ───────────────────────────────────────────────────────────────

function runAfterDialog() {
  const next = afterDialog;
  afterDialog = null;
  next?.();
}

onMounted(() => {
  onScreen = true;
  refresh();
});
// Assignments are changed from outside (by the connected system), so every
// return to the page reads them again. Inside <KeepAlive> this also runs on
// the first mount, where the read above is already under way.
onActivated(() => {
  onScreen = true;
  refresh();
});
// A teleported dialog is not hidden with its section: the two forms close
// here. (The one-time key cannot be open: `canLeave` holds the page for it.)
onDeactivated(() => {
  onScreen = false;
  integrationDialog.value = false;
  keyDialog.value = false;
});

/** The shell asks before every section change, Back, Forward and Sign out. */
function canLeave(): boolean {
  // A key on screen can never be shown again; it has to be closed with "Done".
  // One that is being created will be on screen in a moment, and must not
  // arrive over another page.
  return !keyShown.value && !creatingKey;
}
defineExpose({ canLeave });
</script>

<template>
  <AdminPage
    title="Integrations"
    :count="loaded ? integrations.length : undefined"
    description="External systems that print through the API, such as FloorHub. Each has its own keys and assigns printers to its projects."
  >
    <template #actions>
      <PageStamp :at="loadedAt" />
      <RefreshButton :loading="loading && loaded" :disabled="loading || busy" @click="refresh" />
      <Button label="New integration" icon="pi pi-plus" :disabled="busy" @click="openIntegrationDialog" />
    </template>

    <LoadError v-if="loadError" :message="loadErrorMessage" @retry="refresh" />

    <AdminPanel v-if="!loaded && !loadError" flush>
      <SkeletonRows :rows="4" />
    </AdminPanel>

    <AdminPanel v-else-if="loaded && !integrations.length">
      <EmptyState
        icon="pi pi-share-alt"
        title="No integrations yet"
        text="Create one for each system that should print through the API, such as a FloorHub installation. Then create its first key."
      >
        <template #actions>
          <Button label="New integration" icon="pi pi-plus" :disabled="busy" @click="openIntegrationDialog" />
        </template>
      </EmptyState>
    </AdminPanel>

    <div v-else-if="loaded" ref="layout" class="integrations">
      <div class="integrations__grid">
        <div
          class="integrations__list"
          :class="{ 'integrations__list--single': integrations.length === 1 }"
          :role="integrations.length > 1 ? 'group' : undefined"
          :aria-label="integrations.length > 1 ? 'Choose an integration' : undefined"
        >
          <IntegrationCard
            v-for="item in integrations"
            :key="item.id"
            :integration="item"
            :selected="item.id === selectedId"
            :selectable="integrations.length > 1"
            @select="selectedId = item.id"
          />
        </div>

        <div v-if="selected" class="integrations__detail">
          <IntegrationKeys
            ref="keysPanel"
            :integration="selected"
            :busy="busy"
            :toggling-key="acting?.what === 'toggle' ? acting.key : null"
            :revoking-key="acting?.what === 'revoke' ? acting.key : null"
            @create="openKeyDialog"
            @enable="setKeyEnabled($event, true)"
            @disable="setKeyEnabled($event, false)"
            @revoke="revokeKey"
          />
          <IntegrationAssignments :integration="selected" :projects="projects" />
        </div>

        <IntegrationPrinters class="integrations__printers" :printers="printers" />
      </div>
    </div>

    <NewIntegrationDialog
      v-model:visible="integrationDialog"
      :busy="busy"
      :error="integrationError"
      @submit="createIntegration"
      @edit="integrationError = null"
      @after-hide="runAfterDialog"
    />
    <NewKeyDialog
      v-model:visible="keyDialog"
      :integration-name="keyFor?.name ?? ''"
      :busy="busy"
      :error="keyError"
      @submit="createKey"
      @edit="keyError = null"
    />
    <OneTimeKeyDialog
      v-model:visible="keyShown"
      :title="newKey ? `Key for ${newKey.integration} created` : 'Key created'"
      :secret="newKey?.secret ?? ''"
      :description="newKey ? `Copy “${newKey.name}” now: it is shown only this once. In the FloorHub backend it goes in PRINT_SCOPED_SERVICE_API_KEY.` : undefined"
      @after-hide="onKeyDialogGone"
    />
  </AdminPage>
</template>

<style scoped>
/* A size container: the two columns follow the width this page really has,
   which the rail changes by 176px in the same window. */
.integrations {
  container-type: inline-size;
  min-width: 0;
}

/* Narrow: the integrations, the selected one's panels, then the printers. */
.integrations__grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  grid-template-areas:
    "list"
    "detail"
    "printers";
  gap: 16px;
}
.integrations__list {
  display: grid;
  grid-area: list;
  grid-template-columns: repeat(auto-fill, minmax(min(260px, 100%), 1fr));
  gap: 12px;
  min-width: 0;
}
/* The only integration is a summary across the page, not one tile of a row. */
.integrations__list--single {
  grid-template-columns: minmax(0, 1fr);
}
.integrations__detail {
  display: flex;
  grid-area: detail;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
}
.integrations__printers {
  grid-area: printers;
}

/* Wide: the integrations and the printers in a column beside the panels. */
@container (min-width: 1080px) {
  .integrations__grid {
    grid-template-columns: minmax(0, 320px) minmax(0, 1fr);
    grid-template-rows: auto 1fr;
    grid-template-areas:
      "list     detail"
      "printers detail";
    align-items: start;
  }
  .integrations__list {
    grid-template-columns: minmax(0, 1fr);
  }
}

</style>
