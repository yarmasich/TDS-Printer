<script lang="ts">
// The delete flow lives here rather than in setup() so it can be driven by
// tests/discipline-force-delete.test.mjs without a mounted component.
import { ApiError } from "@/api/client";

// Only DELETE /api/disciplines/{id} accepts force; projects and halls have no
// such escape hatch, so only that shape may offer the retry.
const FORCEABLE_DELETE = /^\/api\/disciplines\/\d+$/;

export interface DeleteFlow {
  remove: (url: string) => Promise<unknown>;
  /** Resolves true only when the admin accepts the forced delete. */
  confirmForce: (message: string) => Promise<boolean>;
  fail: (message: string, forced: boolean) => void;
  reload: () => Promise<void>;
}

/** The 409 names its blockers in parentheses, e.g. "(1 printing, 2 uncertain)".
 * Only the counts are reused; the rest of the detail is the curl hint that the
 * forced-delete button now replaces. */
export function blockerSummary(detail: string): string {
  return /\(([^()]*\b(?:printing|uncertain)\b[^()]*)\)/.exec(detail)?.[1]?.trim() ?? "";
}

/** Names what a forced delete throws away: an uncertain row is the only record
 * that a send was interrupted, so the physical labels must be checked first. */
export function forceDeleteMessage(label: string, detail: string): string {
  const blockers = blockerSummary(detail);
  return (
    `“${label}” still has labels held in a print job${blockers ? ` — ${blockers}` : ""}, inside a` +
    " tablet’s cart that cannot be opened from here. “Uncertain” means a send was interrupted and" +
    " nobody knows whether the label physically came out of the printer; that row is the only record" +
    " of it, so check the printer and the labels on the floor before discarding it. A label genuinely" +
    " printing at this moment is never cleared — the delete stops and asks you to wait instead."
  );
}

async function attempt(url: string, remove: DeleteFlow["remove"]) {
  try {
    await remove(url);
    return null;
  } catch (e: unknown) {
    return {
      status: e instanceof ApiError ? e.status : 0,
      message: e instanceof Error ? e.message : String(e),
    };
  }
}

/** One plain attempt, then — for a first 409 on a discipline only — one forced
 * retry. The two 409s are told apart structurally, not by their prose: the
 * forced attempt is a tail call with no retry of its own, so the live-print
 * refusal that force can never lift cannot re-offer force. */
export async function deleteWithForce(url: string, label: string, flow: DeleteFlow): Promise<void> {
  const blocked = await attempt(url, flow.remove);
  if (!blocked) return flow.reload();
  if (blocked.status !== 409 || !FORCEABLE_DELETE.test(url)) return flow.fail(blocked.message, false);
  if (!(await flow.confirmForce(forceDeleteMessage(label, blocked.message)))) return;
  const live = await attempt(`${url}?force=true`, flow.remove);
  if (live) return flow.fail(live.message, true);
  return flow.reload();
}
</script>

<script setup lang="ts">
/**
 * Projects: the tree every label hangs off. Project › data hall › discipline,
 * with what each discipline prints on and what it still lacks.
 *
 * The page reads the tree when it is opened, when it is returned to and after
 * every change. A read that fails keeps the last good tree under an error;
 * an action that fails reports where it was started (in its dialog, or as a
 * toast for a row control) and never anywhere else.
 */
import { computed, nextTick, onActivated, onDeactivated, onMounted, reactive, ref, watch } from "vue";
import { useToast } from "primevue/usetoast";
import Button from "primevue/button";
import { api } from "@/api/client";
import type { DataHall, Discipline, Project, Template } from "@/api/types";
import DisciplineDialog from "@/components/admin/projects/DisciplineDialog.vue";
import DisciplineRow from "@/components/admin/projects/DisciplineRow.vue";
import NameDialog from "@/components/admin/projects/NameDialog.vue";
import ProjectBlockedDialog from "@/components/admin/projects/ProjectBlockedDialog.vue";
import ProjectSettingsDialog from "@/components/admin/projects/ProjectSettingsDialog.vue";
import AdminPage from "@/components/admin/ui/AdminPage.vue";
import AdminPanel from "@/components/admin/ui/AdminPanel.vue";
import EmptyState from "@/components/admin/ui/EmptyState.vue";
import NoMatches from "@/components/admin/ui/NoMatches.vue";
import RowMenu from "@/components/admin/ui/RowMenu.vue";
import LoadError from "@/components/admin/ui/LoadError.vue";
import PageStamp from "@/components/admin/ui/PageStamp.vue";
import RefreshButton from "@/components/admin/ui/RefreshButton.vue";
import SearchField from "@/components/admin/ui/SearchField.vue";
import SegmentedControl from "@/components/admin/ui/SegmentedControl.vue";
import SkeletonRows from "@/components/admin/ui/SkeletonRows.vue";
import StatusChip from "@/components/admin/ui/StatusChip.vue";
import { confirmDanger } from "@/composables/adminConfirm";
import { useAdminRequests } from "@/composables/adminRequests";
import { flashAdminTarget, useAdminTarget } from "@/composables/adminTarget";
import { formatWhen } from "@/data/adminTime";
import {
  blockedDeleteAdvice, buildTree, deletionImpact, deletionQuestion, disciplineChips, filterTree, formatCount, isFiltering,
  isHallOpen, isProjectOpen, locateDiscipline, needsAttention, parseExpansion, plural, pruneExpansion, rollUpChips,
  serializeExpansion, stationsLimitedTo, trunkRoles,
  type HallNode, type NewDisciplineForm, type ProjectNode, type RowDraft, type StationProjects, type TreeChip,
  type TreeExpansion, type TreeKind,
} from "@/data/projectTree";
import { trunkGroups, trunkTargets } from "@/data/trunks";
import { useAdminOverview } from "@/stores/adminOverview";

const requests = useAdminRequests();
const toast = useToast();
const overview = useAdminOverview();

const text = (error: unknown) => (error instanceof Error ? error.message : String(error));
const sentence = (value: string) => (/[.!?…]$/.test(value.trim()) ? value.trim() : `${value.trim()}.`);

// ── the tree ────────────────────────────────────────────────────────────────

const projects = ref<Project[]>([]);
const halls = ref<DataHall[]>([]);
const disciplines = ref<Discipline[]>([]);
const templates = ref<Template[]>([]);
/** `null` until the stations have been read once: nothing is claimed about them before. */
const stations = ref<StationProjects[] | null>(null);

/** True once a read has succeeded: only then is an empty tree really empty. */
const loaded = ref(false);
/** Why the latest read failed; empty after one that worked. */
const loadError = ref("");
const loadedAt = ref<number | null>(null);

let reading: Promise<void> | null = null;
let readAgain = false;

/**
 * Reads the tree. One read at a time: a call that arrives while one is under
 * way makes it run once more when it ends, so a change saved in between is
 * never left out of what ends up on screen.
 */
function refresh(): Promise<void> {
  if (reading) {
    readAgain = true;
    return reading;
  }
  reading = (async () => {
    try {
      do {
        readAgain = false;
        await requests.run("refresh", () => refreshRequest());
      } while (readAgain);
    } finally {
      reading = null;
    }
  })();
  return reading;
}
async function refreshRequest() {
  try {
    // The admin token on the shared catalogues: a station signed in on the
    // same tablet must not narrow what the admin sees.
    const [p, h, d, t, s] = await Promise.all([
      api.get<Project[]>("/api/projects", { auth: "admin" }),
      api.get<DataHall[]>("/api/halls", { auth: "admin" }),
      api.get<Discipline[]>("/api/disciplines", { auth: "admin" }),
      api.get<Template[]>("/api/templates"),
      // Only the delete pre-check and the settings dialog use it; the tree does not wait on it.
      api.get<StationProjects[]>("/api/stations").catch(() => null),
    ]);
    projects.value = p;
    halls.value = h;
    disciplines.value = d;
    templates.value = t;
    if (s) stations.value = s;
    loaded.value = true;
    loadError.value = "";
    loadedAt.value = Date.now();
    expansion.value = pruneExpansion(expansion.value, p.map((x) => x.id), h.map((x) => x.id));
  } catch (e: unknown) {
    loadError.value = text(e) || "The server did not answer.";
  }
}

const loadedIso = computed(() => (loadedAt.value === null ? null : new Date(loadedAt.value).toISOString()));
const loadMessage = computed(() =>
  loaded.value
    ? `The tree could not be refreshed, so this is what was read at ${formatWhen(loadedIso.value)}. ${sentence(loadError.value)}`
    : `Projects could not be loaded. ${sentence(loadError.value)}`,
);

const savingRfid = ref(new Set<number>());
const rfidErrors = ref<Record<number, string>>({});

/** A change is being saved (a plain re-read does not count): no second one may start. */
const mutating = computed(
  () => savingRfid.value.size > 0 || [...requests.pending.value].some((key) => key !== "refresh"),
);

const tree = computed(() => buildTree(projects.value, halls.value, disciplines.value));
const roles = computed(() => trunkRoles(disciplines.value));
const NO_LEGS: Discipline[] = [];
/** Per discipline: its chips, the legs it holds trunks for, and what it may link. */
const rowFacts = computed(() => new Map(disciplines.value.map((d) => {
  const role = roles.value.get(d.id);
  return [d.id, {
    chips: disciplineChips(d, role?.role ?? null),
    legs: role?.role === "trunks" ? role.legs : NO_LEGS,
    // The discipline holding this one's trunk labels; a leg and its trunk share
    // the workbook's Trunk# column.
    trunkOptions: trunkTargets(d, disciplines.value, halls.value),
  }] as const;
})));

const summary = computed(() => [
  plural(projects.value.length, "project"),
  plural(halls.value.length, "hall"),
  plural(disciplines.value.length, "discipline"),
  plural(disciplines.value.reduce((sum, d) => sum + (d.label_count ?? 0), 0), "label"),
].join(" · "));

function projectMeta(node: ProjectNode<Discipline>) {
  return [plural(node.hallTotal, "hall"), plural(node.total, "discipline"), plural(node.labels, "label")].join(" · ");
}
function hallMeta(node: HallNode<Discipline>) {
  const shownCount = node.disciplines.length;
  const count = shownCount === node.total ? plural(node.total, "discipline") : `${formatCount(shownCount)} of ${plural(node.total, "discipline")}`;
  return `${count} · ${plural(node.labels, "label")}`;
}
/** With a single hall its own chips say it all; the project repeats them only when it is closed. */
function projectChips(node: ProjectNode<Discipline>): TreeChip[] {
  return node.hallTotal > 1 || !projectOpen(node.project.id) ? rollUpChips(node.totals) : [];
}
/** The overview knows whether the RFID lookup service is configured; this page does not ask again. */
function rfidUnconfigured(projectId: number) {
  return (overview.data?.attention ?? []).some(
    (finding) => finding.kind === "rfid_not_configured" && finding.items.some((item) => item.id === projectId),
  );
}

// ── search and filter ───────────────────────────────────────────────────────

const query = ref("");
const view = ref<"all" | "attention">("all");
const filter = computed(() => ({ query: query.value, attentionOnly: view.value === "attention" }));
const filtering = computed(() => isFiltering(filter.value));
const shown = computed(() => filterTree(tree.value, filter.value));
const viewOptions = computed(() => [
  { value: "all" as const, label: "All", count: disciplines.value.length },
  { value: "attention" as const, label: "Needs attention", count: disciplines.value.filter(needsAttention).length },
]);
/** The admin's one "nothing matches" state (NoMatches.vue): the search covers all four kinds of name. */
const noMatch = computed(() => ({
  things: { one: "project, hall, discipline or template", many: "projects" },
  query: query.value,
  filter: view.value === "attention" ? "Needs attention" : "",
  filterOnly: { title: "Nothing needs attention", text: "Every discipline has a template, a printer and labels." },
}));
function clearFilters() {
  query.value = "";
  view.value = "all";
}

// ── which branches are open ─────────────────────────────────────────────────

const EXPANSION_KEY = "tds-admin-projects-tree";
function storedExpansion(): TreeExpansion {
  try {
    return parseExpansion(localStorage.getItem(EXPANSION_KEY));
  } catch {
    return parseExpansion(null); // storage is off in this browser: the choices last for the visit
  }
}
// Kept across data refreshes, navigation within Admin and page reloads.
const expansion = ref<TreeExpansion>(storedExpansion());
watch(expansion, (state) => {
  try {
    localStorage.setItem(EXPANSION_KEY, serializeExpansion(state));
  } catch {
    // Not remembered, then.
  }
}, { deep: true });

/** While a search or filter is on, every branch it left is open unless it is
 * closed here. The remembered choices are not touched, and this starts empty
 * again whenever the filter changes. */
const foldedInFilter = ref(new Set<string>());
watch(filter, () => foldedInFilter.value.clear());

function projectOpen(id: number) {
  return filtering.value ? !foldedInFilter.value.has(`p${id}`) : isProjectOpen(expansion.value, id);
}
function hallOpen(id: number) {
  return filtering.value ? !foldedInFilter.value.has(`h${id}`) : isHallOpen(expansion.value, id, disciplines.value.length);
}
function setProjectOpen(id: number, open: boolean) {
  if (!filtering.value) expansion.value.projects[id] = open;
  else if (open) foldedInFilter.value.delete(`p${id}`);
  else foldedInFilter.value.add(`p${id}`);
}
function setHallOpen(id: number, open: boolean) {
  if (!filtering.value) expansion.value.halls[id] = open;
  else if (open) foldedInFilter.value.delete(`h${id}`);
  else foldedInFilter.value.add(`h${id}`);
}
function toggleProject(id: number) {
  setProjectOpen(id, !projectOpen(id));
}
function toggleHall(id: number) {
  setHallOpen(id, !hallOpen(id));
}
function setAll(open: boolean) {
  for (const p of projects.value) setProjectOpen(p.id, open);
  for (const h of halls.value) setHallOpen(h.id, open);
}
function collapseAll() {
  setAll(false);
}
function expandAll() {
  setAll(true);
}

// ── arriving on one row ─────────────────────────────────────────────────────

interface Focus {
  kind: TreeKind;
  id: number;
}

/** False while the page sits deactivated in <KeepAlive>. */
let onScreen = false;

/** Opens the branches above a row, brings it into view and flashes it. False when it is not in the tree. */
async function show(focus: Focus): Promise<boolean> {
  const hall = focus.kind === "hall" ? halls.value.find((h) => h.id === focus.id) : undefined;
  const place =
    focus.kind === "discipline" ? locateDiscipline(focus.id, halls.value, disciplines.value)
    : hall ? { projectId: hall.project_id, hallId: hall.id }
    : focus.kind === "project" && projects.value.some((p) => p.id === focus.id) ? { projectId: focus.id, hallId: null }
    : null;
  if (!place) return false;
  setProjectOpen(place.projectId, true);
  if (place.hallId !== null && focus.kind === "discipline") setHallOpen(place.hallId, true);
  await nextTick();
  // Off screen the rows are not in the document: that is not the filter hiding it.
  if (!onScreen) return true;
  const rowId = `${focus.kind}-row-${focus.id}`;
  let row = document.getElementById(rowId);
  if (!row && filtering.value) {
    // The search or the filter is hiding it.
    clearFilters();
    setProjectOpen(place.projectId, true);
    if (place.hallId !== null && focus.kind === "discipline") setHallOpen(place.hallId, true);
    await nextTick();
    row = document.getElementById(rowId);
  }
  flashAdminTarget(row);
  return true;
}

/** The row a link asked for; applied once the tree it points into is on screen.
 *  Dropped when the page is left: the admin has gone elsewhere. */
let wanted: Focus | null = null;
/** The link is still wanted: not replaced by a newer one, and the page was not left. */
const stillWanted = (focus: Focus) => wanted === focus && onScreen;
async function reveal(focus: Focus) {
  wanted = focus;
  if (reading) await reading;
  else if (!loaded.value) await refresh();
  if (!stillWanted(focus) || !loaded.value) return; // replaced, left, or nothing to show it in yet
  if (!(await show(focus))) {
    await refresh(); // it may have been created a moment ago, from another page
    if (!stillWanted(focus)) return;
    if (!(await show(focus))) notFound(focus.kind);
  }
  if (wanted === focus) wanted = null;
}
function notFound(kind: TreeKind) {
  toast.add({
    severity: "warn",
    summary: kind === "project" ? "Project not found" : "Discipline not found",
    detail: "It is not in the tree. It may have been deleted since the link was made.",
    life: 8000,
  });
}

/** Refresh and Try again: read the tree, then finish a link that was waiting for it. */
async function reload() {
  await refresh();
  if (wanted) void reveal(wanted);
}

// ── dialogs ─────────────────────────────────────────────────────────────────

const projectDialog = ref(false);
const hallDialog = ref(false);
const discDialog = ref(false);
const renameDialog = ref(false);
const settingsDialog = ref(false);
const blockedDialog = ref(false);
const dialogOpen = computed(() =>
  projectDialog.value || hallDialog.value || discDialog.value || renameDialog.value || settingsDialog.value || blockedDialog.value);
function closeDialogs() {
  projectDialog.value = hallDialog.value = discDialog.value = renameDialog.value = settingsDialog.value = blockedDialog.value = false;
}
/** What the open dialog's own request answered. Cleared whenever a dialog opens; shown nowhere else. */
const dialogError = ref("");

const newProject = ref("");
const newHall = ref({ projectId: 0, name: "" });
// Leg labels (optionally linked to the discipline holding their trunks) or the
// trunk labels of an existing leg discipline.
const newDisc = ref<NewDisciplineForm>({ hallId: 0, name: "", template_id: null, color: "FFFFFF", role: "legs", linkId: null });
/** The discipline "Add and start another" has just made. */
const discAdded = ref("");
const renaming = ref({ id: 0, from: "", name: "", nameMatched: false });

/** A 409 on a create or rename is the name: say which name, not "referenced record". */
function nameError(e: unknown, taken: string) {
  return e instanceof ApiError && e.status === 409 ? taken : sentence(text(e));
}

// The page loads when it is opened and again each time it is returned to
// (it is kept alive), unless a form is open or a change is being saved.
// These hooks are registered before `useAdminTarget`, so on arrival the read
// has started by the time a link is delivered, and the link waits for it.
let entered = false;
onMounted(() => {
  onScreen = true;
  void refresh();
});
onActivated(() => {
  onScreen = true;
  if (!entered) {
    entered = true; // the first activation is the mount, which has just asked
    return;
  }
  if (!dialogOpen.value && !mutating.value) void refresh();
});
onDeactivated(() => {
  onScreen = false;
  // A link still waiting for the tree is dropped: it must not report or open
  // anything on the page the admin has gone to, nor touch the search here.
  wanted = null;
  // A dialog is teleported to <body>: it would stay on screen over the next section.
  closeDialogs();
});

useAdminTarget("projects", (target) => {
  if (target.params?.filter === "attention") view.value = "attention";
  if (target.action === "create") {
    openProject();
    return;
  }
  const project = Number(target.params?.project);
  if (typeof target.id === "number") void reveal({ kind: "discipline", id: target.id });
  else if (Number.isInteger(project) && project > 0) void reveal({ kind: "project", id: project });
  else if (target.id !== undefined) notFound("discipline"); // not a number, so not a discipline
  else if (target.params?.project !== undefined) notFound("project");
});

function openProject() {
  if (mutating.value) return;
  closeDialogs();
  newProject.value = "";
  dialogError.value = "";
  projectDialog.value = true;
}
const projectTaken = computed(() => {
  const name = newProject.value.trim();
  return !!name && projects.value.some((p) => p.name === name);
});
const projectReady = computed(() => !!newProject.value.trim() && !projectTaken.value);

async function createProject() {
  await requests.run("createProject", () => createProjectRequest());
}
async function createProjectRequest() {
  const name = newProject.value.trim();
  let created: Project;
  try {
    created = await api.post<Project>("/api/projects", { name: newProject.value });
  } catch (e: unknown) {
    dialogError.value = nameError(e, `A project named “${name}” already exists.`);
    return;
  }
  newProject.value = "";
  projectDialog.value = false;
  toast.add({ severity: "success", summary: `Project ${name} added`, detail: "Add its data halls next.", life: 3500 });
  await refresh();
  void overview.refresh();
  void show({ kind: "project", id: created.id });
}

function openHall(projectId: number) {
  newHall.value = { projectId, name: "" };
  dialogError.value = "";
  hallDialog.value = true;
}
const newHallProject = computed(() => projects.value.find((p) => p.id === newHall.value.projectId)?.name ?? "");
const hallTaken = computed(() => {
  const name = newHall.value.name.trim();
  return !!name && halls.value.some((h) => h.project_id === newHall.value.projectId && h.name === name);
});
const hallReady = computed(() => !!newHall.value.name.trim() && !hallTaken.value);

async function createHall() {
  await requests.run("createHall", () => createHallRequest());
}
async function createHallRequest() {
  const name = newHall.value.name.trim();
  let created: DataHall;
  try {
    created = await api.post<DataHall>("/api/halls", {
      project_id: newHall.value.projectId,
      name: newHall.value.name,
    });
  } catch (e: unknown) {
    dialogError.value = nameError(e, `${newHallProject.value} already has a hall named “${name}”.`);
    return;
  }
  hallDialog.value = false;
  setProjectOpen(newHall.value.projectId, true);
  toast.add({ severity: "success", summary: `Hall ${name} added`, detail: "Add its disciplines next.", life: 3500 });
  await refresh();
  void overview.refresh();
  void show({ kind: "hall", id: created.id });
}

function openDisc(hallId: number) {
  newDisc.value = { hallId, name: "", template_id: null, color: "FFFFFF", role: "legs", linkId: null };
  discAdded.value = "";
  dialogError.value = "";
  discDialog.value = true;
}
const newDiscPlace = computed(() => {
  const hall = halls.value.find((h) => h.id === newDisc.value.hallId);
  const project = hall && projects.value.find((p) => p.id === hall.project_id);
  return hall && project ? `${project.name} › ${hall.name}` : "";
});
const discTaken = computed(() => {
  const name = newDisc.value.name.trim();
  return !!name && disciplines.value.some((d) => d.data_hall_id === newDisc.value.hallId && d.name === name);
});

// What the new discipline can link to, by the same rules as the row picker: the same
// project, one level deep, and creating never moves an existing link.
const newDiscLinkOptions = computed(() => {
  const project = halls.value.find((h) => h.id === newDisc.value.hallId)?.project_id;
  const holders = new Set(disciplines.value.map((d) => d.trunk_discipline_id).filter((id) => id != null));
  const inProject = disciplines.value.filter((d) =>
    halls.value.find((h) => h.id === d.data_hall_id)?.project_id === project && d.trunk_discipline_id == null);
  return newDisc.value.role === "trunks" ? inProject.filter((d) => !holders.has(d.id)) : inProject;
});
const newDiscReady = computed(() =>
  !!newDisc.value.name.trim() && !discTaken.value && (newDisc.value.role === "legs" || newDisc.value.linkId != null));
function setNewDiscRole(role: "legs" | "trunks") {
  newDisc.value.role = role;
  newDisc.value.linkId = null;
}

async function createDisc(another = false) {
  await requests.run("createDisc", () => createDiscRequest(another));
}
async function createDiscRequest(another: boolean) {
  const { role, linkId, hallId } = newDisc.value;
  const name = newDisc.value.name.trim();
  let created: Discipline;
  try {
    created = await api.post<Discipline>("/api/disciplines", {
      data_hall_id: newDisc.value.hallId,
      name: newDisc.value.name,
      template_id: newDisc.value.template_id,
      color: newDisc.value.color,
      ...(linkId == null ? {} : role === "trunks" ? { trunks_for_id: linkId } : { trunk_discipline_id: linkId }),
    });
  } catch (e: unknown) {
    dialogError.value = nameError(e, `This hall already has a discipline named “${name}”.`);
    return;
  }
  dialogError.value = "";
  setHallOpen(hallId, true);
  if (another) {
    // The same hall, template and colour: a hall's disciplines usually share them.
    newDisc.value = { ...newDisc.value, name: "", role: "legs", linkId: null };
    discAdded.value = name;
    void nextTick(() => document.getElementById("projectstree-field-1")?.focus());
  } else {
    discDialog.value = false;
    toast.add({
      severity: "success",
      summary: `Discipline ${name} added`,
      detail: created.template_id == null ? "Give it a template, then import its labels." : "Import its labels next.",
      life: 3500,
    });
  }
  await refresh();
  void overview.refresh();
  if (!another) void show({ kind: "discipline", id: created.id });
}

// FloorHub finds a discipline by its exact name (and hall); a trunk discipline is reached
// through its legs' link instead, so only its rename is safe on this side alone.
function openRename(d: Discipline) {
  renaming.value = { id: d.id, from: d.name, name: d.name, nameMatched: !trunksFor(d) };
  dialogError.value = ""; // an earlier action's error is not about this rename
  renameDialog.value = true;
}
const renameTaken = computed(() => {
  const name = renaming.value.name.trim();
  const hallId = disciplines.value.find((d) => d.id === renaming.value.id)?.data_hall_id;
  return !!name && disciplines.value.some((d) => d.id !== renaming.value.id && d.data_hall_id === hallId && d.name === name);
});
const renameReady = computed(() => {
  const name = renaming.value.name.trim();
  return !!name && name !== renaming.value.from && !renameTaken.value;
});
async function renameDisc() {
  await requests.run("renameDisc", async () => {
    const name = renaming.value.name.trim();
    try {
      await api.put(`/api/disciplines/${renaming.value.id}`, { name });
      renameDialog.value = false;
      await refresh();
      toast.add({ severity: "success", summary: `Renamed to ${name}`, life: 2500 });
    } catch (e: unknown) {
      dialogError.value = nameError(e, `This hall already has a discipline named “${name}”.`);
    }
  });
}
// A trunk discipline says whose trunks it holds, since it shows no picker.
function trunksFor(d: Discipline) {
  return disciplines.value.filter((o) => o.trunk_discipline_id === d.id).map((o) => o.name).join(", ");
}

// ── project settings ────────────────────────────────────────────────────────

const settings = ref({ id: 0, name: "", requireRfid: false });
const settingsProject = computed(() => projects.value.find((p) => p.id === settings.value.id));
const settingsStations = computed(() => (stations.value ? stationsLimitedTo(settings.value.id, stations.value) : null));
const settingsDirty = computed(
  () => !!settingsProject.value && settings.value.requireRfid !== Boolean(settingsProject.value.require_rfid),
);
function openSettings(project: Project) {
  settings.value = { id: project.id, name: project.name, requireRfid: Boolean(project.require_rfid) };
  delete rfidErrors.value[project.id];
  settingsDialog.value = true;
}
async function saveSettings() {
  const project = settingsProject.value;
  if (!project || savingRfid.value.has(project.id)) return;
  const next = settings.value.requireRfid;
  savingRfid.value.add(project.id);
  delete rfidErrors.value[project.id];
  try {
    await api.patch(`/api/projects/${project.id}`, { require_rfid: next });
    project.require_rfid = next;
    settingsDialog.value = false;
    toast.add({ severity: "success", summary: next ? "RFID required for this project" : "RFID requirement disabled", life: 2500 });
    void overview.refresh(); // whether the lookup service is configured is the overview's to say
  } catch (e) {
    rfidErrors.value[project.id] = e instanceof Error ? e.message : String(e);
  } finally {
    savingRfid.value.delete(project.id);
  }
}

// ── row controls: each saves at once ────────────────────────────────────────

const drafts = reactive<Record<number, RowDraft>>({});
/** Disciplines whose Bundle was switched on in this visit. */
const bundleHints = ref(new Set<number>());
const live = (id: number) => disciplines.value.find((d) => d.id === id);

/**
 * Shows `value` in a row control while `save` runs. When the draft is taken
 * away the control shows the server's value again: the new one after a save,
 * the old one after a failure or a declined question. (A PrimeVue control
 * keeps what was picked until its bound value changes, so without this a
 * refused change would stay on screen.)
 */
async function holding<K extends keyof RowDraft>(id: number, field: K, value: RowDraft[K], save: () => Promise<unknown>) {
  drafts[id] = { ...drafts[id], [field]: value };
  await nextTick();
  try {
    await save();
  } finally {
    const rest = { ...drafts[id] };
    delete rest[field];
    if (Object.keys(rest).length) drafts[id] = rest;
    else delete drafts[id];
  }
}

async function bindTemplate(d: Discipline, templateId: number | null) {
  await holding(d.id, "template", templateId, async () => {
    // Clearing the picker is one tap; with labels behind it, that tap stops operators.
    if (templateId === null && d.template_id != null && d.label_count > 0) {
      const sure = await confirmDanger({
        header: "Remove the template?",
        message: `${d.name} has ${plural(d.label_count, "label")}.\nWithout a template, operators on Print and Kiosk cannot print them until another one is chosen.`,
        acceptLabel: "Remove template",
      });
      if (!sure) return;
    }
    await requests.run("bindTemplate", () => bindTemplateRequest(d, templateId));
  });
}
async function bindTemplateRequest(d: Discipline, templateId: number | null) {
  try {
    await api.put(`/api/disciplines/${d.id}`, { template_id: templateId });
    await refresh();
    const name = templates.value.find((t) => t.id === templateId)?.name;
    toast.add(templateId === null
      ? { severity: "success", summary: "Template removed", detail: `${d.name} cannot be printed until it has one.`, life: 3500 }
      : { severity: "success", summary: "Template bound", detail: name ? `${d.name} now prints ${name}.` : "", life: 2500 });
    void overview.refresh();
  } catch (e: unknown) {
    toast.add({
      severity: "error",
      summary: "Bind failed",
      detail: `${d.name} keeps its template. ${sentence(text(e))}`,
    });
  }
}

async function linkTrunks(d: Discipline, trunkId: number | null) {
  await holding(d.id, "trunk", trunkId, () => requests.run("linkTrunks", async () => {
    try {
      await api.put(`/api/disciplines/${d.id}`, { trunk_discipline_id: trunkId ?? null });
      await refresh();  // both ends of the link change what the other may pick
      toast.add({ severity: "success", summary: trunkId ? "Trunk labels linked" : "Trunk labels unlinked", life: 2500 });
      void overview.refresh();
    } catch (e: unknown) {
      toast.add({ severity: "error", summary: "Link failed", detail: `${d.name} keeps its trunk link. ${sentence(text(e))}` });
    }
  }));
}

async function toggleBundle(d: Discipline, next: boolean) {
  await holding(d.id, "bundle", next, () => requests.run("toggleBundle", () => toggleBundleRequest(d, next)));
}
async function toggleBundleRequest(d: Discipline, next: boolean) {
  try {
    await api.put(`/api/disciplines/${d.id}`, { bundle_mode: next });
    const row = live(d.id); // a refresh may have replaced the row object meanwhile
    if (row) row.bundle_mode = next; // no full refresh: nothing else depends on it
    if (next) bundleHints.value.add(d.id);
    else bundleHints.value.delete(d.id);
    toast.add({
      severity: "success",
      summary: next ? "Bundle mode on" : "Bundle mode off",
      detail: next
        ? "Re-import this discipline's files so labels get tagged by bundle."
        : "",
      life: 3500,
    });
  } catch (e: unknown) {
    toast.add({
      severity: "error",
      summary: "Save failed",
      detail: `Bundle stays ${d.bundle_mode ? "on" : "off"} for ${d.name}. ${sentence(text(e))}`,
    });
  }
}

/** Called once per pick, when the colour panel closes — not for every step of a drag. */
async function updateColor(d: Discipline, color: string) {
  await holding(d.id, "color", color, () => requests.run("updateColor", () => updateColorRequest(d, color)));
}
async function updateColorRequest(d: Discipline, color: string) {
  // PrimeVue's ColorPicker (format=hex) returns the colour without the
  // leading '#', which matches what the DB stores.
  if (!color || color.toUpperCase() === d.color.toUpperCase()) return;
  try {
    await api.put(`/api/disciplines/${d.id}`, { color: color.toUpperCase() });
    const row = live(d.id);
    if (row) row.color = color.toUpperCase(); // no full refresh: nothing else depends on it
  } catch (e: unknown) {
    toast.add({
      severity: "error",
      summary: "Color save failed",
      detail: sentence(text(e)),
    });
  }
}

// ── deleting ────────────────────────────────────────────────────────────────

/** A project some station is limited to: the server would refuse, so the page says why first. */
const blocked = ref<{ name: string; stations: StationProjects[] }>({ name: "", stations: [] });

const DELETE_PATH: Record<TreeKind, string> = { project: "projects", hall: "halls", discipline: "disciplines" };
const KIND_WORD: Record<TreeKind, string> = { project: "Project", hall: "Hall", discipline: "Discipline" };

async function del(kind: TreeKind, id: number, label: string) {
  if (mutating.value) return;
  if (kind === "project") {
    const limited = stationsLimitedTo(id, stations.value ?? []);
    if (limited.length) {
      blocked.value = { name: label, stations: limited };
      blockedDialog.value = true;
      return;
    }
  }
  const url = `/api/${DELETE_PATH[kind]}/${id}`;
  if (!(await confirmDanger(deletionQuestion(kind, label, deletionImpact(kind, id, halls.value, disciplines.value))))) return;
  await requests.run("delete", () => deleteWithForce(url, label, {
    remove: (target) => api.delete(target),
    // Resolves false for Cancel, Escape and the close button alike, so the pending delete never hangs.
    confirmForce: (message) => confirmDanger({
      header: "Labels are still in a print job",
      message,
      acceptLabel: "Discard records and delete",
      rejectLabel: "Keep them — cancel",
    }),
    fail: (message, forced) => {
      toast.add({
        severity: "error",
        summary: forced ? "Print still running" : `${KIND_WORD[kind]} not deleted`,
        detail: blockedDeleteAdvice(kind, message),
      });
      void refresh(); // what blocked it (a station, a new label) may be news to this page
    },
    reload: async () => {
      toast.add({ severity: "success", summary: `${KIND_WORD[kind]} ${label} deleted`, life: 3500 });
      if (kind === "discipline") bundleHints.value.delete(id);
      await refresh();
      void overview.refresh();
    },
  }));
}
</script>

<template>
  <AdminPage
    title="Projects"
    description="Projects, their data halls and the disciplines operators pick."
    :count="loaded ? projects.length : undefined"
  >
    <template #actions>
      <PageStamp :at="loadedAt" />
      <RefreshButton :loading="requests.busy('refresh')" :disabled="mutating" @click="reload" />
      <Button label="Add project" icon="pi pi-plus" :disabled="mutating" @click="openProject" />
    </template>

    <template v-if="loaded && projects.length" #toolbar>
      <SearchField v-model="query" placeholder="Find a project, hall, discipline or template" label="Filter the project tree" />
      <SegmentedControl v-model="view" :options="viewOptions" label="Show disciplines" />
      <p class="tree-summary">{{ summary }}</p>
      <div class="tree-fold">
        <Button label="Expand all" icon="pi pi-angle-double-down" text severity="secondary" class="min-h-11" @click="expandAll" />
        <Button label="Collapse all" icon="pi pi-angle-double-up" text severity="secondary" class="min-h-11" @click="collapseAll" />
      </div>
    </template>

    <LoadError v-if="loadError" :message="loadMessage" @retry="reload" />

    <AdminPanel v-if="!loaded && !loadError" flush>
      <SkeletonRows :rows="6" />
    </AdminPanel>

    <AdminPanel v-else-if="loaded && !projects.length">
      <EmptyState
        icon="pi pi-sitemap"
        title="No projects yet"
        text="Add the first project, then its data halls and the disciplines operators will pick."
      >
        <template #actions>
          <Button label="Add project" icon="pi pi-plus" :disabled="mutating" @click="openProject" />
        </template>
      </EmptyState>
    </AdminPanel>

    <AdminPanel v-else-if="loaded && !shown.length">
      <NoMatches v-bind="noMatch" @clear="clearFilters" />
    </AdminPanel>

    <template v-else-if="loaded">
      <AdminPanel
        v-for="node in shown"
        :id="`project-row-${node.project.id}`"
        :key="node.project.id"
        class="project"
        flush
        :aria-labelledby="`project-title-${node.project.id}`"
      >
        <header class="project__head">
          <h2 :id="`project-title-${node.project.id}`" class="project__title">
            <button
              type="button"
              class="tree-toggle"
              :aria-expanded="projectOpen(node.project.id)"
              :aria-controls="projectOpen(node.project.id) ? `project-content-${node.project.id}` : undefined"
              @click="toggleProject(node.project.id)"
            >
              <i :class="projectOpen(node.project.id) ? 'pi pi-chevron-down' : 'pi pi-chevron-right'" aria-hidden="true" />
              <span>{{ node.project.name }}</span>
            </button>
          </h2>
          <p class="tree-meta">{{ projectMeta(node) }}</p>
          <p v-if="node.project.require_rfid || projectChips(node).length" class="tree-chips">
            <StatusChip
              v-if="node.project.require_rfid && rfidUnconfigured(node.project.id)"
              tone="warn"
              icon="pi pi-id-card"
              title="This project requires an RFID badge, but the RFID lookup service is not configured on the server, so its labels cannot be printed."
            >
              RFID not configured
            </StatusChip>
            <StatusChip
              v-else-if="node.project.require_rfid"
              tone="info"
              icon="pi pi-id-card"
              title="Operators scan their RFID badge before printing labels of this project."
            >
              RFID required
            </StatusChip>
            <StatusChip v-for="chip in projectChips(node)" :key="chip.key" :tone="chip.tone" :title="chip.title">{{ chip.label }}</StatusChip>
          </p>
          <div class="tree-actions">
            <Button
              label="Add hall"
              icon="pi pi-plus"
              text
              :disabled="mutating"
              :aria-label="`Add hall to ${node.project.name}`"
              @click="openHall(node.project.id)"
            />
            <Button
              icon="pi pi-cog"
              text
              severity="secondary"
              :disabled="mutating"
              :aria-label="`Settings for project ${node.project.name}`"
              title="Project settings"
              @click="openSettings(node.project)"
            />
            <RowMenu
              :label="`project ${node.project.name}`"
              :disabled="mutating"
              :items="[{ label: 'Delete project', icon: 'pi pi-trash', danger: true, command: () => del('project', node.project.id, node.project.name) }]"
            />
          </div>
        </header>

        <div v-if="projectOpen(node.project.id)" :id="`project-content-${node.project.id}`" class="project__body">
          <div v-if="!node.halls.length" class="tree-empty">
            <p>No data halls yet. A hall holds the disciplines of one room.</p>
            <Button label="Add hall" icon="pi pi-plus" severity="secondary" :disabled="mutating" @click="openHall(node.project.id)" />
          </div>

          <div v-for="hallNode in node.halls" :id="`hall-row-${hallNode.hall.id}`" :key="hallNode.hall.id" class="hall">
            <header class="hall__head">
              <h3 class="hall__title">
                <button
                  type="button"
                  class="tree-toggle"
                  :aria-expanded="hallOpen(hallNode.hall.id)"
                  :aria-controls="hallOpen(hallNode.hall.id) ? `hall-content-${hallNode.hall.id}` : undefined"
                  @click="toggleHall(hallNode.hall.id)"
                >
                  <i :class="hallOpen(hallNode.hall.id) ? 'pi pi-chevron-down' : 'pi pi-chevron-right'" aria-hidden="true" />
                  <span>{{ hallNode.hall.name }}</span>
                </button>
              </h3>
              <p class="tree-meta">{{ hallMeta(hallNode) }}</p>
              <p v-if="rollUpChips(hallNode.totals).length" class="tree-chips">
                <StatusChip v-for="chip in rollUpChips(hallNode.totals)" :key="chip.key" :tone="chip.tone" :title="chip.title">{{ chip.label }}</StatusChip>
              </p>
              <div class="tree-actions">
                <Button
                  label="Add discipline"
                  icon="pi pi-plus"
                  text
                  :disabled="mutating"
                  :aria-label="`Add discipline to ${hallNode.hall.name}`"
                  @click="openDisc(hallNode.hall.id)"
                />
                <RowMenu
                  :label="`hall ${hallNode.hall.name}`"
                  :disabled="mutating"
                  :items="[{ label: 'Delete hall', icon: 'pi pi-trash', danger: true, command: () => del('hall', hallNode.hall.id, hallNode.hall.name) }]"
                />
              </div>
            </header>

            <div v-if="hallOpen(hallNode.hall.id)" :id="`hall-content-${hallNode.hall.id}`" class="hall__body">
              <div v-if="!hallNode.disciplines.length" class="tree-empty">
                <p>No disciplines yet. A discipline is what operators pick on Print and Kiosk.</p>
                <Button label="Add discipline" icon="pi pi-plus" severity="secondary" :disabled="mutating" @click="openDisc(hallNode.hall.id)" />
              </div>
              <template v-else>
                <!-- Seen, not read: every control in a row names itself and its discipline. -->
                <div class="hall__columns" aria-hidden="true">
                  <span>Discipline</span>
                  <span class="hall__column--end">Labels</span>
                  <span>Template</span>
                  <span>Trunk labels</span>
                  <span class="hall__column--center">Bundle</span>
                  <span />
                </div>
                <!-- A trunk discipline is framed with the legs that link it, trunks last. -->
                <div
                  v-for="g in trunkGroups(hallNode.disciplines)"
                  :key="g.trunk ? `group-${g.trunk.id}` : g.rows[0]?.id"
                  :class="{ 'trunk-group': g.trunk }"
                  :role="g.trunk ? 'group' : undefined"
                  :aria-label="g.trunk ? `${g.rows.map((r) => r.name).join(', ')} and ${g.trunk.name}` : undefined"
                >
                  <DisciplineRow
                    v-for="d in g.trunk ? [...g.rows, g.trunk] : g.rows"
                    :key="d.id"
                    :discipline="d"
                    :project-id="node.project.id"
                    :chips="rowFacts.get(d.id)?.chips ?? []"
                    :legs="rowFacts.get(d.id)?.legs ?? NO_LEGS"
                    :elbow="d === g.trunk"
                    :templates="templates"
                    :trunk-options="rowFacts.get(d.id)?.trunkOptions ?? []"
                    :draft="drafts[d.id]"
                    :locked="mutating"
                    :bundle-hint="bundleHints.has(d.id)"
                    @rename="openRename(d)"
                    @remove="del('discipline', d.id, d.name)"
                    @bind="(v) => bindTemplate(d, v)"
                    @link="(v) => linkTrunks(d, v)"
                    @bundle="(v) => toggleBundle(d, v)"
                    @color="(v) => updateColor(d, v)"
                  />
                </div>
              </template>
            </div>
          </div>
        </div>
      </AdminPanel>
    </template>

    <!-- Dialogs. Each reports its own request's answer (`dialogError`, or the
         RFID error of its project) and nothing else's. -->
    <NameDialog
      v-model:visible="projectDialog"
      v-model:name="newProject"
      header="New project"
      label="Project name"
      placeholder="e.g. XAI"
      hint="Its data halls and disciplines are added next."
      :taken="projectTaken ? `A project named “${newProject.trim()}” already exists.` : ''"
      missing="Enter a project name."
      :error="dialogError"
      submit-label="Add project"
      :ready="projectReady"
      :busy="requests.busy('createProject')"
      :locked="mutating"
      @submit="createProject"
    />

    <NameDialog
      v-model:visible="hallDialog"
      v-model:name="newHall.name"
      :header="newHallProject ? `New hall in ${newHallProject}` : 'New data hall'"
      label="Hall name"
      placeholder="e.g. DH3"
      hint="If FloorHub prints here, it finds the hall by this exact name."
      :taken="hallTaken ? `${newHallProject} already has a hall named “${newHall.name.trim()}”.` : ''"
      missing="Enter a hall name."
      :error="dialogError"
      submit-label="Add hall"
      :ready="hallReady"
      :busy="requests.busy('createHall')"
      :locked="mutating"
      @submit="createHall"
    />

    <DisciplineDialog
      v-model:visible="discDialog"
      v-model:form="newDisc"
      :place="newDiscPlace"
      :templates="templates"
      :link-options="newDiscLinkOptions"
      :taken="discTaken"
      :ready="newDiscReady"
      :added="discAdded"
      :error="dialogError"
      :busy="requests.busy('createDisc')"
      :locked="mutating"
      @role="setNewDiscRole"
      @create="createDisc"
    />

    <NameDialog
      v-model:visible="renameDialog"
      v-model:name="renaming.name"
      header="Rename discipline"
      label="Name"
      input-id="projectstree-rename"
      width="32rem"
      :taken="renameTaken ? `This hall already has a discipline named “${renaming.name.trim()}”.` : ''"
      missing="Enter a name for the discipline."
      :error="dialogError"
      submit-label="Rename discipline"
      :ready="renameReady"
      :busy="requests.busy('renameDisc')"
      :locked="mutating"
      @submit="renameDisc"
    >
      <p v-if="renaming.nameMatched" class="tree-note" role="note">
        FloorHub prints this discipline by its name. Rename it in FloorHub to the same name too,
        or its cable labels stop printing.
      </p>
      <p v-else class="admin-hint tree-line">
        Trunk labels are found through their leg discipline, so FloorHub keeps printing them.
      </p>
    </NameDialog>

    <ProjectSettingsDialog
      v-model:visible="settingsDialog"
      v-model:require-rfid="settings.requireRfid"
      :project-id="settings.id"
      :name="settings.name"
      :unconfigured="Boolean(settingsProject?.require_rfid) && rfidUnconfigured(settings.id)"
      :stations="settingsStations"
      :dirty="settingsDirty"
      :saving="savingRfid.has(settings.id)"
      :error="rfidErrors[settings.id]"
      :locked="mutating"
      @save="saveSettings"
    />

    <ProjectBlockedDialog v-model:visible="blockedDialog" :name="blocked.name" :stations="blocked.stations" />
  </AdminPage>
</template>

<style scoped>
/* ── page header and toolbar (on the backdrop, so the page's muted ink) ──── */
.tree-summary {
  margin: 0 0 0 4px;
  font-size: 13.5px;
  font-variant-numeric: tabular-nums;
  color: var(--admin-page-muted);
}
.tree-fold {
  display: flex;
  flex-wrap: wrap;
  margin-left: auto;
}
@media (max-width: 640px) {
  .tree-fold {
    margin-left: -8px;
  }
}

/* ── a project: one panel ────────────────────────────────────────────────── */
.project__head,
.hall__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 2px 12px;
}
.project__head {
  padding: 2px 10px 4px;
}
.project__title,
.hall__title {
  min-width: 0;
  margin: 0;
}
.project__title {
  font: 600 17px/1.2 var(--admin-font);
}
.hall__title {
  font: 600 15px/1.3 var(--admin-font);
}

.tree-toggle {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  min-height: 44px;
  padding: 6px 10px 6px 8px;
  border-radius: 10px;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
  overflow-wrap: anywhere;
}
.tree-toggle:hover {
  background: var(--admin-hover);
}
.tree-toggle:focus-visible {
  outline: 2px solid var(--tds-accent);
  outline-offset: 2px;
}
.tree-toggle > i {
  flex-shrink: 0;
  font-size: 12px;
  color: var(--tds-ink-3);
}

.tree-meta {
  margin: 0;
  font-size: 13.5px;
  font-variant-numeric: tabular-nums;
  color: var(--tds-ink-3);
}
.tree-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  min-width: 0;
  margin: 0;
}
.tree-actions {
  display: flex;
  align-items: center;
  gap: 2px;
  margin-left: auto;
}

/* ── a hall: a band, then its disciplines ────────────────────────────────── */
.hall {
  border-top: 1px solid var(--tds-glass-edge);
}
.hall__head {
  padding: 2px 10px;
  background: var(--tds-glass-sunken);
}
/* The widths every discipline row shares with the column headers. The row
   lays itself out against this box (see DisciplineRow.vue). */
.hall__body {
  --row-columns: minmax(0, 1fr) 96px clamp(190px, 22cqi, 250px) clamp(170px, 18cqi, 200px) 56px 44px;
  --row-gap: 14px;
  --tree-indent: 18px;
  --tree-end: 10px;
  --tree-inset-start: var(--tree-indent);
  --tree-inset-end: var(--tree-end);
  container: hall / inline-size;
}
.hall__columns {
  display: none;
}
@container hall (min-width: 920px) {
  .hall__columns {
    display: grid;
    grid-template-columns: var(--row-columns);
    column-gap: var(--row-gap);
    padding: 9px var(--tree-end) 8px var(--tree-indent);
    font-size: 13.5px;
    font-weight: 500;
    color: var(--tds-ink-3);
  }
  .hall__column--end {
    text-align: right;
  }
  .hall__column--center {
    text-align: center;
  }
}
/* The tree steps in only where there is room for it. */
@media (min-width: 640px) {
  .hall__head {
    padding-left: 32px;
  }
  .hall__body {
    --tree-indent: 62px;
  }
}

/* Legs and the discipline holding their trunks, framed as one. The frame is
   set in from the row's own edges by exactly what it takes off the rows'
   padding, so their columns stay under the headers. */
.trunk-group {
  --tree-inset-start: 12px;
  --tree-inset-end: 4px;
  margin: 6px 6px 6px calc(var(--tree-indent) - 12px);
  border-radius: 14px;
  background: var(--admin-row-stripe);
  box-shadow: inset 0 0 0 1px var(--tds-glass-edge);
}
.trunk-group > :first-child {
  border-top: 0;
}

.tree-empty {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 16px;
  padding: 14px 18px 16px;
  border-top: 1px solid var(--tds-glass-edge);
  color: var(--tds-ink-3);
}
.tree-empty p {
  flex: 1 1 16rem;
  margin: 0;
}
@media (min-width: 640px) {
  .hall__body > .tree-empty {
    padding-left: 62px;
  }
  .project__body > .tree-empty {
    padding-left: 40px;
  }
}

/* ── the notes this page puts into the rename dialog (slot content keeps this
   component's scope, also when the dialog is teleported) ───────────────── */
.tree-line {
  margin: 0;
}
.tree-note {
  margin: 0;
  padding: 8px 12px;
  border: 1px solid var(--tds-warn-edge);
  border-radius: 12px;
  background: var(--tds-warn-soft);
  color: var(--tds-warn);
  font-size: 14px;
}
</style>
