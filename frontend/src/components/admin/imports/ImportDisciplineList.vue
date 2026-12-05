<script setup lang="ts">
/**
 * The same files arranged by discipline: what each discipline holds, with
 * the two things an admin does to a discipline as a whole (replace its files,
 * add one) on its own line. A discipline with more than one file is marked,
 * because that is how labels come to be doubled.
 */
import { computed } from "vue";
import Button from "primevue/button";
import type { ImportDTO } from "@/api/types";
import EntityLink from "@/components/admin/ui/EntityLink.vue";
import RowMenu from "@/components/admin/ui/RowMenu.vue";
import StatusChip from "@/components/admin/ui/StatusChip.vue";
import { formatExact, formatWhen, serverTimeIso } from "@/data/adminTime";
import { countLabel, groupByDiscipline, type DisciplineGroup } from "@/data/importFiles";

const props = defineProps<{
  files: ImportDTO[];
  /** Files per discipline over the whole list, not only the rows shown. */
  counts: Map<number, number>;
  /** An upload or a delete is on its way: actions wait. */
  locked: boolean;
}>();

const emit = defineEmits<{
  /** Upload a workbook that replaces the discipline's files. */
  replace: [group: DisciplineGroup<ImportDTO>];
  /** Upload a workbook next to the discipline's files. */
  add: [group: DisciplineGroup<ImportDTO>];
  delete: [file: ImportDTO];
}>();

const count = (n: number) => n.toLocaleString("en-US");
const time = (value: string) => ({ when: formatWhen(value), exact: formatExact(value), iso: serverTimeIso(value) });

const groups = computed(() =>
  groupByDiscipline(props.files).map(group => ({
    group,
    place: [group.projectName, group.hallName].filter(Boolean).join(" › "),
    /** All of the discipline's files, which a filter may show only part of. */
    held: props.counts.get(group.disciplineId) ?? group.files.length,
    latest: time(group.latest),
    files: group.files.map(file => ({ file, ...time(file.uploaded_at) })),
  })),
);
</script>

<template>
  <ul class="groups" role="list">
    <li v-for="entry in groups" :key="entry.group.disciplineId" class="group">
      <div class="group__head">
        <div class="group__title">
          <h3 class="group__name">
            <EntityLink section="projects" :id="entry.group.disciplineId">{{ entry.group.disciplineName }}</EntityLink>
          </h3>
          <StatusChip
            v-if="entry.held > 1"
            tone="warn"
            :title="`This discipline holds ${count(entry.held)} files. A label that is in more than one of them appears twice in Print.`"
          >
            {{ count(entry.held) }} files
          </StatusChip>
          <p class="group__place">{{ entry.place }}</p>
        </div>
        <!-- One file says all of this on its own line below. -->
        <p v-if="entry.held > 1" class="group__totals">
          {{ countLabel(entry.group.rows, "row") }}
          <template v-if="entry.group.files.length < entry.held"> in {{ count(entry.group.files.length) }} of {{ countLabel(entry.held, "file") }}</template>
          · latest <time :datetime="entry.latest.iso" :title="entry.latest.exact">{{ entry.latest.when }}</time>
        </p>
        <div class="group__actions">
          <Button
            label="Replace…"
            icon="pi pi-sync"
            severity="secondary"
            size="small"
            :disabled="locked"
            :aria-label="`Replace the files of ${entry.group.disciplineName}`"
            @click="emit('replace', entry.group)"
          />
          <Button
            label="Add file…"
            icon="pi pi-plus"
            severity="secondary"
            text
            size="small"
            :disabled="locked"
            :aria-label="`Add a file to ${entry.group.disciplineName}`"
            @click="emit('add', entry.group)"
          />
        </div>
      </div>

      <ul class="group__files" role="list">
        <li v-for="item in entry.files" :key="item.file.id" class="file" :class="`import-file--${item.file.id}`">
          <span class="file__name">{{ item.file.filename }}</span>
          <span class="file__facts">
            <span class="file__rows">{{ countLabel(item.file.rows, "row") }}</span>
            <span class="file__skipped">
              <template v-if="item.file.skipped">{{ count(item.file.skipped) }} skipped</template>
            </span>
            <span class="file__sheets">{{ countLabel(item.file.sheets, "sheet") }}</span>
            <time class="file__when" :datetime="item.iso" :title="item.exact">{{ item.when }}</time>
          </span>
          <span class="file__delete">
            <RowMenu
              :label="item.file.filename"
              :disabled="locked"
              :items="[{ label: 'Delete file', icon: 'pi pi-trash', danger: true, command: () => emit('delete', item.file) }]"
            />
          </span>
        </li>
      </ul>
    </li>
  </ul>
</template>

<style scoped>
.groups {
  container-type: inline-size;
  margin: 0;
  padding: 0;
  list-style: none;
}

.group {
  padding: 14px 18px 6px;
  border-top: 1px solid var(--tds-glass-edge);
}
.group:first-child {
  border-top: 0;
}

.group__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 16px;
}
.group__title {
  display: flex;
  flex: 1 1 16rem;
  flex-wrap: wrap;
  align-items: center;
  gap: 2px 10px;
  min-width: 0;
}
.group__name {
  min-width: 0;
  margin: 0;
  font-size: 16px;
  font-weight: 600;
  overflow-wrap: anywhere;
}
.group__place {
  flex-basis: 100%;
  margin: 0;
  font-size: 13.5px;
  color: var(--tds-ink-3);
  overflow-wrap: anywhere;
}
.group__totals {
  margin: 0;
  font-size: 13.5px;
  font-variant-numeric: tabular-nums;
  color: var(--tds-ink-2);
}
.group__actions {
  display: flex;
  flex: none;
  gap: 4px;
}

.group__files {
  margin: 8px 0 0;
  padding: 0;
  list-style: none;
}
/* One line per file: the name, four facts in columns that line up from file
   to file and from discipline to discipline, and the delete button. */
.file {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto 40px;
  align-items: center;
  gap: 0 12px;
  min-height: 44px;
  padding: 2px 0 2px 14px;
  border-top: 1px solid var(--tds-glass-edge);
  /* The rule that ties a file to its discipline. */
  box-shadow: inset 2px 0 0 var(--tds-glass-edge);
}
.file__name {
  font-weight: 500;
  overflow-wrap: anywhere;
}
.file__facts {
  display: grid;
  grid-template-columns: 7.5rem 7.5rem 5.5rem 8.5rem;
  gap: 0 12px;
  font-size: 13.5px;
  font-variant-numeric: tabular-nums;
  color: var(--tds-ink-2);
  text-align: right;
  white-space: nowrap;
}
.file__skipped {
  color: var(--tds-ink-3);
}
.file__when {
  color: var(--tds-ink-3);
}
.file__delete {
  justify-self: end;
}

/* Narrow: the facts run on under the name instead of standing in columns. */
@container (max-width: 859.98px) {
  .file {
    padding-block: 8px;
  }
  .file__name {
    grid-column: 1;
    grid-row: 1;
  }
  .file__facts {
    display: flex;
    grid-column: 1;
    grid-row: 2;
    flex-wrap: wrap;
    gap: 0 12px;
    text-align: left;
    white-space: normal;
  }
  .file__skipped:empty {
    display: none;
  }
  .file__delete {
    grid-column: 3;
    grid-row: 1 / span 2;
  }
}
@container (max-width: 559.98px) {
  .group__totals {
    flex-basis: 100%;
  }
}

@media (pointer: coarse) {
  .file {
    grid-template-columns: minmax(0, 1fr) auto 44px;
  }
}
</style>
