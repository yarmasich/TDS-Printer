<script setup lang="ts" generic="T">
/**
 * A picker in the batch footer: a small caption ("Operator", "Reason") over
 * the value, or "Not set". Tapping it opens a list (a filter above eight
 * names); choosing closes it. "Clear" in the list empties the value.
 *
 * With `fixed` it is not a control: it reads that text (the batch needs a
 * badge, so the badge names the operator: "Badge at print").
 * `highlight` rings it in the accent: a label in the batch is a reprint and
 * no reason is set.
 *
 * Props and the v-model are the ones the old Print page used, so it keeps
 * working until that page is replaced.
 */
import { computed, ref, useId } from "vue";
import Popover from "primevue/popover";
import Listbox from "primevue/listbox";

const props = defineProps<{
  label: string;
  modelValue: string;
  options: T[];
  optionLabel: keyof T;
  /** The option field that maps to the plain string kept as modelValue. */
  optionValue: keyof T;
  /** Shown instead of a control. */
  fixed?: string;
  /** PrimeIcons class beside the fixed text. */
  fixedIcon?: string;
  highlight?: boolean;
  disabled?: boolean;
  placeholder?: string;
}>();

const emit = defineEmits<{ "update:modelValue": [value: string] }>();

const popover = ref<InstanceType<typeof Popover> | null>(null);
const open = ref(false);
const listId = `quick-pick-${useId()}`;
const empty = computed(() => !props.modelValue);

function toggle(event: MouseEvent) {
  popover.value?.toggle(event);
}

function pick(value: unknown) {
  const option = props.options.find((o) => String(o[props.optionValue]) === String(value));
  emit("update:modelValue", option == null ? "" : String(option[props.optionValue]));
  popover.value?.hide();
}

function clear() {
  emit("update:modelValue", "");
  popover.value?.hide();
}
</script>

<template>
  <div v-if="fixed" class="qp qp--fixed">
    <span class="qp__text">
      <small class="qp__label">{{ label }}</small>
      <b class="qp__value">{{ fixed }}</b>
    </span>
    <i v-if="fixedIcon" :class="fixedIcon" class="qp__icon" aria-hidden="true" />
  </div>
  <button
    v-else
    type="button"
    class="qp"
    :class="{ 'qp--empty': empty, 'qp--highlight': highlight && empty }"
    :disabled="disabled"
    aria-haspopup="listbox"
    :aria-expanded="open ? 'true' : 'false'"
    :aria-controls="open ? listId : undefined"
    @click="toggle"
  >
    <span class="qp__text">
      <small class="qp__label">{{ label }}</small>
      <b class="qp__value">{{ modelValue || placeholder || "Not set" }}</b>
    </span>
    <i class="pi pi-chevron-down qp__icon" aria-hidden="true" />
  </button>
  <Popover ref="popover" class="qp-pop" @show="open = true" @hide="open = false">
    <div :id="listId" class="qp-pop__body">
      <Listbox
        :model-value="modelValue"
        :options="options"
        :option-label="optionLabel as string"
        :option-value="optionValue as string"
        :filter="options.length > 8"
        :aria-label="label"
        list-style="max-height: 18rem"
        :pt="{ root: { class: 'qp-list' }, option: { class: 'qp-option' } }"
        @update:model-value="pick"
      />
      <button v-if="modelValue" type="button" class="qp-pop__clear" @click="clear">
        <i class="pi pi-times" aria-hidden="true" />Clear {{ label.toLowerCase() }}
      </button>
    </div>
  </Popover>
</template>

<style scoped>
.qp {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  column-gap: 6px;
  min-width: 0;
  min-height: var(--op-ctl, 48px);
  padding: 5px 10px 6px 12px;
  border: 1px solid var(--tds-glass-edge);
  border-radius: var(--admin-radius-control, 11px);
  background: var(--tds-glass-sunken);
  color: var(--tds-ink);
  font: inherit;
  text-align: left;
  cursor: pointer;
  touch-action: manipulation;
}
.qp:hover:not(:disabled) {
  border-color: var(--admin-field-edge-hover);
}
.qp:focus-visible {
  outline: 2px solid var(--tds-accent);
  outline-offset: 2px;
}
.qp:disabled {
  cursor: default;
  opacity: 0.6;
}
.qp--fixed {
  cursor: default;
}
.qp--highlight {
  border-color: var(--tds-accent);
  box-shadow: var(--admin-focus-halo);
}
.qp__text {
  min-width: 0;
}
.qp__label {
  display: block;
  font-size: 12px;
  line-height: 1.2;
  color: var(--tds-ink-2);
}
.qp__value {
  display: block;
  overflow: hidden;
  font-size: 0.94em;
  font-weight: 600;
  line-height: 1.25;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.qp--empty .qp__value {
  color: var(--tds-ink-2);
  font-weight: 500;
}
.qp__icon {
  color: var(--tds-ink-3);
  font-size: 13px;
}
.qp-pop__body {
  display: flex;
  flex-direction: column;
  gap: 6px;
  width: min(20rem, calc(100vw - 2rem));
}
.qp-pop__body :deep(.qp-option) {
  min-height: var(--op-row, 44px);
  font-size: var(--op-text, 16px);
}
.qp-pop__clear {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-height: var(--op-ctl, 44px);
  padding: 0 12px;
  border: 0;
  border-radius: var(--admin-radius-control, 11px);
  background: transparent;
  color: var(--tds-accent-ink);
  font: inherit;
  font-weight: 600;
  cursor: pointer;
  touch-action: manipulation;
}
.qp-pop__clear:hover {
  background: var(--admin-hover);
}
.qp-pop__clear:focus-visible {
  outline: 2px solid var(--tds-accent);
  outline-offset: -2px;
}
</style>
