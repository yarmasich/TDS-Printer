<script setup lang="ts">
/**
 * Latest prints: the newest rows of the print log, whoever sent them. Each
 * row says when, what was on the label, where it was printed and by whom, and
 * how it went. `printLine` in data/adminOverview.ts decides the wording.
 *
 * A print row stores the names of its printer and template as they were, not
 * their ids, so those two link only when the name still leads to exactly one
 * of them.
 */
import { computed } from "vue";
import type { AdminPrintRow } from "@/api/types";
import AdminPanel from "@/components/admin/ui/AdminPanel.vue";
import EmptyState from "@/components/admin/ui/EmptyState.vue";
import EntityLink from "@/components/admin/ui/EntityLink.vue";
import SkeletonRows from "@/components/admin/ui/SkeletonRows.vue";
import StatusChip from "@/components/admin/ui/StatusChip.vue";
import { printLine } from "@/data/adminOverview";
import { formatExact, formatWhen, serverTimeIso } from "@/data/adminTime";

const props = defineProps<{
  /** `null` until the first overview has loaded. */
  rows: AdminPrintRow[] | null;
  printerIds: ReadonlyMap<string, number>;
  templateIds: ReadonlyMap<string, number>;
}>();

const lines = computed(() =>
  (props.rows ?? []).map(row => {
    const line = printLine(row);
    // "QR label" is what a QR print stores as its template; it is not one.
    const template = row.label_kind === "qr" || row.template_name === line.title ? "" : row.template_name.trim();
    const printer = row.printer_name.trim();
    return {
      row,
      line,
      when: formatWhen(row.ts),
      exact: formatExact(row.ts),
      iso: serverTimeIso(row.ts),
      project: row.project_name.trim(),
      template,
      templateId: template ? props.templateIds.get(template) : undefined,
      printer,
      printerId: printer ? props.printerIds.get(printer) : undefined,
      station: row.station_name.trim(),
    };
  }),
);
</script>

<template>
  <AdminPanel title="Latest prints" description="All sources">
    <template #actions><EntityLink section="history">Open history</EntityLink></template>

    <SkeletonRows v-if="!rows" :rows="5" />

    <EmptyState
      v-else-if="!rows.length"
      icon="pi pi-send"
      title="No prints yet"
      text="Labels sent from Print, Kiosk or an integration are listed here as they go out."
    />

    <div v-else class="prints-box">
      <ul class="prints" role="list">
        <li v-for="p in lines" :key="p.row.id" class="prints__row">
          <time class="prints__when" :datetime="p.iso" :title="p.exact">{{ p.when }}</time>

          <div class="prints__what">
            <p class="prints__title" :title="p.line.text || undefined">{{ p.line.title }}</p>
            <!-- One short phrase: "Nscale, S200X400VATY on WS1". -->
            <p v-if="p.project || p.template || p.printer" class="prints__sub">
              <template v-if="p.project">{{ p.project }}<template v-if="p.template">, </template></template>
              <EntityLink v-if="p.templateId !== undefined" class="prints__link--up" section="templates" :id="p.templateId">{{ p.template }}</EntityLink>
              <template v-else-if="p.template">{{ p.template }}</template>
              <template v-if="p.printer">
                {{ p.project || p.template ? " on " : "On " }}
                <EntityLink v-if="p.printerId !== undefined" class="prints__link--up" section="printers" :id="p.printerId">{{ p.printer }}</EntityLink>
                <template v-else>{{ p.printer }}</template>
              </template>
            </p>
            <p v-if="p.line.problem" class="prints__problem" :title="p.line.problem">{{ p.line.problem }}</p>
          </div>

          <div class="prints__who">
            <EntityLink
              v-if="p.station && p.row.station_id !== null"
              class="prints__link--down"
              section="stations"
              :id="p.row.station_id"
            >
              {{ p.station }}
            </EntityLink>
            <span v-else-if="p.station">{{ p.station }}</span>
            <span v-else-if="p.line.origin">{{ p.line.origin }}</span>
            <span v-else class="prints__none">No station</span>
            <span v-if="p.line.operator" class="prints__operator" :title="p.line.operator">{{ p.line.operator }}</span>
          </div>

          <StatusChip class="prints__chip" :tone="p.line.tone">{{ p.line.status }}</StatusChip>
        </li>
      </ul>
    </div>
  </AdminPanel>
</template>

<style scoped>
/* The list answers to the panel's own width: it sits beside Needs attention
   on a wide page and alone on a narrow one, in the same window. */
.prints-box {
  container-type: inline-size;
}

.prints {
  margin: 0;
  padding: 0;
  list-style: none;
}

/* Narrow: the label and its result on one line, what it was printed with and
   why it failed under them at full width, then who and when. The label
   shares its line with the chip only, however long the time is. */
.prints__row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  grid-template-areas:
    "title   title   chip"
    "sub     sub     sub"
    "problem problem problem"
    "who     when    when";
  align-items: center;
  column-gap: 12px;
  padding: 10px 2px;
  border-top: 1px solid var(--tds-glass-edge);
}
.prints__row:first-child {
  border-top: 0;
}
.prints__what {
  display: contents;
}

.prints__when {
  grid-area: when;
  justify-self: end;
  margin-top: 4px;
  font-size: 13.5px;
  font-variant-numeric: tabular-nums;
  color: var(--tds-ink-3);
  white-space: nowrap;
}

/* One line each, cut with an ellipsis. Clipped sideways only (where `clip`
   is known): a link's touch area reaches above or below its line and must
   not be cut off with the text. */
.prints__title,
.prints__sub {
  min-width: 0;
  margin: 0;
  overflow: hidden;
  overflow: clip visible;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.prints__title {
  grid-area: title;
  font-weight: 600;
}
.prints__sub {
  grid-area: sub;
  font-size: 13.5px;
  color: var(--tds-ink-3);
}
/* Why it failed is worth two lines; the whole text is in the hover. */
.prints__problem {
  display: -webkit-box;
  grid-area: problem;
  min-width: 0;
  margin: 0;
  overflow: hidden;
  font-size: 13.5px;
  color: var(--tds-danger);
  overflow-wrap: anywhere;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  line-clamp: 2;
}

.prints__who {
  display: flex;
  grid-area: who;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 0 8px;
  min-width: 0;
  margin-top: 4px;
}
.prints__who > * {
  min-width: 0;
  max-width: 100%;
  overflow: hidden;
  overflow: clip visible;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.prints__none,
.prints__operator {
  font-size: 13.5px;
  color: var(--tds-ink-3);
}

.prints__chip {
  grid-area: chip;
  justify-self: end;
}

/* Wide: four columns, and one grid for the whole list so the time and the
   result line up from row to row whatever they hold ("14:32" today,
   "Nov 18, 17:18" last month). */
@container (min-width: 460px) {
  .prints {
    display: grid;
    grid-template-columns: max-content minmax(0, 1.6fr) minmax(0, 1fr) max-content;
    column-gap: 12px;
  }
  .prints__row {
    grid-column: 1 / -1;
    grid-template-columns: subgrid;
    grid-template-areas: "when what who chip";
  }
  .prints__what {
    display: block;
    grid-area: what;
    min-width: 0;
  }
  .prints__when {
    justify-self: start;
    margin-top: 0;
  }
  /* The station over the operator, as two lines of one cell. */
  .prints__who {
    flex-direction: column;
    flex-wrap: nowrap;
    align-items: flex-start;
    gap: 0;
    margin-top: 0;
  }
}

/* Links on neighbouring lines (template and printer above, station below in
   the narrow layout). On a touch screen EntityLink centres a 44px tap area
   on a link's text, which would lay one link's area over the other's text;
   so each grows away from the other instead, 44px apiece. The offsets are
   set so that a station's area ends where the next row's links begin. */
@media (pointer: coarse) {
  a.prints__link--up::after {
    top: auto;
    bottom: -2px;
    transform: none;
  }
  a.prints__link--down::after {
    top: -3px;
    transform: none;
  }
}

/* Without subgrid each row lays out its own columns, so the two that hold
   text of varying length get a fixed width instead. */
@supports not (grid-template-columns: subgrid) {
  @container (min-width: 460px) {
    .prints__row {
      grid-template-columns: 7.5rem minmax(0, 1.6fr) minmax(0, 1fr) 6.5rem;
    }
  }
}
</style>
