<script setup lang="ts">
/**
 * Operator totals: who sent how much in the period, counted by the server
 * over every attempt (not over the entries that happen to be loaded). One
 * row per identity: the same name appears twice when it was once typed and
 * once read from a badge, and the chip beside it says which is which.
 *
 * "Show entries" turns a row into the operator filter of the log.
 */
import { computed, ref } from "vue";
import Button from "primevue/button";
import EmptyState from "@/components/admin/ui/EmptyState.vue";
import SkeletonRows from "@/components/admin/ui/SkeletonRows.vue";
import StatusChip from "@/components/admin/ui/StatusChip.vue";
import { formatExact, formatWhen, serverTimeIso } from "@/data/adminTime";
import { operatorRows, periodPhrase, sortOperatorRows, type HistoryPeriod, type OperatorSortField, type OperatorSummary } from "@/data/history";

/** Rows shown before "Show all": a year of history can hold hundreds of names. */
const FIRST_ROWS = 25;

const props = defineProps<{
  people: OperatorSummary[];
  /** No load has succeeded yet. */
  pending: boolean;
  refreshing: boolean;
  period: HistoryPeriod;
  /** A project, station or operator filter is on. */
  filtered: boolean;
}>();

const emit = defineEmits<{
  /** Show this operator's entries; the value is the stored name. */
  show: [operator: string];
  "clear-filters": [];
  "all-time": [];
}>();

const sortField = ref<OperatorSortField>("sent");
const sortOrder = ref<1 | -1>(-1);
const expanded = ref(false);

const COLUMNS: readonly { field: OperatorSortField; label: string; numeric: boolean }[] = [
  { field: "name", label: "Operator", numeric: false },
  { field: "sent", label: "Sent", numeric: true },
  { field: "errors", label: "Not sent", numeric: true },
  { field: "uncertain", label: "Unconfirmed", numeric: true },
  { field: "denied", label: "Refused", numeric: true },
  { field: "attempts", label: "Attempts", numeric: true },
  { field: "lastAt", label: "Last attempt", numeric: false },
];

const sorted = computed(() => sortOperatorRows(operatorRows(props.people), sortField.value, sortOrder.value));
const rows = computed(() =>
  (expanded.value ? sorted.value : sorted.value.slice(0, FIRST_ROWS)).map(row => ({
    ...row,
    when: formatWhen(row.lastAt),
    exact: formatExact(row.lastAt),
    iso: serverTimeIso(row.lastAt),
  })),
);

/** A new column starts with its largest first, a name with A; the same column again flips. */
function sortBy(field: OperatorSortField) {
  if (sortField.value === field) {
    sortOrder.value = sortOrder.value === 1 ? -1 : 1;
  } else {
    sortField.value = field;
    sortOrder.value = field === "name" ? 1 : -1;
  }
}
const ariaSort = (field: OperatorSortField) =>
  sortField.value !== field ? "none" : sortOrder.value === 1 ? "ascending" : "descending";
const sortIcon = (field: OperatorSortField) =>
  sortField.value === field && sortOrder.value === 1 ? "pi pi-arrow-up" : "pi pi-arrow-down";

const n = (value: number) => value.toLocaleString("en-US");

const emptyTitle = computed(() => {
  if (props.filtered) return "No print attempts match these filters";
  const phrase = periodPhrase(props.period);
  return phrase ? `No print attempts ${phrase}` : "Nothing has been printed yet";
});
</script>

<template>
  <div class="ops" :aria-busy="refreshing">
    <SkeletonRows v-if="pending" :rows="5" />

    <EmptyState
      v-else-if="!people.length"
      icon="pi pi-users"
      :title="emptyTitle"
      text="Operators are listed here once they have sent a label in the period."
    >
      <template v-if="filtered || period !== 'all'" #actions>
        <Button v-if="filtered" label="Clear filters" icon="pi pi-filter-slash" severity="secondary" @click="emit('clear-filters')" />
        <Button v-if="period !== 'all'" label="Show all time" severity="secondary" @click="emit('all-time')" />
      </template>
    </EmptyState>

    <template v-else>
      <div class="ops__table" role="table" aria-label="Print attempts by operator" :aria-rowcount="sorted.length + 1">
        <div class="ops__group" role="rowgroup">
          <div class="ops__row ops__row--head" role="row">
            <span
              v-for="column in COLUMNS"
              :key="column.field"
              role="columnheader"
              :aria-sort="ariaSort(column.field)"
              :class="{ 'ops__num': column.numeric }"
            >
              <button type="button" class="ops__sort" :class="{ 'ops__sort--on': sortField === column.field, 'ops__sort--num': column.numeric }" @click="sortBy(column.field)">
                <span>{{ column.label }}</span>
                <i :class="sortIcon(column.field)" aria-hidden="true" />
              </button>
            </span>
            <span role="columnheader"><span class="ops__sr">Entries</span></span>
          </div>
        </div>
        <div class="ops__group" role="rowgroup">
          <div v-for="row in rows" :key="row.key" class="ops__row ops__row--entry" role="row">
            <div class="ops__who" role="cell">
              <span v-if="row.name" class="ops__name" :title="row.name">{{ row.name }}</span>
              <span v-else class="ops__none">No operator recorded</span>
              <StatusChip v-if="row.name" class="ops__chip" :tone="row.identity.tone">{{ row.identity.label }}</StatusChip>
              <span v-if="row.employeeId" class="ops__id" :title="`Employee ID ${row.employeeId}`">ID {{ row.employeeId }}</span>
            </div>
            <div class="ops__stat ops__stat--sent ops__num" role="cell"><span class="ops__cap">Sent</span>{{ n(row.sent) }}</div>
            <div class="ops__stat ops__stat--errors ops__num" :class="{ 'ops__bad': row.errors }" role="cell"><span class="ops__cap">Not sent</span>{{ n(row.errors) }}</div>
            <div class="ops__stat ops__stat--uncertain ops__num" :class="{ 'ops__warn': row.uncertain }" role="cell"><span class="ops__cap">Unconfirmed</span>{{ n(row.uncertain) }}</div>
            <div class="ops__stat ops__stat--denied ops__num" role="cell"><span class="ops__cap">Refused</span>{{ n(row.denied) }}</div>
            <div class="ops__attempts ops__num" role="cell">{{ n(row.attempts) }}<span class="ops__cap ops__cap--after">{{ row.attempts === 1 ? "attempt" : "attempts" }}</span></div>
            <div class="ops__last" role="cell"><span class="ops__cap">Last</span><time :datetime="row.iso" :title="row.exact">{{ row.when }}</time></div>
            <div class="ops__act" role="cell">
              <Button
                label="Show entries"
                severity="secondary"
                text
                size="small"
                :aria-label="`Show entries of ${row.name || 'attempts with no operator recorded'}${row.name ? ` (${row.identity.label})` : ''}`"
                @click="emit('show', row.filter)"
              />
            </div>
          </div>
        </div>
      </div>

      <footer class="ops__foot">
        <p class="ops__summary" role="status">
          {{ n(sorted.length) }} {{ sorted.length === 1 ? "operator" : "operators" }} · counted over the whole period, every result
        </p>
        <Button
          v-if="sorted.length > FIRST_ROWS"
          :label="expanded ? `Show the first ${FIRST_ROWS}` : `Show all ${n(sorted.length)}`"
          severity="secondary"
          size="small"
          @click="expanded = !expanded"
        />
      </footer>
    </template>
  </div>
</template>

<style scoped>
.ops {
  container-type: inline-size;
  position: relative;
}
.ops[aria-busy="true"] .ops__table {
  opacity: 0.6;
}

.ops__group {
  display: contents;
}
.ops__num {
  font-variant-numeric: tabular-nums;
}

/* ── narrow: a card per operator ────────────────────────────────────────── */

/* No column titles: a card captions its own numbers. Removed rather than
   hidden, because the titles are buttons and a hidden button still takes
   focus. Cards keep the order the table was last sorted in. */
.ops__row--head {
  display: none;
}

/* Four numbers across, spread over the card; under them the total and the
   last attempt, with the way into the log beside both. */
.ops__row--entry {
  display: grid;
  grid-template-columns: repeat(4, auto);
  grid-template-areas:
    "who      who      who       who"
    "sent     errors   uncertain denied"
    "attempts attempts act       act"
    "last     last     act       act";
  align-items: center;
  justify-content: space-between;
  gap: 0 12px;
  padding: 12px var(--admin-panel-inset, 18px);
  border-top: 1px solid var(--tds-glass-edge);
}
.ops__group:nth-child(2) > .ops__row--entry:first-child {
  border-top: 0;
}

.ops__who {
  display: flex;
  grid-area: who;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 10px;
  min-width: 0;
  margin-bottom: 8px;
}
.ops__name {
  min-width: 0;
  overflow: hidden;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ops__none,
.ops__id {
  color: var(--tds-ink-3);
}
.ops__id {
  font-size: 13px;
}

.ops__stat {
  display: flex;
  flex-direction: column;
  margin-bottom: 8px;
  font-weight: 600;
}
.ops__stat--sent { grid-area: sent; }
.ops__stat--errors { grid-area: errors; }
.ops__stat--uncertain { grid-area: uncertain; }
.ops__stat--denied { grid-area: denied; }
.ops__cap {
  font-size: 12.5px;
  font-weight: 400;
  color: var(--tds-ink-3);
}
.ops__bad {
  color: var(--tds-danger);
}
.ops__warn {
  color: var(--tds-warn);
}

.ops__attempts,
.ops__last {
  font-size: 13.5px;
  color: var(--tds-ink-3);
  white-space: nowrap;
}
.ops__attempts {
  grid-area: attempts;
}
.ops__cap--after {
  margin-left: 4px;
  font-size: inherit;
}
.ops__last {
  display: flex;
  grid-area: last;
  gap: 4px;
  font-variant-numeric: tabular-nums;
}
.ops__last .ops__cap {
  font-size: inherit;
}
.ops__act {
  grid-area: act;
  justify-self: end;
}

.ops__sr {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}

/* ── wide: a table ──────────────────────────────────────────────────────── */

@container (min-width: 860px) {
  .ops__table {
    display: grid;
    grid-template-columns: minmax(0, 1fr) repeat(5, minmax(5.5rem, max-content)) max-content max-content;
    column-gap: 24px;
  }
  .ops__row--head,
  .ops__row--entry {
    display: grid;
    grid-column: 1 / -1;
    grid-template-columns: subgrid;
    grid-template-areas: none;
    align-items: center;
    justify-content: normal;
    /* `normal`: a subgrid then takes the table's own column gap. */
    gap: normal;
    padding: 9px var(--admin-panel-inset, 18px);
  }
  .ops__row--head {
    padding-block: 4px;
  }
  .ops__group:nth-child(2) > .ops__row--entry:first-child {
    border-top: 1px solid var(--tds-glass-edge);
  }
  .ops__row--entry:hover {
    background-color: var(--admin-row-hover);
  }
  .ops__row--entry > * {
    grid-area: auto;
  }

  .ops__num {
    justify-self: end;
    text-align: right;
  }
  .ops__who,
  .ops__stat {
    margin-bottom: 0;
  }
  .ops__stat {
    display: block;
    font-weight: 400;
  }
  .ops__cap {
    display: none;
  }
  .ops__attempts,
  .ops__last {
    font-size: inherit;
    color: var(--tds-ink);
  }
  .ops__attempts {
    font-weight: 600;
  }
}

@supports not (grid-template-columns: subgrid) {
  @container (min-width: 860px) {
    .ops__table {
      display: block;
    }
    .ops__row--head,
    .ops__row--entry {
      grid-template-columns: minmax(0, 1fr) repeat(5, 6.5rem) 9rem 7.5rem;
      column-gap: 20px;
    }
  }
}

/* A column title is the button that sorts by it. */
.ops__sort {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 36px;
  border-radius: 6px;
  color: var(--tds-ink-3);
  font-size: 13.5px;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
}
/* Over a column of numbers the arrow goes in front, so the title ends where
   the numbers end. */
.ops__sort--num {
  flex-direction: row-reverse;
}
/* The arrow shows on the sorted column, and on the others when pointed at. */
.ops__sort i {
  font-size: 12px;
  opacity: 0;
}
.ops__sort:hover,
.ops__sort:focus-visible {
  color: var(--tds-ink-2);
}
.ops__sort:hover i,
.ops__sort:focus-visible i {
  opacity: 0.6;
}
.ops__sort--on,
.ops__sort--on:hover,
.ops__sort--on:focus-visible {
  color: var(--tds-accent-ink);
}
.ops__sort--on i,
.ops__sort--on:hover i,
.ops__sort--on:focus-visible i {
  opacity: 1;
}
@media (pointer: coarse) {
  .ops__sort {
    min-height: 44px;
  }
}

/* ── footer ─────────────────────────────────────────────────────────────── */

.ops__foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 16px;
  min-height: 52px;
  padding: 8px var(--admin-panel-inset, 18px);
  border-top: 1px solid var(--tds-glass-edge);
}
.ops__summary {
  margin: 0;
  font-size: 13.5px;
  font-variant-numeric: tabular-nums;
  color: var(--tds-ink-3);
}
</style>
