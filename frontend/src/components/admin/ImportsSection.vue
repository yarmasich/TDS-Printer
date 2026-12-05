<script setup lang="ts">
/**
 * Import: the workbooks loaded into each discipline, and the way to load
 * another one. The list is the page; the upload form opens beside it in a
 * drawer (imports/ImportUploadDrawer.vue).
 *
 * The requests are the ones the page always sent: the two lists (projects,
 * uploaded files), the disciplines of the project picked in the form, one
 * multipart upload, one delete. One read was added: right before a file is
 * sent, the discipline's files are asked for again (see `uploadRequest`).
 * `requests` still lets one upload and one delete run at a time, and nothing
 * else may start while either runs.
 *
 * What changed is the destructive default. A discipline's earlier files used
 * to be replaced by a pre-ticked box. Now the form lists them, the admin
 * decides for each upload (`replaceMode`, no default), the button names what
 * the click removes, and a list that turned out to be stale stops the upload
 * instead of removing files nobody was shown.
 */
import { useAdminRequests, useImportDestination } from "@/composables/adminRequests";
import { computed, nextTick, onActivated, onDeactivated, onMounted, ref, watch } from "vue";
import { adminAuthHeader, api, ApiError, apiUrl } from "@/api/client";
import { readApiError } from "@/api/errors";
import type { Discipline, ImportDTO, Project } from "@/api/types";
import { importResultToast, type ImportStats } from "@/data/importResult";
import type { ToastMessageOptions } from "primevue/toast";
import { useToast } from "primevue/usetoast";

import Button from "primevue/button";
import Select from "primevue/select";
import ImportDisciplineList from "@/components/admin/imports/ImportDisciplineList.vue";
import ImportFilesTable from "@/components/admin/imports/ImportFilesTable.vue";
import ImportResultPanel, { type UploadResult } from "@/components/admin/imports/ImportResultPanel.vue";
import ImportUploadDrawer from "@/components/admin/imports/ImportUploadDrawer.vue";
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
import { confirmDanger } from "@/composables/adminConfirm";
import { flashAdminTarget, useAdminTarget } from "@/composables/adminTarget";
import { formatWhen } from "@/data/adminTime";
import {
  countLabel, deleteBlocked, deleteQuestion, disciplineFilterOptions, fileStamp, filesPerDiscipline, filterImports, importPlace,
  importTargetStep, listSummary, parseImportTarget, projectIdOf, withDisciplineFiles, type DisciplineGroup,
} from "@/data/importFiles";
import {
  blockedByPrintJob, decideUpload, lostUploadArrival, lostUploadMessage, noAnswer, uploadBlocker, uploadFailure, type ReplaceMode,
} from "@/data/importUpload";
import { useAdminNav } from "@/stores/adminNav";
import { useAdminOverview } from "@/stores/adminOverview";

const toast = useToast();
const nav = useAdminNav();
const overview = useAdminOverview();
/** One upload and one delete at a time; a second tap while one runs is ignored. */
const requests = useAdminRequests();

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const sentence = (text: string) => (/[.!?…]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`);

/** False while the page sits deactivated in <KeepAlive>. */
let onScreen = false;

// ── the lists ───────────────────────────────────────────────────────────────

const projects = ref<Project[]>([]);
const imports = ref<ImportDTO[]>([]);
/** True once the lists have arrived at least once: only then is "empty" a fact. */
const loaded = ref(false);
const listLoading = ref(false);
const listError = ref("");
const loadedAt = ref<number | null>(null);
/** The newest request owns the lists, so the refresh after an upload is never the one dropped. */
let listRun = 0;

async function refresh() {
  const run = ++listRun;
  listLoading.value = true;
  let arrived = false;
  try {
    const [nextProjects, nextImports] = await Promise.all([
      api.get<Project[]>("/api/projects", { auth: "admin" }),
      api.get<ImportDTO[]>("/api/imports"),
    ]);
    if (run !== listRun) return;
    projects.value = nextProjects;
    imports.value = nextImports;
    loaded.value = true;
    loadedAt.value = Date.now();
    listError.value = "";
    reconcile();
    resolveLost();
    arrived = true;
  } catch (e: unknown) {
    if (run === listRun) listError.value = message(e);
  } finally {
    if (run === listRun) listLoading.value = false;
  }
  // Once the read is over: a link that waited for it acts on this list.
  if (arrived) void applyWanted();
}

/** The Refresh action: the lists, and what the form knows about the picked project. */
function refreshAll() {
  void refresh();
  if (!requests.busy("upload")) void reloadDestination();
}

const listErrorMessage = computed(() =>
  loaded.value && loadedAt.value !== null
    ? `The list could not be refreshed, so it shows what was loaded at ${formatWhen(new Date(loadedAt.value).toISOString())}. ${sentence(listError.value)}`
    : `Uploaded files could not be loaded. ${sentence(listError.value)}`,
);

// ── the upload form ─────────────────────────────────────────────────────────

const destination = useImportDestination((pid: number) => api.get<Discipline[]>(`/api/disciplines?project_id=${pid}`, { auth: "admin" }));
const disciplines = destination.options;
const destinationLoading = destination.loading;
const destinationError = destination.error;

const uploadOpen = ref(false);
const projectId = ref<number | null>(null);
const disciplineId = ref<number | null>(null);
const file = ref<File | null>(null);
const filePickerKey = ref(0);
/** What happens to the discipline's earlier files. No default: the admin decides for each upload. */
const replaceMode = ref<ReplaceMode | null>(null);
const uploadError = ref<{ message: string; blocked: boolean } | null>(null);
/**
 * An upload that got no answer, so nobody knows whether the file arrived.
 * Kept apart from `uploadError`, which belongs to one attempt and goes when
 * the list changes: the list changing is exactly how this one is answered
 * (`resolveLost`). It stays until that happens or another upload is sent.
 */
const lost = ref<{
  filename: string;
  place: string;
  status: number | null;
  disciplineId: number;
  /** What the discipline held right before the file was sent. */
  before: ImportDTO[];
  /** The picked file that was sent, to clear it from the form once it has arrived. */
  file: File;
  /** The stored file, once a list shows it. */
  arrived: ImportDTO | null;
} | null>(null);
/** The toast that said so while the form was closed; taken back once the answer is known. */
let lostToast: ToastMessageOptions | null = null;
/** What the form says under its fields: this attempt's error, or what became of a lost one. */
const formMessage = computed(() => {
  if (uploadError.value) return uploadError.value;
  const pending = lost.value;
  if (!pending) return null;
  return pending.arrived
    ? { message: lostUploadMessage(pending, true), blocked: false, tone: "info" as const, title: "Upload went through" }
    : { message: lostUploadMessage(pending, false), blocked: false };
});
/** The upload on its way, for the note on the page while the drawer is closed. */
const sending = ref<{ filename: string; place: string } | null>(null);
/** The last finished upload, shown until dismissed. */
const result = ref<UploadResult | null>(null);

/** The discipline request the last project change started. */
let destinationLoad: Promise<void> = Promise.resolve();
watch(projectId, (pid) => {
  disciplineId.value = null;
  destinationLoad = destination.load(pid);
}, { flush: "sync" });

const earlierImports = computed(() =>
  imports.value.filter((imp) => imp.discipline_id === disciplineId.value),
);
// A decision is about the files that were on screen when it was made. Another
// discipline, or other files in the same one, and it has to be made again.
// Sync, so a caller can pick a discipline and then set the decision.
// Ids alone do not tell files apart: a replace can hand the new file the old id.
const earlierKey = computed(() => `${disciplineId.value}:${earlierImports.value.map(fileStamp).join(",")}`);
watch(earlierKey, () => { replaceMode.value = null; }, { flush: "sync" });
// An error belongs to the attempt it came from.
watch([file, earlierKey, replaceMode], () => { uploadError.value = null; }, { flush: "sync" });
// The news that a lost upload arrived after all has been taken in once another file is picked.
watch(file, (next) => { if (next && lost.value?.arrived) lost.value = null; }, { flush: "sync" });

const disciplineReady = computed(() => destination.valid(disciplineId.value));
const uploadState = computed(() => ({
  projectPicked: projectId.value !== null,
  disciplineReady: disciplineReady.value,
  hasFile: file.value != null,
  earlier: earlierImports.value.length,
  mode: replaceMode.value,
}));
const canUpload = computed(
  () => destination.valid(disciplineId.value) && file.value != null && uploadBlocker(uploadState.value) === "",
);
/** An upload or a delete is running: nothing else may start. */
const locked = computed(() => requests.pending.value.size > 0);

/** Guards a selection that waits for the disciplines against a newer one. */
let selectionRun = 0;

/**
 * Picks a project and, once its disciplines have arrived, a discipline (and
 * optionally the decision about its files). The order matters: changing the
 * project clears the discipline.
 */
async function selectDestination(pid: number, did: number | null, mode: ReplaceMode | null = null) {
  const run = ++selectionRun;
  if (projectId.value !== pid) {
    projectId.value = pid;
  } else if (!destinationLoading.value && (destinationError.value || !disciplines.value.length)) {
    destinationLoad = destination.load(pid);
  }
  await destinationLoad;
  if (run !== selectionRun || projectId.value !== pid || requests.busy("upload")) return;
  if (did === null || !destination.valid(did)) return;
  disciplineId.value = did;
  if (mode !== null && earlierImports.value.length > 0) replaceMode.value = mode;
}

async function openUpload(preset?: { projectId: number | null; disciplineId: number; mode: ReplaceMode | null }) {
  uploadOpen.value = true;
  if (preset && preset.projectId !== null && !requests.busy("upload")) {
    await selectDestination(preset.projectId, preset.disciplineId, preset.mode);
  }
}

/** After the lists changed: drop a selection that no longer exists. */
function reconcile() {
  const known = (id: number | null) => id === null || projects.value.some(project => project.id === id);
  if (!known(filterProjectId.value)) filterProjectId.value = null;
  if (!known(projectId.value) && !requests.busy("upload")) projectId.value = null;
}

/**
 * Re-reads the disciplines of the picked project (their label counts and
 * settings change with every upload, delete and visit to Projects), keeping
 * the picked discipline if it is still there. Never while a file is being
 * sent: the request reads the selection.
 */
async function reloadDestination() {
  const pid = projectId.value;
  if (pid === null || sending.value) return;
  const picked = disciplineId.value;
  destinationLoad = destination.load(pid);
  await destinationLoad;
  if (projectId.value !== pid || destinationLoading.value || destinationError.value) return;
  if (picked !== null && disciplineId.value === picked && !destination.valid(picked)) disciplineId.value = null;
}

async function upload() {
  await requests.run("upload", () => uploadRequest());
}
async function uploadRequest() {
  if (!file.value || !destination.valid(disciplineId.value) || !canUpload.value) return;
  const target = disciplineId.value!;
  const sent = file.value;
  // What the button was pressed for: this decision, about these files. A
  // list refresh may land while the check below is out and change the form.
  const decided = replaceMode.value;
  const shown = earlierImports.value.slice();
  const picked = disciplines.value.find(d => d.id === target);
  const project = projects.value.find(p => p.id === projectId.value);
  const place = [project?.name, picked?.data_hall_name].filter(Boolean).join(" › ");
  const filename = sent.name;
  // A new attempt: whatever became of the last lost one, this one is what the form reports.
  lost.value = null;

  // The decision was made about the files listed in the form. Ask the server
  // what the discipline holds now; if that differs, show it and stop.
  let current: ImportDTO[];
  try {
    current = await api.get<ImportDTO[]>(`/api/imports?discipline_id=${target}`);
  } catch (e: unknown) {
    failUpload(`The files of this discipline could not be checked, so nothing was uploaded. ${sentence(message(e))}`, false);
    return;
  }
  const decision = decideUpload({ shown, decided, current, live: earlierImports.value, liveMode: replaceMode.value });
  if (!decision.send) {
    imports.value = withDisciplineFiles(imports.value, target, current);
    void reloadDestination();
    failUpload("The files of this discipline have changed since this list was loaded. Nothing was uploaded. Check what it holds now and choose again.", false);
    return;
  }

  const replace = decision.replace;
  const fd = new FormData();
  fd.append("discipline_id", String(target));
  fd.append("file", sent);
  fd.append("replace", String(replace));
  const destinationName = [place, picked?.name].filter(Boolean).join(" › ");
  sending.value = { filename, place: destinationName };
  let data: ImportStats & { skipped?: number };
  try {
    let res: Response;
    try {
      res = await fetch(apiUrl("/api/import/upload"), {
        method: "POST",
        headers: adminAuthHeader(),
        body: fd,
      });
    } catch (e: unknown) {
      throw new UploadRefused(null, message(e));
    }
    if (!res.ok) throw new UploadRefused(res.status, await readApiError(res));
    try {
      data = await res.json();
    } catch {
      throw new UploadRefused(null, "");
    }
  } catch (e: unknown) {
    sending.value = null;
    const status = e instanceof UploadRefused ? e.status : null;
    if (noAnswer(status)) {
      // The file may or may not be there. The list will tell (`resolveLost`).
      lost.value = { filename, place: destinationName, status, disciplineId: target, before: current, file: sent, arrived: null };
      if (!uploadOpen.value || !onScreen) {
        lostToast = { severity: "error", summary: "Upload failed", detail: lostUploadMessage(lost.value, false), life: 10000 };
        toast.add(lostToast);
      }
      void refresh();
      return;
    }
    failUpload(uploadFailure(status, message(e), replace), blockedByPrintJob(status));
    return;
  }

  const known = new Set(imports.value.map(fileStamp));
  sending.value = null;
  file.value = null;
  filePickerKey.value++;
  replaceMode.value = null;
  result.value = {
    stats: data, filename, place, disciplineId: target, disciplineName: picked?.name ?? "the discipline", at: Date.now(),
  };
  uploadOpen.value = false;
  if (!onScreen) {
    // The page is not on screen (the admin moved on while the file was read):
    // the toast says it now, the panel says it on return.
    const note = importResultToast(data);
    toast.add({ severity: note.detail ? "warn" : "success", ...note, life: note.detail ? 6000 : 3000 });
  }
  await refresh();
  void reloadDestination();
  void overview.refresh();
  await nextTick();
  revealResult(imports.value.find(imp => imp.discipline_id === target && !known.has(fileStamp(imp)))?.id ?? null);
}

/**
 * After a list has arrived: did the upload that got no answer store its file?
 * If so, the form says so and lets go of the file, so the same workbook is not
 * one click away from being loaded twice. If not, the message stays: a large
 * workbook can still be importing behind a gateway that gave up, and a later
 * refresh may yet find it.
 */
function resolveLost() {
  const pending = lost.value;
  if (!pending || pending.arrived) return;
  const held = imports.value.filter(imp => imp.discipline_id === pending.disciplineId);
  const arrived = lostUploadArrival(pending.before, held, pending.filename);
  if (!arrived) return;
  lost.value = { ...pending, arrived };
  if (file.value === pending.file) {
    file.value = null;
    filePickerKey.value++;
  }
  replaceMode.value = null;
  void reloadDestination();
  void overview.refresh();
  if (lostToast) toast.remove(lostToast);
  lostToast = null;
  if (!uploadOpen.value || !onScreen) {
    toast.add({ severity: "success", summary: `${pending.filename} arrived`, detail: lostUploadMessage(pending, true), life: 8000 });
  }
  void nextTick(() => {
    if (onScreen && !uploadOpen.value) flashAdminTarget(body.value?.querySelector(`.import-file--${arrived.id}`), { scroll: false });
  });
}

class UploadRefused extends Error {
  constructor(public status: number | null, detail: string) {
    super(detail);
  }
}

function failUpload(text: string, blocked: boolean) {
  uploadError.value = { message: text, blocked };
  // In the open form the message is beside the button. Anywhere else, say it here.
  if (!uploadOpen.value || !onScreen) {
    toast.add({ severity: "error", summary: "Upload failed", detail: text, life: 10000 });
  }
}

// ── the list on screen ──────────────────────────────────────────────────────

type ListView = "files" | "disciplines";
const VIEW_KEY = "tds-admin-import-view";
const VIEWS: { value: ListView; label: string }[] = [
  { value: "files", label: "Files" },
  { value: "disciplines", label: "By discipline" },
];
function storedView(): ListView {
  try {
    return localStorage.getItem(VIEW_KEY) === "disciplines" ? "disciplines" : "files";
  } catch {
    return "files";
  }
}
const view = ref<ListView>(storedView());
watch(view, (next) => {
  try {
    localStorage.setItem(VIEW_KEY, next);
  } catch {
    // Private mode: the choice lasts for this visit.
  }
});

const search = ref("");
const filterProjectId = ref<number | null>(null);
const filterDisciplineId = ref<number | null>(null);

const filterProjectName = computed(() => projects.value.find(project => project.id === filterProjectId.value)?.name ?? null);
const fileCounts = computed(() => filesPerDiscipline(imports.value));
const shown = computed(() =>
  filterImports(imports.value, { search: search.value, project: filterProjectName.value, disciplineId: filterDisciplineId.value }),
);
const filtersActive = computed(
  () => search.value.trim() !== "" || filterProjectId.value !== null || filterDisciplineId.value !== null,
);
const summary = computed(() => listSummary(shown.value, imports.value.length));

const hallAndName = (hall: string, name: string) => (hall ? `${hall} / ${name}` : name);

/** The discipline the filter names, when it is one of the form's loaded disciplines. */
const filteredDiscipline = computed(() => disciplines.value.find(d => d.id === filterDisciplineId.value) ?? null);
/** Names of the disciplines the list has shown, so a filter keeps its label when its last file is deleted. */
const seenDisciplines = new Map<number, string>();
watch(imports, (files) => {
  for (const imp of files) seenDisciplines.set(imp.discipline_id, hallAndName(imp.data_hall_name, imp.discipline_name));
}, { flush: "sync" });

/**
 * Disciplines that have files, plus the filtered one when it has none (a
 * link from Projects to a discipline that is still empty), so the filter
 * always shows what it is set to.
 */
const filterDisciplineOptions = computed(() => {
  const options = disciplineFilterOptions(imports.value, filterProjectName.value);
  const id = filterDisciplineId.value;
  if (id === null || options.some(option => option.id === id)) return options;
  const d = filteredDiscipline.value;
  const label = d ? hallAndName(d.data_hall_name, d.name) : seenDisciplines.get(id) ?? `Discipline ${id}`;
  return [{ id, label, files: 0 }, ...options];
});

// "All …" is the first row of each filter: a whole 44px row to tap on a
// tablet, where a clear icon inside the field would be a 16px target.
const projectFilterOptions = computed(() => [
  { id: null as number | null, name: "All projects" },
  ...projects.value.map(project => ({ id: project.id as number | null, name: project.name })),
]);
const disciplineFilterChoices = computed(() => [
  { id: null as number | null, label: "All disciplines" },
  ...filterDisciplineOptions.value.map(option => ({ id: option.id as number | null, label: option.label })),
]);

function setProjectFilter(id: number | null) {
  filterProjectId.value = id;
  // A discipline of another project cannot stay selected under it.
  if (filterDisciplineId.value !== null && !filterDisciplineOptions.value.some(option => option.id === filterDisciplineId.value && option.files > 0)) {
    filterDisciplineId.value = null;
  }
}
function clearFilters() {
  search.value = "";
  filterProjectId.value = null;
  filterDisciplineId.value = null;
}

/** Why the list shows nothing, once it has loaded. */
const emptyKind = computed<"no-projects" | "no-files" | "discipline-empty" | "no-match" | null>(() => {
  if (!loaded.value || shown.value.length) return null;
  if (!imports.value.length) return projects.value.length ? "no-files" : "no-projects";
  const onlyDiscipline = filterDisciplineId.value !== null && search.value.trim() === "";
  return onlyDiscipline && !fileCounts.value.has(filterDisciplineId.value!) ? "discipline-empty" : "no-match";
});
const emptyDisciplineLabel = computed(() =>
  filterDisciplineOptions.value.find(option => option.id === filterDisciplineId.value)?.label ?? "this discipline",
);
/** The project and discipline the list is narrowed to, as one filter label for the "nothing matches" sentence. */
const filterLabel = computed(() => {
  const discipline = filterDisciplineId.value === null
    ? ""
    : filterDisciplineOptions.value.find(option => option.id === filterDisciplineId.value)?.label ?? "";
  return [filterProjectName.value ?? "", discipline].filter(Boolean).join(" › ");
});

const body = ref<HTMLElement | null>(null);
const resultBox = ref<HTMLElement | null>(null);

/** Brings the result into view and marks the file it produced, if that row is on screen. */
function revealResult(importId: number | null) {
  if (!onScreen) return;
  resultBox.value?.scrollIntoView({ block: "nearest" });
  if (importId !== null) flashAdminTarget(body.value?.querySelector(`.import-file--${importId}`), { scroll: false });
}

function uploadTo(disciplineId: number, projectName: string, mode: ReplaceMode | null) {
  void openUpload({ projectId: projectIdOf({ project_name: projectName }, projects.value), disciplineId, mode });
}
const uploadToFile = (imp: ImportDTO) => uploadTo(imp.discipline_id, imp.project_name, null);
const uploadToGroup = (group: DisciplineGroup<ImportDTO>, mode: ReplaceMode) =>
  uploadTo(group.disciplineId, group.projectName, mode);
/** From the empty state of a filtered, still empty discipline. */
function uploadToFiltered() {
  const did = filterDisciplineId.value;
  if (did !== null && filterProjectId.value !== null) void openUpload({ projectId: filterProjectId.value, disciplineId: did, mode: null });
  else void openUpload();
}

// ── deleting a file ─────────────────────────────────────────────────────────

/** A delete the server refused because a print job holds the labels. Shown until dismissed. */
const deleteBlock = ref<{ id: number; text: string } | null>(null);
const deleteBlockBox = ref<HTMLElement | null>(null);

async function remove(imp: ImportDTO) {
  if (locked.value) return;
  if (!(await confirmDanger(deleteQuestion(imp, fileCounts.value.get(imp.discipline_id) ?? 1)))) return;
  await requests.run("delete", async () => {
    try {
      const done = await api.delete<{ deleted: number; labels_removed: number }>(`/api/imports/${imp.id}`);
      if (deleteBlock.value?.id === imp.id) deleteBlock.value = null;
      await refresh();
      void reloadDestination();
      void overview.refresh();
      toast.add({
        severity: "success",
        summary: `Deleted ${imp.filename}`,
        detail: `${countLabel(done?.labels_removed ?? imp.rows, "label")} removed from ${importPlace(imp)}.`,
        life: 4000,
      });
    } catch (e: unknown) {
      const status = e instanceof ApiError ? e.status : null;
      if (blockedByPrintJob(status)) {
        deleteBlock.value = { id: imp.id, text: deleteBlocked(imp.filename, message(e)) };
        // The notice stands above the list; the row that was clicked may be far below it.
        await nextTick();
        if (onScreen) deleteBlockBox.value?.scrollIntoView({ block: "nearest" });
        return;
      }
      if (status === 404) {
        // Someone else removed it first: the list catches up.
        await refresh();
        toast.add({ severity: "info", summary: `${imp.filename} was already deleted`, life: 4000 });
        return;
      }
      toast.add({ severity: "error", summary: `Could not delete ${imp.filename}`, detail: sentence(message(e)), life: 10000 });
    }
  });
}

// ── lifecycle ───────────────────────────────────────────────────────────────

let justMounted = false;
onMounted(() => {
  justMounted = true;
  void refresh();
});
// Inside <KeepAlive> this also runs right after the first mount, which has
// just asked for everything. Registered before useAdminTarget's hooks below,
// so the read a link starts by bringing the page back is already on its way
// when the link is decided, and the link waits for it (`importTargetStep`).
onActivated(() => {
  onScreen = true;
  if (justMounted) {
    justMounted = false;
    return;
  }
  refreshAll();
});
onDeactivated(() => {
  onScreen = false;
  // A teleported drawer would stay over the next page. Its content is state
  // of this section, so nothing is lost by closing it.
  uploadOpen.value = false;
});

// ── links to this page ──────────────────────────────────────────────────────

/** `#import/new`, `#import/<file id>`, `#import?project=…&discipline=…`: kept until the lists it needs have arrived. */
let wanted: { projectId: number | null; disciplineId: number | null; importId: number | null } | null = null;

useAdminTarget("import", (target) => {
  wanted = { ...parseImportTarget(target.params), importId: typeof target.id === "number" ? target.id : null };
  // The form opens at once; its selection follows as soon as it can be made.
  if (target.action === "create") uploadOpen.value = true;
  void applyWanted(false);
});

/** `fresh`: the list was just read, after the link arrived, so a file missing from it is really not there. */
async function applyWanted(fresh = true) {
  if (!wanted) return;
  const target = wanted;
  const step = importTargetStep(target.importId, imports.value, { loaded: loaded.value, listPending: listLoading.value, fresh });
  if (step.step === "wait") return;
  if (step.step === "reread") {
    // The list on screen may be older than the file: read it again before saying it is not there.
    void refresh();
    return;
  }
  wanted = null;

  // One file: narrow the list to its discipline, so the row is there, and mark it.
  if (step.step === "open") {
    const one = step.file;
    search.value = "";
    filterProjectId.value = projectIdOf(one, projects.value);
    filterDisciplineId.value = one.discipline_id;
    await nextTick();
    if (onScreen) flashAdminTarget(body.value?.querySelector(`.import-file--${one.id}`));
    return;
  }
  if (step.step === "missing") {
    toast.add({ severity: "warn", summary: "File not found", detail: "It may have been deleted. The list shows the files that are loaded now.", life: 6000 });
  }
  if (target.projectId === null && target.disciplineId === null) return;

  let did = target.disciplineId;
  // A discipline that has files says itself which project it is in; for one
  // that has none yet, the link has to.
  const held = did === null ? undefined : imports.value.find(imp => imp.discipline_id === did);
  let pid = held ? projectIdOf(held, projects.value) : null;
  if (pid === null) pid = projects.value.some(project => project.id === target.projectId) ? target.projectId : null;
  if (pid === null) did = null;

  search.value = "";
  filterProjectId.value = pid;
  filterDisciplineId.value = did;
  if (pid === null || requests.busy("upload")) return;
  await selectDestination(pid, did);
  // Neither files nor a discipline of that id in the project: a stale link.
  // The project filter stays; the discipline filter would only show a number.
  const settled = projectId.value === pid && !destinationLoading.value && !destinationError.value;
  if (did !== null && filterDisciplineId.value === did && settled
    && !fileCounts.value.has(did) && !disciplines.value.some(d => d.id === did)) {
    filterDisciplineId.value = null;
  }
}
</script>

<template>
  <AdminPage
    title="Import"
    description="Every label workbook, the discipline it was loaded into and what was read."
  >
    <template #actions>
      <PageStamp :at="loadedAt" />
      <RefreshButton :loading="listLoading" @click="refreshAll" />
      <Button
        :label="requests.busy('upload') ? 'Uploading…' : 'Upload workbook'"
        icon="pi pi-upload"
        :loading="requests.busy('upload')"
        data-import="open-upload"
        @click="openUpload()"
      />
    </template>

    <template v-if="imports.length" #toolbar>
      <SearchField v-model="search" placeholder="Filter by file, discipline, hall or project" label="Filter uploaded files" />
      <Select
        :model-value="filterProjectId"
        :options="projectFilterOptions"
        option-label="name"
        option-value="id"
        placeholder="All projects"
        aria-label="Filter by project"
        class="import-filter"
        @update:model-value="setProjectFilter($event ?? null)"
      />
      <Select
        v-model="filterDisciplineId"
        :options="disciplineFilterChoices"
        option-label="label"
        option-value="id"
        placeholder="All disciplines"
        filter
        aria-label="Filter by discipline"
        class="import-filter import-filter--wide"
      />
      <SegmentedControl v-model="view" :options="VIEWS" label="Arrange the list" />
    </template>

    <AdminPanel v-if="sending && !uploadOpen" role="status" data-import="sending">
      <p class="import-sending">
        <i class="pi pi-spinner pi-spin" aria-hidden="true" />
        <span>Uploading <b>{{ sending.filename }}</b><template v-if="sending.place"> to {{ sending.place }}</template>…</span>
      </p>
    </AdminPanel>

    <div v-if="result" ref="resultBox" class="import-result-box">
      <ImportResultPanel :result="result" :locked="locked" @dismiss="result = null" @again="openUpload()" />
    </div>

    <div v-if="deleteBlock" ref="deleteBlockBox" class="import-result-box">
      <AdminPanel tone="danger" title="File not deleted" role="alert" data-import="delete-blocked">
        <template #actions>
          <Button label="Dismiss" severity="secondary" text size="small" @click="deleteBlock = null" />
        </template>
        <p class="import-blocked">{{ deleteBlock.text }}</p>
        <p class="import-blocked">
          <EntityLink section="history" :params="{ status: 'uncertain', period: 'all' }">See unconfirmed prints</EntityLink>
        </p>
      </AdminPanel>
    </div>

    <AdminPanel title="Uploaded files" :description="summary || undefined" flush>
      <template v-if="filtersActive && imports.length" #actions>
        <Button label="Clear filters" icon="pi pi-filter-slash" severity="secondary" text size="small" @click="clearFilters" />
      </template>

      <div ref="body" class="import-body">
        <LoadError v-if="listError" :message="listErrorMessage" @retry="refresh" />

        <SkeletonRows v-if="!loaded && !listError" :rows="5" />

        <EmptyState
          v-else-if="emptyKind === 'no-projects'"
          icon="pi pi-sitemap"
          title="No label files yet"
          text="A workbook is loaded into a discipline. Create a project, a hall and a discipline first."
        >
          <template #actions>
            <Button label="Open Projects" icon="pi pi-sitemap" @click="nav.go({ section: 'projects' })" />
          </template>
        </EmptyState>
        <EmptyState
          v-else-if="emptyKind === 'no-files'"
          icon="pi pi-upload"
          title="No label files yet"
          text="Upload the first workbook to load the labels of a discipline."
        >
          <template #actions>
            <Button label="Upload workbook" icon="pi pi-upload" @click="openUpload()" />
          </template>
        </EmptyState>
        <EmptyState
          v-else-if="emptyKind === 'discipline-empty'"
          icon="pi pi-upload"
          :title="`No files in ${emptyDisciplineLabel} yet`"
          text="Upload a workbook to load its labels."
        >
          <template #actions>
            <Button label="Upload workbook" icon="pi pi-upload" @click="uploadToFiltered" />
            <Button label="Show all files" severity="secondary" @click="clearFilters" />
          </template>
        </EmptyState>
        <NoMatches
          v-else-if="emptyKind === 'no-match'"
          :things="{ one: 'file', many: 'files' }"
          :query="search"
          :filter="filterLabel"
          @clear="clearFilters"
        />

        <ImportFilesTable
          v-else-if="loaded && view === 'files'"
          :files="shown"
          :counts="fileCounts"
          :locked="locked"
          @upload="uploadToFile"
          @delete="remove"
        />
        <ImportDisciplineList
          v-else-if="loaded"
          :files="shown"
          :counts="fileCounts"
          :locked="locked"
          @replace="uploadToGroup($event, 'replace')"
          @add="uploadToGroup($event, 'add')"
          @delete="remove"
        />
      </div>
    </AdminPanel>

    <ImportUploadDrawer
      v-model:visible="uploadOpen"
      v-model:project-id="projectId"
      v-model:discipline-id="disciplineId"
      v-model:file="file"
      v-model:mode="replaceMode"
      :projects="projects"
      :projects-loading="!loaded && listLoading"
      :projects-error="loaded ? '' : listError"
      :disciplines="disciplines"
      :disciplines-loading="destinationLoading"
      :disciplines-error="destinationError"
      :discipline-ready="disciplineReady"
      :earlier="earlierImports"
      :picker-key="filePickerKey"
      :busy="requests.busy('upload')"
      :locked="locked"
      :error="formMessage"
      @upload="upload"
      @retry-disciplines="destination.load(projectId)"
      @retry-projects="refresh"
    />
  </AdminPage>
</template>

<style scoped>
/* Filters stand on the backdrop beside the search box and match its height. */
.import-filter {
  width: min(11rem, 100%);
}
.import-filter--wide {
  width: min(15rem, 100%);
}
@media (max-width: 640px) {
  .import-filter,
  .import-filter--wide {
    width: 100%;
  }
}

.import-body {
  min-width: 0;
}

.import-sending {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 0;
  overflow-wrap: anywhere;
}
.import-sending > i {
  flex: none;
  color: var(--tds-accent);
}

.import-result-box {
  min-width: 0;
  /* Clear of the sticky top bar when scrolled to. */
  scroll-margin-top: 96px;
}

.import-blocked {
  max-width: 78ch;
  margin: 0;
}
.import-blocked + .import-blocked {
  margin-top: 8px;
}
</style>
