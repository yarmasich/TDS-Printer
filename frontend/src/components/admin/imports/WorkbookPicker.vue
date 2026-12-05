<script setup lang="ts">
/**
 * The file step of the upload form: one `.xlsx` workbook, chosen with the
 * system picker or dropped on the box. The chosen file is the caller's state
 * (`v-model`), so it is still shown after the drawer was closed and opened
 * again. A file that is not a workbook is refused here, with the reason,
 * instead of by the server after the upload.
 */
import { computed, ref, useId, watch } from "vue";
import Button from "primevue/button";
import { formatBytes, sizeWarning, workbookProblem } from "@/data/importUpload";

const file = defineModel<File | null>({ required: true });

const props = defineProps<{
  disabled?: boolean;
  /** Bumped by the caller to start over with a fresh native input (after an upload). */
  pickerKey: number;
  /** The id of the visible label that names this control. */
  labelledby: string;
}>();

const input = ref<HTMLInputElement | null>(null);
const over = ref(false);
const problem = ref("");
const problemId = useId();
const noteId = useId();

const warning = computed(() => (file.value ? sizeWarning(file.value.size) : null));

watch(() => props.pickerKey, () => { problem.value = ""; });

function take(files: FileList | readonly File[] | null | undefined) {
  const list = Array.from(files ?? []);
  if (!list.length) return;
  if (list.length > 1) {
    problem.value = "One workbook at a time. Drop a single .xlsx file.";
    return;
  }
  const next = list[0]!;
  const refused = workbookProblem(next.name);
  if (refused) {
    // The file chosen before, if any, stays chosen.
    problem.value = refused;
    return;
  }
  problem.value = "";
  file.value = next;
}

function choose() {
  input.value?.click();
}
function onChange(event: Event) {
  const element = event.target as HTMLInputElement;
  take(element.files);
  // The input is only the way in; emptied, it reports the same file again
  // when it is chosen a second time.
  element.value = "";
}
function clear() {
  file.value = null;
  problem.value = "";
}

const carriesFiles = (event: DragEvent) => Array.from(event.dataTransfer?.types ?? []).includes("Files");

function onDragOver(event: DragEvent) {
  if (props.disabled || !carriesFiles(event)) return;
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
  over.value = true;
}
function onDragLeave(event: DragEvent) {
  const box = event.currentTarget as HTMLElement;
  if (event.relatedTarget instanceof Node && box.contains(event.relatedTarget)) return;
  over.value = false;
}
function onDrop(event: DragEvent) {
  if (!carriesFiles(event)) return;
  // Always: an unhandled drop makes the browser open the file in place of the app.
  event.preventDefault();
  over.value = false;
  if (!props.disabled) take(event.dataTransfer?.files);
}
</script>

<template>
  <div class="picker-field">
    <div
      class="picker"
      :class="{ 'picker--over': over, 'picker--filled': file, 'picker--disabled': disabled }"
      role="group"
      :aria-labelledby="labelledby"
      @dragenter="onDragOver"
      @dragover="onDragOver"
      @dragleave="onDragLeave"
      @drop="onDrop"
    >
      <input
        :key="pickerKey"
        ref="input"
        class="picker__input"
        type="file"
        accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        hidden
        tabindex="-1"
        :disabled="disabled"
        @change="onChange"
      />
      <template v-if="file">
        <i class="pi pi-file-excel picker__icon" aria-hidden="true" />
        <p class="picker__file">
          <span class="picker__name">{{ file.name }}</span>
          <span class="picker__size">{{ formatBytes(file.size) }}</span>
        </p>
        <div class="picker__actions">
          <Button
            label="Change"
            severity="secondary"
            size="small"
            :disabled="disabled"
            :aria-label="`Choose another file instead of ${file.name}`"
            @click="choose"
          />
          <Button
            icon="pi pi-times"
            severity="secondary"
            text
            size="small"
            :disabled="disabled"
            :aria-label="`Remove ${file.name}`"
            @click="clear"
          />
        </div>
      </template>
      <template v-else>
        <i class="pi pi-cloud-upload picker__icon" aria-hidden="true" />
        <p class="picker__prompt">Drop an .xlsx workbook here, or</p>
        <Button
          label="Choose file"
          icon="pi pi-folder-open"
          severity="secondary"
          :disabled="disabled"
          :aria-describedby="problem ? problemId : noteId"
          @click="choose"
        />
      </template>
    </div>
    <p v-if="problem" :id="problemId" class="admin-error" role="alert">{{ problem }}</p>
    <p v-else-if="warning" class="picker__warning">
      <i class="pi pi-exclamation-triangle" aria-hidden="true" /> {{ warning }}
    </p>
    <p :id="noteId" class="admin-hint">
      One file per upload; every sheet is read. Default limits: 25 MB, 100 sheets, 100,000 rows.
    </p>
  </div>
</template>

<style scoped>
.picker-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.picker {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px 12px;
  min-height: 72px;
  padding: 12px 14px;
  border: 1px dashed var(--admin-field-edge-hover);
  border-radius: var(--admin-radius-control);
  background: var(--tds-glass-sunken);
  transition: border-color 0.15s, background-color 0.15s;
}
/* A chosen file is a fact, not an invitation: the box closes. */
.picker--filled {
  border-style: solid;
  border-color: var(--admin-field-edge);
}
.picker--over {
  border-color: var(--tds-accent);
  background-color: var(--admin-accent-tint);
}
.picker--disabled {
  opacity: 0.7;
}

.picker__icon {
  flex: none;
  font-size: 22px;
  color: var(--tds-ink-3);
}
.picker--filled .picker__icon {
  color: var(--tds-ok);
}
.picker__prompt {
  margin: 0;
  color: var(--tds-ink-2);
}

.picker__file {
  display: flex;
  flex: 1 1 7rem;
  flex-direction: column;
  min-width: 0;
  margin: 0;
}
.picker__name {
  font-weight: 600;
  overflow-wrap: anywhere;
}
.picker__size {
  font-size: 13.5px;
  font-variant-numeric: tabular-nums;
  color: var(--tds-ink-3);
}
.picker__actions {
  display: flex;
  flex: none;
  align-items: center;
  gap: 4px;
  margin-left: auto;
}

.picker__warning {
  margin: 0;
  font-size: 13.5px;
  color: var(--tds-warn);
}

@media (prefers-reduced-motion: reduce) {
  .picker {
    transition: none;
  }
}
</style>
