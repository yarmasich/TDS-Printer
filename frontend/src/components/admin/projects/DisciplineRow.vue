<script setup lang="ts">
/**
 * One discipline of a hall: what it is (name, role, what it is missing), how
 * many labels it holds, and the settings an admin changes here — template,
 * trunk link, Bundle, colour.
 *
 * Every control saves at once, and the page owns the requests. While one
 * runs, the page hands the picked value back through `draft`; when the draft
 * goes away the control shows what the server has again, so a change that
 * failed or was declined snaps back instead of lingering on screen.
 *
 * The layout follows the width of the hall it sits in (the `hall` container
 * of ProjectsTree.vue): one line of columns under the hall's column headers,
 * two lines, or a stack.
 */
import { computed, ref } from "vue";
import Button from "primevue/button";
import Checkbox from "primevue/checkbox";
import ColorPicker from "primevue/colorpicker";
import Select from "primevue/select";
import type { Discipline } from "@/api/types";
import EntityLink from "@/components/admin/ui/EntityLink.vue";
import RowMenu from "@/components/admin/ui/RowMenu.vue";
import StatusChip from "@/components/admin/ui/StatusChip.vue";
import { formatCount, type RowDraft, type TreeChip } from "@/data/projectTree";

const props = defineProps<{
  discipline: Discipline;
  projectId: number;
  chips: TreeChip[];
  /** The leg disciplines whose trunk labels this one holds. */
  legs: Pick<Discipline, "id" | "name">[];
  /** The trunk row of a framed legs-and-trunk group. */
  elbow?: boolean;
  templates: { id: number; name: string }[];
  /** The disciplines that may hold this one's trunk labels. */
  trunkOptions: { id: number; name: string }[];
  draft?: RowDraft;
  /** A change is being saved somewhere on the page: a second one may not start. */
  locked: boolean;
  /** Bundle was switched on in this visit: the files still have to be imported again. */
  bundleHint?: boolean;
}>();

const emit = defineEmits<{
  rename: [];
  remove: [];
  bind: [templateId: number | null];
  link: [trunkId: number | null];
  bundle: [on: boolean];
  color: [hex: string];
}>();

const d = computed(() => props.discipline);
const importTarget = computed(() => ({ project: props.projectId, discipline: d.value.id }));

const templateValue = computed(() =>
  props.draft && "template" in props.draft ? props.draft.template ?? null : d.value.template_id,
);
const trunkValue = computed(() =>
  props.draft && "trunk" in props.draft ? props.draft.trunk ?? null : d.value.trunk_discipline_id ?? null,
);
const bundleValue = computed(() => props.draft?.bundle ?? d.value.bundle_mode);
const colorValue = computed(() => props.draft?.color ?? d.value.color);
/** White is what a discipline starts with: drawn as "none chosen", not as a white control. */
const colorUnset = computed(() => colorValue.value.toUpperCase() === "FFFFFF");

/** A trunk holder shows whose trunks it holds instead of a picker. */
const trunkPicker = computed(() => props.trunkOptions.length > 0 || d.value.trunk_discipline_id != null);

/** Printers of the template beyond the default one. */
const morePrinters = computed(() => Math.max(0, (d.value.printer_ids?.length ?? 0) - 1));

const missingTrunk = computed(() => {
  const missing = d.value.missing_trunk_count ?? 0;
  if (!missing) return "";
  return missing === d.value.label_count
    ? "No label has a Trunk#, so no trunk label can print."
    : `${formatCount(missing)} of ${formatCount(d.value.label_count)} labels have no Trunk#, so their trunk label cannot print.`;
});

// The picker reports every step of a drag. Only where it stops is saved, once
// the panel closes.
const picked = ref<string | null>(null);
function commitColor() {
  const hex = picked.value?.toUpperCase();
  picked.value = null;
  if (hex && hex !== d.value.color.toUpperCase()) emit("color", hex);
}

const BUNDLE_HELP =
  "Bundle mode: imports read the BUNDLE #N headers and tag the labels, and Print shows a bundle picker. Import the files again after turning it on.";
</script>

<template>
  <div :id="`discipline-row-${d.id}`" class="row" :class="{ 'row--elbow': elbow }" role="group" :aria-label="d.name">
    <div class="row__name">
      <span v-if="elbow" class="row__elbow" aria-hidden="true">└</span>
      <ColorPicker
        :model-value="colorValue"
        format="hex"
        :disabled="locked"
        :pt="{
          root: { class: 'row__picker' },
          preview: { class: ['row__swatch', { 'row__swatch--unset': colorUnset }], 'aria-label': `Color for ${d.name}`, title: 'Color' },
        }"
        @update:model-value="picked = String($event)"
        @hide="commitColor"
      />
      <div class="row__ident">
        <p class="row__title">
          <span class="row__label">{{ d.name }}</span>
          <Button
            class="row__rename"
            icon="pi pi-pencil"
            size="small"
            text
            severity="secondary"
            :disabled="locked"
            :aria-label="`Rename ${d.name}`"
            title="Rename"
            @click="emit('rename')"
          />
        </p>
        <p v-if="chips.length" class="row__chips">
          <StatusChip v-for="chip in chips" :key="chip.key" :tone="chip.tone" :title="chip.title">{{ chip.label }}</StatusChip>
        </p>
      </div>
    </div>

    <div class="row__labels">
      <p class="row__count">
        <b>{{ formatCount(d.label_count) }}</b>
        <span class="row__unit">{{ d.label_count === 1 ? "label" : "labels" }}</span>
      </p>
      <EntityLink
        class="row__import"
        section="import"
        action="create"
        :params="importTarget"
        :aria-label="`Import labels for ${d.name}`"
      >
        Import labels
      </EntityLink>
    </div>

    <div class="row__template">
      <span class="row__caption" aria-hidden="true">Template</span>
      <Select
        class="row__select"
        :model-value="templateValue"
        :options="templates"
        option-label="name"
        option-value="id"
        show-clear
        placeholder="Choose a template"
        :aria-label="`Template for ${d.name}`"
        :disabled="locked"
        @update:model-value="emit('bind', $event ?? null)"
      />
      <p v-if="d.template_id != null && d.printer_id != null" class="row__sub">
        Prints
        <EntityLink section="templates" :id="d.template_id">{{ d.template_name }}</EntityLink>
        on
        <EntityLink section="printers" :id="d.printer_id">{{ d.printer_name }}</EntityLink>
        <template v-if="morePrinters"> and {{ morePrinters }} more</template>
      </p>
      <p v-else-if="d.template_id != null" class="row__sub">
        <EntityLink section="templates" :id="d.template_id">{{ d.template_name }}</EntityLink>
        has no printer yet
      </p>
      <p v-else class="row__sub">Operators cannot print it until it has one.</p>
    </div>

    <div v-if="trunkPicker" class="row__trunk">
      <span class="row__caption" aria-hidden="true">Trunk labels</span>
      <Select
        class="row__select"
        :model-value="trunkValue"
        :options="trunkOptions"
        option-label="name"
        option-value="id"
        show-clear
        placeholder="Not linked"
        :aria-label="`Trunk labels discipline for ${d.name}`"
        :disabled="locked"
        @update:model-value="emit('link', $event ?? null)"
      />
    </div>
    <div v-else-if="legs.length" class="row__trunk">
      <span class="row__caption" aria-hidden="true">Trunk labels</span>
      <p class="row__for">
        Holds the trunks of
        <template v-for="(leg, index) in legs" :key="leg.id">
          <EntityLink section="projects" :id="leg.id">{{ leg.name }}</EntityLink><template v-if="index < legs.length - 1">, </template>
        </template>
      </p>
    </div>
    <div v-else class="row__trunk row__trunk--none" aria-hidden="true">—</div>

    <label class="row__bundle" :title="BUNDLE_HELP">
      <Checkbox
        :model-value="bundleValue"
        binary
        :disabled="locked"
        :aria-label="`Bundle mode for ${d.name}`"
        @update:model-value="emit('bundle', Boolean($event))"
      />
      <span class="row__bundle-text">Bundle</span>
    </label>

    <div class="row__actions">
      <RowMenu
        :label="`discipline ${d.name}`"
        :disabled="locked"
        :items="[{ label: 'Delete discipline', icon: 'pi pi-trash', danger: true, command: () => emit('remove') }]"
      />
    </div>

    <div v-if="missingTrunk || (bundleHint && d.bundle_mode)" class="row__notes">
      <p v-if="missingTrunk" class="row__note" data-tone="warn">
        <i class="pi pi-exclamation-triangle" aria-hidden="true" />
        <span>
          {{ missingTrunk }}
          <EntityLink section="import" action="create" :params="importTarget">Import the workbook again</EntityLink>
          with the Trunk# column.
        </span>
      </p>
      <p v-if="bundleHint && d.bundle_mode" class="row__note" data-tone="info">
        <i class="pi pi-info-circle" aria-hidden="true" />
        <span>
          Bundle is on.
          <EntityLink section="import" action="create" :params="importTarget">Import this discipline’s files again</EntityLink>
          so its labels are grouped by bundle.
        </span>
      </p>
    </div>
  </div>
</template>

<style scoped>
/* Narrow (the default): a stack. Name and delete, the label count, then one
   setting per line, each under its own caption. */
.row {
  --line: 40px;
  display: grid;
  grid-template-columns: minmax(0, 1fr) max-content;
  grid-template-areas:
    "name     actions"
    "labels   labels"
    "template template"
    "trunk    trunk"
    "bundle   bundle"
    "notes    notes";
  gap: 8px 12px;
  align-items: start;
  padding: 8px var(--tree-inset-end, 18px) 12px var(--tree-inset-start, 18px);
  border-top: 1px solid var(--tds-glass-edge);
}

.row__name {
  display: flex;
  grid-area: name;
  align-items: flex-start;
  gap: 10px;
  min-width: 0;
}
.row__elbow {
  flex: none;
  margin-left: 4px;
  line-height: var(--line);
  color: var(--tds-ink-4);
}
:deep(.row__picker) {
  display: flex;
  flex: none;
  align-items: center;
  height: var(--line);
}
/* A dot, so it is not taken for a checkbox. The colour itself is set inline
   by the picker. */
:deep(.row__swatch) {
  width: 18px;
  height: 18px;
  border: 1px solid var(--admin-field-edge-hover);
  border-radius: 50%;
  cursor: pointer;
}
:deep(.row__swatch--unset) {
  border-style: dashed;
  border-color: var(--tds-ink-4);
  opacity: 0.75;
}
:deep(.row__swatch:disabled) {
  cursor: default;
  opacity: 0.6;
}
.row__ident {
  flex: 1;
  min-width: 0;
}
.row__title {
  display: flex;
  align-items: center;
  gap: 2px;
  min-height: var(--line);
  margin: 0;
}
.row__label {
  min-width: 0;
  font-weight: 600;
  overflow-wrap: anywhere;
}
.row__rename {
  flex: none;
}
.row__chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: 0 0 2px;
}

.row__labels {
  display: flex;
  grid-area: labels;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 2px 14px;
  min-width: 0;
}
.row__count {
  margin: 0;
  font-variant-numeric: tabular-nums;
  color: var(--tds-ink-2);
}
.row__count b {
  font-weight: 600;
  color: var(--tds-ink);
}
.row__unit {
  margin-left: 0.3em;
}
.row__import {
  font-size: 13.5px;
  white-space: nowrap;
}

.row__template,
.row__trunk {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}
.row__template {
  grid-area: template;
}
.row__trunk {
  grid-area: trunk;
}
.row__trunk--none {
  display: none;
}
.row__caption {
  font-size: 12.5px;
  font-weight: 500;
  color: var(--tds-ink-3);
}
.row__select {
  width: 100%;
  min-width: 0;
}
.row__sub,
.row__for {
  margin: 0;
  font-size: 13.5px;
  color: var(--tds-ink-3);
  overflow-wrap: anywhere;
}
.row__for {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0 4px;
  min-height: var(--line);
}

.row__bundle {
  display: inline-flex;
  grid-area: bundle;
  align-items: center;
  gap: 10px;
  justify-self: start;
  min-height: var(--line);
  color: var(--tds-ink-2);
  cursor: pointer;
  user-select: none;
}

.row__actions {
  display: flex;
  grid-area: actions;
  justify-content: flex-end;
}

.row__notes {
  display: grid;
  grid-area: notes;
  gap: 4px;
  min-width: 0;
}
.row__note {
  display: flex;
  gap: 8px;
  margin: 0;
  font-size: 13.5px;
  color: var(--tds-ink-2);
}
.row__note i {
  flex: none;
  margin-top: 3px;
  font-size: 13px;
  color: var(--tds-ink-3);
}
.row__note[data-tone="warn"] i {
  color: var(--tds-warn);
}

/* Two lines: what it is and how much, then its settings side by side. */
@container hall (min-width: 620px) {
  .row {
    grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr) max-content;
    grid-template-areas:
      "name     labels actions"
      "template trunk  bundle"
      "notes    notes  notes";
    column-gap: 16px;
  }
  .row__labels {
    flex-direction: column;
    align-items: flex-start;
    gap: 0;
  }
  .row__count {
    line-height: var(--line);
  }
  .row__bundle {
    align-self: end;
    justify-self: end;
  }
}

/* One line, under the hall's column headers (`--row-columns` is theirs too). */
@container hall (min-width: 920px) {
  .row {
    grid-template-columns: var(--row-columns);
    grid-template-areas:
      "name  labels template trunk bundle actions"
      "notes notes  notes    notes notes  notes";
    gap: 4px var(--row-gap);
    padding-block: 7px 8px;
  }
  .row__labels {
    align-items: flex-end;
    text-align: right;
  }
  /* The headers say it. */
  .row__caption,
  .row__unit,
  .row__bundle-text {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  .row__trunk--none {
    display: block;
    line-height: var(--line);
    color: var(--tds-ink-4);
  }
  .row__bundle {
    align-self: start;
    justify-self: center;
  }
  .row__notes {
    padding-left: 28px;
  }
  .row--elbow .row__notes {
    padding-left: 50px;
  }
}

@media (pointer: coarse) {
  .row {
    --line: 44px;
  }
  /* The dot stays small; its padding takes the taps around it. */
  :deep(.row__swatch) {
    width: 44px;
    height: 44px;
    padding: 12px;
    border-color: transparent;
    background-clip: content-box;
    outline: 1px solid var(--admin-field-edge-hover);
    outline-offset: -13px;
  }
  :deep(.row__swatch:focus-visible) {
    outline: 2px solid var(--tds-accent);
    outline-offset: -10px;
  }
}
</style>
