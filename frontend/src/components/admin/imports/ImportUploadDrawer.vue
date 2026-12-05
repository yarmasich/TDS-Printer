<script setup lang="ts">
/**
 * The upload form, in a drawer beside the list: project, discipline, the
 * workbook, and what happens to the files the discipline already holds.
 *
 * Nothing here is the form's own state: selection, file and decision belong
 * to the section, so they are still there when the drawer is closed and
 * opened again, and the upload goes on if it is closed half way.
 *
 * Earlier files are never removed by default. They are listed as soon as the
 * discipline is picked; the admin chooses between replacing and keeping them
 * for this upload, and the button then names what the click removes.
 */
import { computed, nextTick, onBeforeUnmount, ref, useId, watch } from "vue";
import Button from "primevue/button";
import Drawer from "primevue/drawer";
import Select from "primevue/select";
import { blockBodyScroll, unblockBodyScroll } from "primevue/utils";
import type { Discipline, ImportDTO, Project } from "@/api/types";
import EntityLink from "@/components/admin/ui/EntityLink.vue";
import StatusChip from "@/components/admin/ui/StatusChip.vue";
import { formatExact, formatWhen, serverTimeIso } from "@/data/adminTime";
import { countLabel } from "@/data/importFiles";
import { replaceHint } from "@/data/importResult";
import {
  disciplineNotes, disciplineSummary, uploadAction, uploadBlocker, type ReplaceMode,
} from "@/data/importUpload";
import WorkbookPicker from "./WorkbookPicker.vue";

const visible = defineModel<boolean>("visible", { required: true });
const projectId = defineModel<number | null>("projectId", { required: true });
const disciplineId = defineModel<number | null>("disciplineId", { required: true });
const file = defineModel<File | null>("file", { required: true });
const mode = defineModel<ReplaceMode | null>("mode", { required: true });

const props = defineProps<{
  projects: Project[];
  /** The project list has not arrived yet (the form can be opened by a link before it has). */
  projectsLoading: boolean;
  /** Why the project list could not be loaded; empty once it has been, or while it may still be. */
  projectsError: string;
  /** The disciplines of the picked project. */
  disciplines: Discipline[];
  disciplinesLoading: boolean;
  disciplinesError: string;
  /** True when the picked discipline is one of the loaded options. */
  disciplineReady: boolean;
  /** The files the picked discipline already holds. */
  earlier: ImportDTO[];
  pickerKey: number;
  /** An upload is on its way. */
  busy: boolean;
  /** Another change (a delete) is on its way; nothing may start. */
  locked: boolean;
  /**
   * Why the last upload did not go through. `blocked`: a print job holds the
   * labels. `tone: "info"` with its own `title` is news about an upload that
   * got no answer and arrived after all.
   */
  error: { message: string; blocked: boolean; tone?: "info"; title?: string } | null;
}>();

const emit = defineEmits<{ upload: []; "retry-disciplines": []; "retry-projects": [] }>();

// The page behind must not scroll under the form. Not PrimeVue's own
// `block-scroll`: that locks only after the slide-in and keeps the lock when
// the drawer is removed meanwhile (see shell/AdminNavDrawer.vue).
watch(visible, open => (open ? blockBodyScroll() : unblockBodyScroll()), { flush: "sync" });
const drawer = ref<{ unbindDocumentKeyDownListener?: () => void } | null>(null);

// The drawer leaves focus nowhere when it goes. It returns to the control
// that opened the form, unless something else has taken it meanwhile or that
// control is no longer on the page (the admin moved to another section).
let opener: HTMLElement | null = null;
watch(visible, (open) => {
  if (open) opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
}, { flush: "sync" });
function restoreFocus() {
  const lost = !document.activeElement || document.activeElement === document.body;
  if (lost && opener?.isConnected) opener.focus({ preventScroll: true });
  opener = null;
}
onBeforeUnmount(() => {
  if (visible.value) unblockBodyScroll();
  drawer.value?.unbindDocumentKeyDownListener?.();
});

// Same discipline name can exist in several data halls (e.g. DH23/AS-T1 and
// DH26/AS-T1). Prefix the hall so the option, and the picked value, is
// unambiguous. Backend already returns them grouped by hall, then name.
const disciplineOptions = computed(() =>
  props.disciplines.map(d => ({
    id: d.id,
    label: d.data_hall_name ? `${d.data_hall_name} / ${d.name}` : d.name,
    meta: d.label_count ? countLabel(d.label_count, "label") : "No labels yet",
  })),
);

const discipline = computed(() =>
  props.disciplineReady ? props.disciplines.find(d => d.id === disciplineId.value) ?? null : null,
);
const notes = computed(() => (discipline.value ? disciplineNotes(discipline.value) : []));

const state = computed(() => ({
  projectPicked: projectId.value !== null,
  disciplineReady: props.disciplineReady,
  hasFile: file.value !== null,
  earlier: props.earlier.length,
  mode: mode.value,
}));
const blocker = computed(() => uploadBlocker(state.value));
const action = computed(() => uploadAction(state.value));
const replacing = computed(() => props.earlier.length > 0 && mode.value === "replace");

const earlierRows = computed(() => props.earlier.reduce((sum, imp) => sum + imp.rows, 0));
const earlierList = computed(() =>
  props.earlier.map(imp => ({
    imp,
    when: formatWhen(imp.uploaded_at),
    exact: formatExact(imp.uploaded_at),
    iso: serverTimeIso(imp.uploaded_at),
  })),
);

// The message appears at the end of a form that may be scrolled: bring it
// to the button it belongs to.
const errorBox = ref<HTMLElement | null>(null);
watch(() => props.error, async (error) => {
  if (!error) return;
  await nextTick();
  errorBox.value?.scrollIntoView({ block: "nearest" });
});

const workbookLabel = useId();
const choiceName = useId();
const blockerId = useId();
</script>

<template>
  <Drawer
    ref="drawer"
    v-model:visible="visible"
    position="right"
    header="Upload workbook"
    aria-label="Upload workbook"
    class="admin-drawer admin-touch"
    style="--admin-drawer-width: 34rem"
    @after-hide="restoreFocus"
  >
    <div class="upload">
      <p class="upload__lead">
        A workbook loads the labels of one discipline: column A and column B of every sheet are the two texts of a label.
      </p>

      <div class="admin-field">
        <label for="importssection-field-1" class="admin-label">Project</label>
        <Select input-id="importssection-field-1"
          aria-label="Project"
          v-model="projectId" :disabled="busy || projectsLoading" :loading="projectsLoading"
          :options="projects"
          option-label="name"
          option-value="id"
          :placeholder="projectsLoading ? 'Loading projects…' : 'Choose a project'"
          class="w-full"
        />
        <p v-if="projectsError && !projects.length" role="alert" class="admin-error upload__retry">
          <span>Projects could not be loaded. {{ projectsError }}</span>
          <Button label="Try again" severity="secondary" size="small" :loading="projectsLoading" @click="emit('retry-projects')" />
        </p>
        <p v-else-if="!projects.length && !projectsLoading" class="admin-hint">
          No projects yet. <EntityLink section="projects">Create one in Projects</EntityLink> first.
        </p>
      </div>

      <div class="admin-field">
        <label for="importssection-field-2" class="admin-label">Discipline</label>
        <Select input-id="importssection-field-2"
          aria-label="Discipline"
          v-model="disciplineId"
          :options="disciplineOptions"
          option-label="label"
          option-value="id"
          :disabled="projectId == null || disciplinesLoading || busy" :loading="disciplinesLoading"
          placeholder="Choose a discipline"
          filter
          class="w-full"
        >
          <template #option="{ option }">
            <span class="upload-option">
              <span class="upload-option__label">{{ option.label }}</span>
              <span class="upload-option__meta">{{ option.meta }}</span>
            </span>
          </template>
        </Select>
        <p v-if="disciplinesError" role="alert" class="admin-error upload__retry">
          <span>Disciplines could not be loaded. {{ disciplinesError }}</span>
          <Button label="Retry disciplines" severity="secondary" size="small" @click="emit('retry-disciplines')" />
        </p>
        <p v-else-if="projectId && !disciplinesLoading && !disciplines.length" class="admin-hint">
          No disciplines in this project. <EntityLink section="projects">Add one in Projects</EntityLink> first.
        </p>
      </div>

      <div v-if="discipline" class="upload-context">
        <p class="upload-context__summary">
          <b>{{ disciplineSummary(discipline, earlier.length) }}</b>
          <StatusChip v-if="discipline.bundle_mode" tone="info">Bundle mode</StatusChip>
          <StatusChip v-if="discipline.trunk_discipline_id != null" tone="info">Linked legs</StatusChip>
        </p>
        <p v-if="discipline.template_id != null" class="upload-context__line">
          Prints with template
          <EntityLink section="templates" :id="discipline.template_id">{{ discipline.template_name ?? "(unnamed)" }}</EntityLink>
        </p>
        <p v-else class="upload-context__line upload-context__line--warn">
          No template yet, so these labels cannot print.
          <EntityLink section="projects" :id="discipline.id">Assign one in Projects</EntityLink>
        </p>
        <p v-for="note in notes" :key="note.text" class="upload-context__note" :data-tone="note.tone">{{ note.text }}</p>
      </div>

      <div class="admin-field">
        <span :id="workbookLabel" class="admin-label">Workbook</span>
        <WorkbookPicker v-model="file" :picker-key="pickerKey" :disabled="busy" :labelledby="workbookLabel" />
      </div>

      <fieldset v-if="earlier.length" class="upload-earlier" :data-mode="mode ?? 'undecided'" :disabled="busy">
        <legend class="admin-label">
          This discipline already holds {{ countLabel(earlier.length, "file") }}
          <span class="upload-earlier__total">{{ countLabel(earlierRows, "row") }}</span>
        </legend>

        <ul class="upload-files" role="list" :aria-label="replacing ? 'Files that will be removed' : 'Files in this discipline'">
          <li v-for="item in earlierList" :key="item.imp.id" class="upload-files__row">
            <span class="upload-files__name">{{ item.imp.filename }}</span>
            <span class="upload-files__meta">
              {{ countLabel(item.imp.rows, "row") }} · uploaded
              <time :datetime="item.iso" :title="item.exact">{{ item.when }}</time>
            </span>
            <StatusChip v-if="replacing" class="upload-files__fate" tone="danger" icon="pi pi-trash">Will be removed</StatusChip>
            <StatusChip v-else-if="mode === 'add'" class="upload-files__fate" tone="muted">Stays</StatusChip>
          </li>
        </ul>

        <label class="upload-choice" :class="{ 'upload-choice--on': mode === 'replace', 'upload-choice--danger': mode === 'replace' }">
          <input v-model="mode" type="radio" :name="choiceName" value="replace" aria-describedby="importssection-replace-hint" />
          <span class="upload-choice__text">
            <span class="upload-choice__title">Replace {{ earlier.length === 1 ? "it" : "them" }} with the new workbook</span>
            <span id="importssection-replace-hint" class="upload-choice__hint">{{ replaceHint(earlier) }}</span>
          </span>
        </label>
        <label class="upload-choice" :class="{ 'upload-choice--on': mode === 'add' }">
          <input v-model="mode" type="radio" :name="choiceName" value="add" aria-describedby="importssection-add-hint" />
          <span class="upload-choice__text">
            <span class="upload-choice__title">Keep {{ earlier.length === 1 ? "it" : "them" }} and add the new workbook</span>
            <span id="importssection-add-hint" class="upload-choice__hint">The new file is added next to the earlier imports, so labels in both files appear twice.</span>
          </span>
        </label>
      </fieldset>

      <div
        v-if="error"
        ref="errorBox"
        class="upload-error"
        :class="{ 'upload-error--info': error.tone === 'info' }"
        :role="error.tone === 'info' ? 'status' : 'alert'"
      >
        <i :class="error.tone === 'info' ? 'pi pi-check-circle' : 'pi pi-exclamation-triangle'" aria-hidden="true" />
        <div class="upload-error__body">
          <p class="upload-error__title">{{ error.title ?? "Upload failed" }}</p>
          <p class="upload-error__text">{{ error.message }}</p>
          <p v-if="error.blocked" class="upload-error__text">
            <EntityLink section="history" :params="{ status: 'uncertain', period: 'all' }">See unconfirmed prints</EntityLink>
          </p>
        </div>
      </div>
    </div>

    <template #footer>
      <p :id="blockerId" class="upload-blocker" aria-live="polite">
        <template v-if="busy">Uploading. Large workbooks take a while; you can close this panel meanwhile.</template>
        <template v-else>{{ blocker }}</template>
      </p>
      <Button :label="busy ? 'Close' : 'Cancel'" severity="secondary" @click="visible = false" />
      <Button :disabled="!!blocker || locked"
        :label="action.label"
        :severity="action.danger ? 'danger' : undefined"
        icon="pi pi-upload"
        :loading="busy"
        :aria-describedby="blockerId"
        data-import="upload-submit"
        @click="emit('upload')"
      />
    </template>
  </Drawer>
</template>

<style scoped>
.upload {
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.upload__lead {
  margin: 0;
  color: var(--tds-ink-2);
}
.upload__retry {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
  margin: 0;
}

/* Rows of the discipline picker: the name, and what it holds, at the edge. */
.upload-option {
  display: flex;
  align-items: baseline;
  gap: 12px;
  width: 100%;
  min-width: 0;
}
.upload-option__label {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
}
.upload-option__meta {
  flex: none;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  color: var(--tds-ink-3);
}

/* What the picked discipline is: a well, because it is read, not filled in. */
.upload-context {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: -6px;
  padding: 12px 14px;
  border: 1px solid var(--tds-glass-edge);
  border-radius: var(--admin-radius-control);
  background: var(--tds-glass-sunken);
}
.upload-context p {
  margin: 0;
}
.upload-context__summary {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 8px;
  font-variant-numeric: tabular-nums;
}
.upload-context__line,
.upload-context__note {
  font-size: 13.5px;
  color: var(--tds-ink-2);
}
.upload-context__line--warn,
.upload-context__note[data-tone="warn"] {
  color: var(--tds-warn);
}

.upload-earlier {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
  margin: 0;
  padding: 0;
  border: 0;
}
.upload-earlier legend {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px 10px;
  width: 100%;
  margin-bottom: 6px;
  padding: 0;
  font-weight: 600;
  color: var(--tds-ink);
}
.upload-earlier__total {
  font-size: 13px;
  font-weight: 400;
  font-variant-numeric: tabular-nums;
  color: var(--tds-ink-3);
}

/* The files the decision is about. Every one of them is listed; a long list
   scrolls inside its own box rather than pushing the choice out of view. */
.upload-files {
  display: flex;
  flex-direction: column;
  max-height: 14.5rem;
  margin: 0;
  padding: 0 12px;
  overflow-y: auto;
  border: 1px solid var(--tds-glass-edge);
  border-radius: var(--admin-radius-control);
  background: var(--tds-glass-sunken);
  list-style: none;
}
.upload-earlier[data-mode="replace"] .upload-files {
  border-color: var(--tds-danger-edge);
  background: var(--admin-danger-tint);
}
.upload-files__row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  grid-template-areas:
    "name fate"
    "meta fate";
  align-items: center;
  gap: 0 10px;
  padding: 9px 0;
  border-top: 1px solid var(--tds-glass-edge);
}
.upload-files__row:first-child {
  border-top: 0;
}
.upload-files__name {
  grid-area: name;
  font-weight: 500;
  overflow-wrap: anywhere;
}
.upload-files__meta {
  grid-area: meta;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  color: var(--tds-ink-3);
}
.upload-files__fate {
  grid-area: fate;
}

/* One of two: a whole row to tap, the control at its start. */
.upload-choice {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  min-height: 44px;
  padding: 10px 12px;
  border: 1px solid var(--admin-field-edge);
  border-radius: var(--admin-radius-control);
  cursor: pointer;
  transition: border-color 0.15s, background-color 0.15s;
}
.upload-choice:hover {
  border-color: var(--admin-field-edge-hover);
}
.upload-choice--on {
  border-color: var(--tds-accent);
  background: var(--admin-accent-tint);
}
.upload-choice--danger.upload-choice--on {
  border-color: var(--tds-danger);
  background: var(--admin-danger-tint);
}
.upload-choice input {
  flex: none;
  width: 18px;
  height: 18px;
  margin: 2px 0 0;
  accent-color: var(--tds-accent);
}
.upload-choice--danger input {
  accent-color: var(--tds-danger);
}
.upload-choice__text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.upload-choice__title {
  font-weight: 600;
}
.upload-choice__hint {
  font-size: 13.5px;
  color: var(--tds-ink-2);
}
.upload-earlier:disabled .upload-choice {
  cursor: default;
  opacity: 0.7;
}

/* Opaque, like LoadError: an error reads the same on any surface. */
.upload-error {
  display: flex;
  gap: 10px;
  padding: 12px 14px;
  border: 1px solid var(--tds-danger-edge);
  border-radius: var(--admin-radius-control);
  background: var(--tds-danger-soft);
  color: var(--tds-danger);
}
.upload-error > i {
  flex: none;
  margin-top: 3px;
}
/* News, not a failure: an upload that got no answer arrived after all. */
.upload-error--info {
  border-color: color-mix(in srgb, var(--tds-ok) 35%, transparent);
  background: var(--tds-ok-soft);
  color: var(--tds-ok);
}
.upload-error__body {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}
.upload-error p {
  margin: 0;
  overflow-wrap: anywhere;
}
.upload-error__title {
  font-weight: 600;
}

.upload-blocker {
  flex: 1 1 100%;
  min-height: 1.45em;
  margin: 0;
  font-size: 13.5px;
  color: var(--tds-ink-2);
  text-align: right;
}

@media (prefers-reduced-motion: reduce) {
  .upload-choice {
    transition: none;
  }
}
</style>
