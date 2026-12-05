<script setup lang="ts">
/**
 * The cable keypad of a touch screen: the whole search grammar on sixteen
 * keys (data/cableKeypad.ts), 84 x 76 each, so a gloved hand never needs the
 * system keyboard. A key writes into the search field at its caret and never
 * searches; the field keeps the focus (the keys do not take it), so a
 * hardware keyboard or a wedge scanner still types. "abc" hands over to the
 * system keyboard for a text search.
 */
import { KEYPAD_ROWS, keyLabel, type KeypadKey } from "@/data/cableKeypad";

defineProps<{ disabled?: boolean }>();
const emit = defineEmits<{ key: [key: KeypadKey] }>();

const keys = KEYPAD_ROWS.flat();
const isMark = (k: KeypadKey) => k === "." || k === "-" || k === "," || k === "*";
</script>

<template>
  <div class="keypad" role="group" aria-label="Cable keypad">
    <button
      v-for="k in keys"
      :key="k"
      type="button"
      class="keypad__key"
      :class="{ 'keypad__key--fn': k === 'back' || k === 'abc' || isMark(k), 'keypad__key--text': k === 'abc' }"
      :aria-label="keyLabel(k)"
      :disabled="disabled"
      tabindex="-1"
      @pointerdown.prevent
      @mousedown.prevent
      @click="emit('key', k)"
    >
      <i v-if="k === 'back'" class="pi pi-delete-left" aria-hidden="true" />
      <span v-else aria-hidden="true">{{ k }}</span>
    </button>
  </div>
</template>

<style scoped>
.keypad {
  display: grid;
  grid-template-columns: repeat(4, var(--op-key-w, 84px));
  gap: 8px;
  width: max-content;
  max-width: 100%;
}
.keypad__key {
  display: grid;
  place-items: center;
  height: var(--op-key-h, 76px);
  min-width: 0;
  border: 1px solid var(--tds-glass-edge);
  border-radius: 14px;
  background: var(--tds-glass-strong);
  box-shadow: inset 0 1px 0 var(--tds-glass-shine), 0 1px 2px rgb(0 0 0 / 0.12);
  color: var(--tds-ink);
  font: 600 28px/1 var(--admin-font-display);
  font-variant-numeric: tabular-nums;
  cursor: pointer;
  touch-action: manipulation;
  -webkit-user-select: none;
  user-select: none;
}
.keypad__key--fn {
  background: var(--tds-glass-sunken);
  box-shadow: none;
  color: var(--tds-ink-2);
  font-size: 24px;
}
.keypad__key--text {
  font: 600 16px/1 var(--admin-font);
}
.keypad__key i {
  font-size: 22px;
}
.keypad__key:active:not(:disabled) {
  background: var(--admin-accent-tint-strong);
  color: var(--tds-accent-ink);
}
.keypad__key:disabled {
  opacity: 0.5;
  cursor: default;
}
.keypad__key:focus-visible {
  outline: 2px solid var(--tds-accent);
  outline-offset: 2px;
}
@media (max-width: 399.98px) {
  .keypad {
    grid-template-columns: repeat(4, minmax(0, 1fr));
    width: 100%;
  }
}
</style>
