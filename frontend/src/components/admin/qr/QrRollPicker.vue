<script setup lang="ts">
/**
 * Which roll is in the printer. Both supported rolls are on screen, drawn at
 * their relative widths, so confirming the loaded one is a glance and a tap
 * instead of a dropdown; the one the printer itself reports is marked.
 *
 * Native radio buttons inside the form's fieldset. `pick` fires only for a
 * choice the admin made, which is what tells the page to stop applying the
 * printer's defaults.
 */
import { useId } from "vue";
import StatusChip from "@/components/admin/ui/StatusChip.vue";
import { QR_ROLLS, type QrRollId } from "@/data/qrWorkspace";

defineProps<{
  modelValue: string;
  /** The supported roll the printer reports, when it reports one. */
  detected: QrRollId | null;
}>();

const emit = defineEmits<{ "update:modelValue": [id: QrRollId]; pick: [id: QrRollId] }>();

const name = useId();

function choose(id: QrRollId) {
  emit("update:modelValue", id);
  emit("pick", id);
}

/** "DK-2246 · 103 mm continuous" as its two halves. */
const parts = (label: string) => label.split(" · ");
</script>

<template>
  <fieldset class="qr-rolls">
    <legend class="admin-label qr-rolls__legend">Loaded roll</legend>
    <div class="qr-rolls__grid">
      <label v-for="roll in QR_ROLLS" :key="roll.id" class="qr-roll" :data-selected="roll.id === modelValue">
        <input
          class="qr-roll__input"
          type="radio"
          :name="name"
          :value="roll.id"
          :checked="roll.id === modelValue"
          @change="choose(roll.id)"
        />
        <span class="qr-roll__dot" aria-hidden="true" />
        <span class="qr-roll__text">
          <span class="qr-roll__name">{{ parts(roll.label)[0] }}</span>
          <span class="qr-roll__size">{{ parts(roll.label)[1] }}</span>
        </span>
        <!-- The roll's paper, at its width relative to the widest roll. -->
        <span class="qr-roll__paper" :style="{ width: `${(roll.widthMm / 103) * 30}px` }" aria-hidden="true" />
        <span v-if="detected === roll.id" class="qr-roll__found">
          <StatusChip tone="ok" icon="pi pi-check">In the printer</StatusChip>
        </span>
      </label>
    </div>
  </fieldset>
</template>

<style scoped>
.qr-rolls {
  min-width: 0;
  margin: 0;
  padding: 0;
  border: 0;
}
.qr-rolls__legend {
  margin-bottom: 6px;
  padding: 0;
}
.qr-rolls__grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(190px, 100%), 1fr));
  gap: 10px;
}

.qr-roll {
  position: relative;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 10px;
  min-width: 0;
  min-height: 56px;
  padding: 8px 12px;
  border: 1px solid var(--tds-glass-edge);
  border-radius: var(--admin-radius-control);
  background: var(--tds-glass-sunken);
  cursor: pointer;
  transition: border-color 0.15s;
}
.qr-roll:hover {
  border-color: var(--admin-field-edge-hover);
}
.qr-roll[data-selected="true"] {
  border-color: var(--tds-accent);
  background-image: linear-gradient(var(--admin-accent-tint) 0 0);
}

/* Over the whole card and invisible: the card is the control. */
.qr-roll__input {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  margin: 0;
  opacity: 0;
  cursor: inherit;
}
.qr-roll:has(.qr-roll__input:focus-visible) {
  outline: 2px solid var(--tds-accent);
  outline-offset: 2px;
}
/* A browser without :has() still has to show where the keyboard is. */
@supports not selector(:has(*)) {
  .qr-roll:focus-within {
    outline: 2px solid var(--tds-accent);
    outline-offset: 2px;
  }
}

/* The radio mark, drawn: the real one is the invisible input above. */
.qr-roll__dot {
  flex: none;
  width: 18px;
  height: 18px;
  border: 1.5px solid var(--admin-field-edge-hover);
  border-radius: 50%;
  background: var(--tds-glass-sunken);
}
.qr-roll[data-selected="true"] .qr-roll__dot {
  border: 5px solid var(--p-primary-color);
  background: var(--p-primary-contrast-color);
}

.qr-roll__text {
  display: block;
  flex: 1;
  min-width: 0;
}
.qr-roll__name {
  display: block;
  font-size: 14.5px;
  font-weight: 600;
  line-height: 1.2;
  font-variant-numeric: tabular-nums;
}
.qr-roll__size {
  display: block;
  margin-top: 2px;
  font-size: 12.5px;
  line-height: 1.45;
  color: var(--tds-ink-2);
}

/* Under the name, on a line of its own: the card is too narrow to seat it
   beside the text on a phone. */
.qr-roll__found {
  display: flex;
  flex-basis: 100%;
  padding-left: 28px;
}
/* White label stock, as it is in both themes. */
.qr-roll__paper {
  flex: none;
  height: 20px;
  border: 1px solid var(--tds-stage-edge-strong);
  border-radius: 3px;
  background: var(--tds-stage-sheet);
}

.qr-roll:has(.qr-roll__input:disabled) {
  cursor: default;
}
.qr-roll:has(.qr-roll__input:disabled):hover {
  border-color: var(--tds-glass-edge);
}
.qr-roll[data-selected="true"]:has(.qr-roll__input:disabled):hover {
  border-color: var(--tds-accent);
}
.qr-roll[data-selected="false"]:has(.qr-roll__input:disabled) {
  opacity: 0.55;
}

@media (prefers-reduced-motion: reduce) {
  .qr-roll {
    transition: none;
  }
}
</style>
