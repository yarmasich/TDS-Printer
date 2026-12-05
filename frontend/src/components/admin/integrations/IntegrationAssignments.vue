<script setup lang="ts">
/**
 * The printers an integration has assigned to each of its projects, read
 * only: the connected system writes them through the API. What the admin
 * comes here for is why a project cannot print, so the two causes the server
 * refuses a cable label request for are flagged on the row and can be
 * filtered to: no linked TDS project, and cable printers without a default.
 */
import { computed, ref, watch } from "vue";
import AdminPanel from "@/components/admin/ui/AdminPanel.vue";
import EmptyState from "@/components/admin/ui/EmptyState.vue";
import NoMatches from "@/components/admin/ui/NoMatches.vue";
import EntityLink from "@/components/admin/ui/EntityLink.vue";
import SearchField from "@/components/admin/ui/SearchField.vue";
import SegmentedControl from "@/components/admin/ui/SegmentedControl.vue";
import StatusChip from "@/components/admin/ui/StatusChip.vue";
import {
  assignmentCounts, assignmentRows, filterAssignments,
  type AssignmentFilter, type AssignmentPrinter, type AssignmentRow, type Integration,
} from "@/data/integrationView";

const props = defineProps<{
  integration: Integration;
  /** TDS projects, for the name behind a linked project's number. */
  projects: readonly { id: number; name: string }[];
}>();

const search = ref("");
const filter = ref<AssignmentFilter>("all");

const rows = computed(() => assignmentRows(props.integration, props.projects));
const counts = computed(() => assignmentCounts(rows.value));
const visible = computed(() => filterAssignments(rows.value, search.value, filter.value));

/** "All" and whichever problems exist; a filter that would show nothing is not offered. */
const filters = computed(() => {
  const options: { value: AssignmentFilter; label: string; count: number }[] = [
    { value: "all", label: "All", count: counts.value.all },
  ];
  if (counts.value.unbound) options.push({ value: "unbound", label: "Not linked", count: counts.value.unbound });
  if (counts.value.no_default) options.push({ value: "no_default", label: "No default", count: counts.value.no_default });
  return options;
});

function clear() {
  search.value = "";
  filter.value = "all";
}

// Another integration is another list: its filter starts clean.
watch(() => props.integration.id, clear);
// A refresh can fix the last flagged project; the filter that showed it goes with it.
watch(filters, options => {
  if (!options.some(option => option.value === filter.value)) filter.value = "all";
});

const description = computed(() => {
  const n = rows.value.length;
  return n ? `${props.integration.name} · ${n.toLocaleString("en-US")} ${n === 1 ? "project" : "projects"}` : props.integration.name;
});

/** The admin's one "nothing matches" state (NoMatches.vue). */
const noMatch = computed(() => ({
  things: { one: "project", many: "projects" },
  query: search.value,
  filter: filter.value === "all" ? "" : filters.value.find(option => option.value === filter.value)?.label,
}));

/** The two printer columns of a row. A missing default matters for cable labels only: a QR request always names its printer. */
function purposes(row: AssignmentRow): { key: string; label: string; printers: AssignmentPrinter[]; noDefault: boolean }[] {
  return [
    { key: "cable", label: "Cable labels", printers: row.cable, noDefault: row.noCableDefault },
    { key: "qr", label: "QR labels", printers: row.qr, noDefault: false },
  ];
}
</script>

<template>
  <AdminPanel title="Project assignments" :description="description" flush>
    <p v-if="rows.length" class="assign-note">
      {{ integration.name }} sets these through the API, so they can’t be edited here; in FloorHub they are under Label
      printers. A cable label request is refused when its project is not linked to a TDS project, or when it names no
      printer and the project has no default. QR assignments are configuration only; Inventory printing is a separate
      step.
    </p>

    <EmptyState
      v-if="!rows.length"
      icon="pi pi-sitemap"
      title="No projects assigned yet"
      :text="`Scoped printing is unavailable until ${integration.name} assigns a printer to a project.`"
    />

    <template v-else>
      <div class="assign-toolbar">
        <SearchField v-model="search" placeholder="Filter by project or printer" label="Filter project assignments" />
        <SegmentedControl v-if="filters.length > 1" v-model="filter" :options="filters" label="Show project assignments" />
      </div>

      <NoMatches v-if="!visible.length" v-bind="noMatch" @clear="clear" />

      <div v-else class="assign-box">
        <!-- Column titles for the wide layout. Hidden from assistive tech: every
             cell carries its own label, which is also what a narrow row shows. -->
        <div class="assign-head" aria-hidden="true">
          <span>Project</span><span>TDS project</span><span>Cable labels</span><span>QR labels</span>
        </div>
        <ul class="assign" role="list">
          <li v-for="row in visible" :key="row.id" class="assign__row">
            <div class="assign__project">
              <p class="assign__title">{{ row.heading }}</p>
              <p class="assign__sub">{{ row.id }}</p>
              <p class="assign__sub">Revision {{ row.revision }}</p>
            </div>

            <div class="assign__cell">
              <span class="assign__label">TDS project</span>
              <div class="assign__value">
                <span v-if="row.project" class="assign__link">
                  <EntityLink section="projects" :params="{ project: row.project.id }">{{ row.project.name }}</EntityLink>
                </span>
                <span v-else class="assign__plain assign__unlinked">
                  <StatusChip tone="warn" icon="pi pi-exclamation-triangle">Not linked</StatusChip>
                  <span class="assign__why">Cable label requests are refused.</span>
                </span>
              </div>
            </div>

            <div v-for="purpose in purposes(row)" :key="purpose.key" class="assign__cell">
              <span class="assign__label">{{ purpose.label }}</span>
              <div class="assign__value">
                <ul v-if="purpose.printers.length" class="assign__printers" role="list">
                  <li v-for="printer in purpose.printers" :key="printer.id" class="assign__printer">
                    <EntityLink v-if="printer.known" section="printers" :id="printer.id">{{ printer.name }}</EntityLink>
                    <span v-else>{{ printer.name }}</span>
                    <StatusChip v-if="printer.isDefault" tone="accent">Default</StatusChip>
                  </li>
                </ul>
                <span v-else class="assign__plain assign__none">None assigned</span>
                <span v-if="purpose.noDefault" class="assign__why" title="A request that names no printer is refused.">
                  <StatusChip tone="muted">No default</StatusChip>
                  <span class="assign__hidden">: a request that names no printer is refused.</span>
                </span>
              </div>
            </div>
          </li>
        </ul>
      </div>
    </template>
  </AdminPanel>
</template>

<style scoped>
.assign-note {
  max-width: 96ch;
  margin: 0;
  padding: 0 18px 12px;
  font-size: 13.5px;
  color: var(--tds-ink-3);
}

.assign-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  padding: 0 18px 12px;
}

/* The rows answer to the panel's own width. */
.assign-box {
  container-type: inline-size;
}
.assign {
  margin: 0;
  padding: 0;
  list-style: none;
}

/* Narrow: the project, then one labelled line per column. */
.assign-head {
  display: none;
}
.assign__row {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 10px 24px;
  padding: 14px 18px;
  border-top: 1px solid var(--tds-glass-edge);
}
.assign__row:hover {
  background-color: var(--admin-row-hover);
}

.assign__project,
.assign__value {
  min-width: 0;
}
.assign__title {
  margin: 0;
  font-weight: 600;
  overflow-wrap: anywhere;
}
.assign__sub {
  margin: 1px 0 0;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  color: var(--tds-ink-3);
  overflow-wrap: anywhere;
}

.assign__cell {
  display: grid;
  grid-template-columns: 7rem minmax(0, 1fr);
  align-items: baseline;
  gap: 2px 12px;
  min-width: 0;
}
.assign__label {
  font-size: 13.5px;
  color: var(--tds-ink-3);
}
.assign__value {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
}
.assign__link {
  min-width: 0;
  max-width: 100%;
}
.assign__unlinked {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
}
.assign__why {
  font-size: 13px;
  color: var(--tds-ink-3);
}
.assign__none {
  color: var(--tds-ink-3);
}

.assign__printers {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
  max-width: 100%;
  margin: 0;
  padding: 0;
  list-style: none;
}
.assign__printer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 2px 8px;
  min-width: 0;
}

/* Read with the chip by a screen reader; sighted readers have the note above the list. */
.assign__hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}

/* Wide: a table. The titles sit in a row of their own and the cell labels go
   out of sight (they stay for a screen reader). */
@container (min-width: 760px) {
  .assign-head,
  .assign__row {
    display: grid;
    grid-template-columns: minmax(0, 1.5fr) minmax(0, 0.9fr) minmax(0, 1.15fr) minmax(0, 1.15fr);
    gap: 0 24px;
  }
  .assign-head {
    padding: 4px 18px 10px;
    font-size: 13.5px;
    font-weight: 500;
    color: var(--tds-ink-3);
  }
  .assign__row {
    align-items: start;
    padding-block: 12px;
  }
  .assign__cell {
    display: block;
    position: relative;
  }
  .assign__label {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
}

/* On a touch screen every link gets a 44px line of its own, so the tap areas
   EntityLink centres on the names of neighbouring lines never overlap. */
@media (pointer: coarse) {
  .assign__printers {
    gap: 0;
  }
  .assign__printer,
  .assign__link {
    display: flex;
    align-items: center;
    min-height: 44px;
  }
  .assign__cell {
    align-items: center;
  }
  /* In the table a link's text sits in the middle of its 44px line; plain
     text beside it starts at the same height instead of 11px above. */
  @container (min-width: 760px) {
    .assign__project,
    .assign__plain {
      padding-top: 11px;
    }
  }
}
</style>
