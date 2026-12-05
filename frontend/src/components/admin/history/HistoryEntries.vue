<script setup lang="ts">
/**
 * The log itself: one row per print attempt, newest first. A row says when,
 * what was on the label, who sent it, from which station to which printer,
 * and how it went; the rest of an entry opens in a side sheet.
 *
 * Below 860px of its own width a row becomes a card with the same fields.
 * The table is built from ARIA roles on a grid, not from <table>, so that
 * the change of layout does not take the table semantics with it.
 *
 * The server sends the newest `limit` entries; search and pages work on
 * those, and the footer says when there are more than were loaded.
 */
import { computed, useTemplateRef } from "vue";
import Button from "primevue/button";
import EmptyState from "@/components/admin/ui/EmptyState.vue";
import NoMatches from "@/components/admin/ui/NoMatches.vue";
import EntityLink from "@/components/admin/ui/EntityLink.vue";
import SkeletonRows from "@/components/admin/ui/SkeletonRows.vue";
import StatusChip from "@/components/admin/ui/StatusChip.vue";
import { formatExact, formatWhen, serverTimeIso } from "@/data/adminTime";
import { entryLinks, historyRow, loadedWindow, periodPhrase, searchEntries, type HistoryEntry, type HistoryPeriod } from "@/data/history";
import { useHistoryLookups, type NamedId } from "./lookups";

const PAGE_SIZE = 20;

const props = defineProps<{
  /** The loaded entries, newest first. */
  entries: HistoryEntry[];
  search: string;
  /** No load has succeeded yet. */
  pending: boolean;
  /** A reload is running over the entries on screen. */
  refreshing: boolean;
  /** Attempts that match the filters in all; `null` until the summary is in. */
  total: number | null;
  limit: number;
  period: HistoryPeriod;
  /** A project, station, operator or result filter is on. */
  filtered: boolean;
  projects: readonly NamedId[] | null;
  stations: readonly NamedId[] | null;
  templates: readonly NamedId[];
}>();

const page = defineModel<number>("page", { required: true });

const emit = defineEmits<{
  open: [entry: HistoryEntry];
  /** Ask the server for a longer list. */
  more: [limit: number];
  "clear-filters": [];
  "clear-search": [];
  "all-time": [];
}>();

const lookups = useHistoryLookups({
  projects: () => props.projects,
  stations: () => props.stations,
  templates: () => props.templates,
});

const found = computed(() => searchEntries(props.entries, props.search));
const searching = computed(() => props.search.trim() !== "");
const pageCount = computed(() => Math.max(1, Math.ceil(found.value.length / PAGE_SIZE)));
/** The page on screen: the asked one, kept inside what a shorter list still has. */
const current = computed(() => Math.min(Math.max(1, page.value), pageCount.value));
const first = computed(() => (current.value - 1) * PAGE_SIZE);

const rows = computed(() =>
  found.value.slice(first.value, first.value + PAGE_SIZE).map(entry => {
    const row = historyRow(entry);
    const station = entry.station_name.trim();
    return {
      entry,
      row,
      links: entryLinks(entry, lookups.value),
      when: formatWhen(entry.ts),
      exact: formatExact(entry.ts),
      iso: serverTimeIso(entry.ts),
      station,
      printer: entry.printer_name.trim(),
      // An API print has no station; say so instead of leaving the cell blank.
      origin: !station && row.identity.label === "API key" ? "API" : "",
      context: [entry.project_name.trim(), row.qr ? "" : entry.template_name.trim()].filter(Boolean).join(" · "),
    };
  }),
);

const loaded = computed(() => loadedWindow(props.entries.length, props.total ?? props.entries.length, props.limit));

const n = (value: number) => value.toLocaleString("en-US");
const plural = (value: number, one: string, many: string) => `${n(value)} ${value === 1 ? one : many}`;

/** "1–20 of the 200 newest entries · 524 in all". */
const summary = computed(() => {
  const count = found.value.length;
  const range = count > PAGE_SIZE ? `${n(first.value + 1)}–${n(Math.min(first.value + PAGE_SIZE, count))} of ` : "";
  if (searching.value) return `${range}${plural(count, "match", "matches")} in ${plural(props.entries.length, "loaded entry", "loaded entries")}`;
  if (loaded.value.hidden) return `${range}the ${n(count)} newest entries · ${n(loaded.value.total)} in all`;
  return `${range}${plural(count, "entry", "entries")}`;
});

const emptyTitle = computed(() => {
  if (props.filtered) return "No print attempts match these filters";
  const phrase = periodPhrase(props.period);
  return phrase ? `No print attempts ${phrase}` : "Nothing has been printed yet";
});
const emptyText = computed(() => {
  // Only the filters that are on: "the project, station, operator and result" was untrue with one of them.
  if (props.filtered) return "Nothing in this period matches the filters you chose.";
  return props.period === "all"
    ? "Labels sent from Print, Kiosk, QR labels or an integration are listed here as they go out."
    : "Older attempts are outside this period.";
});

const top = useTemplateRef<HTMLElement>("top");

function go(to: number) {
  page.value = Math.min(Math.max(1, to), pageCount.value);
  // The pager is under the rows; the next page starts above it.
  const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  top.value?.scrollIntoView({ block: "nearest", behavior: reduced ? "auto" : "smooth" });
}

/** A click anywhere on a row opens it, unless it was on a link or a button, or ended a text selection. */
function rowClick(event: MouseEvent, entry: HistoryEntry) {
  if ((event.target as Element | null)?.closest("a, button")) return;
  if (window.getSelection()?.toString()) return;
  emit("open", entry);
}
</script>

<template>
  <div ref="top" class="entries" :aria-busy="refreshing">
    <SkeletonRows v-if="pending" :rows="8" />

    <EmptyState v-else-if="!entries.length" icon="pi pi-history" :title="emptyTitle" :text="emptyText">
      <template v-if="filtered || period !== 'all'" #actions>
        <Button v-if="filtered" label="Clear filters" icon="pi pi-filter-slash" severity="secondary" @click="emit('clear-filters')" />
        <Button v-if="period !== 'all'" label="Show all time" severity="secondary" @click="emit('all-time')" />
      </template>
    </EmptyState>

    <NoMatches
      v-else-if="!found.length"
      :things="{ one: 'loaded entry', many: 'loaded entries' }"
      :query="search"
      :note="loaded.hidden ? `${plural(loaded.hidden, 'older entry is', 'older entries are')} not loaded.` : ''"
      @clear="emit('clear-search')"
    >
      <template #actions>
        <Button
          v-if="loaded.nextLimit"
          :label="`Load ${n(loaded.nextLimit - limit)} more`"
          severity="secondary"
          :loading="refreshing"
          @click="emit('more', loaded.nextLimit)"
        />
      </template>
    </NoMatches>

    <template v-else>
      <div class="entries__table" role="table" aria-label="Print attempts, newest first" :aria-rowcount="found.length + 1">
        <div class="entries__group" role="rowgroup">
          <div class="entries__row entries__row--head" role="row" aria-rowindex="1">
            <span role="columnheader">When</span>
            <span role="columnheader">Label</span>
            <span role="columnheader">Operator</span>
            <span role="columnheader">Station and printer</span>
            <span role="columnheader">Result</span>
            <span role="columnheader"><span class="entries__sr">Details</span></span>
          </div>
        </div>
        <div class="entries__group" role="rowgroup">
          <div
            v-for="(r, index) in rows"
            :key="r.entry.id"
            class="entries__row entries__row--entry"
            role="row"
            :aria-rowindex="first + index + 2"
            :data-history-entry="r.entry.id"
            @click="rowClick($event, r.entry)"
          >
            <div class="entries__when" role="cell">
              <time :datetime="r.iso" :title="r.exact">{{ r.when }}</time>
              <span class="entries__id">#{{ r.entry.id }}</span>
            </div>

            <div class="entries__label" role="cell">
              <p class="entries__title" :title="r.row.title">{{ r.row.title }}</p>
              <p v-if="r.row.detail" class="entries__detail" :title="r.row.detail">{{ r.row.detail }}</p>
              <p v-if="r.row.problem" class="entries__problem" :title="r.row.problem">{{ r.row.problem }}</p>
            </div>

            <div class="entries__who" role="cell">
              <span v-if="r.row.operator" class="entries__name" :title="r.row.operator">{{ r.row.operator }}</span>
              <span v-else class="entries__none entries__nobody"><span class="entries__card-only">operator </span>not recorded</span>
              <span v-if="r.row.operator" class="entries__sub">{{ r.row.identity.label }}</span>
            </div>

            <div class="entries__where" role="cell">
              <p class="entries__place">
                <EntityLink v-if="r.station && r.links.station !== null" section="stations" :id="r.links.station">{{ r.station }}</EntityLink>
                <span v-else-if="r.station">{{ r.station }}</span>
                <span v-else-if="r.origin">{{ r.origin }}</span>
                <span v-else class="entries__none">No station</span>
                <template v-if="r.printer">
                  <span class="entries__dot" aria-hidden="true">·</span>
                  <EntityLink v-if="r.links.printer !== null" section="printers" :id="r.links.printer">{{ r.printer }}</EntityLink>
                  <span v-else>{{ r.printer }}</span>
                </template>
              </p>
              <p v-if="r.context" class="entries__sub" :title="r.context">{{ r.context }}</p>
            </div>

            <div class="entries__result" role="cell">
              <StatusChip :tone="r.row.tone">{{ r.row.status }}</StatusChip>
            </div>

            <div class="entries__open" role="cell">
              <Button
                icon="pi pi-angle-right"
                severity="secondary"
                text
                rounded
                :aria-label="`Open entry #${r.entry.id}: ${r.row.title}`"
                @click="emit('open', r.entry)"
              />
            </div>
          </div>
        </div>
      </div>

      <footer class="entries__foot">
        <p class="entries__summary" role="status">{{ summary }}</p>
        <p class="entries__tz">Times are in your local time zone.</p>
        <Button
          v-if="loaded.nextLimit"
          class="entries__more"
          :label="`Load ${n(loaded.nextLimit - limit)} more`"
          icon="pi pi-angle-double-down"
          severity="secondary"
          size="small"
          :loading="refreshing"
          @click="emit('more', loaded.nextLimit)"
        />
        <p v-else-if="loaded.hidden" class="entries__limit">
          The list holds {{ n(limit) }} entries at most. Narrow the period or the filters to reach older ones.
        </p>
        <nav v-if="pageCount > 1" class="entries__pager" aria-label="Pages of entries">
          <Button icon="pi pi-angle-left" severity="secondary" text rounded aria-label="Previous page" :disabled="current <= 1" @click="go(current - 1)" />
          <span class="entries__page">Page {{ n(current) }} of {{ n(pageCount) }}</span>
          <Button icon="pi pi-angle-right" severity="secondary" text rounded aria-label="Next page" :disabled="current >= pageCount" @click="go(current + 1)" />
        </nav>
      </footer>
    </template>
  </div>
</template>

<style scoped>
/* A size container: the rows answer to the panel's width, which the rail
   changes by 176px in the same window. */
.entries {
  container-type: inline-size;
  position: relative;
  /* Clear of the top bar when a page change scrolls the list into view. */
  scroll-margin-top: 96px;
}
.entries[aria-busy="true"] .entries__table {
  opacity: 0.6;
}

.entries p {
  margin: 0;
}

/* ── narrow: a card per attempt ─────────────────────────────────────────── */

.entries__group {
  display: contents;
}
/* The column titles stay for a screen reader; a card labels itself. */
.entries__row--head {
  position: absolute;
  top: 0;
  left: 0;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}

.entries__row--entry {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  grid-template-areas:
    "label result"
    "where where"
    "who   open"
    "when  open";
  align-items: center;
  gap: 2px 12px;
  padding: 12px var(--admin-panel-inset, 18px);
  border-top: 1px solid var(--tds-glass-edge);
  cursor: pointer;
}
.entries__group:nth-child(2) > .entries__row--entry:first-child {
  border-top: 0;
}
.entries__row--entry:hover {
  background-color: var(--admin-row-hover);
}

.entries__when {
  display: flex;
  grid-area: when;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 0 8px;
  font-size: 13.5px;
  font-variant-numeric: tabular-nums;
  color: var(--tds-ink-3);
  white-space: nowrap;
}
.entries__id {
  font-size: 12.5px;
}

.entries__label {
  grid-area: label;
  min-width: 0;
}
.entries__title,
.entries__detail,
.entries__sub,
.entries__name,
.entries__place {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.entries__title {
  font-weight: 600;
}
.entries__detail {
  font-size: 13.5px;
  color: var(--tds-ink-2);
}
/* Why it failed is worth two lines; the whole text is in the hover and in
   the entry sheet. */
.entries__problem {
  display: -webkit-box;
  overflow: hidden;
  font-size: 13.5px;
  color: var(--tds-danger);
  overflow-wrap: anywhere;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  line-clamp: 2;
}

.entries__who {
  display: flex;
  grid-area: who;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 0 8px;
  min-width: 0;
  font-size: 13.5px;
}
.entries__sub {
  font-size: 13px;
  color: var(--tds-ink-3);
}
.entries__none {
  color: var(--tds-ink-3);
}
/* "Not recorded" under the Operator column title; a card has no title over
   it, so there it reads "Operator not recorded". */
.entries__nobody {
  display: inline-block;
}
.entries__nobody::first-letter {
  text-transform: uppercase;
}

.entries__where {
  grid-area: where;
  min-width: 0;
  margin-top: 4px;
}
/* One line: the station, then the printer. Clipped sideways only (where
   `clip` is known), so a link's touch area above and below its text is not
   cut off with the text. */
.entries__place {
  overflow: clip visible;
}
.entries__dot {
  margin: 0 6px;
  color: var(--tds-ink-3);
}

.entries__result {
  grid-area: result;
  align-self: start;
  justify-self: end;
}
.entries__open {
  grid-area: open;
  justify-self: end;
}

.entries__sr {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}

/* ── wide: a table ──────────────────────────────────────────────────────── */

@container (min-width: 860px) {
  .entries__table {
    display: grid;
    grid-template-columns:
      max-content minmax(0, 2.3fr) minmax(0, 1fr) minmax(0, 1.3fr) max-content max-content;
    column-gap: 18px;
  }
  .entries__row--head,
  .entries__row--entry {
    display: grid;
    grid-column: 1 / -1;
    grid-template-columns: subgrid;
    grid-template-areas: none;
    align-items: center;
    /* `normal`: a subgrid then takes the table's own column gap. */
    gap: normal;
    padding: 11px var(--admin-panel-inset, 18px);
  }
  .entries__row--head {
    position: static;
    width: auto;
    height: auto;
    overflow: visible;
    clip-path: none;
    padding-block: 10px;
    font-size: 13.5px;
    font-weight: 500;
    color: var(--tds-ink-3);
  }
  .entries__group:nth-child(2) > .entries__row--entry:first-child {
    border-top: 1px solid var(--tds-glass-edge);
  }
  .entries__row--entry > * {
    grid-area: auto;
  }

  .entries__when {
    flex-direction: column;
    flex-wrap: nowrap;
    align-items: flex-start;
    gap: 0;
    font-size: inherit;
    color: var(--tds-ink);
  }
  .entries__id {
    color: var(--tds-ink-3);
  }
  .entries__who {
    flex-direction: column;
    flex-wrap: nowrap;
    align-items: flex-start;
    gap: 0;
    font-size: inherit;
  }
  .entries__who > * {
    max-width: 100%;
  }
  .entries__card-only {
    display: none;
  }
  .entries__where {
    margin-top: 0;
  }
  .entries__result {
    align-self: center;
    justify-self: start;
  }
}

/* Without subgrid each row lays out its own columns, so the columns that
   size to their content get a fixed width instead. */
@supports not (grid-template-columns: subgrid) {
  @container (min-width: 860px) {
    .entries__table {
      display: block;
    }
    .entries__row--head,
    .entries__row--entry {
      grid-template-columns: 8.5rem minmax(0, 2.3fr) minmax(0, 1fr) minmax(0, 1.3fr) 7.5rem 2.75rem;
      column-gap: 18px;
    }
  }
}

/* ── footer ─────────────────────────────────────────────────────────────── */

.entries__foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 16px;
  min-height: 52px;
  padding: 8px var(--admin-panel-inset, 18px);
  border-top: 1px solid var(--tds-glass-edge);
}
.entries__summary,
.entries__tz,
.entries__limit,
.entries__page {
  font-size: 13.5px;
  font-variant-numeric: tabular-nums;
  color: var(--tds-ink-3);
}
.entries__limit {
  flex: 1 1 16rem;
  min-width: 0;
}
.entries__pager {
  display: flex;
  align-items: center;
  gap: 4px;
  margin-left: auto;
}
.entries__page {
  white-space: nowrap;
}
</style>
