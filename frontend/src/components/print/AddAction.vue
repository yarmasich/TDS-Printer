<script setup lang="ts">
/**
 * The one action of a result (a row, the one-hit hero, the sticker sheet),
 * one state at a time (data/findPane.ts `rowAction`):
 *
 *   add / addAgain   "Add" (accent tint), with a caret when the hit offers its
 *                    trunk: "Add with its trunk", "Trunk only"
 *   adding           "Adding…", disabled: taps are dropped
 *   stepper          "− 1 +" with "in batch"; the middle is inert, so a double
 *                    tap cannot add twice; "+" is a deliberate copy, "−"
 *                    removes the newest queued copy
 *   resolve          "Resolve" (warning outline): the label may have printed
 *   cantPrint        "Can't print", disabled
 *
 * A control that appears under a finger ignores the pointer for
 * CONFIRM_INERT_MS (the second tap of a double tap on Add lands on the new
 * stepper, not on its "+").
 */
import { computed, ref, useId } from "vue";
import Menu from "primevue/menu";
import type { MenuItem } from "primevue/menuitem";
import type { RowAction } from "@/data/findPane";
import type { TrunkMode } from "@/data/trunks";

const props = defineProps<{
  action: RowAction;
  /** What the label is called, for the buttons' names: "7.12". */
  name: string;
  /** "Add to batch" on the hero and the sticker sheet. */
  long?: boolean;
}>();

const emit = defineEmits<{ add: [trunk: TrunkMode]; copy: []; stepDown: []; resolve: [] }>();

const menu = ref<InstanceType<typeof Menu> | null>(null);
const menuId = `${useId()}-add-menu`;
const open = ref(false);
const addLabel = computed(() => (props.action.kind === "addAgain" ? "Add again" : props.long ? "Add to batch" : "Add"));
const items = computed<MenuItem[]>(() => [
  { label: "Add with its trunk", icon: "pi pi-plus", command: () => emit("add", "with") },
  { label: "Trunk only", icon: "pi pi-plus", command: () => emit("add", "only") },
]);

function toggle(event: MouseEvent) {
  if (open.value) {
    menu.value?.hide();
    return;
  }
  menu.value?.show(event, event.currentTarget as HTMLElement);
}

const main = ref<HTMLButtonElement | null>(null);
const root = ref<HTMLElement | null>(null);
/** Focus the action: its main button, else the first one that takes input (the stepper's "+"). */
defineExpose({
  focus: () => (main.value ?? root.value?.querySelector<HTMLButtonElement>("button:not(:disabled)"))?.focus(),
});
</script>

<template>
  <div ref="root" class="add-action" :class="{ 'add-action--long': long }">
    <div v-if="action.kind === 'add' || action.kind === 'addAgain'" class="act-split" :class="{ 'act-split--one': !action.trunk }">
      <button ref="main" type="button" class="act-split__main" :aria-label="`${addLabel} ${name}`.trim()" @click="emit('add', 'none')">
        <i class="pi pi-plus" aria-hidden="true" /><span>{{ addLabel }}</span>
      </button>
      <template v-if="action.trunk">
        <button
          type="button"
          class="act-split__more"
          :aria-label="`More ways to add ${name}`.trim()"
          title="With its trunk, or the trunk only"
          aria-haspopup="menu"
          :aria-expanded="open"
          :aria-controls="open ? menuId : undefined"
          @click="toggle"
        >
          <i class="pi pi-chevron-down" aria-hidden="true" />
        </button>
        <Menu :id="menuId" ref="menu" :model="items" popup @show="open = true" @hide="open = false">
          <template #item="{ item, props: slot }">
            <a class="act-menu__item" v-bind="slot.action"><i :class="item.icon" aria-hidden="true" /><span>{{ item.label }}</span></a>
          </template>
        </Menu>
      </template>
    </div>

    <button v-else-if="action.kind === 'adding'" type="button" class="act-split act-split--one act-busy" disabled>
      <i class="pi pi-spin pi-spinner" aria-hidden="true" /><span>Adding…</span>
    </button>

    <div v-else-if="action.kind === 'stepper'" class="act-stepper" role="group" :aria-label="`${name}: ${action.copies} in batch`.trim()">
      <button type="button" class="act-stepper__btn" :disabled="!action.canStepDown" :aria-label="`Remove one copy of ${name}`.trim()" @click="emit('stepDown')">
        <i class="pi pi-minus" aria-hidden="true" />
      </button>
      <span class="act-stepper__n" aria-hidden="true">
        <b>{{ action.copies }}</b><small>{{ action.busy ? "adding…" : "in batch" }}</small>
      </span>
      <button type="button" class="act-stepper__btn" :disabled="!action.canStepUp" :aria-label="`Add one more copy of ${name}`.trim()" @click="emit('copy')">
        <i class="pi pi-plus" aria-hidden="true" />
      </button>
    </div>

    <button v-else-if="action.kind === 'resolve'" ref="main" type="button" class="act-resolve" @click="emit('resolve')">
      <i class="pi pi-question-circle" aria-hidden="true" /><span>Resolve</span>
    </button>

    <button v-else type="button" class="act-cant" disabled :title="action.reason || undefined">
      <span>Can't print</span>
    </button>
  </div>
</template>

<style scoped>
.add-action {
  width: 100%;
  min-width: 0;
}
/* A control that appears under a finger is inert at first (CONFIRM_INERT_MS). */
@keyframes act-inert {
  from,
  to {
    pointer-events: none;
  }
}
.act-split,
.act-stepper,
.act-resolve,
.act-cant {
  width: 100%;
  height: var(--op-ctl, 48px);
  border-radius: 11px;
  animation: act-inert 600ms;
  touch-action: manipulation;
}
.act-split {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 46px;
  overflow: hidden;
  background: var(--admin-accent-tint-strong);
  color: var(--tds-accent-ink);
  font-weight: 600;
}
.act-split--one {
  grid-template-columns: minmax(0, 1fr);
}
.act-split__main,
.act-split__more,
.act-busy {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  min-width: 0;
  height: 100%;
  color: inherit;
  font: inherit;
  white-space: nowrap;
  cursor: pointer;
}
.act-split__more {
  border-left: 1px solid color-mix(in srgb, var(--tds-accent) 32%, transparent);
}
.act-split__main:hover,
.act-split__more:hover {
  background: var(--admin-accent-tint);
}
.act-busy {
  cursor: default;
  opacity: 0.8;
}
.act-stepper {
  display: grid;
  grid-template-columns: 46px minmax(0, 1fr) 46px;
  overflow: hidden;
  border: 1.5px solid var(--tds-accent);
  background: var(--admin-accent-tint);
  color: var(--tds-accent-ink);
}
.act-stepper__btn {
  display: grid;
  place-items: center;
  min-width: 0;
  color: inherit;
  font-size: 15px;
  cursor: pointer;
}
.act-stepper__btn:hover:not(:disabled) {
  background: var(--admin-accent-tint-strong);
}
.act-stepper__btn:disabled {
  opacity: 0.4;
  cursor: default;
}
.act-stepper__n {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  min-width: 0;
  color: var(--tds-ink);
  pointer-events: none;
}
.act-stepper__n b {
  font: 600 20px/1 var(--admin-font-display);
  font-variant-numeric: tabular-nums;
}
.act-stepper__n small {
  color: var(--tds-ink-2);
  font-size: 11.5px;
  line-height: 1;
  white-space: nowrap;
}
.act-resolve {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  border: 1.5px solid var(--tds-warn-edge);
  background: var(--tds-surface);
  color: var(--tds-warn);
  font-weight: 600;
  cursor: pointer;
}
.act-resolve:hover {
  background: var(--tds-warn-soft);
}
.act-cant {
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1px dashed var(--admin-field-edge);
  background: transparent;
  color: var(--tds-ink-2);
  font-weight: 600;
  cursor: not-allowed;
}
.add-action button:focus-visible {
  outline: 2px solid var(--tds-accent);
  outline-offset: 2px;
}
.add-action--long .act-split {
  font-size: 1.04em;
}
.act-menu__item {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 11rem;
  min-height: 40px;
  cursor: pointer;
}
.act-menu__item i {
  color: var(--tds-ink-3);
  font-size: 13px;
}
@media (pointer: coarse) {
  .act-menu__item {
    min-height: 48px;
  }
}
</style>
