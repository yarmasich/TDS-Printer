<script setup lang="ts">
/**
 * Templates: the list of cable-label layouts and the editor for one of them.
 *
 * The list is the page; the editor is one dialog with the live preview on the
 * left and the settings in ordered groups on the right. A single reactive
 * `form` is the draft: it is what the preview renders, what a test print
 * sends and what Save posts, whole and unchanged. Anything that is not
 * template data (which printer to preview and test on, which groups are
 * open) lives beside it, never in it, so it is neither saved nor counted as
 * an unsaved change.
 */
import { computed, nextTick, onActivated, onDeactivated, onMounted, onUnmounted, reactive, ref, watch } from "vue";
import { adminAuthHeader, api, apiUrl } from "@/api/client";
import { onBeforeRouteLeave } from "vue-router";
import { draftChanged, singleLeaveDecision } from "@/data/templateEditorSafety";
import { readApiError } from "@/api/errors";
import { pageSizeRepair } from "@/data/templateGeometry";
import { groupPrinters } from "@/data/printerGroups";
import { busyReason, duplicateName, nameProblem, previewImpact, testPrinterFor } from "@/data/templateDraft";
import {
  deleteQuestion, filterTemplateRows, fontSummary, templateFilterCounts, templateRows, templateTargetStep, templateUses,
  usesSummary, type DeleteQuestion, type TemplateFilter, type TemplateRow, type TemplateUse,
} from "@/data/templateList";
import type { AdminTarget } from "@/data/adminNav";
import type { DataHall, Discipline, Printer, Project, Template } from "@/api/types";
import { confirmDanger } from "@/composables/adminConfirm";
import { flashAdminTarget, useAdminTarget } from "@/composables/adminTarget";
import { useAdminOverview } from "@/stores/adminOverview";
import { usePrinters } from "@/stores/printers";
import { useToast } from "primevue/usetoast";

import Button from "primevue/button";
import Dialog from "primevue/dialog";
import InputText from "primevue/inputtext";
import Select from "primevue/select";
import Textarea from "primevue/textarea";

import CalibrationPanel from "@/components/admin/CalibrationPanel.vue";
import MaterialPicker from "@/components/admin/MaterialPicker.vue";
import TypographyPanel from "@/components/admin/TypographyPanel.vue";
import PrintWorkspace from "@/components/admin/PrintWorkspace.vue";
import TemplateAdvanced from "@/components/admin/templates/TemplateAdvanced.vue";
import TemplatePrinters from "@/components/admin/templates/TemplatePrinters.vue";
import TemplateTable from "@/components/admin/templates/TemplateTable.vue";
import TemplateUsedBy from "@/components/admin/templates/TemplateUsedBy.vue";
import AdminPage from "@/components/admin/ui/AdminPage.vue";
import AdminPanel from "@/components/admin/ui/AdminPanel.vue";
import EmptyState from "@/components/admin/ui/EmptyState.vue";
import NoMatches from "@/components/admin/ui/NoMatches.vue";
import EntityLink from "@/components/admin/ui/EntityLink.vue";
import LoadError from "@/components/admin/ui/LoadError.vue";
import PageStamp from "@/components/admin/ui/PageStamp.vue";
import RefreshButton from "@/components/admin/ui/RefreshButton.vue";
import SearchField from "@/components/admin/ui/SearchField.vue";
import SegmentedControl from "@/components/admin/ui/SegmentedControl.vue";
import SkeletonRows from "@/components/admin/ui/SkeletonRows.vue";
import StatusChip from "@/components/admin/ui/StatusChip.vue";

const printers = usePrinters();
const overview = useAdminOverview();
const toast = useToast();

const templates = ref<Template[]>([]);
const dialogOpen = ref(false);
const editId = ref<number | null>(null);

// Live preview state — Blob URL refreshed on each form change (debounced).
const previewSrc = ref<string | null>(null);
const previewLoading = ref(false);
const previewError = ref<string | null>(null);
const testing = ref(false);
const saving = ref(false);
const calibrationState = ref({ dirty: false, busy: false });
const calibrationBlocked = computed(() => calibrationState.value.dirty || calibrationState.value.busy);
const originalDraft = ref('');
const dirty = computed(() => dialogOpen.value && draftChanged(originalDraft.value, form));
const table = ref<InstanceType<typeof TemplateTable> | null>(null);
/** Set while "this template is in use" is on screen instead of a delete question. */
const blocked = ref<Extract<DeleteQuestion, { blocked: true }> | null>(null);
function closeOverlays() {
  dialogOpen.value = false;
  tablePreviewOpen.value = false;
  blocked.value = null;
  table.value?.closeMenu();
}
const canLeave = singleLeaveDecision(async (): Promise<boolean> => {
  const busy = busyReason({ saving: saving.value, testing: testing.value, calibrating: calibrationState.value.busy });
  if (busy) {
    // Still a refusal, but no longer a silent one.
    toast.add({ severity: "info", summary: "Still working", detail: `${busy} Try again in a moment.`, life: 3500 });
    return false;
  }
  if (!dirty.value && !calibrationState.value.dirty) { closeOverlays(); return true; }
  const discard = await confirmDanger({
    header: 'Discard unsaved changes?',
    message: 'Template changes and any unsaved calibration measurements will be lost.',
    acceptLabel: 'Discard changes', rejectLabel: 'Keep editing',
  });
  if (discard) closeOverlays();
  return discard;
});
async function requestClose(open: boolean) {
  if (open || await canLeave()) dialogOpen.value = open;
}
defineExpose({ canLeave });
onBeforeRouteLeave(canLeave);
function beforeUnload(event: BeforeUnloadEvent) {
  if (dirty.value || calibrationBlocked.value || saving.value || testing.value) { event.preventDefault(); event.returnValue = ''; }
}
onMounted(() => window.addEventListener('beforeunload', beforeUnload));
onUnmounted(() => window.removeEventListener('beforeunload', beforeUnload));
const previewErrorKind = ref<'validation' | 'transport'>('validation');
const tablePreviewOpen = ref(false);
const tablePreviewOf = ref<Template | null>(null);
const tablePreviewSrc = ref<string | null>(null);
const tablePreviewLoading = ref(false);
const tablePreviewError = ref('');
const tablePreviewErrorKind = ref<'validation' | 'transport'>('transport');
let tablePreviewSeq = 0;
function clearTablePreview() {
  ++tablePreviewSeq;
  if (tablePreviewSrc.value) URL.revokeObjectURL(tablePreviewSrc.value);
  tablePreviewSrc.value = null;
  tablePreviewLoading.value = false;
}
watch(tablePreviewOpen, open => { if (!open) clearTablePreview(); });
onUnmounted(clearTablePreview);

const cablePrinters = computed(() =>
  groupPrinters(printers.printers).find(group => group.key === 'cable')?.printers ?? [],
);

const blank = (): Omit<Template, "id"> => ({
  name: "",
  printer_id: cablePrinters.value[0]?.id ?? 0,
  printer_ids: cablePrinters.value.slice(0, 1).map(printer => printer.id),
  bytes_per_row: 156,
  height: 862,
  left_top: 480,
  left_bottom: 670,
  left_left: 20,
  left_right: 600,
  right_top: 480,
  right_bottom: 670,
  right_left: 648,
  right_right: 1228,
  gap_top: 20,
  gap_bottom: 20,
  gap_left: 20,
  gap_right: 20,
  left_text: "TEXT+12345",
  right_text: "TEXT+12345",
  auto_fit: false,
  min_font_pt: 4,
  letter_spacing_px: 0,
  line_spacing_px: null,
  left_pt: 7,
  right_pt: 7,
  h_align: "CENTER",
  v_align: "CENTER",
  font_name: "Microsoft Sans Serif",
  font_style: "Bold",
  left_offset: 0,
  right_offset: 0,
  scale_x: 1,
  mirror_legend: false,
  material_sku: "",
  media_height_mm: 0,
  media_gap_mm: 3,
});

const form = reactive<Omit<Template, "id">>(blank());

// ──────────────── the list ────────────────

/** A list has arrived at least once: what is on screen is real, if possibly old. */
const loaded = ref(false);
/** Epoch ms of the read the list on screen came from. */
const loadedAt = ref<number | null>(null);
/** Any of the three requests of a load is still in flight. True from the start: the mount loads. */
const loading = ref(true);
const listError = ref('');
const printersError = ref('');
const usesError = ref('');
/** One banner: the list's own failure first; the lesser ones only beside a list that did arrive. */
const loadError = computed(() => {
  if (listError.value) {
    return loaded.value
      ? `Templates could not be refreshed, so the list below may be out of date. ${listError.value}`
      : `Templates could not be loaded. ${listError.value}`;
  }
  const problems: string[] = [];
  if (printersError.value) problems.push(`Printers could not be loaded, so printer names may be missing. ${printersError.value}`);
  if (usesError.value) problems.push(`The disciplines could not be loaded, so “Used by” ${uses.value ? "may be out of date" : "is unknown"}. ${usesError.value}`);
  return problems.join(" ");
});
/** The printers store has been filled by a request (the shell's or ours). */
const printersLoaded = ref(false);
const printersKnown = computed(() => printersLoaded.value || printers.printers.length > 0);
/** Disciplines by template id; `null` until they have been read once. */
const uses = ref<Map<number, TemplateUse[]> | null>(null);
/** The list request of the load in flight has not answered yet. */
const listPending = ref(true);
/** The usage request of the load in flight has not answered yet. */
const usesPending = ref(true);
let loadSeq = 0;

const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));
const sentence = (text: string) => (/[.!?…]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`);

/** Who prints with which template. Halls and projects only name the place, so they may fail quietly. */
async function loadUses(): Promise<Map<number, TemplateUse[]>> {
  const [disciplines, halls, projects] = await Promise.all([
    api.get<Discipline[]>("/api/disciplines", { auth: "admin" }),
    api.get<DataHall[]>("/api/halls", { auth: "admin" }).catch(() => [] as DataHall[]),
    api.get<Project[]>("/api/projects", { auth: "admin" }).catch(() => [] as Project[]),
  ]);
  return templateUses(disciplines, halls, projects);
}

/**
 * Reads templates, printers and usage. Each answer is shown as it arrives,
 * and so is each failure: the list does not wait for "Used by", which is the
 * slow one (it counts labels per discipline). Never throws: a part that
 * fails keeps the data it had and is named in `loadError`.
 */
async function load(): Promise<void> {
  const seq = ++loadSeq;
  const current = () => seq === loadSeq;
  loading.value = true;
  listPending.value = true;
  usesPending.value = true;
  const list = api.get<Template[]>("/api/templates").then((rows) => {
    if (!current()) return;
    templates.value = rows;
    loaded.value = true;
    loadedAt.value = Date.now();
    listError.value = '';
  }, (error: unknown) => {
    if (current()) listError.value = sentence(reason(error));
  }).finally(() => {
    if (!current()) return;
    listPending.value = false;
    void applyTarget();
  });
  const printerList = printers.loadAll().then(() => {
    if (!current()) return;
    printersLoaded.value = true;
    printersError.value = '';
    void applyTarget();
  }, (error: unknown) => {
    if (current()) printersError.value = sentence(reason(error));
  });
  const usage = loadUses().then((map) => {
    if (!current()) return;
    uses.value = map;
    usesError.value = '';
  }, (error: unknown) => {
    if (current()) usesError.value = sentence(reason(error));
  }).finally(() => {
    if (current()) usesPending.value = false;
  });
  await Promise.all([list, printerList, usage]);
  if (!current()) return;
  loading.value = false;
  // A target that was waiting for something this load could not deliver.
  void applyTarget();
}
/** After a save or delete: the list, and with it the usage and the printers. */
const refresh = load;

/** False while the section sits deactivated in <KeepAlive>: nothing may open over another page. */
let onScreen = false;
onMounted(() => { onScreen = true; void load(); });
// Under <KeepAlive> the section is mounted once and then only activated, so
// returning to it is the moment to pick up what changed elsewhere (a printer
// renamed, a discipline given this template). Not while a dialog is open or a
// load is already running, which also covers the first activation: that one
// is the mount itself.
onActivated(() => {
  onScreen = true;
  if (loading.value || dialogOpen.value || tablePreviewOpen.value || blocked.value) return;
  void load();
});
// The shell asks canLeave() first, which closes everything; this is the net
// under it, because a teleported dialog would otherwise outlive the section.
// A link that was still waiting for the list is dropped with it: the admin
// has gone elsewhere, and its editor must not open over that page.
onDeactivated(() => {
  onScreen = false;
  wanted = null;
  closeOverlays();
});

const query = ref('');
const filter = ref<TemplateFilter>('all');
const rows = computed(() => templateRows(templates.value, printersKnown.value ? printers.printers : null, uses.value));
const counts = computed(() => templateFilterCounts(rows.value));
const shownRows = computed(() => filterTemplateRows(rows.value, query.value, filter.value));
// "In use" and "Unused" carry no number until usage is known: a 0 there would be a claim.
const filterOptions = computed(() => [
  { value: 'all' as const, label: 'All', count: counts.value.all },
  { value: 'used' as const, label: 'In use', count: uses.value ? counts.value.used : undefined },
  { value: 'unused' as const, label: 'Unused', count: uses.value ? counts.value.unused : undefined },
  { value: 'attention' as const, label: 'Needs attention', count: counts.value.attention },
]);
function clearFilters() {
  query.value = '';
  filter.value = 'all';
}
/** A template needs a cable printer to print on; known only once printers are. */
const noCablePrinter = computed(() => printersKnown.value && !loading.value && cablePrinters.value.length === 0);
const canCreate = computed(() => cablePrinters.value.length > 0);

const printerById = computed(
  () => new Map(printers.printers.map((p) => [p.id, p])),
);

const templatePrinters = computed(() => cablePrinters.value.filter(printer => form.printer_ids?.includes(printer.id)));
function setTemplatePrinters(ids: number[]) {
  form.printer_ids = ids;
  if (!ids.includes(form.printer_id)) form.printer_id = ids[0] ?? 0;
}

// ──────────────── which printer to preview and test on ────────────────
// Not template data. It follows the template's default printer until the
// admin picks another allowed one, and that pick is never saved: choosing a
// printer to try a label on must not change where the template prints.
const testChoice = ref<number | null>(null);
const activePrinterId = computed(() => testPrinterFor(testChoice.value, form.printer_ids, form.printer_id));
const activePrinter = computed(() => printerById.value.get(activePrinterId.value));
const defaultPrinter = computed(() => printerById.value.get(form.printer_id));
const catalogReady = computed(() => !!defaultPrinter.value?.model && defaultPrinter.value.model !== 'custom');

// ──────────────── opening the editor ────────────────

/** The template a new draft was copied from, named in the editor. */
const copyOf = ref('');
const materialOpen = ref(false);
const typographyOpen = ref(true);
const advancedOpen = ref(false);
const saveError = ref('');
/** Save was tried: from then on every problem with the name is shown as it is typed. */
const nameChecked = ref(false);
/** The name field was left: a name that is typed but cannot be saved is said at once. */
const nameTouched = ref(false);
const nameError = computed(() => {
  const problem = nameProblem(form.name, templates.value, editId.value);
  // An empty name is not an error until the admin tries to save it: a new
  // draft starts empty, and applying a material names it.
  if (!problem || nameChecked.value) return problem;
  return nameTouched.value && form.name.trim() ? problem : '';
});

function startDraft() {
  originalDraft.value = JSON.stringify(form);
  calibrationState.value = { dirty: false, busy: false };
  testChoice.value = null;
  saveError.value = '';
  nameChecked.value = false;
  nameTouched.value = false;
  // A new, empty draft starts with choosing its material; an existing one
  // is usually opened to tune the type.
  materialOpen.value = editId.value === null && !form.material_sku;
  typographyOpen.value = true;
  advancedOpen.value = false;
  dialogOpen.value = true;
}

/** `printerId`: start the draft on that cable printer (a link from a printer that has no template yet). */
function openCreate(printerId?: number) {
  editId.value = null;
  copyOf.value = '';
  Object.assign(form, blank());
  if (printerId !== undefined && cablePrinters.value.some(printer => printer.id === printerId)) {
    form.printer_id = printerId;
    form.printer_ids = [printerId];
  }
  startDraft();
}

function openEdit(t: Template) {
  editId.value = t.id;
  copyOf.value = '';
  const { id: _id, ...rest } = t;
  void _id;
  Object.assign(form, { material_sku: "", media_height_mm: 0, media_gap_mm: 3 }, rest, { printer_ids: rest.printer_ids?.length ? [...rest.printer_ids] : [rest.printer_id] });
  startDraft();
}

function openDuplicate(t: Template) {
  editId.value = null; // saving will POST a new row
  copyOf.value = t.name;
  const { id: _id, ...rest } = t;
  void _id;
  Object.assign(form, { material_sku: "", media_height_mm: 0, media_gap_mm: 3 }, rest, { printer_ids: rest.printer_ids?.length ? [...rest.printer_ids] : [rest.printer_id] });
  // Auto-suffix until the name is unique among existing templates.
  form.name = duplicateName(t.name, templates.value.map((x) => x.name));
  startDraft();
}

/** Disciplines that print with the template being edited; `null` when unknown or new. */
const editingUses = computed(() => (editId.value !== null && uses.value ? uses.value.get(editId.value) ?? [] : null));

// ──────────────── targets: #templates/<id>, #templates/new ────────────────
// A target can arrive before the list has (first mount) and again for the
// same address, so it is kept until it can be acted on, and acting on it
// twice is harmless.
let wanted: AdminTarget | null = null;
useAdminTarget("templates", (target) => {
  wanted = target;
  return applyTarget();
});

async function applyTarget(): Promise<void> {
  const target = wanted;
  if (!target || !onScreen) return;
  const requested = target.params?.filter;
  if (requested === 'used' || requested === 'unused' || requested === 'attention' || requested === 'all') filter.value = requested;
  if (target.action === 'create') {
    // A new draft needs the printers (the shell has usually read them already), not the list.
    if (!canCreate.value && loading.value) return;
    wanted = null;
    if (!canCreate.value) {
      toast.add(printersKnown.value
        ? { severity: "warn", summary: "Add a cable label printer first", detail: "A template needs a printer to print on.", life: 5000 }
        : { severity: "warn", summary: "Printers are not loaded", detail: "A new template needs the printer list. Try again in a moment.", life: 5000 });
      return;
    }
    // `#templates/new?printer=7` starts the draft on that printer.
    const printer = Number(target.params?.printer);
    if ((await canLeave()) && onScreen) openCreate(Number.isInteger(printer) ? printer : undefined);
    return;
  }
  if (target.id === undefined) { wanted = null; return; }
  // Arriving by link has already started a read of the list (the activation
  // hook is registered before useAdminTarget's): wait for it even when the
  // row is held, because the held row is the last visit's, and an editor
  // filled from it would save those old values back. load() calls again.
  const step = templateTargetStep(Number(target.id), templates.value, {
    listPending: listPending.value,
    editingId: dialogOpen.value ? editId.value : null,
  });
  if (step.step === 'wait') return;
  wanted = null;
  if (step.step === 'skip') return;
  let template = step.step === 'open' ? step.template : undefined;
  if (step.step === 'fetch') {
    // Created a moment ago elsewhere, or the list failed to load.
    try { template = await api.get<Template>(`/api/templates/${step.id}`); } catch { /* reported below */ }
    if (!onScreen) return;
  }
  if (!template) {
    toast.add({ severity: "warn", summary: "Template not found", detail: "It may have been deleted. The list shows the templates that exist.", life: 6000 });
    return;
  }
  // Another draft may be open: the same question as leaving it any other way.
  if ((await canLeave()) && onScreen) openEdit(template);
}

// ──────────────── save, delete ────────────────

const nameInput = ref<{ $el?: HTMLElement } | null>(null);

async function save() {
  if (saving.value || testing.value || calibrationBlocked.value) return;
  // As in every admin dialog, Save stays available and says under each field what is missing.
  nameChecked.value = true;
  if (nameProblem(form.name, templates.value, editId.value)) {
    nameInput.value?.$el?.focus();
    return;
  }
  if (!form.printer_ids?.length) {
    await nextTick();
    document.querySelector<HTMLInputElement>("#template-printers input[type=checkbox]:not(:disabled)")?.focus();
    return;
  }
  const created = !editId.value;
  let saved: Template;
  saving.value = true;
  saveError.value = '';
  try {
    if (editId.value) {
      saved = await api.put<Template>(`/api/templates/${editId.value}`, form);
    } else {
      saved = await api.post<Template>("/api/templates", form);
    }
  } catch (e: unknown) {
    // Beside the button that caused it, and it stays until the next attempt.
    saveError.value = sentence(reason(e));
    return;
  } finally { saving.value = false; }
  dialogOpen.value = false;
  toast.add({ severity: "success", summary: created ? "Template created" : "Template saved", detail: saved?.name || form.name, life: 3000 });
  // The rail counts templates; a new one changes the number.
  if (created) void overview.refresh();
  await refresh();
  if (saved?.id) {
    await nextTick();
    flashAdminTarget(document.querySelector(`[data-template-id="${saved.id}"]`));
  }
}

async function remove(row: TemplateRow) {
  const question = deleteQuestion(row);
  if (question.blocked) { blocked.value = question; return; }
  if (!(await confirmDanger(question))) return;
  const t = row.template;
  try {
    await api.delete(`/api/templates/${t.id}`);
    templates.value = templates.value.filter(template => template.id !== t.id);
    toast.add({ severity: "success", summary: "Template deleted", detail: t.name, life: 3000 });
    void overview.refresh();
  } catch (e) {
    // The server is the judge: a discipline may have been given this template
    // since the list was read. Read the usage again and show who holds it.
    try { uses.value = await loadUses(); } catch { /* the message below still explains */ }
    const again = deleteQuestion({ template: t, uses: uses.value?.get(t.id) ?? null });
    if (again.blocked) blocked.value = again;
    else toast.add({ severity: "error", summary: "Template was not deleted", detail: sentence(reason(e)), life: 8000 });
  }
}

async function openPreview(t: Template) {
  clearTablePreview();
  const seq = ++tablePreviewSeq;
  tablePreviewOf.value = t;
  tablePreviewOpen.value = true;
  tablePreviewLoading.value = true;
  tablePreviewError.value = '';
  const q = new URLSearchParams({
    template_id: String(t.id),
    left_text: t.left_text,
    right_text: t.right_text,
  });
  try {
    const res = await fetch(`${apiUrl("/api/print/preview")}?${q}`, {
      headers: adminAuthHeader(),
    });
    if (!res.ok) {
      tablePreviewErrorKind.value = res.status >= 500 || res.status === 401 || res.status === 403 ? 'transport' : 'validation';
      throw new Error(await readApiError(res));
    }
    const blob = await res.blob();
    if (seq !== tablePreviewSeq) return;
    tablePreviewSrc.value = URL.createObjectURL(blob);
  } catch (e: unknown) {
    if (seq === tablePreviewSeq) {
      if (!(e instanceof Error) || e.name === 'TypeError') tablePreviewErrorKind.value = 'transport';
      tablePreviewError.value = e instanceof Error ? e.message : String(e);
    }
  } finally { if (seq === tablePreviewSeq) tablePreviewLoading.value = false; }
}
function editFromPreview() {
  const t = tablePreviewOf.value;
  tablePreviewOpen.value = false;
  if (t) openEdit(t);
}

// ──────────────── live preview ────────────────

// Held outside reactive state so the watcher's debounce token doesn't
// itself trigger re-runs.
let previewTimer: number | null = null;
let previewSeq = 0;

function clearPreview() {
  if (previewSrc.value) {
    URL.revokeObjectURL(previewSrc.value);
    previewSrc.value = null;
  }
  previewError.value = null;
}

function calibrationSaved(printer: Printer) {
  const index = printers.printers.findIndex(p => p.id === printer.id);
  if (index >= 0) printers.printers[index] = printer;
  if (dialogOpen.value && activePrinterId.value === printer.id) refreshPreview();
}

async function refreshPreview() {
  const seq = ++previewSeq;
  if (!dialogOpen.value) return;
  // Skip if the form is half-filled — printer must be picked for the
  // template to even validate server-side.
  if (!activePrinterId.value) {
    clearPreview();
    previewLoading.value = false;
    return;
  }
  previewLoading.value = true;
  previewError.value = null;
  try {
    const res = await fetch(apiUrl("/api/print/preview-draft"), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...adminAuthHeader(),
      },
      // Preserve the full 300-DPI canvas so guides match the server raster.
      body: JSON.stringify({ template: form, printer_id: activePrinterId.value, crop: false }),
    });
    if (seq !== previewSeq) return; // a newer call already ran
    if (!res.ok) {
      const detail = await readApiError(res);
      if (seq !== previewSeq) return;
      // Keep the last successful frame retained during width-slider edits.
      // The workspace marks it stale; rejected settings are never shown as valid.
      previewErrorKind.value = res.status >= 500 || res.status === 401 || res.status === 403 ? 'transport' : 'validation';
      previewError.value = detail;
      return;
    }
    const blob = await res.blob();
    if (seq !== previewSeq) return;
    const url = URL.createObjectURL(blob);
    if (previewSrc.value) URL.revokeObjectURL(previewSrc.value);
    previewSrc.value = url;
  } catch (e) {
    if (seq === previewSeq) {
      previewErrorKind.value = 'transport';
      previewError.value = e instanceof Error ? e.message : String(e);
    }
  } finally {
    if (seq === previewSeq) previewLoading.value = false;
  }
}

/** Debounced render. `keepFrame` leaves the last picture up until the new one arrives. */
function schedulePreview(keepFrame: boolean) {
  ++previewSeq;
  // A slider emits continuously: retain its last rendered frame during
  // debounce. Geometry changes still clear it to avoid misleading guides.
  if (!keepFrame) clearPreview();
  previewError.value = null;
  previewLoading.value = true;
  if (previewTimer !== null) window.clearTimeout(previewTimer);
  previewTimer = window.setTimeout(() => {
    previewTimer = null;
    refreshPreview();
  }, 350);
}

// Declared before the dialogOpen watcher on purpose: when the editor opens,
// both run in this order, and the second replaces the debounce this one
// started with an immediate render, so opening costs one request, not two.
watch(
  () => ({ ...form }),
  (current, previous) => {
    if (!dialogOpen.value) return;
    // Typing the name or changing the allowed printers draws the same picture.
    const impact = previous ? previewImpact(previous, current) : 'render';
    if (impact !== 'none') schedulePreview(impact === 'width');
  },
  { deep: true },
);
// The printer sets the resolution and the calibration the preview is drawn with.
watch(activePrinterId, () => {
  if (dialogOpen.value) schedulePreview(false);
});

watch(dialogOpen, (open) => {
  if (open) {
    if (previewTimer !== null) {
      window.clearTimeout(previewTimer);
      previewTimer = null;
    }
    refreshPreview();
  } else {
    calibrationState.value = { dirty: false, busy: false };
    ++previewSeq;
    previewLoading.value = false;
    if (previewTimer !== null) {
      window.clearTimeout(previewTimer);
      previewTimer = null;
    }
    clearPreview();
  }
});

onUnmounted(() => {
  ++previewSeq;
  if (previewTimer !== null) window.clearTimeout(previewTimer);
  clearPreview();
});

// ──────────────── test print ────────────────

async function testPrint() {
  if (testing.value || saving.value || calibrationBlocked.value) return;
  if (!activePrinterId.value) {
    toast.add({
      severity: "warn",
      summary: "Pick a printer first",
      life: 2500,
    });
    return;
  }
  const printerName = activePrinter.value?.name ?? `printer #${activePrinterId.value}`;
  testing.value = true;
  try {
    const res = await api.post<{ ok: boolean; log_id: number }>(
      "/api/print/test",
      { template: form, printer_id: activePrinterId.value, reason: "TEST" },
    );
    toast.add({
      severity: "success",
      summary: `Test print sent to ${printerName}`,
      detail: `Print history entry #${res.log_id}.`,
      life: 4000,
    });
  } catch (e: unknown) {
    toast.add({
      severity: "error",
      summary: `Test print on ${printerName} failed`,
      detail: e instanceof Error ? e.message : String(e),
      life: 8000,
    });
  } finally {
    testing.value = false;
  }
}


function applyMaterial(geometry: Partial<Template>) {
  if (calibrationBlocked.value) return;
  Object.assign(form, geometry);
  if (!form.name) form.name = form.material_sku;
  toast.add({ severity: "info", summary: "Material applied to draft", detail: "Review preview and save to keep these settings.", life: 3500 });
}

// Repair legacy pages without replacing calibrated text rectangles.
const suggestedPage = computed(() => pageSizeRepair(form));
function repairPageSize() {
  if (suggestedPage.value) Object.assign(form, suggestedPage.value);
}

// SKU used by the legacy page-size repair hint.
const presetSku = computed(() => {
  const m = (form.name || "").match(/^([RS])(\d{3})[xX](\d{3})/i);
  return m ? `${m[1]!.toUpperCase()}${m[2]}X${m[3]}` : null;
});

</script>

<template>
  <AdminPage
    title="Templates"
    description="Every label layout, its material and the printers it may print on."
    :count="loaded ? templates.length : undefined"
  >
    <template #actions>
      <PageStamp :at="loadedAt" />
      <RefreshButton :loading="loading && loaded" :disabled="loading" @click="load" />
      <Button label="New template" icon="pi pi-plus" :disabled="!canCreate" @click="openCreate()" />
    </template>
    <template v-if="rows.length" #toolbar>
      <SearchField v-model="query" placeholder="Filter by name, material, printer or discipline" label="Filter templates" />
      <SegmentedControl v-model="filter" :options="filterOptions" label="Show templates" />
    </template>

    <LoadError v-if="loadError" :message="loadError" @retry="load" />

    <AdminPanel v-if="noCablePrinter" title="No cable label printer yet" tone="warn">
      <p class="tpl-note">
        A template prints on a cable label printer, so one has to exist first.
        <EntityLink section="printers" action="create">Add a printer</EntityLink>
      </p>
    </AdminPanel>

    <AdminPanel v-if="loaded || listPending" flush>
      <SkeletonRows v-if="!loaded" :rows="4" />
      <EmptyState
        v-else-if="!templates.length"
        icon="pi pi-tags"
        title="No templates yet"
        text="A template tells a printer how to lay out a cable label. Each discipline prints with the template you give it in Projects."
      >
        <template #actions>
          <Button label="New template" icon="pi pi-plus" :disabled="!canCreate" @click="openCreate()" />
        </template>
      </EmptyState>
      <NoMatches
        v-else-if="!shownRows.length"
        :things="{ one: 'template', many: 'templates' }"
        :query="query"
        :filter="filter === 'all' ? '' : filterOptions.find(option => option.value === filter)?.label"
        :filter-only="filter === 'attention' ? { title: 'Nothing needs attention', text: 'Every template fits its page and prints on printers that exist.' } : undefined"
        @clear="clearFilters"
      />
      <TemplateTable
        v-else
        ref="table"
        :rows="shownRows"
        :uses-pending="usesPending"
        @edit="openEdit"
        @preview="openPreview"
        @duplicate="openDuplicate"
        @remove="remove"
      />
    </AdminPanel>

    <!-- A saved template, drawn the way the editor draws it. -->
    <Dialog
      v-model:visible="tablePreviewOpen"
      modal
      :header="`Preview · ${tablePreviewOf?.name ?? ''}`"
      class="admin-dialog admin-touch"
      style="--admin-dialog-width: 56rem"
    >
      <div class="saved-preview">
        <PrintWorkspace
          v-if="tablePreviewOf"
          :template="tablePreviewOf"
          :src="tablePreviewSrc"
          :loading="tablePreviewLoading"
          :error="tablePreviewError || null"
          :error-kind="tablePreviewErrorKind"
          @retry="openPreview(tablePreviewOf)"
        />
      </div>
      <template #footer>
        <!-- No field to start on: focus starts on the safe way out, as in the other dialogs without one. -->
        <Button label="Close" severity="secondary" autofocus @click="tablePreviewOpen = false" />
        <Button label="Edit template" icon="pi pi-pencil" @click="editFromPreview" />
      </template>
    </Dialog>

    <!-- Delete, stopped before the request: the server would refuse it. -->
    <Dialog
      :visible="!!blocked"
      modal
      :header="blocked?.header"
      class="admin-dialog admin-touch"
      @update:visible="blocked = null"
    >
      <div v-if="blocked" class="blocked">
        <p class="tpl-note">{{ blocked.message }}</p>
        <TemplateUsedBy :uses="blocked.uses" />
      </div>
      <template #footer>
        <Button label="Close" severity="secondary" autofocus @click="blocked = null" />
      </template>
    </Dialog>

    <Dialog
      :visible="dialogOpen" @update:visible="requestClose"
      modal
      :header="editId ? 'Edit template' : 'New template'"
      class="admin-dialog admin-touch"
      style="--admin-dialog-width: 86rem"
      :closable="!saving && !testing && !calibrationState.busy"
      :close-on-escape="!saving && !testing && !calibrationState.busy"
    >
      <fieldset class="template-editor" :disabled="saving">
        <div class="editor-workspace">
          <aside class="editor-preview" aria-label="Preview">
            <div class="preview-printer">
              <label class="admin-label" for="template-preview-printer">Preview and test on</label>
              <Select
                input-id="template-preview-printer"
                class="editor-select"
                :model-value="activePrinterId || null"
                :options="templatePrinters"
                option-label="name"
                option-value="id"
                placeholder="Select printers first"
                :disabled="saving || calibrationBlocked || !templatePrinters.length"
                fluid
                @update:model-value="testChoice = $event"
              />
              <p v-if="activePrinter" class="preview-printer__note">
                <template v-if="activePrinter.model && activePrinter.model !== 'custom'">{{ activePrinter.model }} · </template>{{ activePrinter.dpi }} dpi<template v-if="activePrinterId !== form.printer_id"> · not the default, and this choice is not saved</template>
              </p>
            </div>
            <PrintWorkspace :template="form" :src="previewSrc" :loading="previewLoading" :error="previewError" :error-kind="previewErrorKind" @retry="refreshPreview" />
            <div v-if="suggestedPage" class="page-repair" role="status">
              <p>The text areas exceed the current page. {{ presetSku }} uses
                {{ suggestedPage.bytes_per_row * 8 }}×{{ suggestedPage.height }} px.
                Update the page size while keeping your text positions and font settings, then save.</p>
              <Button label="Fix page size" severity="warn" @click="repairPageSize" />
            </div>
          </aside>

          <div class="editor-settings">
            <section class="editor-card editor-card--open" aria-labelledby="template-editor-identity">
              <h3 id="template-editor-identity" class="editor-title">Template</h3>
              <div class="admin-field">
                <label class="admin-label" for="template-name">Template name</label>
                <InputText
                  id="template-name"
                  ref="nameInput"
                  v-model="form.name"
                  fluid
                  maxlength="200"
                  autocomplete="off"
                  autofocus
                  :invalid="!!nameError"
                  :aria-describedby="nameError ? 'template-name-error' : copyOf ? 'template-name-hint' : undefined"
                  @blur="nameTouched = true"
                />
                <span v-if="nameError" id="template-name-error" class="admin-error" role="alert">{{ nameError }}</span>
                <span v-else-if="copyOf" id="template-name-hint" class="admin-hint">A copy of “{{ copyOf }}”. Saving creates a new template; the original is not changed.</span>
              </div>

              <fieldset id="template-printers" class="editor-printers">
                <legend class="admin-label">Printers</legend>
                <p class="admin-hint">Tick every printer this label may print on. The default is used unless a station is set up for another one.</p>
                <TemplatePrinters
                  :printers="cablePrinters"
                  :allowed="form.printer_ids"
                  :default-id="form.printer_id"
                  :sku="form.material_sku"
                  :disabled="calibrationBlocked"
                  @update:allowed="setTemplatePrinters"
                  @update:default-id="form.printer_id = $event"
                />
                <p v-if="nameChecked && !form.printer_ids?.length" class="admin-error" role="alert">Tick at least one printer to save this template.</p>
                <p v-else-if="defaultPrinter && !catalogReady" class="editor-warn" role="status">
                  To use catalog materials, set the model of
                  <EntityLink section="printers" :id="defaultPrinter.id">{{ defaultPrinter.name }}</EntityLink>
                  in Printers. You can still edit this template manually.
                </p>
              </fieldset>

              <div v-if="editingUses" class="editor-used">
                <p class="admin-label">Used by {{ editingUses.length ? usesSummary(editingUses) : 'no discipline yet' }}</p>
                <TemplateUsedBy v-if="editingUses.length" :uses="editingUses" />
                <p v-else class="admin-hint">Give it to a discipline in <EntityLink section="projects">Projects</EntityLink> and Print and Kiosk can use it.</p>
              </div>
            </section>

            <details class="editor-card" :open="materialOpen" @toggle="materialOpen = ($event.target as HTMLDetailsElement).open">
              <summary><h3 class="editor-title">Material</h3><span class="editor-state">{{ form.material_sku || 'Custom layout' }}</span></summary>
              <div class="editor-body">
                <MaterialPicker
                  :sku="form.material_sku"
                  :enabled="!calibrationBlocked && catalogReady"
                  :disabled-reason="calibrationBlocked ? 'Save or discard the calibration changes first.' : 'Printer setup required: set the default printer’s model in Printers to apply a catalog layout.'"
                  @apply="applyMaterial"
                />
              </div>
            </details>

            <details class="editor-card" :open="typographyOpen" @toggle="typographyOpen = ($event.target as HTMLDetailsElement).open">
              <summary><h3 class="editor-title">Text and typography</h3><span class="editor-state">{{ fontSummary(form) }}</span></summary>
              <div class="editor-body">
                <TypographyPanel :model="form" />
                <div class="editor-sample">
                  <h4 class="editor-subtitle">Sample text</h4>
                  <p class="admin-hint">What the preview and a test print show. Real labels print their own text.</p>
                  <div class="editor-sample__fields">
                    <label class="admin-field"><span class="admin-label">Left</span><Textarea id="template-preview-left-text" v-model="form.left_text" :rows="2" fluid /></label>
                    <label class="admin-field"><span class="admin-label">Right</span><Textarea id="template-preview-right-text" v-model="form.right_text" :rows="2" fluid /></label>
                  </div>
                  <button type="button" class="copy-label-text" @click="form.right_text = form.left_text">Copy left text → right</button>
                </div>
              </div>
            </details>

            <CalibrationPanel :printer="activePrinter" :sku="form.material_sku" :testing="testing" @state="calibrationState = $event" @saved="calibrationSaved" @test="testPrint" />
            <p v-if="calibrationBlocked" role="status" class="editor-warn">Save or clear calibration changes before switching printer/material, saving the template, or printing a test.</p>

            <details class="editor-card" :open="advancedOpen" @toggle="advancedOpen = ($event.target as HTMLDetailsElement).open">
              <summary><h3 class="editor-title">Advanced layout</h3><span class="editor-state">Feed, page size and text areas</span></summary>
              <div class="editor-body">
                <TemplateAdvanced :model="form" :show-feed="['jscript', 'ezpl'].includes(defaultPrinter?.protocol ?? '')" />
              </div>
            </details>
          </div>
        </div>
      </fieldset>

      <template #footer>
        <div class="editor-footer">
          <div class="editor-footer__test">
            <Button
              label="Send test print"
              icon="pi pi-bolt"
              severity="secondary"
              :loading="testing"
              :disabled="!activePrinterId || testing || saving || calibrationBlocked"
              @click="testPrint"
            />
            <span v-if="activePrinter" class="editor-footer__printer">on {{ activePrinter.name }}</span>
          </div>
          <div class="editor-footer__save">
            <p v-if="saveError" class="admin-error editor-footer__error" role="alert">Not saved. {{ saveError }}</p>
            <StatusChip v-else-if="dirty" tone="warn">Unsaved changes</StatusChip>
            <Button label="Cancel" severity="secondary" :disabled="saving || testing || calibrationState.busy" @click="requestClose(false)" />
            <Button :label="editId ? 'Save changes' : 'Create template'" :loading="saving" :disabled="saving || testing || calibrationBlocked" @click="save" />
          </div>
        </div>
      </template>
    </Dialog>
  </AdminPage>
</template>

<!-- Scoped: everything named here is this template's own markup, and Vue
     stamps its scope on that markup even where PrimeVue teleports it to
     <body>. PrimeVue's internals are reached through its own props (`fluid`)
     and variables, never by class name. -->
<style scoped>
.tpl-note {
  margin: 0;
}

.saved-preview {
  --workspace-fit-height: min(52vh, 30rem);
  --workspace-stage-max: 70vh;
}
.blocked {
  display: grid;
  gap: 14px;
}

/* ── the editor ───────────────────────────────────────────────────────── */
.template-editor {
  min-width: 0;
  margin: 0;
  padding: 0;
  border: 0;
}
.editor-workspace {
  display: grid;
  grid-template-columns: minmax(0, 1.08fr) minmax(0, 1fr);
  gap: 20px;
  align-items: start;
}
/* Sticky inside the dialog's scrolling body: the picture stays in view while
   the settings beside it scroll. */
.editor-preview {
  --workspace-fit-height: min(44vh, 25rem);
  --workspace-stage-max: min(58vh, 32rem);
  position: sticky;
  top: 0;
  display: grid;
  gap: 12px;
  min-width: 0;
}
.preview-printer {
  display: grid;
  grid-template-columns: max-content minmax(0, 20rem) minmax(0, 1fr);
  align-items: center;
  gap: 4px 12px;
}
.preview-printer__note {
  grid-column: 2 / -1;
  margin: 0;
  font-size: 12.5px;
  color: var(--tds-ink-3);
  font-variant-numeric: tabular-nums;
}
.page-repair {
  display: grid;
  justify-items: start;
  gap: 10px;
  padding: 12px 14px;
  border: 1px solid var(--tds-warn-edge);
  border-radius: 14px;
  background: var(--tds-warn-soft);
  color: var(--tds-warn);
  font-size: 13.5px;
}
.page-repair p {
  margin: 0;
}

.editor-settings {
  container-type: inline-size;
  display: grid;
  gap: 12px;
  min-width: 0;
}
.editor-card {
  min-width: 0;
  padding: 0 16px;
  border: 1px solid var(--tds-glass-edge);
  border-radius: 14px;
}
.editor-card--open {
  display: grid;
  gap: 16px;
  padding-block: 14px 16px;
}
.editor-title {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  color: var(--tds-ink);
}
.editor-subtitle {
  margin: 0;
  font-size: 13.5px;
  font-weight: 600;
  color: var(--tds-ink);
}
.editor-card > summary {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 2px 10px;
  min-height: 52px;
  padding: 8px 0;
  cursor: pointer;
}
.editor-card > summary::-webkit-details-marker {
  display: none;
}
.editor-card > summary::before {
  content: "";
  flex: none;
  width: 7px;
  height: 7px;
  margin: 0 2px 0 3px;
  border-right: 2px solid var(--tds-ink-2);
  border-bottom: 2px solid var(--tds-ink-2);
  transform: rotate(-45deg);
  transition: transform 0.15s;
}
.editor-card[open] > summary::before {
  transform: rotate(45deg);
}
.editor-card > summary:focus-visible {
  outline: 2px solid var(--tds-accent);
  outline-offset: 2px;
  border-radius: 6px;
}
.editor-state {
  min-width: 0;
  margin-left: auto;
  font-size: 13px;
  color: var(--tds-ink-3);
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}
.editor-body {
  display: grid;
  gap: 16px;
  padding-bottom: 16px;
}

.editor-printers {
  display: grid;
  gap: 6px;
  min-width: 0;
  margin: 0;
  padding: 0;
  border: 0;
}
.editor-printers legend {
  padding: 0;
}
.editor-printers .admin-hint,
.editor-printers .admin-error {
  margin: 0;
}
.editor-warn {
  margin: 0;
  font-size: 13.5px;
  line-height: 1.5;
  color: var(--tds-warn);
}
.editor-used {
  display: grid;
  gap: 6px;
  padding-top: 14px;
  border-top: 1px solid var(--tds-glass-edge);
}
.editor-used p {
  margin: 0;
}

.editor-sample {
  display: grid;
  gap: 8px;
  padding-top: 14px;
  border-top: 1px solid var(--tds-glass-edge);
}
.editor-sample .admin-hint {
  margin: 0;
}
.editor-sample__fields {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
.copy-label-text {
  justify-self: start;
  min-height: 32px;
  border-radius: 4px;
  color: var(--tds-accent-ink);
  font-size: 13.5px;
  font-weight: 500;
  cursor: pointer;
}
.copy-label-text:hover {
  text-decoration: underline;
  text-underline-offset: 3px;
}
.copy-label-text:focus-visible {
  outline: 2px solid var(--tds-accent);
  outline-offset: 2px;
}

.editor-footer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px 16px;
  width: 100%;
}
.editor-footer__test,
.editor-footer__save {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 10px;
  min-width: 0;
}
.editor-footer__save {
  justify-content: flex-end;
  margin-left: auto;
}
.editor-footer__printer {
  font-size: 13.5px;
  color: var(--tds-ink-3);
  overflow-wrap: anywhere;
}
.editor-footer__error {
  max-width: 34rem;
  margin: 0;
}

@media (prefers-reduced-motion: reduce) {
  .editor-card > summary::before {
    transition: none;
  }
}
@media (max-width: 980px) {
  .editor-workspace {
    grid-template-columns: minmax(0, 1fr);
  }
  .editor-preview {
    position: static;
  }
}
@media (max-width: 540px) {
  .preview-printer {
    grid-template-columns: minmax(0, 1fr);
  }
  .preview-printer__note {
    grid-column: 1;
  }
  .editor-card {
    padding-inline: 12px;
  }
  .editor-sample__fields {
    grid-template-columns: minmax(0, 1fr);
  }
  .editor-footer__test,
  .editor-footer__save {
    width: 100%;
  }
  .editor-footer__test > :deep(button),
  .editor-footer__save > :deep(button) {
    flex: 1 1 auto;
  }
}
/* 44px targets on a touch screen and on any narrow (tablet-sized) window,
   as this editor has always had: fields and buttons, whichever component
   draws them. Checkboxes and the range keep their own size and get their
   target from the row or label around them. */
@media (pointer: coarse), (max-width: 1100px) {
  .template-editor :deep(:is(input:not([type="checkbox"], [type="radio"], [type="range"]), select, textarea, button)),
  .editor-footer :deep(button),
  .editor-select,
  .copy-label-text {
    min-height: 44px;
  }
  .editor-card > summary {
    min-height: 56px;
  }
}
</style>
