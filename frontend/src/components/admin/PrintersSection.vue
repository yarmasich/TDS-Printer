<script setup lang="ts">
/**
 * Printers: every label printer the server can send to, what prints on it,
 * who may send to it and whether it answers.
 *
 * Three sources, none of which waits for another:
 *   - the list (shared printers store) and what each printer is tied to
 *     (`/api/printers/usage`), reloaded whenever the page is entered;
 *   - each printer's state, asked per printer (`/api/printers/{id}/ping`, TCP
 *     plus SNMP: the reading Print and Kiosk show). The shell re-reads it
 *     every minute for every admin screen (the overview store's
 *     `refreshPrinters`), this page included, its open settings dialog too;
 *     the list, a printer's details and the dialog all read it from the
 *     store, so they cannot disagree with each other or with the Overview;
 *   - the admin overview, to know whether any station exists and how the
 *     shell's last check went.
 *
 * Row logic lives in data/printerList.ts, the grouping by project in
 * data/printerProjectGroups.ts, the rules checked before a request in
 * data/printerActions.ts; this file holds the page, the flows and the
 * settings form. tests/printer-settings.test.mjs reads three lines of this
 * file as text: the `panduitSnmp` line and the two `v-if` + `<h3>` pairs for
 * "Device status" and "QR label defaults".
 */
import { useAdminRequests } from "@/composables/adminRequests";
const requests = useAdminRequests();
import { computed, nextTick, onActivated, onDeactivated, onMounted, onUnmounted, reactive, ref, useTemplateRef, watch } from "vue";
import { onBeforeRouteLeave } from "vue-router";
import { api } from "@/api/client";
import type { Printer, PrinterProtocol, PrinterStatus, PrinterUsage, TestPrintResult } from "@/api/types";
import { confirmAction, confirmDanger, dismissConfirm } from "@/composables/adminConfirm";
import { flashAdminTarget, useAdminTarget } from "@/composables/adminTarget";
import {
  brotherSwitchWarning, calibrationWarning, calibrationsAtRisk, deleteBlocked, deleteBlockers, deleteQuestion,
  settingsFormProblems, testPrintBlocked, testPrintPlan, testPrintQuestion, type SettingsField,
} from "@/data/printerActions";
import { checkSummary, filterFromParam, filterOptions, filterRows, printerNoMatches, printerRows, type PrinterFilter, type PrinterRow } from "@/data/printerList";
import {
  GROUPING_OPTIONS, groupingAddress, groupingFromParam, openDetails, printerLayout, rememberGrouping, revealWaits, storedGrouping,
  toggleDetails,
  type PrinterGrouping,
} from "@/data/printerProjectGroups";
import { brandForModel, modelsForBrand, settingsForModel, isValidPrinterSelection, changePrinterBrand, type PrinterBrand } from "@/data/printerModels";
import { PILL_REFRESH_MS } from "@/data/printerPill";
import { communityUpdate, printerMediaMismatch, type CommunityMode } from "@/data/printerSettings";
import { useAdminNav } from "@/stores/adminNav";
import { useAdminOverview } from "@/stores/adminOverview";
import { usePrinters, type CheckOutcome } from "@/stores/printers";
import { useToast } from "primevue/usetoast";

import Button from "primevue/button";
import Checkbox from "primevue/checkbox";
import Dialog from "primevue/dialog";
import InputText from "primevue/inputtext";
import InputNumber from "primevue/inputnumber";
import Select from "primevue/select";
import PrinterNotice from "@/components/admin/printers/PrinterNotice.vue";
import PrinterStatusBlock from "@/components/admin/printers/PrinterStatusBlock.vue";
import PrinterTable from "@/components/admin/printers/PrinterTable.vue";
import type { Notice, NoticeGroup } from "@/components/admin/printers/notice";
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

const store = usePrinters();
const overview = useAdminOverview();
const nav = useAdminNav();
const toast = useToast();

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
const sentence = (text: string) => (/[.!?…]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`);

// ── the list: printers, what uses them, their state ─────────────────────────

/** What each printer is tied to; `null` until the first answer. */
const usage = ref<Record<number, PrinterUsage> | null>(null);
/** A list load has succeeded on this page (the shell may have filled the store before that). */
const loadedOnce = ref(false);
const loadError = ref("");
const usageError = ref("");
const checkError = ref("");

/** Once any station exists, a cable printer on none of them cannot be chosen in Print or Kiosk. */
const stationsExist = computed(() =>
  overview.data
    ? overview.data.stations.total > 0
    : Object.values(usage.value ?? {}).some(entry => entry.stations.length > 0),
);

const rows = computed(() => printerRows(store.printers, store.statusByPrinter, usage.value, { stationsExist: stationsExist.value }));
const query = ref("");
const filter = ref<PrinterFilter>("all");
const chips = computed(() => filterOptions(rows.value));
const shown = computed(() => filterRows(rows.value, filter.value, query.value));
const noMatches = computed(() => printerNoMatches(filter.value, query.value));
// A chip that is no longer offered (the last "other" printer was deleted) cannot stay chosen.
// Not before the list has arrived: a chip a link asked for has to survive the first load.
watch(chips, options => {
  if (!store.printers.length) return;
  if (!options.some(option => option.value === filter.value)) filter.value = "all";
});
function clearFilters() {
  filter.value = "all";
  query.value = "";
}

const usageState = computed<"loading" | "ready" | "failed">(() => (usage.value ? "ready" : usageError.value ? "failed" : "loading"));

/** "Group by": remembered per browser, and said in the address (`#printers?group=project`, see `reflectGrouping`). */
const grouping = ref<PrinterGrouping>(storedGrouping(() => window.localStorage));
watch(grouping, next => rememberGrouping(() => window.localStorage, next));
/** The rows the filters leave, in sections: one without a header when not grouped, or while the projects are unknown. */
const layout = computed(() => printerLayout(shown.value, grouping.value, usageState.value));
/** `loading` nothing to show yet · `failed` nothing to show and the load failed · `empty` loaded, no printers · `ready`. */
const listState = computed<"loading" | "failed" | "empty" | "ready">(() => {
  if (store.printers.length) return "ready";
  if (loadedOnce.value) return "empty";
  return loadError.value ? "failed" : "loading";
});
/** Why "Project" is not shown yet; said once, politely, when it appears. */
const groupingNote = computed(() => (listState.value === "ready" && shown.value.length ? layout.value.note : ""));

/** Printers whose details are open; grouped, the section each was opened in (a printer can be in two). */
const expanded = ref<ReadonlySet<number>>(new Set());
const openedIn = ref<ReadonlyMap<number, string>>(new Map());
const openBySection = computed(() => openDetails(layout.value.sections, expanded.value, openedIn.value));
function toggle(id: number, section: string) {
  const next = toggleDetails({ expanded: expanded.value, openedIn: openedIn.value }, layout.value.sections, id, section);
  expanded.value = next.expanded;
  openedIn.value = next.openedIn;
}
function closeDetails(id: number) {
  if (!expanded.value.has(id)) return;
  const next = new Set(expanded.value);
  next.delete(id);
  expanded.value = next;
}

/**
 * Reads the list and the usage, each on its own: neither waits for the other,
 * and `afterList` runs as soon as the printers are in (the usage is the
 * slower read). Never throws: each failure goes to its own banner, and the
 * last good data stays on screen.
 */
async function load(afterList?: () => void) {
  const list = store.loadAll().then(
    () => {
      loadedOnce.value = true;
      loadError.value = "";
      afterList?.();
    },
    (reason: unknown) => {
      loadError.value = `Printers could not be loaded. ${sentence(message(reason))}`;
    },
  );
  const used = api.get<PrinterUsage[]>("/api/printers/usage").then(
    entries => {
      usage.value = Object.fromEntries(entries.map(entry => [entry.printer_id, entry]));
      usageError.value = "";
    },
    (reason: unknown) => {
      usageError.value = `What uses each printer could not be loaded. ${sentence(message(reason))}`;
    },
  );
  await Promise.all([list, used]);
}
/** Reloads the page's data (one reload at a time). `afterList`: see `load`. */
async function refresh(afterList?: () => void) {
  await requests.run("refresh", async () => {
    await load(afterList);
    await revealWanted(true);
  });
}
/** Reload, then ask every printer again without blanking the states on screen. */
function refreshAndCheck() {
  return refresh(() => void checkQuietly());
}

// ── state: one check for the list, the details and the dialog ───────────────

const checkingIds = ref<ReadonlySet<number>>(new Set());
/** Said once, politely, after a check the admin asked for. */
const announcement = ref("");

function reportCheck(outcome: CheckOutcome, asked: boolean) {
  if (outcome.total > 0 && outcome.failed === outcome.total) {
    checkError.value = `Connections could not be checked. ${sentence(outcome.error)}`;
    return;
  }
  checkError.value = "";
  if (asked && outcome.failed) {
    toast.add({
      severity: "warn",
      summary: `${outcome.failed} of ${outcome.total} printers could not be checked`,
      detail: sentence(outcome.error),
      life: 7000,
    });
  }
}
/**
 * Re-reads every printer, keeping the states on screen until the answers
 * arrive. It is the shell's own check (shared with it when one is running),
 * so the Overview's "Checked" time follows; its outcome reaches the banner
 * through the watch below.
 */
async function checkQuietly() {
  if (!store.printers.length) return;
  await overview.refreshPrinters();
}
/** Asks again unless the last check is only seconds old: the shell checks every minute anyway. */
function checkIfStale() {
  if (store.checking || store.checkedAt === null || Date.now() - store.checkedAt > PILL_REFRESH_MS) void checkQuietly();
}
// The shell's minute check, and this page's quiet ones: a check that could not reach the server is said
// here, and one that worked clears it. Nobody pressed anything, so there is no toast.
watch(() => overview.printerCheck, outcome => { if (outcome) reportCheck(outcome, false); });
/** A check the admin asked for is running. The quiet re-reads do not spin the button: nothing was pressed. */
const checkingAll = ref(false);
/** The "Check connections" button: every row shows that it is being checked. */
async function checkConnections() {
  if (checkingAll.value) return;
  checkingAll.value = true;
  announcement.value = "";
  try {
    const outcome = await store.checkAll();
    reportCheck(outcome, true);
    if (outcome.failed < outcome.total || outcome.total === 0) announcement.value = checkSummary(rows.value);
  } finally {
    checkingAll.value = false;
  }
}
/** One printer, from its row menu, its details or after a save: its row shows that it is being checked. */
async function checkOne(printer: Pick<Printer, "id" | "name">) {
  if (checkingIds.value.has(printer.id)) return;
  checkingIds.value = new Set(checkingIds.value).add(printer.id);
  try {
    await store.pingOne(printer.id, { auth: "admin" });
  } catch (error) {
    toast.add({ severity: "error", summary: `Could not check ${printer.name}`, detail: sentence(message(error)), life: 7000 });
  } finally {
    const next = new Set(checkingIds.value);
    next.delete(printer.id);
    checkingIds.value = next;
  }
}

// ── entering and leaving the page ───────────────────────────────────────────

// No timer of its own: the shell re-reads every printer each minute while the admin is visible, and this
// page, its details and its open dialog read that same check. A second timer here would ask every printer twice.
let onScreen = false;
let entries = 0;

function enter() {
  onScreen = true;
  if (entries++ === 0) {
    // First time: load, and ask every printer as soon as the list is in, unless the shell just did
    // (a check still running is shared, not repeated).
    void refresh(checkIfStale);
    return;
  }
  // Coming back: what uses a printer may have changed in Templates or Stations.
  if (dialogOpen.value || requests.pending.value.size > 0) return;
  void refresh(checkIfStale);
}
function leave() {
  onScreen = false;
}
// Inside <KeepAlive> both run on the first render; `enter` counts its calls.
onMounted(() => { if (!onScreen) enter(); });
onActivated(() => { if (!onScreen) enter(); });
onDeactivated(() => { leave(); closeOverlays(); });
onUnmounted(leave);

// ── targets: #printers/<id> and #printers/new ───────────────────────────────

const table = useTemplateRef<InstanceType<typeof PrinterTable>>("table");
/** A printer some link pointed at, waiting for the list to hold it. */
const wanted = ref<{ id: number; open: boolean } | null>(null);

/**
 * Shows the wanted printer: clears a filter that hides it, opens its details
 * and flashes the row. `final` is passed after a load, when a printer that
 * still is not in the list is not going to appear.
 */
async function revealWanted(final: boolean) {
  const target = wanted.value;
  if (!target) return;
  // Grouped and the projects not in yet: the sections replace every row when they arrive, so the
  // load in flight shows it (its `revealWanted(true)` runs once the usage is in or has failed).
  if (!final && revealWaits(grouping.value, usageState.value)) return;
  const row = rows.value.find(entry => entry.printer.id === target.id);
  if (!row) {
    if (!final || loadError.value) return;
    wanted.value = null;
    toast.add({ severity: "warn", summary: "Printer not found", detail: "It may have been deleted. The list is up to date.", life: 6000 });
    return;
  }
  wanted.value = null;
  if (!filterRows([row], filter.value, query.value).length) clearFilters();
  if (target.open && !expanded.value.has(target.id)) expanded.value = new Set(expanded.value).add(target.id);
  await nextTick();
  if (onScreen) flashAdminTarget(table.value?.rowElement(target.id));
}

useAdminTarget("printers", async target => {
  if (target.action === "create") {
    await startCreate();
    return;
  }
  // `#printers?filter=attention`: the chip a link asks for, on the whole list.
  const asked = filterFromParam(target.params?.filter);
  if (asked) {
    query.value = "";
    filter.value = asked;
  }
  // `#printers?group=project`: grouped, as the one who sent the link saw it. Before any wait, so the
  // address is not rewritten from the old choice in between.
  const group = groupingFromParam(target.params?.group);
  if (group) grouping.value = group;
  if (target.id === undefined) return;
  // `#printers/abc`: no printer has that id, so it is reported as one that is not there.
  if (typeof target.id !== "number") {
    toast.add({ severity: "warn", summary: "Printer not found", detail: "The link does not name a printer. The list is up to date.", life: 6000 });
    return;
  }
  if (!(await closeDialogs())) return;
  wanted.value = { id: target.id, open: true };
  if (rows.value.some(row => row.printer.id === target.id)) await revealWanted(false);
  // Not in the list we hold: a load in flight will show it or report it missing; otherwise ask now.
  else if (!requests.busy("refresh")) await refresh();
});

/**
 * The address says how the list is grouped, so a reload or a copied link
 * shows the same: `group=project` is added or dropped in place (no history
 * entry). Not while a link for this page waits to be applied: what it asks
 * for comes first.
 */
function reflectGrouping() {
  if (!onScreen || nav.pending?.section === "printers") return;
  const place = groupingAddress(nav.current, grouping.value);
  if (place) nav.settle(place);
}
watch([grouping, () => nav.current, () => nav.pending], reflectGrouping, { flush: "post" });
// After `useAdminTarget`'s own hooks above, so a link's grouping is in by then.
onMounted(reflectGrouping);
onActivated(reflectGrouping);

// ── the settings form ───────────────────────────────────────────────────────

const brandOptions: {label: string; value: PrinterBrand}[] = [
  {label: "Panduit", value: "panduit"},
  {label: "Brother", value: "brother"},
  {label: "Other / custom", value: "custom"},
];
const selectedBrand = ref<PrinterBrand | null>(null);
let appliedBrand: PrinterBrand | null = null;
/** The brand the form was opened on, to tell a touched form from an untouched one. */
const openedBrand = ref<PrinterBrand | null>(null);
const selectedModel = ref<Printer["model"] | null>(null);

const dialogOpen = ref(false);
const dialogError = ref("");
const nameError = ref("");
const statusError = ref("");
const communityMode = ref<CommunityMode>('keep');
const communityValue = ref('');
const communityConfigured = ref(false);
const savedForm = ref('');
const checkingStatus = ref(false);
let statusGeneration = 0;
const settingsDirty = computed(() => JSON.stringify(form) !== savedForm.value || communityMode.value !== 'keep');
/** Anything typed or chosen since the dialog opened: asked about before it is thrown away. */
const dialogDirty = computed(() =>
  dialogOpen.value && (settingsDirty.value || selectedBrand.value !== openedBrand.value || communityValue.value !== ''));
function resetSettingsState() {
  statusGeneration++; checkingStatus.value = false;
  communityMode.value = 'keep'; communityValue.value = '';
  dialogError.value = ''; nameError.value = ''; statusError.value = '';
  attempted.value = false;
  openedBrand.value = selectedBrand.value;
  savedForm.value = JSON.stringify(form);
}
/**
 * The dialog's own check: reads the saved configuration (`/status`, which
 * also reports the loaded roll) and hands the answer to the store, so the
 * list behind the dialog shows the same state.
 */
async function checkSavedStatus() {
  if (!editId.value || settingsDirty.value || checkingStatus.value) return;
  checkingStatus.value = true;
  statusError.value = '';
  const id = editId.value;
  const seq = ++statusGeneration;
  try {
    const result = await api.get<PrinterStatus>(`/api/printers/${id}/status`);
    if (seq === statusGeneration && dialogOpen.value && editId.value === id && !settingsDirty.value) store.recordStatus(result);
  } catch { if (seq === statusGeneration) statusError.value = 'Could not check printer status. Try again.'; }
  finally { if (seq === statusGeneration) checkingStatus.value = false; }
}
const editId = ref<number | null>(null);
const testingId = ref<number | null>(null);
const form = reactive<Omit<Printer, "id">>({
  name: "",
  ip: "",
  port: 9100,
  notes: "",
  protocol: "epl2",
  dpi: 300,
  model: "custom",
  snmp_enabled: true,
  snmp_port: 161,
  qr_media_id: 'DK-2246',
  qr_label_length_mm: 60,
});

const panduitSnmp = computed(() => ['DP4300M', 'DP4300H', 'DP4600H'].includes(form.model));
const modelOptions = computed(() => modelsForBrand(selectedBrand.value));
const effectiveSettings = computed(() => selectedModel.value
  ? settingsForModel(selectedModel.value, form)
  : {model: form.model, protocol: form.protocol, dpi: form.dpi});
const invalidManualDpi = computed(() => selectedBrand.value === 'custom' && ![203, 300, 600].includes(form.dpi));
const validSelection = computed(() => isValidPrinterSelection(selectedBrand.value, selectedModel.value, form.protocol, form.dpi));
const protocolOptions = computed<{label: string; value: PrinterProtocol}[]>(() => selectedBrand.value === 'brother'
  ? [{label: 'Brother QL raster — QR labels', value: 'brother_ql'}]
  : [{label: 'Legacy EZPL — existing settings', value: 'epl2'}, {label: 'EZPL', value: 'ezpl'}, {label: 'JScript', value: 'jscript'}]);
const dpiOptions = computed(() => (selectedBrand.value === 'custom' ? [203, 300, 600] : [effectiveSettings.value.dpi])
  .map(value => ({label: `${value} dpi`, value})));
const communityOptions = computed<{label: string; value: CommunityMode}[]>(() => [
  {label: `Keep ${communityConfigured.value ? 'saved community' : 'server default'}`, value: 'keep'},
  {label: 'Replace community', value: 'replace'},
  {label: 'Use server default', value: 'reset'},
]);
const rollOptions: {label: string; value: NonNullable<Printer["qr_media_id"]>}[] = [
  {label: 'DK-2205 · 62 mm continuous', value: 'DK-2205'},
  {label: 'DK-2246 · 103 mm continuous', value: 'DK-2246'},
];

/** The printer being edited, as the list holds it now (Templates writes saved calibrations into the same store). */
const editing = computed(() => (editId.value === null ? undefined : store.printers.find(printer => printer.id === editId.value)));
/** The state shown in the dialog is the saved configuration's; a changed form has none yet. */
const dialogPing = computed(() => (editId.value !== null && !settingsDirty.value ? store.statusByPrinter[editId.value] : undefined));
const checkBlocked = computed(() =>
  editId.value === null ? 'Save the printer to check its status.' : settingsDirty.value ? 'Save changes before checking.' : '');
const mediaMismatch = computed(() => {
  const device = dialogPing.value?.device_status as { media_width_mm?: number | null; media_type?: string | null } | null | undefined;
  return printerMediaMismatch(form.qr_media_id, device?.media_width_mm, device?.media_type);
});
/** Saved calibrations this save would clear: the server drops them when the hardware changes. */
const calibrationNotice = computed(() => calibrationWarning(calibrationsAtRisk(editing.value, {
  model: effectiveSettings.value.model, ip: form.ip.trim(), port: form.port,
})));
/** Known before the request: a printer on templates or stations cannot move to or from Brother. */
const brotherNotice = computed(() => (editId.value === null ? '' : brotherSwitchWarning(
  editing.value?.protocol, effectiveSettings.value.protocol, usage.value?.[editId.value],
)));
/**
 * What stops Save, each against its own field. As in every admin dialog, Save
 * stays available: pressing it shows each message under its field and moves
 * focus to the first. The number fields have no min or max: those would
 * quietly turn a typed 91000 into 65535 on blur.
 */
const formProblems = computed(() => settingsFormProblems(
  { ...form, brand: selectedBrand.value, model: selectedModel.value, validSelection: validSelection.value },
  { snmp: selectedBrand.value === 'brother' || panduitSnmp.value, qrDefaults: selectedBrand.value === 'brother' },
));
/** Save was pressed: from then on the messages follow the fields as they are corrected. */
const attempted = ref(false);
const problem = (field: SettingsField) =>
  (attempted.value ? formProblems.value.find(entry => entry.field === field)?.message : '') ?? '';
const FIELD_IDS: Record<SettingsField, string> = {
  name: 'printerssection-field-1', brand: 'printerssection-brand', model: 'printerssection-field-4',
  protocol: 'printerssection-field-5', ip: 'printerssection-field-2', port: 'printerssection-field-3',
  snmp_port: 'snmp-port', qr_label_length_mm: 'qr-default-length',
};

function changeBrand() {
  if (selectedBrand.value !== appliedBrand) {
    communityMode.value = 'keep';
    communityValue.value = '';
  }
  const next = changePrinterBrand({brand: appliedBrand, model: selectedModel.value, protocol: form.protocol, dpi: form.dpi}, selectedBrand.value);
  appliedBrand = next.brand;
  selectedModel.value = next.model;
  form.model = next.model ?? 'custom';
  form.protocol = next.protocol;
  form.dpi = next.dpi;
}
function applyModel() {
  if (selectedModel.value) Object.assign(form, settingsForModel(selectedModel.value, form));
}

function openCreate() {
  appliedBrand = null;
  selectedBrand.value = null;
  selectedModel.value = null;
  editId.value = null;
  form.name = "";
  form.ip = "";
  form.port = 9100;
  form.notes = "";
  form.protocol = "epl2";
  form.dpi = 300;
  form.model = "custom";
  form.snmp_enabled = true; form.snmp_port = 161;
  form.qr_media_id = 'DK-2246'; form.qr_label_length_mm = 60;
  communityConfigured.value = false;
  resetSettingsState();
  dialogOpen.value = true;
}

function openEdit(p: Printer) {
  selectedBrand.value = brandForModel(p.model);
  appliedBrand = selectedBrand.value;
  selectedModel.value = p.model ?? 'custom';
  editId.value = p.id;
  Object.assign(form, {
    name: p.name,
    ip: p.ip,
    port: p.port,
    notes: p.notes,
    protocol: p.protocol,
    dpi: p.dpi ?? 300,
    model: p.model ?? "custom",
    snmp_enabled: p.snmp_enabled ?? true,
    snmp_port: p.snmp_port ?? 161,
    qr_media_id: p.qr_media_id ?? 'DK-2246',
    qr_label_length_mm: p.qr_label_length_mm ?? 60,
  });
  communityConfigured.value = p.snmp_community_configured ?? false;
  resetSettingsState();
  dialogOpen.value = true;
}

// ── questions, and leaving with unsaved changes ─────────────────────────────

/** Questions of this page that are open right now. While one is, the page cannot be left. */
let asking = 0;
async function ask(question: () => Promise<boolean>): Promise<boolean> {
  asking++;
  try { return await question(); }
  finally { asking--; }
}
/** Closes the settings dialog, asking first when something in it was changed. False when it stays open. */
async function requestClose(): Promise<boolean> {
  if (!dialogOpen.value) return true;
  if (requests.busy("save")) return false;
  if (dialogDirty.value) {
    const discard = await ask(() => confirmDanger({
      header: "Discard unsaved changes?",
      message: editId.value === null
        ? "The new printer has not been saved."
        : `Your changes to ${editing.value?.name ?? "this printer"} have not been saved.`,
      acceptLabel: "Discard changes",
      rejectLabel: "Keep editing",
    }));
    if (!discard) return false;
  }
  dialogOpen.value = false;
  return true;
}
/** The Dialog's own close button and Escape ask the same question as Cancel. */
function onDialogVisible(value: boolean) {
  if (!value) void requestClose();
}

const notice = ref<Notice | null>(null);
function closeOverlays() {
  dialogOpen.value = false;
  notice.value = null;
  table.value?.closeMenu();
  dismissConfirm();
}
/** Everything this page has open, out of the way; false when the settings dialog keeps its changes. */
async function closeDialogs(): Promise<boolean> {
  notice.value = null;
  table.value?.closeMenu();
  return requestClose();
}
/**
 * The shell asks before every section change, Back, Forward and Sign out.
 * Always resolves. While a question of this page is on screen (delete, test
 * print, discard) the page stays: its answer must not arrive on another page.
 */
async function canLeave(): Promise<boolean> {
  if (requests.busy("save")) return false;
  if (asking > 0 && document.querySelector(".p-confirmdialog")) return false;
  if (!(await requestClose())) return false;
  closeOverlays();
  return true;
}
defineExpose({ canLeave });
onBeforeRouteLeave(canLeave);
function beforeUnload(event: BeforeUnloadEvent) {
  if (dialogDirty.value || requests.busy("save")) { event.preventDefault(); event.returnValue = ""; }
}
onMounted(() => window.addEventListener("beforeunload", beforeUnload));
onUnmounted(() => window.removeEventListener("beforeunload", beforeUnload));

async function startCreate() {
  // Asked for again while the empty form is already open: nothing to do.
  if (dialogOpen.value && editId.value === null && !dialogDirty.value) return;
  if (!(await closeDialogs())) return;
  openCreate();
}

// ── row actions ─────────────────────────────────────────────────────────────

function openQr(row: PrinterRow) {
  void nav.go({ section: "qr-labels", params: { printer: row.printer.id } });
}

async function testPrint(row: PrinterRow) {
  const p = row.printer;
  const plan = testPrintPlan(p, usage.value?.[p.id]);
  if (plan.kind === "qr") {
    openQr(row);
    return;
  }
  if (plan.kind === "no-template" || plan.kind === "not-default") {
    const groups: NoticeGroup[] = plan.kind === "not-default"
      ? [{ title: "Templates that allow it", items: plan.templates.map(template => ({ text: template.name, section: "templates", id: template.id })) }]
      : [{ title: "Where to fix it", items: [
          { text: "Open Templates", section: "templates" },
          // Templates starts the new draft on this printer.
          { text: "Create a template", section: "templates", action: "create", params: { printer: p.id } },
        ] }];
    notice.value = { ...testPrintBlocked(p, plan), groups };
    return;
  }
  // A test print uses up a real label: asked first, with the template named.
  // Not the red question: a test label costs one label and deletes nothing.
  if (!(await ask(() => confirmAction({ ...testPrintQuestion(p, plan), icon: "pi pi-print" }))) || !onScreen) return;
  await requests.run("testPrint", () => testPrintRequest(p));
}
async function testPrintRequest(p: Printer) {
  testingId.value = p.id;
  try {
    const res = await api.post<TestPrintResult>(
      `/api/printers/${p.id}/test-print`,
    );
    toast.add({
      severity: "success",
      summary: `Sent to ${p.name}`,
      detail: `Used template "${res.template_used}". Check the printer.`,
      life: 6000,
    });
  } catch (e: unknown) {
    toast.add({
      severity: "error",
      summary: `Test print on ${p.name} failed`,
      detail: sentence(message(e)),
      life: 9000,
    });
  } finally {
    testingId.value = null;
  }
}

async function save() {
  const [first] = formProblems.value;
  if (first) {
    attempted.value = true;
    // The field may be scrolled out of sight: focus brings it, and its message, into view.
    await nextTick();
    document.getElementById(FIELD_IDS[first.field])?.focus();
    return;
  }
  await requests.run("save", () => saveRequest());
}
async function saveRequest() {
  dialogError.value = '';
  nameError.value = '';
  try {
    if (!validSelection.value || !selectedModel.value) {
      dialogError.value = 'Choose a brand and a compatible printer model, protocol and resolution.';
      return;
    }
    const payload = {...form, ...settingsForModel(selectedModel.value, form), ...communityUpdate(communityMode.value, communityValue.value)};
    const creating = editId.value === null;
    const saved = creating
      ? await api.post<Printer>("/api/printers", payload)
      : await api.put<Printer>(`/api/printers/${editId.value}`, payload);
    dialogOpen.value = false;
    toast.add({
      severity: "success",
      summary: creating ? "Printer added" : "Changes saved",
      detail: creating ? `${saved.name} is in the list. Give it a template so Print and Kiosk can use it.` : saved.name,
      life: creating ? 6000 : 3000,
    });
    await load();
    // The rail's count and what the Overview says about this printer follow at once.
    void overview.refresh();
    // Show what was saved: a new printer opens on its details, where its state and next step are.
    wanted.value = { id: saved.id, open: creating };
    await revealWanted(false);
    wanted.value = null;
    void checkOne(saved);
  } catch (e: unknown) {
    const text = message(e);
    if (/name already exists/i.test(text)) {
      nameError.value = `A printer named “${form.name.trim()}” already exists.`;
      // The field may be scrolled out of sight: focus brings it, and its error, back.
      await nextTick();
      document.getElementById("printerssection-field-1")?.focus();
    } else {
      dialogError.value = sentence(text);
    }
  }
}

async function remove(row: PrinterRow) {
  const p = row.printer;
  const used = usage.value?.[p.id];
  // What the server would refuse for is already on screen: say it instead of asking.
  const blockers = deleteBlockers(used);
  if (blockers.total) {
    const groups: NoticeGroup[] = [];
    if (blockers.templates.length) {
      groups.push({ title: "Templates", items: blockers.templates.map(template => ({
        text: template.name, note: template.main ? "default printer" : "allowed printer", section: "templates", id: template.id,
      })) });
    }
    if (blockers.stations.length) {
      groups.push({ title: "Stations", items: blockers.stations.map(station => ({ text: station.name, section: "stations", id: station.id })) });
    }
    if (blockers.integrations.length) {
      // An assignment has no page of its own: the lines are text, then one link to where they are edited.
      groups.push({ title: "Integration projects", items: [
        ...blockers.integrations.map(text => ({ text })),
        { text: "Open Integrations", section: "integrations" },
      ] });
    }
    notice.value = { ...deleteBlocked(p, blockers), groups };
    return;
  }
  if (!(await ask(() => confirmDanger(deleteQuestion(p, used !== undefined)))) || !onScreen) return;
  await requests.run("delete", async () => {
    try {
      await api.delete(`/api/printers/${p.id}`);
    } catch (e: unknown) {
      // Something began to use it since the list was read: show why, and read the usage again.
      toast.add({ severity: "error", summary: `Could not delete ${p.name}`, detail: sentence(message(e)), life: 9000 });
      await load();
      return;
    }
    store.forget(p.id);
    closeDetails(p.id);
    toast.add({ severity: "success", summary: "Printer deleted", detail: p.name, life: 3000 });
    await load();
    void overview.refresh();
  });
}

/** A save, a delete or a test print is in flight: the other actions wait for it. */
const mutating = computed(() => requests.busy("save") || requests.busy("delete") || requests.busy("testPrint"));
</script>

<template>
  <AdminPage
    title="Printers"
    description="Every label printer, what prints on it and who can send to it."
    :count="listState === 'ready' || listState === 'empty' ? store.printers.length : undefined"
  >
    <template #actions>
      <PageStamp :at="store.checkedAt" label="Checked" />
      <RefreshButton :loading="requests.busy('refresh')" @click="refreshAndCheck" />
      <Button
        label="Check connections"
        icon="pi pi-bolt"
        severity="secondary"
        :loading="checkingAll"
        :disabled="!store.printers.length"
        @click="checkConnections"
      />
      <Button label="Add printer" icon="pi pi-plus" @click="startCreate" />
    </template>

    <template v-if="listState === 'ready'" #toolbar>
      <SearchField v-model="query" placeholder="Filter by name, address or template" label="Filter printers" />
      <SegmentedControl v-model="filter" :options="chips" label="Show printers" />
      <div class="printers-group-by">
        <span class="printers-group-by__label" aria-hidden="true">Group by</span>
        <SegmentedControl v-model="grouping" :options="GROUPING_OPTIONS" label="Group by" />
      </div>
    </template>

    <LoadError v-if="loadError" :message="loadError" @retry="refreshAndCheck" />
    <LoadError v-else-if="usageError" :message="usageError" @retry="refresh()" />
    <LoadError v-if="checkError && !loadError" :message="checkError" @retry="checkConnections" />
    <!-- Always in the DOM so the result of a check is announced when it arrives. -->
    <p class="printers-live" role="status">{{ announcement }}</p>

    <AdminPanel v-if="listState !== 'failed'" flush>
      <!-- Always in the panel, so the note is announced when it appears. -->
      <p class="printers-group-note" role="status">
        <template v-if="groupingNote"><i class="pi pi-info-circle" aria-hidden="true" /> {{ groupingNote }}</template>
      </p>
      <SkeletonRows v-if="listState === 'loading'" :rows="6" />
      <EmptyState
        v-else-if="listState === 'empty'"
        icon="pi pi-print"
        title="No printers yet"
        text="Add the first printer, then give it a template so Print and Kiosk can use it."
      >
        <template #actions>
          <Button label="Add printer" icon="pi pi-plus" @click="startCreate" />
        </template>
      </EmptyState>
      <NoMatches v-else-if="!shown.length" v-bind="noMatches" @clear="clearFilters" />
      <PrinterTable
        v-else
        ref="table"
        :sections="layout.sections"
        :grouped="layout.grouped"
        :open="openBySection"
        :pings="store.statusByPrinter"
        :usage-state="usageState"
        :checking-ids="checkingIds"
        :testing-id="testingId"
        :busy="mutating"
        :stations-exist="stationsExist"
        @toggle="toggle"
        @test="testPrint"
        @qr="openQr"
        @edit="openEdit($event.printer)"
        @check="checkOne($event.printer)"
        @remove="remove"
      />
    </AdminPanel>

    <Dialog
      :visible="dialogOpen"
      modal
      class="admin-dialog admin-touch"
      :header="editId ? 'Edit printer' : 'Add printer'"
      :draggable="false"
      :style="{ '--admin-dialog-width': '46rem' }"
      @update:visible="onDialogVisible"
    >
      <form id="printer-settings-form" class="printer-settings-grid" novalidate @submit.prevent="save">
        <h3 class="settings-wide settings-heading">Printer</h3>
        <div class="admin-field">
          <label for="printerssection-field-1" class="admin-label">Name</label>
          <InputText id="printerssection-field-1" aria-label="Name" v-model="form.name" autofocus
            :invalid="Boolean(nameError || problem('name'))" :aria-describedby="nameError || problem('name') ? 'printerssection-name-error' : undefined" />
          <span v-if="nameError || problem('name')" id="printerssection-name-error" class="admin-error" role="alert">{{ nameError || problem('name') }}</span>
        </div>
        <div class="admin-field">
          <label for="printerssection-field-7" class="admin-label">Notes</label>
          <InputText id="printerssection-field-7" aria-label="Notes" v-model="form.notes" />
          <span class="admin-hint">Optional: where it stands, who looks after it.</span>
        </div>
        <div class="admin-field">
          <label for="printerssection-brand" class="admin-label">Brand</label>
          <Select input-id="printerssection-brand" aria-label="Brand" v-model="selectedBrand" :options="brandOptions"
            option-label="label" option-value="value" placeholder="Select brand" @change="changeBrand"
            :invalid="Boolean(problem('brand'))" :aria-describedby="problem('brand') ? 'printerssection-brand-error' : undefined" />
          <span v-if="problem('brand')" id="printerssection-brand-error" class="admin-error" role="alert">{{ problem('brand') }}</span>
          <span v-if="brotherNotice" class="admin-error" role="alert">{{ brotherNotice }}</span>
        </div>
        <div class="admin-field">
          <label for="printerssection-field-4" class="admin-label">Printer model</label>
          <Select input-id="printerssection-field-4" aria-label="Printer model" v-model="selectedModel" :options="modelOptions" option-label="label" option-value="value"
            :disabled="!selectedBrand || selectedBrand === 'custom'" :placeholder="selectedBrand ? 'Select printer model' : 'Select brand first'"
            @change="applyModel"
            :invalid="Boolean(problem('model'))" :aria-describedby="problem('model') ? 'printerssection-model-error' : undefined" />
          <span v-if="problem('model')" id="printerssection-model-error" class="admin-error" role="alert">{{ problem('model') }}</span>
          <span v-if="form.model === 'QL-1110NWBc'" class="admin-hint">
            Brother QL raster · 300 dpi. Configure label defaults below.
          </span>
          <span v-else-if="form.model === 'TDP43ME'" class="admin-hint">
            Network printing · 300 dpi. Enter this printer’s IP and RAW TCP port (normally 9100).
            Verify alignment with a test label before production printing.
          </span>
          <span v-else-if="form.model !== 'custom'" class="admin-hint">
            Protocol and native resolution are set by model. Printable width: 105.7 mm per side.
          </span>
          <span v-if="form.model === 'DP4300HD'" class="settings-warning">
            Single-sided templates only. Configure the printer for single-sided operation
            (Disable lower head), following the Panduit instructions. This profile does not
            map a template to two separate printheads.
          </span>
        </div>

        <h3 class="settings-wide settings-heading">Connection</h3>
        <div class="admin-field">
          <label for="printerssection-field-2" class="admin-label">IP address</label>
          <InputText id="printerssection-field-2" aria-label="IP address" v-model="form.ip" autocomplete="off" autocapitalize="off" spellcheck="false"
            :invalid="Boolean(problem('ip'))" :aria-describedby="problem('ip') ? 'printerssection-ip-error' : undefined" />
          <span v-if="problem('ip')" id="printerssection-ip-error" class="admin-error" role="alert">{{ problem('ip') }}</span>
        </div>
        <div class="admin-field">
          <label for="printerssection-field-3" class="admin-label">Port</label>
          <InputNumber input-id="printerssection-field-3" aria-label="Port" v-model="form.port" :use-grouping="false"
            :invalid="Boolean(problem('port'))" :aria-describedby="problem('port') ? 'printerssection-port-error' : undefined" />
          <span v-if="problem('port')" id="printerssection-port-error" class="admin-error" role="alert">{{ problem('port') }}</span>
          <span v-else class="admin-hint">RAW TCP printing, normally 9100.</span>
        </div>
        <div v-if="selectedBrand && selectedModel" class="admin-field">
          <label for="printerssection-field-5" class="admin-label">Protocol</label>
          <Select input-id="printerssection-field-5"
            aria-label="Protocol"
            :model-value="effectiveSettings.protocol" @update:model-value="form.protocol = $event"
            :disabled="form.model !== 'custom'"
            :options="protocolOptions"
            option-label="label"
            option-value="value"
          />
          <span v-if="selectedBrand === 'custom'" class="admin-hint">
            Select the protocol supported by your printer.
          </span>
          <span v-else class="admin-hint">Set by the model.</span>
          <span v-if="selectedBrand === 'custom' && form.protocol === 'brother_ql'" role="alert" class="admin-error">
            Select a manual protocol, or choose Brother → QL-1110NWBc.
          </span>
          <span v-else-if="problem('protocol') && !invalidManualDpi" role="alert" class="admin-error">{{ problem('protocol') }}</span>
        </div>
        <div v-if="selectedBrand && selectedModel && (effectiveSettings.protocol !== 'epl2' || invalidManualDpi)" class="admin-field">
          <label for="printerssection-field-6" class="admin-label">Printhead resolution</label>
          <Select input-id="printerssection-field-6"
            aria-label="Printhead resolution"
            :model-value="effectiveSettings.dpi" @update:model-value="form.dpi = $event"
            :disabled="form.model !== 'custom'"
            :options="dpiOptions"
            option-label="label"
            option-value="value"
          />
          <span v-if="selectedBrand === 'brother'" class="admin-hint">
            QL-1110NWBc uses 300 dpi. QR labels are rendered at this resolution for the selected DK roll.
          </span>
          <span v-else-if="selectedBrand === 'panduit'" class="admin-hint">
            Must match the physical head. DP4600H is 600 dpi — the label is
            rendered at 2× so it prints the same size as a 300-dpi DP4300H.
            Wrong value prints everything half/double size.
          </span>
          <span v-else class="admin-hint">Must match the physical printhead resolution.</span>
          <span v-if="invalidManualDpi" role="alert" class="admin-error">
            Choose a supported printhead resolution: 203, 300 or 600 dpi.
          </span>
        </div>
        <p v-if="calibrationNotice" class="settings-wide settings-warning" role="status">
          <i class="pi pi-exclamation-triangle" aria-hidden="true" /> {{ calibrationNotice }}
        </p>

        <template v-if="selectedBrand === 'brother' || panduitSnmp">
          <h3 class="settings-wide settings-heading">Device status</h3>
          <div class="settings-wide settings-check">
            <Checkbox v-model="form.snmp_enabled" binary input-id="snmp-enabled" />
            <label for="snmp-enabled">Check printer status using SNMP</label>
          </div>
          <div class="admin-field">
            <label class="admin-label" for="snmp-port">SNMP UDP port</label>
            <InputNumber input-id="snmp-port" v-model="form.snmp_port" :use-grouping="false" :disabled="!form.snmp_enabled"
              :invalid="Boolean(problem('snmp_port'))" :aria-describedby="problem('snmp_port') ? 'snmp-port-error' : undefined" />
            <span v-if="problem('snmp_port')" id="snmp-port-error" class="admin-error" role="alert">{{ problem('snmp_port') }}</span>
            <span v-else class="admin-hint">SNMP {{ panduitSnmp ? 'v2c' : 'v1' }} · read-only requests. Enable SNMP on the printer separately.</span>
          </div>
          <div class="admin-field">
            <label class="admin-label" for="community-mode">Community</label>
            <Select input-id="community-mode" v-model="communityMode" :options="communityOptions" option-label="label" option-value="value" />
          </div>
          <div v-if="communityMode === 'replace'" class="admin-field">
            <label class="admin-label" for="printer-snmp-replacement">New community</label>
            <InputText id="printer-snmp-replacement" name="printer-snmp-community-replacement" v-model="communityValue" type="password" autocomplete="new-password" />
          </div>
          <div class="settings-wide settings-status">
            <PrinterStatusBlock
              :ping="dialogPing"
              :checking="checkingStatus"
              check-label="Check saved configuration"
              :blocked="checkBlocked"
              :mismatch="selectedBrand === 'brother' && mediaMismatch"
              live
              @check="checkSavedStatus"
            />
            <p v-if="statusError" class="admin-error" role="alert">{{ statusError }}</p>
          </div>
        </template>
        <template v-if="selectedBrand === 'brother'">
          <h3 class="settings-wide settings-heading">QR label defaults</h3>
          <div class="admin-field">
            <label class="admin-label" for="qr-default-roll">Default roll</label>
            <Select input-id="qr-default-roll" v-model="form.qr_media_id" :options="rollOptions" option-label="label" option-value="value" />
          </div>
          <div class="admin-field">
            <label class="admin-label" for="qr-default-length">Default length, mm</label>
            <InputNumber input-id="qr-default-length" v-model="form.qr_label_length_mm" :use-grouping="false"
              :invalid="Boolean(problem('qr_label_length_mm'))" :aria-describedby="problem('qr_label_length_mm') ? 'qr-default-length-error' : undefined" />
            <span v-if="problem('qr_label_length_mm')" id="qr-default-length-error" class="admin-error" role="alert">{{ problem('qr_label_length_mm') }}</span>
          </div>
          <p class="settings-wide admin-hint">Defaults for new labels; existing print settings stay unchanged. Configured media does not confirm the roll physically loaded.</p>
        </template>
      </form>
      <template #footer>
        <!-- In the footer, which stays in view: a refusal must be seen wherever the form is scrolled to. -->
        <p v-if="dialogError" role="alert" class="settings-error admin-error">
          <i class="pi pi-exclamation-circle" aria-hidden="true" /> {{ dialogError }}
        </p>
        <Button
          label="Cancel"
          severity="secondary"
          :disabled="requests.busy('save')"
          @click="requestClose()"
        />
        <Button type="submit" form="printer-settings-form" :loading="requests.busy('save')" :disabled="mutating" :label="editId ? 'Save changes' : 'Add printer'" />
      </template>
    </Dialog>

    <PrinterNotice
      :visible="notice !== null"
      :header="notice?.header ?? ''"
      :text="notice?.text ?? ''"
      :groups="notice?.groups ?? []"
      @update:visible="notice = null"
    />
  </AdminPage>
</template>

<style scoped>
/* Announced, not shown. */
.printers-live {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: 0;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}

/* "Group by" and its switch: one unit, so a narrow toolbar wraps them together. */
.printers-group-by {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  max-width: 100%;
}
.printers-group-by__label {
  flex: none;
  font-size: 13.5px;
  font-weight: 500;
  color: var(--admin-page-muted);
}

/* Grouping was asked for and the projects are not in: why the list is flat. */
.printers-group-note {
  display: flex;
  align-items: baseline;
  gap: 8px;
  margin: 0;
  padding: 8px 18px 10px;
  font-size: 13.5px;
  color: var(--tds-ink-3);
}
.printers-group-note:empty {
  padding: 0;
}
.printers-group-note .pi {
  font-size: 13px;
}

/* The settings form: two columns that become one on a phone. A field that
   appears later (protocol, resolution) is the last of its group, so nothing
   already on screen changes column. */
.printer-settings-grid { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:14px 18px; align-items:start; }
.printer-settings-grid > * { min-width:0; }
.settings-wide { grid-column:1/-1; }
.settings-heading { font-size:15px; font-weight:600; margin:6px 0 0; padding-top:16px; border-top:1px solid var(--tds-glass-edge); }
.settings-heading:first-child { padding-top:0; border:0; margin-top:0; }
.settings-check { display:flex; gap:10px; align-items:center; min-height:28px; }
.settings-status { display:flex; flex-direction:column; gap:8px; padding:12px 14px; border:1px solid var(--tds-glass-edge); border-radius:12px; background:var(--tds-glass-sunken); }
.settings-status p { margin:0; }
.settings-warning { margin:0; font-size:13.5px; font-weight:500; color:var(--tds-warn); }
.settings-error { flex:1 1 100%; margin:0 0 2px; font-weight:500; overflow-wrap:anywhere; }
@media(max-width:560px) { .printer-settings-grid { grid-template-columns:1fr; } .printer-settings-grid > * { grid-column:1; } }
@media (pointer: coarse) { .settings-check { min-height:44px; } }
</style>
