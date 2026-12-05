<script setup lang="ts" generic="T extends string | number">
/**
 * A small set of filters where exactly one is on: "All 13 | Cable 11 | QR 2".
 * A group of toggle buttons (`aria-pressed`), each reachable with Tab; `label`
 * names the group. On a narrow screen the strip scrolls sideways inside
 * itself rather than widening the page, and the side that hides options
 * fades out, so a cut-off label reads as "more this way", not as a fault.
 */
import { useTemplateRef } from "vue";
import { useScrollEdges } from "./scrollEdges";

const model = defineModel<T>({ required: true });

defineProps<{
  /** `count` is shown after the label and read with it. */
  options: readonly { value: T; label: string; count?: number }[];
  /** Accessible name of the group, e.g. "Show printers". */
  label: string;
}>();

const strip = useTemplateRef<HTMLElement>("strip");
const edges = useScrollEdges(strip, "x");
</script>

<template>
  <div
    ref="strip"
    class="segmented"
    role="group"
    :aria-label="label"
    :data-more-start="edges.start ? '' : undefined"
    :data-more-end="edges.end ? '' : undefined"
  >
    <button
      v-for="option in options"
      :key="option.value"
      type="button"
      class="segmented__option"
      :aria-pressed="option.value === model"
      @click="model = option.value"
    >
      {{ option.label }}
      <span v-if="option.count !== undefined" class="segmented__count">{{ option.count.toLocaleString("en-US") }}</span>
    </button>
  </div>
</template>

<style scoped>
.segmented {
  display: inline-flex;
  max-width: 100%;
  padding: 3px;
  border: 1px solid var(--tds-glass-edge);
  border-radius: 12px;
  background: var(--tds-glass-sunken);
  overflow-x: auto;
  scrollbar-width: none;
}
.segmented::-webkit-scrollbar {
  display: none;
}
/* The side that hides options fades out. Only the mask's alpha counts. */
.segmented[data-more-end] {
  -webkit-mask-image: linear-gradient(to right, #000 calc(100% - 32px), transparent);
  mask-image: linear-gradient(to right, #000 calc(100% - 32px), transparent);
}
.segmented[data-more-start] {
  -webkit-mask-image: linear-gradient(to right, transparent, #000 32px);
  mask-image: linear-gradient(to right, transparent, #000 32px);
}
.segmented[data-more-start][data-more-end] {
  -webkit-mask-image: linear-gradient(to right, transparent, #000 32px, #000 calc(100% - 32px), transparent);
  mask-image: linear-gradient(to right, transparent, #000 32px, #000 calc(100% - 32px), transparent);
}

.segmented__option {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 6px;
  height: 32px;
  padding: 0 12px;
  border-radius: 9px;
  color: var(--tds-ink-2);
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
}
.segmented__option:hover {
  color: var(--tds-ink);
}
.segmented__option[aria-pressed="true"] {
  background: var(--tds-glass-strong);
  box-shadow:
    0 1px 2px var(--tds-shadow),
    inset 0 0 0 1px var(--tds-glass-edge);
  color: var(--tds-ink);
}
/* Inside the button: the strip clips anything drawn outside it. */
.segmented__option:focus-visible {
  outline: 2px solid var(--tds-accent);
  outline-offset: -2px;
}

.segmented__count {
  font-variant-numeric: tabular-nums;
  color: var(--tds-ink-3);
}
.segmented__option[aria-pressed="true"] .segmented__count {
  color: var(--tds-ink-2);
}

@media (pointer: coarse) {
  .segmented__option {
    height: 44px;
    padding: 0 14px;
  }
}
</style>
