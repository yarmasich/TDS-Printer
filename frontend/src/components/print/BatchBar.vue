<script setup lang="ts">
/**
 * The batch in one column (portrait tablet, phone, a narrow window): a bar
 * at the bottom with the summary on the left ("5 in batch", the printer and
 * its state) and Print on the right. The summary opens the batch sheet. The
 * bar takes the tone of the most serious attention block, so a result is
 * seen even while the sheet is closed.
 *
 * Print only emits: the pane runs useBatchPrint through the session. When
 * something must be answered first (a question, a printer to choose, a
 * hold), the button opens the sheet instead.
 */
import { computed, watch } from "vue";
import StatusLed from "@/components/admin/ui/StatusLed.vue";
import { inertGate, type BarButton, type BarSummary, type BlockTone } from "@/data/batchPane";

const props = defineProps<{
  summary: BarSummary;
  button: BarButton;
  tone: BlockTone | null;
  /** The sheet is open (for aria-expanded). */
  expanded?: boolean;
}>();

const emit = defineEmits<{ open: []; print: [] }>();

const gate = inertGate();
watch(
  () => `${props.button.title}|${props.button.sub}`,
  () => gate.arm(),
);
const off = computed(() => props.button.disabled || props.button.action === "none");

function press() {
  if (off.value || !gate.open()) return;
  if (props.button.action === "print") emit("print");
  else emit("open");
}

function refuseRepeat(event: KeyboardEvent) {
  if (event.repeat && (event.key === "Enter" || event.key === " ")) event.preventDefault();
}
</script>

<template>
  <div class="bb" :data-tone="tone ?? undefined">
    <button
      type="button"
      class="bb__sum"
      aria-haspopup="dialog"
      :aria-expanded="expanded ? 'true' : 'false'"
      aria-label="Open this batch"
      @click="emit('open')"
    >
      <b class="bb__title">{{ summary.title }}<i class="pi pi-chevron-up" aria-hidden="true" /></b>
      <span v-if="summary.line" class="bb__line">
        <StatusLed v-if="summary.led" :tone="summary.led" :label="summary.line" />
        <span class="bb__line-text">{{ summary.line }}</span>
      </span>
    </button>
    <button
      type="button"
      class="bb__print print-all-btn"
      :class="{ 'bb__print--off': off, 'bb__print--open': button.action === 'open' }"
      :aria-disabled="off ? 'true' : 'false'"
      @keydown="refuseRepeat"
      @click="press"
    >
      <span class="bb__print-text">
        <b>{{ button.title }}</b>
        <span v-if="button.sub">{{ button.sub }}</span>
      </span>
      <i v-if="button.action === 'print'" class="pi pi-print" aria-hidden="true" />
    </button>
  </div>
</template>

<style scoped>
.bb {
  --bb-fill: var(--admin-overlay);
  display: grid;
  flex: none;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 12px;
  min-height: 76px;
  padding: 10px 12px calc(10px + env(safe-area-inset-bottom));
  padding-left: calc(12px + env(safe-area-inset-left));
  padding-right: calc(12px + env(safe-area-inset-right));
  border-top: 1px solid var(--tds-glass-edge);
  background: var(--bb-fill);
}
/* The bar takes the block's tone: an opaque soft tint, never colour on glass. */
.bb[data-tone="ok"] {
  --bb-fill: color-mix(in srgb, var(--tds-ok-soft) 55%, var(--tds-surface));
}
.bb[data-tone="warn"] {
  --bb-fill: color-mix(in srgb, var(--tds-warn-soft) 65%, var(--tds-surface));
  box-shadow: inset 0 3px 0 var(--tds-selected);
}
.bb[data-tone="danger"] {
  --bb-fill: color-mix(in srgb, var(--tds-danger-soft) 60%, var(--tds-surface));
}
.bb[data-tone="info"] {
  --bb-fill: color-mix(in srgb, var(--tds-accent-soft) 65%, var(--tds-surface));
}
.bb__sum {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  justify-content: center;
  min-width: 0;
  min-height: var(--op-ctl, 48px);
  padding: 0 6px;
  border: 0;
  border-radius: var(--admin-radius-control, 11px);
  background: none;
  color: var(--tds-ink);
  font: inherit;
  text-align: left;
  cursor: pointer;
  touch-action: manipulation;
}
.bb__sum:focus-visible,
.bb__print:focus-visible {
  outline: 2px solid var(--tds-accent);
  outline-offset: 2px;
}
.bb__title {
  display: flex;
  align-items: center;
  gap: 6px;
  font-weight: 600;
}
.bb__title .pi {
  color: var(--tds-ink-3);
  font-size: 12px;
}
.bb__line {
  display: flex;
  align-items: center;
  gap: 8px;
  max-width: 100%;
  margin-top: 3px;
  color: var(--tds-ink-2);
  font-size: 13.5px;
}
.bb__line-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.bb__print {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  column-gap: 10px;
  /* As wide as its words ("Nothing to print" at the kiosk's size), within reason. */
  width: auto;
  min-width: 168px;
  max-width: min(17rem, 56vw);
  min-height: var(--op-print-bar, 64px);
  padding: 5px 12px 6px 16px;
  border: 0;
  border-radius: 14px;
  background: var(--p-primary-color);
  color: var(--p-primary-contrast-color);
  font: inherit;
  text-align: left;
  cursor: pointer;
  touch-action: manipulation;
}
.bb__print--open {
  background: var(--tds-surface);
  color: var(--tds-ink);
  box-shadow: inset 0 0 0 1.5px var(--tds-accent);
}
.bb__print--off {
  background: var(--tds-glass-sunken);
  color: var(--tds-ink-2);
  box-shadow: inset 0 0 0 1px var(--tds-glass-edge);
  cursor: default;
}
.bb__print-text {
  min-width: 0;
}
.bb__print-text b {
  display: block;
  overflow: hidden;
  font: 600 21px/1.1 var(--admin-font-display);
  font-variant-numeric: tabular-nums;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.bb__print-text span {
  display: block;
  overflow: hidden;
  margin-top: 1px;
  font-size: 13.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.bb__print .pi {
  font-size: 22px;
}
@media (max-width: 599.98px) {
  .bb__print {
    min-width: 148px;
  }
}
</style>
