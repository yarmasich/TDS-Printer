<script setup lang="ts">
/**
 * Recent imports: the newest label files, where each one went and how much
 * of it was read. The file opens Import filtered to its discipline; the
 * discipline opens in Projects.
 */
import { computed } from "vue";
import Button from "primevue/button";
import type { AdminOverview } from "@/api/types";
import AdminPanel from "@/components/admin/ui/AdminPanel.vue";
import EmptyState from "@/components/admin/ui/EmptyState.vue";
import EntityLink from "@/components/admin/ui/EntityLink.vue";
import SkeletonRows from "@/components/admin/ui/SkeletonRows.vue";
import { formatExact, formatWhen, serverTimeIso } from "@/data/adminTime";
import { useAdminNav } from "@/stores/adminNav";

const props = defineProps<{
  /** `null` until the first overview has loaded. */
  imports: AdminOverview["imports"] | null;
}>();

const nav = useAdminNav();

const count = (n: number) => n.toLocaleString("en-US");
const plural = (n: number, one: string) => `${count(n)} ${n === 1 ? one : `${one}s`}`;

const description = computed(() => {
  if (!props.imports?.recent.length) return undefined;
  const { total, recent } = props.imports;
  return total > recent.length ? `Latest ${count(recent.length)} of ${plural(total, "file")}` : plural(total, "file");
});

const rows = computed(() =>
  (props.imports?.recent ?? []).map(row => ({
    row,
    when: formatWhen(row.uploaded_at),
    exact: formatExact(row.uploaded_at),
    iso: serverTimeIso(row.uploaded_at),
    /** Project › Hall: the discipline follows as a link. */
    place: [row.project_name, row.data_hall_name].filter(Boolean),
  })),
);
</script>

<template>
  <AdminPanel title="Recent imports" :description="description">
    <template #actions><EntityLink section="import">Open import</EntityLink></template>

    <SkeletonRows v-if="!imports" :rows="3" />

    <EmptyState
      v-else-if="!imports.recent.length"
      icon="pi pi-upload"
      title="No label files yet"
      text="Import a workbook to load the labels of a discipline."
    >
      <template #actions>
        <Button label="Import labels" icon="pi pi-upload" severity="secondary" @click="nav.go({ section: 'import' })" />
      </template>
    </EmptyState>

    <div v-else class="imports-box">
      <ul class="imports" role="list">
        <li v-for="item in rows" :key="item.row.id" class="imports__row">
          <p class="imports__file">
            <EntityLink
              class="imports__link imports__link--up"
              section="import"
              :params="{ project: item.row.project_id, discipline: item.row.discipline_id }"
            >
              {{ item.row.filename }}
            </EntityLink>
          </p>
          <p class="imports__place">
            <template v-for="part in item.place" :key="part">{{ part }}<span class="imports__sep" aria-hidden="true"> › </span><span class="visually-hidden">, </span></template>
            <EntityLink class="imports__link imports__link--down" section="projects" :id="item.row.discipline_id">
              {{ item.row.discipline_name }}
            </EntityLink>
          </p>
          <span class="imports__counts">
            <span class="imports__rows">{{ plural(item.row.rows, "row") }}</span>
            <span class="imports__skipped">
              <template v-if="item.row.skipped">{{ count(item.row.skipped) }} skipped</template>
            </span>
          </span>
          <time class="imports__when" :datetime="item.iso" :title="item.exact">{{ item.when }}</time>
        </li>
      </ul>
    </div>
  </AdminPanel>
</template>

<style scoped>
/* The list answers to the panel's own width, in three steps. */
.imports-box {
  container-type: inline-size;
}

/* One grid for the list, so the numbers line up from file to file. */
.imports {
  display: grid;
  grid-template-columns: minmax(0, 1fr) max-content;
  column-gap: 16px;
  margin: 0;
  padding: 0;
  list-style: none;
}

/* Narrow: the file, where it went, then the counts and the time. */
.imports__row {
  display: grid;
  grid-column: 1 / -1;
  grid-template-columns: subgrid;
  grid-template-areas:
    "file   file"
    "place  place"
    "counts when";
  align-items: baseline;
  row-gap: 2px;
  padding: 10px 2px;
  border-top: 1px solid var(--tds-glass-edge);
}
.imports__row:first-child {
  border-top: 0;
}

.imports__file,
.imports__place {
  min-width: 0;
  margin: 0;
  overflow-wrap: anywhere;
}
.imports__file {
  grid-area: file;
}
.imports__place {
  grid-area: place;
  font-size: 13.5px;
  color: var(--tds-ink-3);
}
.imports__sep {
  color: var(--tds-ink-4);
}
/* One box per link, so a name that does not fit moves to the next line whole
   and a long file name wraps inside a single focus ring and tap area. */
a.imports__link {
  display: inline-block;
  max-width: 100%;
  vertical-align: top;
}

.imports__counts {
  display: flex;
  grid-area: counts;
  flex-wrap: wrap;
  gap: 0 12px;
  font-size: 13.5px;
  font-variant-numeric: tabular-nums;
}
.imports__rows {
  color: var(--tds-ink-2);
}
.imports__skipped {
  color: var(--tds-ink-3);
}
.imports__when {
  grid-area: when;
  justify-self: end;
  font-size: 13.5px;
  font-variant-numeric: tabular-nums;
  color: var(--tds-ink-3);
  white-space: nowrap;
}

/* Wide: room for the place beside the file. One line per file, five columns. */
@container (min-width: 880px) {
  .imports {
    grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr) max-content max-content max-content;
    column-gap: 24px;
  }
  .imports__row {
    grid-template-areas: none;
    row-gap: 0;
    padding-block: 11px;
  }
  .imports__file,
  .imports__place,
  .imports__when {
    grid-area: auto;
  }
  .imports__place {
    font-size: inherit;
  }
  /* The two counts become columns of their own. */
  .imports__counts {
    display: contents;
  }
  .imports__rows,
  .imports__skipped {
    justify-self: end;
    font-size: 15px;
    white-space: nowrap;
  }
}

/* In between, with a mouse: the counts and the time become columns beside
   the file, and the place stays under the file name. On a touch screen the
   narrow layout holds until there is room for the wide one: its third line
   is what keeps the two links of one row and the next 44px apart. */
@media (pointer: fine) {
  @container (min-width: 560px) and (max-width: 879.98px) {
    .imports {
      grid-template-columns: minmax(0, 1fr) max-content max-content max-content;
      column-gap: 24px;
    }
    .imports__row {
      grid-template-areas:
        "file  rows skipped when"
        "place rows skipped when";
      row-gap: 0;
    }
    .imports__counts {
      display: contents;
    }
    .imports__rows,
    .imports__skipped {
      justify-self: end;
      font-size: 15px;
      white-space: nowrap;
    }
    .imports__rows {
      grid-area: rows;
    }
    .imports__skipped {
      grid-area: skipped;
    }
  }
}

/* Two links on neighbouring lines. On a touch screen EntityLink centres a
   44px tap area on a link's text, which here would lay the discipline's area
   over the lower half of the file name. So each grows away from the other
   instead: the file upwards, the discipline downwards, 44px apiece. The rows
   stand a little further apart so that one row's discipline and the next
   row's file do not meet in between, and the list starts lower so the first
   file's area stays clear of the panel's own "Open import" link. */
@media (pointer: coarse) {
  .imports {
    margin-top: 16px;
  }
  .imports .imports__row {
    padding-block: 14px;
  }
  a.imports__link--up::after {
    top: auto;
    bottom: -1px;
    transform: none;
  }
  a.imports__link--down::after {
    top: -1px;
    transform: none;
  }
}

/* Without subgrid each row lays out its own columns, so the ones that hold
   numbers get a fixed width instead. */
@supports not (grid-template-columns: subgrid) {
  .imports__row {
    grid-template-columns: minmax(0, 1fr) max-content;
    column-gap: 16px;
  }
  @container (min-width: 880px) {
    .imports__row {
      grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr) 7rem 7.5rem 7.5rem;
      column-gap: 24px;
    }
  }
  @media (pointer: fine) {
    @container (min-width: 560px) and (max-width: 879.98px) {
      .imports__row {
        grid-template-columns: minmax(0, 1fr) 7rem 7.5rem 7.5rem;
        column-gap: 24px;
      }
    }
  }
}

.visually-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
</style>
