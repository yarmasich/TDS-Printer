<script setup lang="ts">
/**
 * Which Brother printer the label goes to, as the strips of label tape the
 * Overview draws its printers with: every QR printer at once, each with its
 * LED and state, one of them chosen. Under the strips, what is known about
 * the chosen one: its address, what to do about its state, when that was
 * read, and the way to its settings.
 *
 * Native radio buttons, so the form's `<fieldset disabled>` freezes the
 * choice with everything else while a label is being sent or checked.
 * What a strip says is decided in data/qrWorkspace.ts (`qrPrinterState`).
 */
import { computed, useId } from "vue";
import Button from "primevue/button";
import type { Printer } from "@/api/types";
import EntityLink from "@/components/admin/ui/EntityLink.vue";
import StatusLed from "@/components/admin/ui/StatusLed.vue";
import { formatExact, formatWhen } from "@/data/adminTime";
import type { QrPrinterState } from "@/data/qrWorkspace";

const props = defineProps<{
  printers: readonly Printer[];
  /** The selected printer's id; 0 when there is none. */
  modelValue: number;
  /** State by printer id. */
  states: Readonly<Record<number, QrPrinterState>>;
  /** Epoch ms of the selected printer's last status read. */
  checkedAt: number | null;
  checking: boolean;
  /** Why the last status read failed; empty when it worked. */
  checkError: string;
}>();

const emit = defineEmits<{ "update:modelValue": [id: number]; check: [] }>();

const name = useId();
const noteId = useId();

const unknown: QrPrinterState = { led: "idle", pulse: false, state: "Not checked", detail: "" };
const stateOf = (id: number) => props.states[id] ?? unknown;

const selected = computed(() => props.printers.find(printer => printer.id === props.modelValue));
const selectedState = computed(() => stateOf(props.modelValue));
const checkedIso = computed(() => (props.checkedAt === null ? null : new Date(props.checkedAt).toISOString()));
</script>

<template>
  <fieldset class="qr-printers" :aria-describedby="selected ? noteId : undefined">
    <legend class="admin-label qr-printers__legend">Printer</legend>
    <div class="qr-printers__grid">
      <label
        v-for="printer in printers"
        :key="printer.id"
        class="qr-tape"
        :data-led="stateOf(printer.id).led"
        :data-selected="printer.id === modelValue"
      >
        <input
          class="qr-tape__input"
          type="radio"
          :name="name"
          :value="printer.id"
          :checked="printer.id === modelValue"
          required
          @change="emit('update:modelValue', printer.id)"
        />
        <!-- The state is written out beside it, so the LED is decoration here. -->
        <span class="qr-tape__led" aria-hidden="true">
          <StatusLed :tone="stateOf(printer.id).led" :label="stateOf(printer.id).state" :pulse="stateOf(printer.id).pulse" />
        </span>
        <span class="qr-tape__text">
          <span class="qr-tape__name">{{ printer.name }}</span>
          <span class="qr-tape__state">{{ stateOf(printer.id).state }}</span>
        </span>
        <i class="pi pi-check qr-tape__check" aria-hidden="true" />
      </label>
    </div>

    <div v-if="selected" class="qr-context">
      <p :id="noteId" class="qr-context__note">
        <span class="qr-context__address">{{ selected.ip }}:{{ selected.port }}</span>
        <template v-if="checkError"> · The printer could not be checked: {{ checkError }}</template>
        <template v-else-if="selectedState.detail"> · {{ selectedState.detail }}</template>
      </p>
      <div class="qr-context__actions">
        <span v-if="checkedIso" class="qr-context__stamp">
          Checked <time :datetime="checkedIso" :title="formatExact(checkedIso)">{{ formatWhen(checkedIso) }}</time>
        </span>
        <Button
          type="button"
          label="Check again"
          icon="pi pi-refresh"
          severity="secondary"
          size="small"
          text
          :loading="checking"
          @click="emit('check')"
        />
        <EntityLink section="printers" :id="selected.id">Printer settings</EntityLink>
      </div>
    </div>
  </fieldset>
</template>

<style scoped>
.qr-printers {
  min-width: 0;
  margin: 0;
  padding: 0;
  border: 0;
}
.qr-printers__legend {
  margin-bottom: 6px;
  padding: 0;
}

.qr-printers__grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(200px, 100%), 1fr));
  gap: 10px;
}

/* The Overview's strip of label tape (square at the cut end, round at the
   other, the state as its coloured edge), here as a radio button. */
.qr-tape {
  --led: var(--tds-led-idle);
  position: relative;
  display: flex;
  align-items: center;
  gap: 11px;
  min-width: 0;
  min-height: 56px;
  padding: 8px 12px 8px 14px;
  border: 1px solid var(--tds-glass-edge);
  border-radius: 6px 14px 14px 6px;
  background: var(--tds-glass-sunken);
  cursor: pointer;
  transition: border-color 0.15s;
}
.qr-tape::before {
  content: "";
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  width: 4px;
  border-radius: 6px 0 0 6px;
  background: var(--led);
  opacity: 0.9;
}
.qr-tape[data-led="ok"] {
  --led: var(--tds-led-ok);
}
.qr-tape[data-led="warn"] {
  --led: var(--tds-led-warn);
}
.qr-tape[data-led="bad"] {
  --led: var(--tds-led-bad);
}
.qr-tape:hover {
  border-color: var(--admin-field-edge-hover);
}

/* Over the whole strip and invisible: the strip is the control. */
.qr-tape__input {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  margin: 0;
  opacity: 0;
  cursor: inherit;
}
.qr-tape:has(.qr-tape__input:focus-visible) {
  outline: 2px solid var(--tds-accent);
  outline-offset: 2px;
}
/* A browser without :has() still has to show where the keyboard is. */
@supports not selector(:has(*)) {
  .qr-tape:focus-within {
    outline: 2px solid var(--tds-accent);
    outline-offset: 2px;
  }
}

.qr-tape[data-selected="true"] {
  border-color: var(--tds-accent);
  background-image: linear-gradient(var(--admin-accent-tint) 0 0);
}
.qr-tape__check {
  flex: none;
  margin-left: auto;
  color: var(--tds-accent-ink);
  font-size: 13px;
  visibility: hidden;
}
.qr-tape[data-selected="true"] .qr-tape__check {
  visibility: visible;
}

.qr-tape:has(.qr-tape__input:disabled) {
  cursor: default;
}
.qr-tape:has(.qr-tape__input:disabled):hover {
  border-color: var(--tds-glass-edge);
}
.qr-tape[data-selected="false"]:has(.qr-tape__input:disabled) {
  opacity: 0.55;
}
.qr-tape[data-selected="true"]:has(.qr-tape__input:disabled):hover {
  border-color: var(--tds-accent);
}

.qr-tape__led {
  display: grid;
  flex: none;
  place-items: center;
}
.qr-tape__text {
  display: block;
  min-width: 0;
}
.qr-tape__name {
  display: block;
  overflow: hidden;
  font-size: 14.5px;
  font-weight: 600;
  line-height: 1.2;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.qr-tape__state {
  display: block;
  margin-top: 2px;
  overflow: hidden;
  font-size: 12.5px;
  font-weight: 500;
  line-height: 1.45;
  color: var(--tds-ink-2);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.qr-tape[data-led="bad"] .qr-tape__state,
.qr-tape[data-led="warn"] .qr-tape__state {
  color: var(--tds-ink);
}

/* What is known about the chosen printer. */
.qr-context {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 14px;
  min-width: 0;
  margin-top: 10px;
}
.qr-context__note {
  flex: 1 1 16rem;
  min-width: 0;
  margin: 0;
  font-size: 13.5px;
  color: var(--tds-ink-2);
  overflow-wrap: anywhere;
}
.qr-context__address {
  font-variant-numeric: tabular-nums;
  color: var(--tds-ink-3);
}
.qr-context__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 10px;
  min-width: 0;
  margin-left: auto;
  font-size: 14px;
}
.qr-context__stamp {
  font-size: 12.5px;
  font-variant-numeric: tabular-nums;
  color: var(--tds-ink-3);
  white-space: nowrap;
}

@media (prefers-reduced-motion: reduce) {
  .qr-tape {
    transition: none;
  }
}
</style>
