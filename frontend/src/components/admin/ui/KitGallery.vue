<script setup lang="ts">
/**
 * Every kit component in every state, on one page. Development only: the
 * shell mounts it in dev builds so a change to the kit or to the admin skin
 * in style.css can be checked in both themes without clicking through ten
 * sections. Nothing here talks to the API.
 */
import { ref } from "vue";
import Button from "primevue/button";
import Checkbox from "primevue/checkbox";
import Column from "primevue/column";
import DataTable from "primevue/datatable";
import Dialog from "primevue/dialog";
import Drawer from "primevue/drawer";
import InputNumber from "primevue/inputnumber";
import InputText from "primevue/inputtext";
import MultiSelect from "primevue/multiselect";
import Select from "primevue/select";
import { useToast } from "primevue/usetoast";
import { confirmAction, confirmDanger } from "@/composables/adminConfirm";
import { flashAdminTarget } from "@/composables/adminTarget";
import { formatWhen, relativeTime } from "@/data/adminTime";
import AdminPage from "./AdminPage.vue";
import AdminPanel from "./AdminPanel.vue";
import EmptyState from "./EmptyState.vue";
import EntityLink from "./EntityLink.vue";
import LoadError from "./LoadError.vue";
import NoMatches from "./NoMatches.vue";
import RowMenu from "./RowMenu.vue";
import OneTimeKeyDialog from "./OneTimeKeyDialog.vue";
import PageStamp from "./PageStamp.vue";
import RefreshButton from "./RefreshButton.vue";
import SearchField from "./SearchField.vue";
import SegmentedControl from "./SegmentedControl.vue";
import SkeletonRows from "./SkeletonRows.vue";
import StatTile from "./StatTile.vue";
import StatusChip from "./StatusChip.vue";
import StatusLed from "./StatusLed.vue";

const toast = useToast();

const search = ref("");
const filter = ref<"all" | "cable" | "qr" | "attention">("all");
const filters = [
  { value: "all", label: "All", count: 13 },
  { value: "cable", label: "Cable", count: 11 },
  { value: "qr", label: "QR", count: 2 },
  { value: "attention", label: "Needs attention", count: 3 },
] as const;
const density = ref<"entries" | "operators">("entries");
const tileFilter = ref<"sent" | "failed" | null>("failed");

interface PrinterRow {
  id: number;
  name: string;
  model: string;
  address: string;
  template: string | null;
  station: string;
  led: "ok" | "warn" | "bad" | "idle";
  state: string;
  chip: "ok" | "warn" | "danger" | "accent" | "muted";
}
const printers: PrinterRow[] = [
  { id: 1, name: "DP4300H Plano QC", model: "Panduit DP4300H · 300 dpi", address: "172.16.10.31", template: "R150X150_Plano", station: "Plano1", led: "ok", state: "Ready", chip: "ok" },
  { id: 2, name: "DP4600H Plano", model: "Panduit DP4600H · 600 dpi", address: "172.16.10.71", template: null, station: "Plano1", led: "warn", state: "Ribbon low", chip: "warn" },
  { id: 3, name: "Kiosk XAI", model: "Panduit DP4600H · 600 dpi", address: "172.16.41.254", template: "R200x225", station: "Desk2", led: "ok", state: "Printing", chip: "accent" },
  { id: 4, name: "SpaceX Starbase 2 with a deliberately long name that has to wrap or truncate", model: "Panduit DP4600H · 600 dpi", address: "172.16.42.253", template: "R200X150", station: "TDS2", led: "bad", state: "Offline", chip: "danger" },
  { id: 5, name: "Plano QR Pallets", model: "Brother QL-1110NWBc · DK-2246", address: "172.16.10.35", template: "QR labels", station: "FloorHub", led: "idle", state: "Not checked", chip: "muted" },
];
const flashed = ref<number | null>(null);
function flashRow(id: number) {
  flashed.value = id;
  flashAdminTarget(document.querySelector(`[data-kit-row="${id}"]`), { scroll: false });
}

// PrimeVue controls, to check the skin.
const text = ref("DP4300H Plano QC");
const empty = ref("");
const port = ref<number | null>(9100);
const model = ref<string | null>("DP4600H");
const models = ["DP4300M", "DP4300H", "DP4600H", "QL-1110NWBc"];
const allowed = ref<string[]>(["DP4300H Plano QC", "Kiosk XAI"]);
const enabled = ref(true);
const snmp = ref(false);
const dialogOpen = ref(false);
const drawerOpen = ref(false);
const keyOpen = ref(false);
const confirmResult = ref("");

async function askDelete() {
  const yes = await confirmDanger({
    header: "Delete printer?",
    message: "DP4300H Plano QC is removed from:\n· station Plano1\n· template R150X150_Plano (11 disciplines)\n\nPrint history is kept.",
    acceptLabel: "Delete printer",
  });
  confirmResult.value = yes ? "Confirmed" : "Cancelled";
}

/** The same question without the red button: for what can be taken back. */
async function askDisable() {
  const yes = await confirmAction({
    icon: "pi pi-ban",
    header: "Disable Plano1?",
    message: "The workstation is signed out at once and cannot sign in until the station is enabled again.",
    acceptLabel: "Disable station",
  });
  confirmResult.value = yes ? "Confirmed" : "Cancelled";
}

const refreshedAt = ref<number | null>(Date.now());

function toastAll() {
  toast.add({ severity: "success", summary: "Printer saved", detail: "DP4300H Plano QC now prints R150X150_Plano.", life: 6000 });
  toast.add({ severity: "info", summary: "Checking 13 printers", detail: "This takes a few seconds.", life: 6000 });
  toast.add({ severity: "warn", summary: "Ribbon low", detail: "DP4600H Plano reports 8% ribbon left.", life: 6000 });
  toast.add({ severity: "error", summary: "Could not delete", detail: "The printer is the default of station Plano1.", life: 6000 });
}

const now = Date.now();
const times = [
  new Date(now - 40_000).toISOString(),
  new Date(now - 3 * 3_600_000).toISOString(),
  new Date(now - 26 * 3_600_000).toISOString(),
  "2026-11-18 17:18:47.305861",
  "2025-12-31T23:59:00",
  null,
];
</script>

<template>
  <AdminPage
    title="UI kit"
    description="Every admin component in every state. Development builds only; check both themes and a phone width."
    :count="12"
  >
    <template #actions>
      <!-- The header of every page: when it was read, Refresh, other secondary actions, the one primary action. -->
      <PageStamp :at="refreshedAt" />
      <RefreshButton @click="refreshedAt = Date.now()" />
      <Button label="Show toasts" icon="pi pi-bell" severity="secondary" @click="toastAll" />
      <Button label="Primary action" icon="pi pi-plus" />
    </template>
    <template #toolbar>
      <SearchField v-model="search" placeholder="Filter by name, address or template" label="Filter the gallery" />
      <SegmentedControl v-model="filter" :options="filters" label="Show printers" />
      <span class="kit-note kit-note--page">search: “{{ search }}” · filter: {{ filter }}</span>
    </template>

    <div class="kit-tiles">
      <StatTile label="Printers online" :value="11" unit="of 13" icon="pi pi-print" :to="{ section: 'printers' }">
        <b class="kit-bad">2 offline</b> · 1 low on ribbon
      </StatTile>
      <StatTile label="Sent in 24 hours" :value="4210" icon="pi pi-send" tone="ok" :to="{ section: 'history' }">
        <b class="kit-bad">3 not sent</b> · 12 unconfirmed
      </StatTile>
      <StatTile label="Labels loaded" value="1.94" unit="million" icon="pi pi-database">
        96 disciplines in 3 projects (not a button)
      </StatTile>
      <StatTile label="Needs attention" :value="5" icon="pi pi-exclamation-triangle" tone="attention" :to="{ section: 'overview' }">
        <b class="kit-warn">2 setup gaps</b> · 3 from printing
      </StatTile>
      <StatTile label="Sent" :value="1284" icon="pi pi-check" :pressed="tileFilter === 'sent'" @click="tileFilter = tileFilter === 'sent' ? null : 'sent'">
        Filter tile, not pressed
      </StatTile>
      <StatTile label="Not sent" :value="3" icon="pi pi-times-circle" tone="danger" :pressed="tileFilter === 'failed'" @click="tileFilter = tileFilter === 'failed' ? null : 'failed'">
        Filter tile, pressed
      </StatTile>
      <StatTile label="Zero" :value="0" icon="pi pi-inbox">Nothing printed yet</StatTile>
      <StatTile label="Loading" value="—" icon="pi pi-spinner">Waiting for the first answer</StatTile>
      <StatTile label="A label long enough that it has to wrap onto a second line of the tile" value="12,345,678" unit="labels in total">
        A hint that also runs long: 96 disciplines in 3 projects across 4 data halls.
      </StatTile>
    </div>

    <AdminPanel title="Status" description="LED for printers, chips for everything else">
      <div class="kit-row">
        <span class="kit-pair"><StatusLed tone="ok" label="Ready" />Ready</span>
        <span class="kit-pair"><StatusLed tone="warn" label="Ribbon low" />Ribbon low</span>
        <span class="kit-pair"><StatusLed tone="bad" label="Offline" />Offline</span>
        <span class="kit-pair"><StatusLed tone="idle" label="Not checked" />Not checked</span>
        <span class="kit-pair"><StatusLed tone="ok" label="Printing" pulse />Printing (pulse)</span>
        <span class="kit-pair"><StatusLed tone="idle" label="Checking" pulse />Checking (pulse)</span>
      </div>
      <div class="kit-row">
        <StatusChip tone="ok">Sent</StatusChip>
        <StatusChip tone="warn">Unconfirmed</StatusChip>
        <StatusChip tone="danger">Not sent</StatusChip>
        <StatusChip tone="muted">Refused</StatusChip>
        <StatusChip tone="accent">Printing</StatusChip>
        <StatusChip tone="info">Bundle</StatusChip>
        <StatusChip tone="muted">Disabled</StatusChip>
        <StatusChip tone="accent">Default</StatusChip>
        <StatusChip tone="warn" icon="pi pi-exclamation-triangle">896 without Trunk#</StatusChip>
        <StatusChip tone="warn" icon="pi pi-tags">No template</StatusChip>
        <span class="kit-narrow"><StatusChip tone="info">A chip in a narrow cell truncates</StatusChip></span>
      </div>
      <div class="kit-row">
        <EntityLink section="printers" :id="7">DP4300H Plano QC</EntityLink>
        <EntityLink section="templates" action="create">New template</EntityLink>
        <EntityLink section="history" :params="{ status: 'error' }">See 3 prints not sent</EntityLink>
        <EntityLink section="qr-labels" :params="{ printer: 7 }">Print QR labels on it</EntityLink>
      </div>
      <div class="kit-row">
        <span class="kit-pair">
          Row actions:
          <RowMenu
            label="DP4300H Plano QC"
            :items="[
              { label: 'Delete printer', icon: 'pi pi-trash', danger: true, command: () => toast.add({ severity: 'info', summary: 'Delete printer chosen', life: 2000 }) },
              { label: 'Check connection', icon: 'pi pi-bolt', command: () => {} },
            ]"
          />
          (Delete goes last, after a separator, whatever order it is given in)
        </span>
      </div>
    </AdminPanel>

    <AdminPanel title="Printers" description="flush panel with a plain table" flush>
      <template #actions><EntityLink section="printers">Open Printers</EntityLink></template>
      <div class="kit-scroll">
        <table class="kit-table">
          <thead>
            <tr><th>Printer</th><th>Address</th><th>Prints</th><th>Used by</th><th>Status</th><th><span class="kit-sr">Actions</span></th></tr>
          </thead>
          <tbody>
            <tr v-for="p in printers" :key="p.id" :data-kit-row="p.id">
              <td>
                <div class="kit-name">
                  <StatusLed :tone="p.led" :label="p.state" />
                  <div><b>{{ p.name }}</b><span class="kit-sub">{{ p.model }}</span></div>
                </div>
              </td>
              <td class="tabular-nums">{{ p.address }}</td>
              <td>
                <EntityLink v-if="p.template" section="templates" :id="p.id">{{ p.template }}</EntityLink>
                <span v-else class="kit-warn">No template yet</span>
              </td>
              <td><EntityLink section="stations" :id="p.id">{{ p.station }}</EntityLink></td>
              <td><StatusChip :tone="p.chip">{{ p.state }}</StatusChip></td>
              <td>
                <div class="kit-acts">
                  <Button icon="pi pi-bullseye" severity="secondary" text :aria-label="`Flash ${p.name}`" @click="flashRow(p.id)" />
                  <Button icon="pi pi-pencil" severity="secondary" text :aria-label="`Edit ${p.name}`" />
                  <Button icon="pi pi-trash" severity="danger" text :aria-label="`Delete ${p.name}`" @click="askDelete" />
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <template #footer>
        <span class="kit-note">The target button flashes its row ({{ flashed ?? "none yet" }}). Delete asks first: {{ confirmResult || "not asked yet" }}.</span>
      </template>
    </AdminPanel>

    <div class="kit-cols">
      <AdminPanel title="First load" description="SkeletonRows" flush>
        <SkeletonRows :rows="4" />
      </AdminPanel>
      <AdminPanel title="Loaded, nothing there" description="EmptyState" flush>
        <EmptyState icon="pi pi-print" title="No printers yet" text="Add the first printer, then give it a template so Print and Kiosk can use it.">
          <template #actions>
            <Button label="Add printer" icon="pi pi-plus" />
            <Button label="Read the setup order" severity="secondary" />
          </template>
        </EmptyState>
      </AdminPanel>
    </div>

    <div class="kit-cols">
      <AdminPanel title="Load failed" description="LoadError, above the last good data">
        <div class="kit-stack">
          <LoadError message="Printers could not be loaded. The server did not answer." @retry="toast.add({ severity: 'info', summary: 'Retry requested', life: 2000 })" />
          <LoadError message="Print history could not be loaded: 502 Bad Gateway from http://localhost:8000/api/history?since=2026-11-27T00:00:00&until=2026-12-04T23:59:59&status=error" @retry="() => {}" />
          <NoMatches :things="{ one: 'printer', many: 'printers' }" query="plano trunk 9" filter="Cable" />
        </div>
      </AdminPanel>
      <div class="kit-stack">
        <AdminPanel title="Setup gap" description="tone warn" tone="warn">
          <p class="kit-p">2 disciplines have no template. <EntityLink section="projects" :id="41">Assign templates</EntityLink></p>
        </AdminPanel>
        <AdminPanel title="Printing stopped" description="tone danger" tone="danger">
          <p class="kit-p"><span class="kit-bad">3 prints not sent today</span>, all on XAI TDS Printer 2 (cover open).</p>
          <template #footer><EntityLink section="history" :params="{ status: 'error' }">See in history</EntityLink></template>
        </AdminPanel>
        <AdminPanel>
          <p class="kit-p">A panel with no title, no description and no actions is just the surface.</p>
        </AdminPanel>
      </div>
    </div>

    <AdminPanel title="Controls" description="PrimeVue under the admin skin">
      <div class="kit-form">
        <label class="admin-field">
          <span class="admin-label">Printer name</span>
          <InputText v-model="text" />
          <span class="admin-hint">Shown to operators in Print and Kiosk.</span>
        </label>
        <label class="admin-field">
          <span class="admin-label">Address</span>
          <InputText v-model="empty" placeholder="172.16.10.31" invalid aria-describedby="kit-address-error" />
          <span id="kit-address-error" class="admin-error">Enter the printer's IP address.</span>
        </label>
        <label class="admin-field">
          <span class="admin-label">Port</span>
          <InputNumber v-model="port" :use-grouping="false" :min="1" :max="65535" />
        </label>
        <label class="admin-field">
          <span class="admin-label">Model</span>
          <Select v-model="model" :options="models" placeholder="Choose a model" />
        </label>
        <label class="admin-field">
          <span class="admin-label">Allowed printers</span>
          <MultiSelect v-model="allowed" :options="printers.map(p => p.name)" display="chip" placeholder="Select printers" />
        </label>
        <label class="admin-field">
          <span class="admin-label">Disabled field</span>
          <InputText model-value="jscript" disabled />
        </label>
      </div>
      <div class="kit-row">
        <label class="kit-pair"><Checkbox v-model="enabled" binary input-id="kit-enabled" />Enabled</label>
        <label class="kit-pair"><Checkbox v-model="snmp" binary input-id="kit-snmp" />Read status over SNMP</label>
        <label class="kit-pair"><Checkbox :model-value="true" binary disabled />Disabled, checked</label>
      </div>
      <div class="kit-row">
        <Button label="Save changes" />
        <Button label="Cancel" severity="secondary" />
        <Button label="Text button" icon="pi pi-refresh" severity="secondary" text />
        <Button label="Outlined" severity="secondary" outlined />
        <Button label="Delete printer" icon="pi pi-trash" severity="danger" />
        <Button label="Revoke" severity="danger" text />
        <Button label="Revoke" severity="danger" outlined />
        <Button label="Saving" loading />
        <Button label="Disabled" disabled />
        <Button label="Small" size="small" severity="secondary" />
        <Button icon="pi pi-ellipsis-h" severity="secondary" text aria-label="More actions" />
      </div>
      <div class="kit-row">
        <Button label="Open a dialog" severity="secondary" @click="dialogOpen = true" />
        <Button label="Open a drawer" severity="secondary" @click="drawerOpen = true" />
        <Button label="Show a new key" severity="secondary" @click="keyOpen = true" />
        <Button label="Ask before deleting" severity="secondary" @click="askDelete" />
        <Button label="Ask before disabling" severity="secondary" @click="askDisable" />
        <SegmentedControl v-model="density" :options="[{ value: 'entries', label: 'Entries' }, { value: 'operators', label: 'Operator totals' }]" label="History view" />
      </div>
    </AdminPanel>

    <AdminPanel title="Latest prints" description="PrimeVue DataTable in a flush panel" flush>
      <DataTable :value="printers" data-key="id" striped-rows :rows="3" paginator>
        <Column field="name" header="Printer" sortable />
        <Column field="address" header="Address" body-class="tabular-nums" />
        <Column header="Status">
          <template #body="{ data }"><StatusChip :tone="data.chip">{{ data.state }}</StatusChip></template>
        </Column>
      </DataTable>
    </AdminPanel>

    <section class="kit-surfaces" aria-label="Glass surfaces">
      <div class="kit-swatch bg-glass border border-glass-edge"><b>bg-glass</b><span>panels and tiles</span></div>
      <div class="kit-swatch bg-glass-strong border border-glass-edge"><b>bg-glass-strong</b><span>rail and top bar</span></div>
      <div class="kit-swatch bg-glass-sunken border border-glass-edge"><b>bg-glass-sunken</b><span>wells: fields, segmented control</span></div>
      <div class="kit-swatch admin-glass"><b>.admin-glass</b><span>fill, edge, shine and shadow in one class</span></div>
    </section>

    <AdminPanel title="Times" description="formatWhen and relativeTime on server timestamps">
      <ul class="kit-times">
        <li v-for="(t, i) in times" :key="i">
          <code>{{ t ?? "null" }}</code><span>{{ formatWhen(t) }}</span><span>{{ relativeTime(t) }}</span>
        </li>
      </ul>
    </AdminPanel>

    <Dialog v-model:visible="dialogOpen" header="Add printer" modal class="admin-dialog admin-touch">
      <div class="kit-dialog-form">
        <label class="admin-field">
          <span class="admin-label">Name</span>
          <InputText v-model="text" autofocus />
        </label>
        <label class="admin-field">
          <span class="admin-label">Model</span>
          <Select v-model="model" :options="models" placeholder="Choose a model" />
          <span class="admin-hint">Sets the protocol and the print resolution.</span>
        </label>
        <h3 class="kit-h3">Device status</h3>
        <label class="kit-pair"><Checkbox v-model="snmp" binary />Read status over SNMP</label>
        <p class="admin-error" role="alert">A printer named “DP4300H Plano QC” already exists.</p>
      </div>
      <template #footer>
        <Button label="Cancel" severity="secondary" @click="dialogOpen = false" />
        <Button label="Add printer" @click="dialogOpen = false" />
      </template>
    </Dialog>

    <Drawer v-model:visible="drawerOpen" header="Import labels" position="right" class="admin-drawer admin-touch">
      <div class="kit-dialog-form">
        <label class="admin-field">
          <span class="admin-label">Discipline</span>
          <Select v-model="model" :options="models" placeholder="Choose a discipline" />
        </label>
        <p class="kit-p">A drawer keeps the list behind it in view, which suits a task that refers to it.</p>
      </div>
      <template #footer>
        <Button label="Cancel" severity="secondary" @click="drawerOpen = false" />
        <Button label="Upload 2 files" @click="drawerOpen = false" />
      </template>
    </Drawer>

    <OneTimeKeyDialog
      v-model:visible="keyOpen"
      title="Key for FloorHub created"
      secret="tds_live_9f2c7a1e4b8d4c0fa6e3b1d27c5f90ab64e1d3f8a2b74c19"
    />
  </AdminPage>
</template>

<style scoped>
.kit-tiles {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(240px, 100%), 1fr));
  gap: 16px;
}
.kit-cols {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(360px, 100%), 1fr));
  gap: 16px;
}
.kit-stack {
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
}
.kit-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px 18px;
}
.kit-row + .kit-row,
.kit-form + .kit-row {
  margin-top: 16px;
}
.kit-pair {
  display: inline-flex;
  align-items: center;
  gap: 10px;
}
.kit-narrow {
  display: inline-block;
  width: 120px;
}
.kit-note {
  font-size: 13.5px;
  color: var(--tds-ink-3);
}
/* In the toolbar the note is on the backdrop, not on a panel. */
.kit-note--page {
  color: var(--admin-page-muted);
}
.kit-p {
  margin: 0;
}
.kit-bad {
  color: var(--tds-danger);
  font-weight: 600;
}
.kit-warn {
  color: var(--tds-warn);
  font-weight: 500;
}
.kit-sr {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
}

/* `relative` so the visually hidden header text is positioned (and clipped)
   inside the scroller; left static it would widen the whole page. */
.kit-scroll {
  position: relative;
  overflow-x: auto;
}
.kit-table {
  width: 100%;
  min-width: 760px;
  border-collapse: collapse;
}
.kit-table th {
  padding: 10px 18px;
  font-size: 13.5px;
  font-weight: 500;
  color: var(--tds-ink-3);
  text-align: left;
}
.kit-table td {
  padding: 11px 18px;
  border-top: 1px solid var(--tds-glass-edge);
  vertical-align: middle;
}
.kit-table tbody tr:hover {
  background-color: var(--admin-row-hover);
}
.kit-name {
  display: flex;
  align-items: center;
  gap: 11px;
  min-width: 0;
  max-width: 320px;
}
.kit-sub {
  display: block;
  font-size: 13px;
  color: var(--tds-ink-3);
}
.kit-acts {
  display: flex;
  justify-content: flex-end;
  gap: 2px;
}

.kit-form {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(260px, 100%), 1fr));
  gap: 16px;
}
.kit-dialog-form {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.kit-h3 {
  margin: 6px 0 0;
  font-size: 15px;
  font-weight: 600;
}

.kit-surfaces {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(220px, 100%), 1fr));
  gap: 16px;
}
.kit-swatch {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 14px 16px;
  border-radius: var(--admin-radius-panel);
}
.kit-swatch span {
  font-size: 13.5px;
  color: var(--tds-ink-3);
}

.kit-times {
  display: grid;
  gap: 6px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.kit-times li {
  display: grid;
  grid-template-columns: minmax(0, 2fr) minmax(0, 1fr) minmax(0, 1fr);
  gap: 12px;
  font-variant-numeric: tabular-nums;
}
.kit-times code {
  overflow: hidden;
  font-size: 13px;
  color: var(--tds-ink-3);
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
