<script setup lang="ts">
/**
 * Operators & reasons: the two optional pick lists Print and Kiosk offer
 * under "When printing". Operators first: that list changes with the crew.
 *
 * Each list is its own resource with its own states, read with the admin
 * token (a tablet that also holds a station session would otherwise read as
 * that station). Two quiet extras, neither of which the lists wait for: how
 * much each operator printed lately (the line under a name, linked to Print
 * history) and which projects require an RFID badge (there the badge holder
 * is recorded, not a name from this list).
 *
 * Addresses: `#lists/operators` and `#lists/reasons` bring one list forward
 * (it matters on a phone, where one list shows at a time),
 * `#lists?operator=<name>` and `#lists?reason=<text>` find an entry or offer
 * it for adding, `#lists/new` puts the cursor in the add field.
 */
import { computed, nextTick, onActivated, onDeactivated, onMounted, ref, shallowRef, useTemplateRef, watch } from "vue";
import { api } from "@/api/client";
import type { AuthName, Project, Reason } from "@/api/types";
import PickListPanel, { type ListStore } from "@/components/admin/lists/PickListPanel.vue";
import AdminPage from "@/components/admin/ui/AdminPage.vue";
import PageStamp from "@/components/admin/ui/PageStamp.vue";
import RefreshButton from "@/components/admin/ui/RefreshButton.vue";
import EntityLink from "@/components/admin/ui/EntityLink.vue";
import SearchField from "@/components/admin/ui/SearchField.vue";
import SegmentedControl from "@/components/admin/ui/SegmentedControl.vue";
import { useAdminTarget } from "@/composables/adminTarget";
import {
  LIST_COPY, compareEntries, fromOperator, fromReason, listTarget, operatorUsage,
  type ListEntry, type ListKind, type ListRequest, type OperatorSummaryRow, type OperatorUsage,
} from "@/data/listEntries";
import { createListResource } from "@/data/listResource";

// ── the two lists ───────────────────────────────────────────────────────────

const admin = { auth: "admin" } as const;

const lists = {
  operators: createListResource<ListEntry>(
    async () => (await api.get<AuthName[]>("/api/auth-names", admin)).map(fromOperator),
    compareEntries,
  ),
  reasons: createListResource<ListEntry>(
    async () => (await api.get<Reason[]>("/api/reasons", admin)).map(fromReason),
    compareEntries,
  ),
};

const stores: Record<ListKind, ListStore> = {
  operators: {
    create: async text => fromOperator(await api.post<AuthName>("/api/auth-names", { name: text })),
    rename: async (id, text) => fromOperator(await api.patch<AuthName>(`/api/auth-names/${id}`, { name: text })),
    remove: id => api.delete(`/api/auth-names/${id}`),
  },
  reasons: {
    create: async text => fromReason(await api.post<Reason>("/api/reasons", { text })),
    rename: async (id, text) => fromReason(await api.patch<Reason>(`/api/reasons/${id}`, { text })),
    remove: id => api.delete(`/api/reasons/${id}`),
  },
};

const operatorsPanel = useTemplateRef<InstanceType<typeof PickListPanel>>("operatorsPanel");
const reasonsPanel = useTemplateRef<InstanceType<typeof PickListPanel>>("reasonsPanel");
const panelOf = (kind: ListKind) => (kind === "operators" ? operatorsPanel.value : reasonsPanel.value);

/** One filter for both lists. */
const query = ref("");
/** The list on screen where there is room for only one. */
const active = ref<ListKind>("operators");
const switchOptions = computed(() =>
  (["operators", "reasons"] as const).map(kind => ({
    value: kind,
    label: LIST_COPY[kind].title,
    ...(lists[kind].loaded ? { count: lists[kind].items.length } : {}),
  })),
);
const anyEntries = computed(() => lists.operators.items.length + lists.reasons.items.length > 0);

// ── the quiet extras ────────────────────────────────────────────────────────

/** The period the line under an operator's name looks back over. */
const USAGE_DAYS = 30;
/** `null` until known; a failed read keeps what was known. */
const usage = shallowRef<Map<string, OperatorUsage> | null>(null);
const rfidProjects = shallowRef<Project[]>([]);

/** Runs `read` unless it is already running; failures are kept quiet. */
function quietly(read: () => Promise<void>) {
  let running: Promise<void> | null = null;
  return () =>
    (running ??= read()
      .catch(() => undefined)
      .finally(() => {
        running = null;
      }));
}

const loadUsage = quietly(async () => {
  const since = new Date(Date.now() - USAGE_DAYS * 86_400_000).toISOString();
  const summary = await api.get<{ operators: OperatorSummaryRow[] }>(`/api/history/summary?since=${encodeURIComponent(since)}`);
  usage.value = operatorUsage(summary.operators);
});

const loadProjects = quietly(async () => {
  rfidProjects.value = (await api.get<Project[]>("/api/projects", admin)).filter(project => project.require_rfid);
});

// ── refreshing ──────────────────────────────────────────────────────────────

const refreshing = ref(false);
/** Epoch ms of the moment both lists were last read without a failure. */
const loadedAt = ref<number | null>(null);
watch(
  () => lists.operators.loading || lists.reasons.loading,
  reading => {
    const read = (kind: ListKind) => lists[kind].loaded && !lists[kind].error;
    if (!reading && read("operators") && read("reasons")) loadedAt.value = Date.now();
  },
);

/** The Refresh button: everything, now. */
async function refresh() {
  if (refreshing.value) return;
  refreshing.value = true;
  try {
    await Promise.all([lists.operators.load(), lists.reasons.load(), loadUsage(), loadProjects()]);
  } finally {
    refreshing.value = false;
  }
}

/**
 * Coming back to the page: the lists may have changed from another browser.
 * A list the admin is in the middle of (renaming a row, a request on its
 * way, "add several" open) is left alone until they are done.
 */
function refreshOnReturn() {
  for (const kind of ["operators", "reasons"] as const) {
    if (!panelOf(kind)?.busy()) void lists[kind].load();
  }
  void loadUsage();
  void loadProjects();
}

onMounted(() => void refresh());
// Inside <KeepAlive> this also runs right after the first mount; every read
// joins the one already on its way.
onActivated(refreshOnReturn);
// A dialog is teleported out of the page, so <KeepAlive> does not hide it.
onDeactivated(() => {
  operatorsPanel.value?.closeDialogs();
  reasonsPanel.value?.closeDialogs();
});

// ── addresses ───────────────────────────────────────────────────────────────

/** What the last address asked for, kept until its list has been read. */
let request: ListRequest | null = null;

function applyRequest() {
  const asked = request;
  if (!asked?.list) {
    request = null;
    return;
  }
  const panel = panelOf(asked.list);
  if (!lists[asked.list].loaded || !panel) return;
  request = null;
  void nextTick(() => {
    if (asked.find) panel.reveal(asked.find);
    else if (asked.add) panel.focusAdd();
    else (panel.$el as HTMLElement | undefined)?.scrollIntoView({ block: "nearest" });
  });
}

useAdminTarget("lists", target => {
  request = listTarget(target);
  if (request.list) active.value = request.list;
  applyRequest();
});
watch(() => [lists.operators.loaded, lists.reasons.loaded], applyRequest, { flush: "post" });
</script>

<template>
  <AdminPage
    title="Operators & reasons"
    description="What Print and Kiosk offer under “When printing”: who prints, and why."
  >
    <template #actions>
      <PageStamp :at="loadedAt" />
      <RefreshButton :loading="refreshing" @click="refresh" />
    </template>

    <div class="lists">
      <div class="lists__toolbar" :class="{ 'lists__toolbar--switch-only': !anyEntries && !query }">
        <SearchField
          v-if="anyEntries || query"
          v-model="query"
          placeholder="Filter operators and reasons"
          label="Filter operators and reasons"
        />
        <SegmentedControl v-model="active" class="lists__switch" :options="switchOptions" label="Show list" />
      </div>

      <div class="lists__cols">
        <div class="lists__col" :data-active="active === 'operators'">
          <PickListPanel
            ref="operatorsPanel"
            :copy="LIST_COPY.operators"
            :list="lists.operators"
            :store="stores.operators"
            :query="query"
            :usage="usage"
            :usage-days="USAGE_DAYS"
            @clear-filter="query = ''"
          >
            <template #footer>
              <ul class="lists__links" role="list">
                <li v-if="rfidProjects.length">
                  <i class="pi pi-id-card" aria-hidden="true" />
                  <span>
                    <template v-for="(project, index) in rfidProjects" :key="project.id">
                      <template v-if="index">{{ index === rfidProjects.length - 1 ? " and " : ", " }}</template>
                      <EntityLink section="projects" :params="{ project: project.id }">{{ project.name }}</EntityLink>
                    </template>
                    {{ rfidProjects.length === 1 ? "requires" : "require" }} an RFID badge: prints there record the badge
                    holder, not a name from this list.
                  </span>
                </li>
                <li>
                  <i class="pi pi-desktop" aria-hidden="true" />
                  <span>
                    These are names to pick, not sign-ins. Workstation accounts are in
                    <EntityLink section="stations">Stations</EntityLink>.
                  </span>
                </li>
              </ul>
            </template>
          </PickListPanel>
        </div>

        <div class="lists__col" :data-active="active === 'reasons'">
          <PickListPanel
            ref="reasonsPanel"
            :copy="LIST_COPY.reasons"
            :list="lists.reasons"
            :store="stores.reasons"
            :query="query"
            @clear-filter="query = ''"
          >
            <template #footer>
              <ul class="lists__links" role="list">
                <li>
                  <i class="pi pi-history" aria-hidden="true" />
                  <span>
                    The reason picked is saved with the print. See it in
                    <EntityLink section="history">Print history</EntityLink>.
                  </span>
                </li>
              </ul>
            </template>
          </PickListPanel>
        </div>
      </div>

      <p class="lists__note">
        <i class="pi pi-info-circle" aria-hidden="true" />
        Print and Kiosk pages that are already open show a change after they are reloaded.
      </p>
    </div>
  </AdminPage>
</template>

<style scoped>
/* A size container: one list at a time or both side by side follows the
   width the page really has, which the rail changes by 176px in one window. */
.lists {
  container-type: inline-size;
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
}

.lists__toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.lists__cols {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 16px;
  align-items: start;
}
.lists__col {
  min-width: 0;
}
/* Narrow: the switch chooses the list. */
.lists__col[data-active="false"] {
  display: none;
}

/* Room for both: side by side, and the switch has nothing to choose. */
@container (min-width: 720px) {
  .lists__cols {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .lists__col[data-active="false"] {
    display: block;
  }
  .lists__switch,
  .lists__toolbar--switch-only {
    display: none;
  }
}

/* A panel's footer: what the list is connected to. */
.lists__links {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
  font-size: 13.5px;
  color: var(--tds-ink-3);
}
.lists__links li {
  display: flex;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
}
.lists__links i {
  flex: none;
  font-size: 13px;
  color: var(--tds-ink-4);
}
.lists__links span {
  min-width: 0;
}

/* On no panel: the backdrop is behind it, so it takes the page's muted ink. */
.lists__note {
  display: flex;
  align-items: baseline;
  gap: 8px;
  margin: 0;
  padding: 0 6px;
  font-size: 13.5px;
  color: var(--admin-page-muted);
}
.lists__note i {
  flex: none;
  font-size: 13px;
}

/* Touch: the links in a footer are 44px tall to a finger; keep the lines apart. */
@media (pointer: coarse) {
  .lists__links {
    gap: 18px;
  }
}
</style>
