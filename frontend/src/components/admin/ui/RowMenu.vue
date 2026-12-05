<script setup lang="ts">
/**
 * The "More actions" button of a list row and its menu: the one way every
 * admin list offers the actions a row does not show inline. A destructive
 * item ("Delete printer") is always last, after a separator, in danger ink
 * (src/data/adminRowMenu.ts); a row never carries a bare red trash icon.
 *
 * Pressing the button of the open menu closes it. The menu is teleported, so
 * it closes itself when its section is left (KeepAlive deactivation) and
 * `hide()` is exposed for a section that must close it sooner.
 */
import { computed, nextTick, onDeactivated, ref, useId } from "vue";
import Button from "primevue/button";
import Menu from "primevue/menu";
import type { MenuItem } from "primevue/menuitem";
import { rowMenuModel, type RowMenuItem } from "@/data/adminRowMenu";

const props = defineProps<{
  /** What the row is, for the button's name: "More actions for WS1". */
  label: string;
  items: RowMenuItem[];
  /** The whole menu is unavailable (a change is being saved). */
  disabled?: boolean;
  /** An action from this menu is running. */
  loading?: boolean;
}>();

const menuId = `${useId()}-menu`;
const menu = ref<InstanceType<typeof Menu> | null>(null);
const open = ref(false);
/** The button that opened the menu: an action starts from it, so a question it asks hands focus back there. */
let trigger: HTMLElement | null = null;
const model = computed<MenuItem[]>(() =>
  rowMenuModel(props.items).map(entry => (entry.separator ? entry : {
    ...entry,
    command: () => {
      trigger?.focus({ preventScroll: true });
      entry.command();
    },
  })) as MenuItem[]);

/** Opens the menu on the button; pressing the button of the open menu closes it. */
async function toggle(event: MouseEvent) {
  const reopening = open.value;
  menu.value?.hide();
  if (reopening) return;
  // `currentTarget` is gone after the tick, so the button is kept now.
  const target = event.currentTarget as HTMLElement;
  trigger = target;
  await nextTick();
  menu.value?.show(event, target);
}

function hide() {
  menu.value?.hide();
}
onDeactivated(hide);

defineExpose({ hide });
</script>

<template>
  <Button
    class="row-menu__button"
    icon="pi pi-ellipsis-h"
    severity="secondary"
    text
    :aria-label="`More actions for ${label}`"
    title="More actions"
    aria-haspopup="menu"
    :aria-controls="open ? menuId : undefined"
    :aria-expanded="open"
    :disabled="disabled"
    :loading="loading"
    @click="toggle"
  />
  <Menu :id="menuId" ref="menu" :model="model" popup @show="open = true" @hide="open = false">
    <template #item="{ item, props: slot }">
      <a class="row-menu__item" :data-danger="item.danger ? '' : undefined" v-bind="slot.action">
        <i :class="item.icon" aria-hidden="true" />
        <span class="row-menu__text">
          <span class="row-menu__label">{{ item.label }}</span>
          <small v-if="item.note" class="row-menu__note">{{ item.note }}</small>
        </span>
      </a>
    </template>
  </Menu>
</template>

<style scoped>
/* The menu is teleported; its items are this component's own markup, so
   these scoped rules still reach them. */
.row-menu__item {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 10rem;
  cursor: pointer;
}
.row-menu__item i {
  font-size: 14px;
  color: var(--tds-ink-3);
}
.row-menu__item[data-danger] {
  color: var(--tds-danger);
}
.row-menu__item[data-danger] i {
  color: inherit;
}
.row-menu__text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
/* Why a disabled item cannot be used: read in ink (see the unscoped rule below). */
.row-menu__note {
  max-width: 18rem;
  color: var(--tds-ink-2);
  font-size: 12.5px;
  line-height: 1.35;
  white-space: normal;
}
</style>

<!-- PrimeVue fades a whole disabled item (.p-disabled { opacity }). An item
     that says why it is disabled keeps its note readable: only its icon and
     label fade. Unscoped because the <li> is PrimeVue's; every selector names
     this component's own classes. -->
<style>
html.tds-admin .p-menu-item.p-disabled:has(.row-menu__note) {
  opacity: 1;
}
html.tds-admin .p-menu-item.p-disabled:has(.row-menu__note) .row-menu__item > i,
html.tds-admin .p-menu-item.p-disabled:has(.row-menu__note) .row-menu__label {
  opacity: 0.55;
}
</style>
