<script setup lang="ts">
/**
 * The results: one glass panel that scrolls inside itself. Its header says
 * what was found ("12 found", "3 in batch", "1 to check", "1 sent today",
 * "Same lines on both ends") and the bulk action says exactly what it adds
 * ("Add the 9 left", "Add all 12", a disabled "All in batch"; "Add with
 * trunks" beside it). Above REVIEW_OVER labels the bulk add asks in place.
 * A long answer reads "Showing 500 of 592" with the next page; rows are drawn
 * fifty at a time. After a bare number the whole trunk is one tap away.
 *
 * Everything goes through the print session (the only interface with the
 * batch): adding is `session.add` (one request per label at a time), the bulk
 * add `session.addAll` (displayed hits not in the batch, guard 12).
 *
 * Keys on a row (data/findPane.ts `rowKey`): Down and Up move the orange
 * marker, Enter or Space adds (a hint, not a copy, when already in the
 * batch), + adds a copy, Delete or - removes one, Right opens the sticker,
 * Escape returns to the search field.
 */
import { computed, nextTick, ref, watch } from "vue";
import type { SearchHit } from "@/api/types";
import ResultRow from "@/components/print/ResultRow.vue";
import StatusChip from "@/components/admin/ui/StatusChip.vue";
import type { HitActions } from "@/composables/useHitActions";
import { usePrintSessionContext } from "@/composables/usePrintSession";
import { ROWS_STEP, groupByDiscipline, keyAct, labelSides, resultsHeader, rowLead, type RowAction, type RowKey } from "@/data/findPane";
import { readQuery } from "@/data/queryReadback";
import type { TrunkMode } from "@/data/trunks";

const props = defineProps<{
  /** The page's shared hit actions (useHitActions): the same notes in the rows, the hero and the sticker sheet. */
  actions: HitActions;
  /** The search is wider than one discipline: hits are grouped, each with its discipline. */
  wide?: boolean;
  touch?: boolean;
}>();

const emit = defineEmits<{
  sticker: [hit: SearchHit];
  /** Escape on a row: back to the search field. */
  field: [];
  /** "Resolve": the answer is in the batch's attention block. */
  resolve: [labelId: number];
  /** Something was added by a tap: the page puts the focus back in the field (desk). */
  added: [];
}>();

const session = usePrintSessionContext();
const response = computed(() => session.results.data.value);
const hits = computed(() => response.value?.hits ?? []);
const limit = ref(ROWS_STEP);
const shown = computed(() => hits.value.slice(0, limit.value));
const cursor = ref(-1);
const rowRefs: (InstanceType<typeof ResultRow> | null)[] = [];
const bulkBusy = ref(false);

watch(response, () => {
  limit.value = ROWS_STEP;
  cursor.value = -1;
});

const rows = computed(() =>
  shown.value.map((hit, index) => ({
    hit, index,
    lead: rowLead(hit),
    sides: labelSides(hit).sides,
    action: props.actions.actionFor(hit),
    sentToday: props.actions.sentTodayAt(hit),
    unconfirmed: props.actions.unconfirmed(hit),
    discipline: props.wide ? hit.discipline_name : undefined,
    note: props.actions.noteFor(hit),
  })),
);

const groups = computed(() => {
  if (!props.wide) return [{ key: "all", title: "", rows: rows.value }];
  const byKey = new Map(rows.value.map((r) => [r.hit.label_id, r]));
  return groupByDiscipline(shown.value).map((g) => ({ key: g.key, title: g.title, rows: g.hits.map((h) => byKey.get(h.label_id)!) }));
});

const header = computed(() => {
  const data = response.value;
  if (!data) return null;
  let inBatch = 0;
  let toCheck = 0;
  let sentToday = 0;
  for (const hit of data.hits) {
    const c = session.view.value.countByLabel[hit.label_id];
    if (c && c.queued + c.printing > 0) inBatch++;
    if (c && c.uncertain > 0) toCheck++;
    if (session.sentToday(hit.label_id) != null) sentToday++;
  }
  return resultsHeader({
    response: data, inBatch, toCheck, sentToday,
    pending: session.pendingIds("none").length, pendingTrunks: session.pendingIds("with").length,
  });
});

/** After a bare number: the whole trunk with its legs. */
const groupOffer = computed(() => {
  const reading = readQuery(session.searchedText.value);
  return reading.kind === "trunk" && reading.first ? `Show whole trunk ${reading.first} with its legs (${reading.first}.*)` : "";
});

const question = computed(() => session.addQuestion.value);
const bulkFailure = computed(() => session.add.failure.value);
const locked = computed(() => session.print.locked.value);
const more = computed(() => Math.max(0, hits.value.length - limit.value));

async function add(hit: SearchHit, trunk: TrunkMode, byPointer: boolean) {
  const result = await props.actions.add(hit, trunk);
  if (result.ok && byPointer) emit("added");
}

async function addAll(trunk: TrunkMode) {
  if (bulkBusy.value) return;
  bulkBusy.value = true;
  try {
    const result = await session.addAll(trunk);
    if (result?.ok) emit("added");
  } finally {
    bulkBusy.value = false;
  }
}

async function confirmAdd() {
  const result = await session.confirmAdd();
  if (result?.ok) emit("added");
}

function setRow(index: number, el: unknown) {
  rowRefs[index] = el as InstanceType<typeof ResultRow> | null;
}

async function focusRow(index: number) {
  if (!hits.value.length) return;
  const target = Math.max(0, Math.min(hits.value.length - 1, index));
  if (target >= limit.value) limit.value = Math.ceil((target + 1) / ROWS_STEP) * ROWS_STEP;
  cursor.value = target;
  await nextTick();
  rowRefs[target]?.focus();
}

/** "pick": the first row that is not in the batch yet takes the focus (else the first row). */
function focusFirst() {
  const counts = session.view.value.countByLabel;
  const first = hits.value.findIndex((h) => {
    const c = counts[h.label_id];
    return !c || c.queued + c.printing + c.uncertain === 0;
  });
  void focusRow(first === -1 ? 0 : first);
}

function onKey(row: { hit: SearchHit; index: number; action: RowAction }, key: RowKey) {
  const { hit, index } = row;
  const act = keyAct(key, row.action);
  if (!act) return;
  switch (act.do) {
    case "move": {
      const to = { next: index + 1, prev: index - 1, first: 0, last: hits.value.length - 1 }[act.to];
      return void focusRow(to);
    }
    case "field":
      cursor.value = -1;
      return emit("field");
    case "sticker": return emit("sticker", hit);
    case "add": return void add(hit, "none", false);
    case "copy": return void session.add.copy(hit.label_id);
    case "stepDown": return void session.add.stepDown(hit.label_id);
    case "resolve": return emit("resolve", hit.label_id);
    case "hint": return props.actions.hint(hit.label_id, act.text);
  }
}

defineExpose({ focusFirst, focusRow });
</script>

<template>
  <section v-if="response && header" class="results admin-glass" aria-label="Results">
    <header class="results__head">
      <h2 class="results__found">{{ header.found }}</h2>
      <StatusChip v-for="chip in header.chips" :key="chip.text" :tone="chip.tone">{{ chip.text }}</StatusChip>
      <span v-if="header.same && hits.length > 1" class="results__both">
        <i class="pi pi-arrow-right-arrow-left" aria-hidden="true" />Same lines on both ends
      </span>

      <div v-if="question" class="results__ask" role="group" aria-label="Question">
        <span class="results__ask-text">{{ question.title }}</span>
        <button type="button" class="results__btn results__btn--quiet" @click="session.cancelAdd()">Cancel</button>
        <button type="button" class="results__btn results__btn--tint results__btn--inert" @click="confirmAdd">{{ question.confirmLabel }}</button>
      </div>
      <div v-else class="results__acts">
        <button
          v-if="header.trunks"
          type="button"
          class="results__btn results__btn--quiet results__btn--trunks"
          :disabled="locked || bulkBusy || session.add.busy.value"
          @click="addAll('with')"
        >
          {{ header.trunks.label }}
        </button>
        <button
          v-if="header.bulk"
          type="button"
          class="results__btn results__btn--tint"
          :disabled="header.bulk.disabled || locked || bulkBusy"
          @click="addAll('none')"
        >
          <i v-if="bulkBusy" class="pi pi-spin pi-spinner" aria-hidden="true" />
          <i v-else-if="!header.bulk.disabled" class="pi pi-plus" aria-hidden="true" />{{ header.bulk.label }}
        </button>
      </div>
    </header>

    <p v-if="bulkFailure" class="results__fail" role="alert">Not added: {{ bulkFailure }}</p>
    <div v-if="header.page" class="results__page">
      <span>{{ header.page.text }}</span>
      <span class="results__page-note">Add adds only what is shown.</span>
      <button v-if="header.page.first" type="button" class="results__link" @click="session.search()">{{ header.page.first }}</button>
      <button v-if="header.page.nextOffset != null" type="button" class="results__link" @click="session.search({ offset: header.page.nextOffset })">{{ header.page.next }}</button>
    </div>

    <div class="results__scroll">
      <button v-if="groupOffer" type="button" class="results__offer" @click="session.searchGroup()">
        <i class="pi pi-sitemap" aria-hidden="true" /><span>{{ groupOffer }}</span><i class="pi pi-arrow-right results__offer-go" aria-hidden="true" />
      </button>
      <template v-for="group in groups" :key="group.key">
        <h3 v-if="group.title" class="results__group">{{ group.title }}<span>{{ group.rows.length }}</span></h3>
        <ul class="results__rows">
          <ResultRow
            v-for="row in group.rows"
            :key="row.hit.label_id"
            :ref="(el) => setRow(row.index, el)"
            :hit="row.hit"
            :lead="row.lead"
            :sides="row.sides"
            :action="row.action"
            :sent-today="row.sentToday"
            :unconfirmed="row.unconfirmed"
            :discipline="row.discipline"
            :note="row.note"
            :cursor="cursor === row.index"
            :touch="touch"
            @add="(t) => add(row.hit, t, true)"
            @copy="session.add.copy(row.hit.label_id)"
            @step-down="session.add.stepDown(row.hit.label_id)"
            @resolve="emit('resolve', row.hit.label_id)"
            @sticker="emit('sticker', row.hit)"
            @leg-only="add(row.hit, 'none', true)"
            @key="(k) => onKey(row, k)"
            @focus="cursor = row.index"
          />
        </ul>
      </template>
      <button v-if="more" type="button" class="results__more" @click="limit += ROWS_STEP">
        Show {{ Math.min(ROWS_STEP, more) }} more<span>{{ more }} not drawn yet</span>
      </button>
    </div>
  </section>
</template>

<style scoped>
.results {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
  border-radius: 18px;
  container-type: inline-size;
}
html.tds-kiosk .results {
  background: var(--tds-glass-strong);
}
.results__head {
  display: flex;
  flex: none;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 10px;
  min-height: 60px;
  padding: 10px 12px 10px 20px;
}
.results__found {
  margin: 0 4px 0 0;
  font: 600 21px/1 var(--admin-font-display);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.results__both {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-left: 6px;
  color: var(--tds-ink-2);
  font-size: 13.5px;
  white-space: nowrap;
}
.results__both i {
  font-size: 12px;
}
.results__acts,
.results__ask {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  margin-left: auto;
}
.results__ask-text {
  font-weight: 600;
}
.results__btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  height: 40px;
  padding: 0 16px;
  border-radius: 11px;
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
  touch-action: manipulation;
}
.results__btn--tint {
  background: var(--admin-accent-tint-strong);
  color: var(--tds-accent-ink);
}
.results__btn--tint:hover:not(:disabled) {
  background: color-mix(in srgb, var(--tds-accent) 28%, transparent);
}
.results__btn--quiet {
  border: 1px solid var(--admin-field-edge);
  background: var(--tds-glass);
  color: var(--tds-ink);
}
.results__btn:disabled {
  opacity: 0.55;
  cursor: default;
}
@keyframes results-inert {
  from,
  to {
    pointer-events: none;
  }
}
.results__btn--inert {
  animation: results-inert 600ms;
}
.results__btn:focus-visible,
.results__link:focus-visible,
.results__offer:focus-visible,
.results__more:focus-visible {
  outline: 2px solid var(--tds-accent);
  outline-offset: 2px;
}
.results__fail {
  flex: none;
  margin: 0 12px 8px 20px;
  padding: 6px 10px;
  border-radius: 10px;
  background: var(--tds-danger-soft);
  color: var(--tds-danger);
  font-size: 13.5px;
  font-weight: 600;
}
.results__page {
  display: flex;
  flex: none;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 12px;
  padding: 0 12px 8px 20px;
  color: var(--tds-ink-2);
  font-size: 13.5px;
}
.results__page > span:first-child {
  color: var(--tds-ink);
  font-weight: 600;
}
.results__link {
  min-height: 36px;
  padding: 0 10px;
  border-radius: 9px;
  color: var(--tds-accent-ink);
  font-weight: 600;
  cursor: pointer;
}
.results__link:hover {
  background: var(--admin-accent-tint);
}
.results__scroll {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
}
.results__rows {
  margin: 0;
  padding: 0;
  list-style: none;
}
.results__group {
  display: flex;
  align-items: baseline;
  gap: 10px;
  margin: 0;
  padding: 12px 20px 8px;
  border-top: 1px solid var(--tds-glass-edge);
  box-shadow: inset 4px 0 0 var(--tds-selected);
  font: 600 15px/1.2 var(--admin-font);
}
.results__group span {
  color: var(--tds-ink-2);
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}
.results__offer {
  display: flex;
  align-items: center;
  gap: 10px;
  width: calc(100% - 24px);
  min-height: 48px;
  margin: 0 12px 10px;
  padding: 0 14px;
  border: 1px solid var(--tds-accent-edge);
  border-radius: 12px;
  background: var(--admin-accent-tint);
  color: var(--tds-accent-ink);
  font-weight: 600;
  text-align: left;
  cursor: pointer;
}
.results__offer-go {
  margin-left: auto;
}
.results__more {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  width: 100%;
  min-height: 56px;
  padding: 8px;
  border-top: 1px solid var(--tds-glass-edge);
  color: var(--tds-accent-ink);
  font-weight: 600;
  cursor: pointer;
}
.results__more span {
  color: var(--tds-ink-2);
  font-size: 13px;
  font-weight: 400;
}
@media (pointer: coarse), (max-width: 1099.98px) {
  .results__btn {
    height: 48px;
  }
  .results__link {
    min-height: 44px;
  }
}
html.tds-kiosk .results__btn {
  height: 48px;
}
/* The kiosk keeps one bulk button, as its mockup does; each row's caret still adds with the trunk. */
html.tds-kiosk .results__btn--trunks {
  display: none;
}
/* A narrow pane with both bulk buttons: the note goes under, the buttons stay on the first line. */
@container (max-width: 719.98px) {
  html:not(.tds-kiosk) .results__head:has(.results__btn--trunks) .results__both {
    flex-basis: 100%;
    order: 5;
    margin: 0;
  }
}
@media (max-width: 599.98px) {
  .results {
    border-radius: 16px;
  }
  .results__head {
    padding: 10px 12px 8px 14px;
    row-gap: 2px;
  }
  .results__both {
    flex-basis: 100%;
    order: 5;
    margin: 0;
  }
  /* A phone keeps one bulk button (the mockup's); each row's caret still adds with the trunk. */
  .results__btn--trunks {
    display: none;
  }
  .results__page,
  .results__fail {
    padding-left: 14px;
  }
}
</style>
