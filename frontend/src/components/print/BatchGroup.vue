<script setup lang="ts">
/**
 * One destination of the batch: a strip of label tape with the printer's LED
 * on its edge, the printer's name, its state in words and the count. Under a
 * faulted printer, the remedy and "Check again", unless the notice row under
 * the bar already says it (`noticed`: a fault is said once, owner decision 7,
 * and the group keeps its LED and state word); for a template with several
 * eligible printers, the choice; for rows from another site, a note. Then the
 * rows, with runs of more than six consecutive cables folded
 * ("7.1 to 7.36 · 36 labels", opening on tap).
 */
import { computed, ref } from "vue";
import type { CartItem, PingResult } from "@/api/types";
import StatusLed from "@/components/admin/ui/StatusLed.vue";
import BatchRow from "@/components/print/BatchRow.vue";
import PrinterChoice from "@/components/print/PrinterChoice.vue";
import type { BatchGroup, BatchRow as Row } from "@/data/batchView";
import { groupHead, groupLines, groupNote, saidOnce } from "@/data/batchPane";

const props = defineProps<{
  group: BatchGroup;
  /** For the sentences of a group that cannot print. */
  stationName?: string;
  items?: Pick<CartItem, "id" | "template_name">[];
  pings: Record<number, PingResult | null | undefined>;
  /** The printer chosen for this group's template, if any. */
  chosen?: number | null;
  /** Label ids queued again after being sent today. */
  reprints?: ReadonlySet<number>;
  /** Cart item ids that were there when the pane loaded (others flash once). */
  known?: ReadonlySet<number>;
  locked?: boolean;
  /** The printer choice answers a print that waits for it, even while the batch is locked. Default: !locked. */
  canChoose?: boolean;
  checking?: boolean;
  kiosk?: boolean;
  /** The printer whose fault the notice row states, with its "Check again". */
  noticed?: number | null;
}>();

const emit = defineEmits<{
  remove: [row: Row];
  choose: [templateId: number, printerId: number];
  checkAgain: [printerId: number];
}>();

const opened = ref(new Set<string>());
const head = computed(() => saidOnce(groupHead(props.group, { stationName: props.stationName, items: props.items }), props.noticed));
const note = computed(() => groupNote(props.group));
const lines = computed(() => groupLines(props.group, opened.value));

function toggle(key: string) {
  const next = new Set(opened.value);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  opened.value = next;
}

const fresh = (row: Row) => !!props.known && row.ids.some((id) => !props.known!.has(id));
</script>

<template>
  <section class="bg" :data-led="head.led" :aria-label="`${head.title}${head.word ? `, ${head.word}` : ''}`">
    <div class="bg__tape">
      <StatusLed v-if="head.printerId != null" :tone="head.led" :label="head.word" :pulse="head.pulse || checking" />
      <i v-else class="pi bg__icon" :class="group.needsChoice ? 'pi-question-circle' : 'pi-exclamation-triangle'" aria-hidden="true" />
      <b class="bg__name">{{ head.title }}</b>
      <span v-if="head.word" class="bg__state">{{ checking ? "Checking" : head.word }}</span>
      <span v-if="head.count" class="bg__count" :aria-label="`${head.count} ${head.count === 1 ? 'label' : 'labels'}`">{{ head.count }}</span>
    </div>
    <p v-if="head.remedy" class="bg__remedy">
      <span>{{ head.remedy }}</span>
      <button
        v-if="head.checkable && head.printerId != null"
        type="button"
        class="bg__check"
        :disabled="checking"
        @click="emit('checkAgain', head.printerId)"
      >
        {{ checking ? "Checking…" : "Check again" }}
      </button>
    </p>
    <PrinterChoice
      v-if="group.needsChoice"
      :choice="group.needsChoice"
      :chosen="chosen ?? null"
      :pings="pings"
      :disabled="!(canChoose ?? !locked)"
      @choose="(t, p) => emit('choose', t, p)"
    />
    <p v-if="note" class="bg__note"><i class="pi pi-map-marker" aria-hidden="true" />{{ note }}</p>
    <ul class="bg__rows">
      <template v-for="line in lines" :key="line.kind === 'row' ? line.row.key : line.key">
        <BatchRow
          v-if="line.kind === 'row'"
          :row="line.row"
          :locked="locked"
          :waiting="group.held"
          :reprint="line.row.labelId != null && !!reprints?.has(line.row.labelId)"
          :fresh="fresh(line.row)"
          :kiosk="kiosk"
          @remove="emit('remove', line.row)"
        />
        <template v-else>
          <li class="bg__fold">
            <button type="button" class="bg__fold-btn" :aria-expanded="line.open ? 'true' : 'false'" @click="toggle(line.key)">
              <i class="pi" :class="line.open ? 'pi-chevron-up' : 'pi-chevron-down'" aria-hidden="true" />
              <span>{{ line.text }}</span>
            </button>
          </li>
          <template v-if="line.open">
            <BatchRow
              v-for="row in line.rows"
              :key="row.key"
              :row="row"
              :locked="locked"
              :waiting="group.held"
              :reprint="row.labelId != null && !!reprints?.has(row.labelId)"
              :fresh="fresh(row)"
              :kiosk="kiosk"
              @remove="emit('remove', row)"
            />
          </template>
        </template>
      </template>
    </ul>
  </section>
</template>

<style scoped>
.bg {
  --bg-edge: var(--tds-led-idle);
}
.bg[data-led="ok"] {
  --bg-edge: var(--tds-led-ok);
}
.bg[data-led="warn"] {
  --bg-edge: var(--tds-led-warn);
}
.bg[data-led="bad"] {
  --bg-edge: var(--tds-led-bad);
}
/* The label-tape strip of the admin's printer wall: rounded on the right, a
   4 px edge in the printer's LED colour on the left. */
.bg__tape {
  position: relative;
  display: flex;
  align-items: center;
  gap: 9px;
  min-width: 0;
  height: 44px;
  padding: 0 10px 0 15px;
  border: 1px solid var(--tds-glass-edge);
  border-radius: 6px 12px 12px 6px;
  background: var(--tds-glass-sunken);
  white-space: nowrap;
}
.bg__tape::before {
  content: "";
  position: absolute;
  top: -1px;
  bottom: -1px;
  left: -1px;
  width: 4px;
  border-radius: 6px 0 0 6px;
  background: var(--bg-edge);
}
.bg__icon {
  color: var(--bg-edge);
  font-size: 14px;
}
.bg__name {
  min-width: 0;
  overflow: hidden;
  font-weight: 600;
  text-overflow: ellipsis;
}
.bg__state {
  color: var(--tds-ink-2);
  font-size: 0.94em;
}
.bg__count {
  margin-left: auto;
  padding-right: 4px;
  font: 600 18px/1 var(--admin-font-display);
  font-variant-numeric: tabular-nums;
}
.bg__remedy {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 6px 0 0;
  padding: 4px 4px 4px 15px;
  font-size: 0.9em;
  line-height: 1.35;
}
.bg__check {
  flex: none;
  min-height: 32px;
  margin-left: auto;
  padding: 0 8px;
  border: 0;
  border-radius: 8px;
  background: none;
  color: var(--tds-accent-ink);
  font: inherit;
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
  touch-action: manipulation;
}
.bg__check:hover:not(:disabled) {
  background: var(--admin-hover);
}
.bg__check:focus-visible {
  outline: 2px solid var(--tds-accent);
  outline-offset: 2px;
}
.bg__check:disabled {
  cursor: default;
  opacity: 0.6;
}
@media (pointer: coarse), (max-width: 1099.98px) {
  .bg__check {
    min-height: 44px;
  }
}
.bg__note {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 6px 0 0;
  padding: 4px 4px 4px 15px;
  font-size: 0.9em;
  color: var(--tds-ink);
}
.bg__note .pi {
  color: var(--tds-selected);
  font-size: 13px;
}
.bg__rows {
  margin: 0;
  padding: 0;
  list-style: none;
}
.bg__fold {
  border-bottom: 1px solid var(--tds-glass-edge);
}
.bg__fold-btn {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  min-height: 44px;
  padding: 0 12px 0 15px;
  border: 0;
  border-radius: 8px;
  background: none;
  color: var(--tds-ink);
  font: 600 15px/1.2 var(--admin-font);
  font-variant-numeric: tabular-nums;
  text-align: left;
  cursor: pointer;
  touch-action: manipulation;
}
.bg__fold-btn .pi {
  color: var(--tds-ink-3);
  font-size: 12px;
}
.bg__fold-btn:hover {
  background: var(--admin-hover);
}
.bg__fold-btn:focus-visible {
  outline: 2px solid var(--tds-accent);
  outline-offset: -2px;
}
</style>
