<script setup lang="ts">
/**
 * "Choose a printer for R200X150": one button per printer this station may
 * use for the template, each with its LED, name and state in words. Asked
 * once per station and template (useBatchPrint remembers the answer and
 * re-checks it on every print), in place of the old "Choose printers" dialog.
 * The same look as the choice in the printer sheet.
 */
import { computed } from "vue";
import type { PingResult } from "@/api/types";
import StatusLed from "@/components/admin/ui/StatusLed.vue";
import type { ChoiceNeeded } from "@/data/batchView";
import { ledFor } from "@/data/operatorShell";
import { pillFor, stateWord } from "@/data/printerPill";

const props = defineProps<{
  choice: ChoiceNeeded;
  chosen: number | null;
  pings: Record<number, PingResult | null | undefined>;
  disabled?: boolean;
}>();

const emit = defineEmits<{ choose: [templateId: number, printerId: number] }>();

const options = computed(() =>
  props.choice.printers.map((p) => {
    const pill = pillFor(props.pings[p.id]);
    return { ...p, word: stateWord(pill), ...ledFor(pill) };
  }),
);
</script>

<template>
  <div class="pc" role="group" :aria-label="`Printer for ${choice.templateName}`">
    <p class="pc__title">Choose a printer for {{ choice.templateName }}</p>
    <div class="pc__list">
      <button
        v-for="option in options"
        :key="option.id"
        type="button"
        class="pc__btn"
        :aria-pressed="chosen === option.id ? 'true' : 'false'"
        :disabled="disabled"
        @click="emit('choose', choice.templateId, option.id)"
      >
        <StatusLed :tone="option.tone" :label="option.word" :pulse="option.pulse" />
        <b class="pc__name">{{ option.name }}</b>
        <span class="pc__word">{{ option.word }}</span>
        <i v-if="chosen === option.id" class="pi pi-check pc__check" aria-hidden="true" />
      </button>
    </div>
  </div>
</template>

<style scoped>
.pc {
  margin: 8px 0 4px;
  padding: 0 0 0 15px;
}
.pc__title {
  margin: 0 0 8px;
  font-size: 0.94em;
  font-weight: 600;
  color: var(--tds-warn);
}
.pc__list {
  display: flex;
  flex-direction: column;
  gap: var(--op-gap, 8px);
}
.pc__btn {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: var(--op-ctl, 48px);
  padding: 0 14px;
  border: 1px solid var(--admin-field-edge);
  border-radius: var(--admin-radius-control, 11px);
  background: var(--tds-surface);
  color: var(--tds-ink);
  font: inherit;
  text-align: left;
  cursor: pointer;
  touch-action: manipulation;
}
.pc__btn:hover:not(:disabled) {
  border-color: var(--admin-field-edge-hover);
}
.pc__btn:focus-visible {
  outline: 2px solid var(--tds-accent);
  outline-offset: 2px;
}
.pc__btn:disabled {
  cursor: default;
  opacity: 0.6;
}
.pc__btn[aria-pressed="true"] {
  border-color: var(--tds-accent);
  background: var(--tds-accent-soft);
  box-shadow: inset 0 0 0 1px var(--tds-accent);
}
.pc__name {
  font-weight: 600;
}
.pc__word {
  color: var(--tds-ink-2);
  font-size: 0.94em;
}
.pc__check {
  margin-left: auto;
  color: var(--tds-accent-ink);
}
</style>
