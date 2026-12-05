<script setup lang="ts">
/**
 * One row of a destination group: the cable number, the first line of the
 * label (monospace, may truncate), the copies, and Remove. A tap on the row
 * shows the whole snapshot that will print, both ends, every line.
 * A row that is being sent reads "Sending" and cannot be removed; a row
 * waiting for a faulted printer is dimmed.
 */
import { computed, ref, useId } from "vue";
import type { BatchRow } from "@/data/batchView";

const props = defineProps<{
  row: BatchRow;
  /** Printing or scanning: Remove is refused. */
  locked?: boolean;
  /** Its printer is faulted: the row waits. */
  waiting?: boolean;
  /** Sent earlier today: it prints again. */
  reprint?: boolean;
  /** Added while the pane was open: one flash when it appears. */
  fresh?: boolean;
  kiosk?: boolean;
}>();

const emit = defineEmits<{ remove: [] }>();

const open = ref(false);
// Captured once: a later re-render must not cut the flash short or repeat it.
const flash = props.fresh === true;
const fullId = `batch-row-${useId()}`;
const sending = computed(() => props.row.status === "printing");
const name = computed(() => props.row.cable || props.row.text || "this label");
const lines = (text: string) => (text ?? "").split("\n").filter((line) => line.trim());
const removeLabel = computed(() =>
  props.row.copies > 1 ? `Remove ${name.value} (${props.row.copies} copies)` : `Remove ${name.value}`,
);
</script>

<template>
  <li
    class="br"
    :class="{ 'br--wait': waiting, 'br--sending': sending, 'br--open': open, 'br--nocable': !row.cable, 'br--kiosk': kiosk, 'br--flash': flash }"
  >
    <button
      type="button"
      class="br__open"
      :aria-expanded="open ? 'true' : 'false'"
      :aria-controls="fullId"
      :title="open ? 'Hide the full label' : 'Show the full label'"
      @click="open = !open"
    >
      <b v-if="row.cable" class="br__id">{{ row.cable }}</b>
      <span class="br__text">{{ row.text }}</span>
    </button>
    <span class="br__chips">
      <span v-if="sending" class="br__chip br__chip--accent">Sending</span>
      <span v-if="reprint" class="br__chip br__chip--accent">Reprint</span>
      <span v-if="row.otherSite" class="br__chip br__chip--site">{{ row.discipline }}</span>
      <span v-if="row.copies > 1" class="br__copies" :aria-label="`${row.copies} copies`">×{{ row.copies }}</span>
    </span>
    <button
      v-if="!sending"
      type="button"
      class="br__rm"
      :aria-label="removeLabel"
      :title="removeLabel"
      :disabled="locked"
      @click="emit('remove')"
    >
      <i class="pi pi-times" aria-hidden="true" />
    </button>
    <span v-else class="br__rm" aria-hidden="true" />
    <div v-if="open" :id="fullId" class="br__full">
      <div v-if="lines(row.left).length" class="br__end">
        <span class="br__end-name">Left end</span>
        <div v-for="(line, i) in lines(row.left)" :key="`l${i}`" class="br__line">{{ line }}</div>
      </div>
      <div v-if="lines(row.right).length" class="br__end">
        <span class="br__end-name">Right end</span>
        <div v-for="(line, i) in lines(row.right)" :key="`r${i}`" class="br__line">{{ line }}</div>
      </div>
    </div>
  </li>
</template>

<style scoped>
.br {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto var(--br-rm, 36px);
  align-items: center;
  column-gap: 6px;
  min-height: var(--br-h, 44px);
  border-bottom: 1px solid var(--tds-glass-edge);
}
.br:last-child {
  border-bottom: 0;
}
.br__open {
  display: grid;
  grid-template-columns: 54px minmax(0, 1fr);
  align-items: center;
  column-gap: 8px;
  min-width: 0;
  min-height: var(--br-h, 44px);
  padding: 0 0 0 15px;
  border: 0;
  border-radius: 8px;
  background: none;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
  touch-action: manipulation;
}
.br--nocable .br__open {
  grid-template-columns: minmax(0, 1fr);
}
.br__open:hover {
  background: var(--admin-row-hover, var(--admin-hover));
}
.br__open:focus-visible {
  outline: 2px solid var(--tds-accent);
  outline-offset: -2px;
}
.br__id {
  font: 600 20px/1 var(--admin-font-display);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.br__text {
  overflow: hidden;
  font: 500 12.5px/1.3 var(--op-mono);
  color: var(--tds-ink-2);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.br--nocable .br__text {
  font-size: 13.5px;
  color: var(--tds-ink);
}
.br--wait .br__id,
.br--wait .br__text {
  color: var(--tds-ink-3);
}
.br__chips {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.br__chip {
  display: inline-flex;
  align-items: center;
  height: 24px;
  padding: 0 9px;
  border-radius: 999px;
  font-size: 12.5px;
  font-weight: 600;
  white-space: nowrap;
}
.br__chip--accent {
  background: var(--tds-accent-soft);
  color: var(--tds-accent-ink);
}
/* "You are here" orange marks a row from another site; the text stays ink. */
.br__chip--site {
  max-width: 9rem;
  overflow: hidden;
  box-shadow: inset 0 0 0 1.5px var(--tds-selected);
  color: var(--tds-ink);
  text-overflow: ellipsis;
}
.br__copies {
  display: inline-flex;
  align-items: center;
  height: 26px;
  padding: 0 10px;
  border-radius: 999px;
  background: var(--tds-accent-soft-hover);
  color: var(--tds-accent-ink);
  font: 600 15px/1 var(--admin-font-display);
  font-variant-numeric: tabular-nums;
}
.br__rm {
  display: grid;
  place-items: center;
  width: var(--br-rm, 36px);
  height: var(--br-rm, 36px);
  border: 0;
  border-radius: 9px;
  background: none;
  color: var(--tds-ink-3);
  font-size: 14px;
  cursor: pointer;
  touch-action: manipulation;
}
.br__rm:hover:not(:disabled) {
  background: var(--admin-hover);
  color: var(--tds-ink);
}
.br__rm:focus-visible {
  outline: 2px solid var(--tds-accent);
  outline-offset: -2px;
}
.br__rm:disabled {
  cursor: default;
  opacity: 0.45;
}
.br__full {
  grid-column: 1 / -1;
  display: grid;
  gap: 8px;
  padding: 2px 12px 10px 15px;
}
.br__end-name {
  display: block;
  margin-bottom: 2px;
  font-size: 12.5px;
  font-weight: 500;
  color: var(--tds-ink-2);
}
.br__line {
  font: 500 var(--op-label, 14px) / var(--op-label-lh, 20px) var(--op-mono);
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}
/* Touch and kiosk: taller rows, a Remove a glove can hit. */
@media (pointer: coarse), (max-width: 1099.98px) {
  .br {
    --br-rm: 44px;
  }
}
.br--kiosk {
  --br-h: 50px;
  --br-rm: 48px;
}
@media (prefers-reduced-motion: no-preference) {
  .br--flash {
    animation: br-flash 0.9s ease-out;
  }
}
@keyframes br-flash {
  from {
    background: var(--admin-accent-tint-strong);
  }
  to {
    background: transparent;
  }
}
</style>
