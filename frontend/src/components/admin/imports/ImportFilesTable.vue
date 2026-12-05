<script setup lang="ts">
/**
 * Every uploaded workbook as one sortable table, newest first: the file,
 * where it went, what was read from it and when. The table follows the
 * width its panel really has: under 1040px the Sheets column goes, and under
 * 840px (what the remaining columns need side by side) they fold into the
 * file's own cell, so the table never needs to scroll sideways.
 */
import { computed } from "vue";
import Button from "primevue/button";
import Column from "primevue/column";
import DataTable from "primevue/datatable";
import type { ImportDTO } from "@/api/types";
import EntityLink from "@/components/admin/ui/EntityLink.vue";
import RowMenu from "@/components/admin/ui/RowMenu.vue";
import StatusChip from "@/components/admin/ui/StatusChip.vue";
import { formatExact, formatWhen, serverTimeIso } from "@/data/adminTime";
import { countLabel } from "@/data/importFiles";

const props = defineProps<{
  files: ImportDTO[];
  /** Files per discipline over the whole list, not only the rows shown. */
  counts: Map<number, number>;
  /** An upload or a delete is on its way: row actions wait. */
  locked: boolean;
}>();

const emit = defineEmits<{
  /** Open the upload form for this file's discipline. */
  upload: [file: ImportDTO];
  delete: [file: ImportDTO];
}>();

const count = (n: number) => n.toLocaleString("en-US");

const rows = computed(() =>
  props.files.map(file => ({
    ...file,
    when: formatWhen(file.uploaded_at),
    exact: formatExact(file.uploaded_at),
    iso: serverTimeIso(file.uploaded_at),
    place: [file.project_name, file.data_hall_name].filter(Boolean).join(" › "),
    siblings: props.counts.get(file.discipline_id) ?? 1,
  })),
);

const rowClass = (file: ImportDTO) => `import-file--${file.id}`;
/** Right-aligned headers for the number columns (the header content is a flex row). */
const numberHead = { columnHeaderContent: { class: "files__head--end" } };
const severalFiles = (n: number) =>
  `This discipline holds ${count(n)} files. A label that is in more than one of them appears twice in Print.`;
</script>

<template>
  <div class="files">
    <DataTable
      :value="rows"
      data-key="id"
      striped-rows
      :paginator="rows.length > 10"
      :rows="10"
      paginator-template="FirstPageLink PrevPageLink CurrentPageReport NextPageLink LastPageLink"
      current-page-report-template="Page {currentPage} of {totalPages}"
      sort-mode="single"
      sort-field="uploaded_at"
      :sort-order="-1"
      :row-class="rowClass"
      :pt="{ thead: { class: 'files__thead' } }"
    >
      <Column field="filename" header="File" sortable class="files__col-file">
        <template #body="{ data }">
          <span class="files__name">{{ data.filename }}</span>
          <!-- The folded columns, for a narrow panel. -->
          <span class="files__folded">
            <span class="files__folded-place">
              <template v-if="data.place">{{ data.place }} › </template>
              <EntityLink section="projects" :id="data.discipline_id">{{ data.discipline_name }}</EntityLink>
              <StatusChip v-if="data.siblings > 1" class="files__folded-chip" tone="warn" :title="severalFiles(data.siblings)">{{ count(data.siblings) }} files</StatusChip>
            </span>
            <span class="files__folded-facts">
              <span>{{ countLabel(data.rows, "row") }}</span>
              <span v-if="data.skipped">{{ count(data.skipped) }} skipped</span>
              <span>{{ countLabel(data.sheets, "sheet") }}</span>
              <time :datetime="data.iso" :title="data.exact">{{ data.when }}</time>
            </span>
          </span>
        </template>
      </Column>
      <Column field="discipline_name" header="Discipline" sortable class="files__col-wide files__col-discipline">
        <template #body="{ data }">
          <span class="files__discipline">
            <EntityLink section="projects" :id="data.discipline_id">{{ data.discipline_name }}</EntityLink>
            <StatusChip v-if="data.siblings > 1" tone="warn" :title="severalFiles(data.siblings)">{{ count(data.siblings) }} files</StatusChip>
          </span>
          <span class="files__sub">{{ data.place }}</span>
        </template>
      </Column>
      <Column field="rows" header="Rows" sortable class="files__col-wide files__col-number" :pt="numberHead">
        <template #body="{ data }">{{ count(data.rows) }}</template>
      </Column>
      <Column field="skipped" header="Skipped" sortable class="files__col-wide files__col-number" :pt="numberHead">
        <template #body="{ data }">
          <span v-if="data.skipped" title="Blank rows, header rows, bundle headers and trunk labels in a leg workbook are not imported.">{{ count(data.skipped) }}</span>
          <span v-else class="files__none" aria-label="None">–</span>
        </template>
      </Column>
      <Column field="sheets" header="Sheets" sortable class="files__col-wide files__col-roomy files__col-number" :pt="numberHead">
        <template #body="{ data }">{{ count(data.sheets) }}</template>
      </Column>
      <Column field="uploaded_at" header="Uploaded" sortable class="files__col-wide files__col-when">
        <template #body="{ data }">
          <time :datetime="data.iso" :title="data.exact">{{ data.when }}</time>
        </template>
      </Column>
      <Column class="files__col-actions">
        <template #header><span class="files__sr">Actions</span></template>
        <template #body="{ data }">
          <span class="files__actions">
            <Button :disabled="locked"
              icon="pi pi-upload"
              severity="secondary"
              text
              :aria-label="`Upload a workbook to ${data.discipline_name}`"
              :title="`Upload a workbook to ${data.discipline_name}`"
              @click="emit('upload', data)"
            />
            <RowMenu
              :label="data.filename"
              :disabled="locked"
              :items="[{ label: 'Delete file', icon: 'pi pi-trash', danger: true, command: () => emit('delete', data) }]"
            />
          </span>
        </template>
      </Column>
    </DataTable>
  </div>
</template>

<style scoped>
/* A size container: the columns follow the width the panel really has. */
.files {
  container-type: inline-size;
  position: relative;
  min-width: 0;
}

.files :deep(.files__col-file) {
  /* Takes what the other columns leave; a long name wraps inside it. */
  width: 36%;
  min-width: 13rem;
}
.files__name {
  display: block;
  font-weight: 600;
  overflow-wrap: anywhere;
}
.files :deep(.files__col-discipline) {
  min-width: 11.5rem;
}
.files__sub {
  display: block;
  font-size: 13.5px;
  color: var(--tds-ink-3);
  overflow-wrap: anywhere;
}
.files__discipline {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
  min-width: 0;
}

.files :deep(.files__col-number) {
  font-variant-numeric: tabular-nums;
  text-align: right;
  white-space: nowrap;
}
.files :deep(.files__head--end) {
  justify-content: flex-end;
}
.files :deep(.files__col-when) {
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
/* The only thing in the cell for most files: muted, but text all the same (AA on glass). */
.files__none {
  color: var(--tds-ink-3);
}

.files :deep(.files__col-actions) {
  width: 1%;
  white-space: nowrap;
}
.files__actions {
  display: flex;
  justify-content: flex-end;
  gap: 2px;
}
.files__sr {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}

/* Wide: the folded copy is not shown. */
.files__folded {
  display: none;
}

/* Getting tight: the column that is nearly always "1" goes first. */
@container (max-width: 1039.98px) {
  .files :deep(.files__col-roomy) {
    display: none;
  }
}

/* Narrow: one column. Where the file went and what was read from it stand
   under its name; the header row, which could only sort by name, goes. */
@container (max-width: 839.98px) {
  .files :deep(.files__col-wide),
  .files :deep(.files__thead) {
    display: none;
  }
  .files :deep(.files__col-file) {
    width: auto;
    min-width: 0;
  }
  .files__folded {
    display: flex;
    flex-direction: column;
    gap: 2px;
    margin-top: 2px;
    font-size: 13.5px;
    color: var(--tds-ink-3);
    overflow-wrap: anywhere;
  }
  /* Each fact stays whole; a line breaks between two of them. */
  .files__folded-facts {
    display: flex;
    flex-wrap: wrap;
    gap: 0 6px;
    font-variant-numeric: tabular-nums;
  }
  .files__folded-facts > * {
    white-space: nowrap;
  }
  /* The dot follows its fact, so a wrapped line never starts with one. */
  .files__folded-facts > *:not(:last-child)::after {
    content: "·";
    margin-left: 6px;
    color: var(--tds-ink-4);
  }
  .files__folded-chip {
    margin-left: 6px;
  }
}
/* Phone: the two actions stand one above the other, so the name keeps the width. */
@container (max-width: 519.98px) {
  .files__actions {
    flex-direction: column;
  }
}

/* On a touch screen the two links of one row (and the next row's) need room
   between their tap areas. */
@media (pointer: coarse) {
  @container (max-width: 839.98px) {
    .files__folded {
      gap: 8px;
      margin-top: 8px;
    }
  }
}
</style>
