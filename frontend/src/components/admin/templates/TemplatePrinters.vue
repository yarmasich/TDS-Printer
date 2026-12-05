<script setup lang="ts">
/**
 * Which printers a template may print on, and which of them is its default.
 *
 * Two separate answers that used to share one control: `allowed` is the
 * template's `printer_ids`, `defaultId` its `printer_id` (where a print goes
 * unless a station picks another allowed printer). Which printer the editor
 * previews and test-prints on is a third thing and is not chosen here.
 */
import { computed } from "vue";
import type { Printer } from "@/api/types";
import { allowedAfterToggle } from "@/data/templateDraft";

const props = defineProps<{
  /** Every cable label printer. */
  printers: readonly Printer[];
  allowed: readonly number[] | undefined;
  defaultId: number;
  /** The draft's material: a printer's saved calibration for it is shown. */
  sku: string;
  disabled?: boolean;
}>();

const emit = defineEmits<{
  "update:allowed": [ids: number[]];
  "update:defaultId": [id: number];
}>();

interface Row {
  id: number;
  name: string;
  detail: string;
  on: boolean;
  missing: boolean;
}

const signed = (value: number) => (value < 0 ? `−${Math.abs(value)}` : `${value}`);

const rows = computed<Row[]>(() => {
  const allowed = props.allowed ?? [];
  const known = props.printers.map((printer) => {
    const parts = [printer.model && printer.model !== "custom" ? printer.model : "Model not set", `${printer.dpi} dpi`];
    const saved = props.sku ? printer.material_calibrations?.[props.sku] : undefined;
    if (saved && (saved.x_mm || saved.y_mm)) parts.push(`calibrated ${signed(saved.x_mm)} / ${signed(saved.y_mm)} mm`);
    return { id: printer.id, name: printer.name, detail: parts.join(" · "), on: allowed.includes(printer.id), missing: false };
  });
  // A printer the template still lists but that is gone: shown so it can be removed.
  const gone = allowed
    .filter(id => !props.printers.some(printer => printer.id === id))
    .map(id => ({ id, name: `Printer #${id}`, detail: "No longer exists — clear it to save", on: true, missing: true }));
  return [...known, ...gone];
});

function toggle(id: number, event: Event) {
  emit("update:allowed", allowedAfterToggle(props.allowed, id, (event.target as HTMLInputElement).checked));
}
</script>

<template>
  <ul class="tp-list">
    <li v-for="row in rows" :key="row.id" class="tp-row" :data-on="row.on" :data-missing="row.missing">
      <label class="tp-allow">
        <input
          type="checkbox"
          :checked="row.on"
          :disabled="disabled"
          :aria-label="`Allow ${row.name}`"
          @change="toggle(row.id, $event)"
        />
        <span class="tp-text">
          <span class="tp-name">{{ row.name }}</span>
          <span class="tp-detail">{{ row.detail }}</span>
        </span>
      </label>
      <label v-if="row.on && !row.missing" class="tp-default" :data-checked="row.id === defaultId">
        <input
          type="radio"
          name="template-default-printer"
          :checked="row.id === defaultId"
          :disabled="disabled"
          :aria-label="`Make ${row.name} the default printer`"
          @change="emit('update:defaultId', row.id)"
        />
        Default
      </label>
    </li>
  </ul>
</template>

<style scoped>
.tp-list {
  display: grid;
  max-height: 17.5rem;
  margin: 0;
  padding: 0;
  overflow-y: auto;
  border: 1px solid var(--tds-glass-edge);
  border-radius: var(--admin-radius-control, 8px);
  background: var(--tds-glass-sunken);
  list-style: none;
}
.tp-row {
  display: flex;
  align-items: center;
  gap: 4px 12px;
  min-width: 0;
  padding: 0 12px;
  border-top: 1px solid var(--tds-glass-edge);
}
.tp-row:first-child {
  border-top: 0;
}
.tp-row[data-on="true"] {
  background-image: linear-gradient(var(--admin-accent-tint) 0 0);
}

.tp-allow,
.tp-default {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 44px;
  cursor: pointer;
}
.tp-allow {
  flex: 1;
  min-width: 0;
  padding-block: 6px;
}
.tp-default {
  flex: none;
  gap: 7px;
  font-size: 13.5px;
  color: var(--tds-ink-2);
}
.tp-default[data-checked="true"] {
  color: var(--tds-accent-ink);
  font-weight: 600;
}
.tp-list input {
  flex: none;
  width: 18px;
  height: 18px;
  accent-color: var(--tds-accent-ink);
  cursor: pointer;
}
.tp-list input:disabled,
.tp-list input:disabled ~ * {
  cursor: default;
}
.tp-list input:focus-visible {
  outline: 2px solid var(--tds-accent);
  outline-offset: 2px;
}

.tp-text {
  display: grid;
  min-width: 0;
}
.tp-name {
  font-weight: 500;
  color: var(--tds-ink);
  overflow-wrap: anywhere;
}
.tp-row[data-on="false"] .tp-name {
  font-weight: 400;
  color: var(--tds-ink-2);
}
.tp-detail {
  font-size: 12.5px;
  color: var(--tds-ink-3);
  font-variant-numeric: tabular-nums;
}
.tp-row[data-missing="true"] .tp-detail {
  color: var(--tds-danger);
}

@media (max-width: 420px) {
  .tp-row {
    flex-wrap: wrap;
  }
  .tp-default {
    min-height: 36px;
    margin: -6px 0 6px 28px;
  }
}
@media (pointer: coarse) {
  .tp-list input {
    width: 22px;
    height: 22px;
  }
  .tp-default {
    min-height: 44px;
    padding-inline: 4px;
  }
}
</style>
