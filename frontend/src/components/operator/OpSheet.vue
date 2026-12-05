<script setup lang="ts">
/**
 * The one sheet of the operator pages: a side panel on the right while the
 * page has two panes, a bottom sheet in one column (portrait tablet, phone).
 * With placement "menu" and an `anchor`, it is a popup under that button
 * instead (the station menu and the bar's site and printer chips), except on
 * a phone-width window, where it stays a bottom sheet (data/operatorShell.ts
 * sheetPlacement).
 * On glass with the desk's blur; opaque and unblurred on touch and on the
 * kiosk (the operator block of style.css points `--admin-overlay` at the
 * card colour there). Built on PrimeVue's Drawer: modal, focus trapped,
 * Escape and a tap outside close it unless `dismissable` is false.
 *
 *   <OpSheet v-model:visible="open" title="Choose site" @hide="focusSearch">
 *     ...body (scrolls)...
 *     <template #footer>...stays in view...</template>
 *   </OpSheet>
 *
 * Focus goes to the element with `autofocus` inside, else to Close. When the
 * sheet closes, focus returns to what had it before (unless `returnFocus` is
 * false) and then `hide` is emitted, so a page can move it elsewhere.
 * Toggle `visible`; never `v-if` an open sheet (the Drawer would leave its
 * Escape listener behind; this component also cleans up after one).
 */
import { nextTick, onBeforeUnmount, ref, useId, watch } from "vue";
import Drawer from "primevue/drawer";
import Popover from "primevue/popover";
import { useOperatorLayout } from "@/composables/useOperatorLayout";
import { sheetPlacement, type SheetPlacement } from "@/data/operatorShell";
import { openerFor, trackPresses } from "@/composables/sheetOpener";

const visible = defineModel<boolean>("visible", { required: true });

const props = withDefaults(
  defineProps<{
    title: string;
    /** A line under the title. */
    description?: string;
    /** auto: side panel with two panes, bottom sheet in one column. menu: a popup under `anchor`. */
    placement?: SheetPlacement;
    /** placement "menu": a selector for the button it drops from. */
    anchor?: string;
    /** Width of the side panel. */
    width?: string;
    /** Escape, a tap outside and Close close it. false: only the page does (no Close button). */
    dismissable?: boolean;
    /** Put focus back where it was on close. false: the page moves it in `hide`. */
    returnFocus?: boolean;
  }>(),
  { description: "", placement: "auto", width: "28rem", dismissable: true, returnFocus: true },
);

const emit = defineEmits<{ show: []; hide: [] }>();

defineSlots<{ default?(): unknown; footer?(): unknown; actions?(): unknown }>();

const layout = useOperatorLayout();
/** Decided each time the sheet opens, so a resize never moves an open sheet. */
const mode = ref<"menu" | "side" | "bottom">(sheetPlacement(props.placement, layout, false));
const pop = ref<InstanceType<typeof Popover> | null>(null);

trackPresses();

watch(
  visible,
  (open) => {
    if (!open) {
      if (mode.value === "menu") pop.value?.hide();
      return;
    }
    const el = props.placement === "menu" ? openerFor(props.anchor) : null;
    mode.value = sheetPlacement(props.placement, layout, !!el);
    if (mode.value === "menu" && el) {
      // After the press that opened it has finished: the popup's outside-click
      // listener must not hear that same click and close it again.
      setTimeout(() => {
        if (!visible.value || mode.value !== "menu") return;
        pop.value?.show({ currentTarget: el } as unknown as Event, el);
        holdOpener(el);
      }, 0);
    }
  },
  { immediate: true },
);

/** While the popup is open, pressing the button it hangs from closes it
 *  (before that button's own handler, which would only open it again). */
let releaseOpener: (() => void) | null = null;
function holdOpener(el: HTMLElement) {
  releaseOpener?.();
  const close = (event: Event) => {
    event.stopImmediatePropagation();
    event.preventDefault();
    visible.value = false;
  };
  el.addEventListener("click", close, true);
  releaseOpener = () => {
    el.removeEventListener("click", close, true);
    releaseOpener = null;
  };
}

function onPopHide() {
  releaseOpener?.();
  if (visible.value) visible.value = false;
  onHide();
}
const titleId = `op-sheet-${useId()}`;

const drawer = ref<{ unbindDocumentKeyDownListener?: () => void } | null>(null);
let opener: HTMLElement | null = null;

function root(): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[aria-labelledby="${titleId}"]`);
}

function onShow() {
  opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  emit("show");
  void nextTick(() => {
    const el = root();
    if (!el || el.contains(document.activeElement)) return;
    (el.querySelector<HTMLElement>("[autofocus]") ?? el.querySelector<HTMLElement>(".op-sheet__close") ?? el).focus();
  });
}

function onHide() {
  const el = root();
  const focusWasInside = !document.activeElement || document.activeElement === document.body || !!el?.contains(document.activeElement);
  if (props.returnFocus && focusWasInside && opener?.isConnected) opener.focus();
  opener = null;
  emit("hide");
}

onBeforeUnmount(() => {
  releaseOpener?.();
  drawer.value?.unbindDocumentKeyDownListener?.();
});
</script>

<template>
  <Popover
    v-if="mode === 'menu'"
    ref="pop"
    class="op-sheet op-sheet--menu"
    :style="{ '--op-sheet-width': width }"
    :aria-labelledby="titleId"
    :dismissable="dismissable"
    :close-on-escape="dismissable"
    :pt="{ content: { class: 'op-sheet__menu' } }"
    @show="onShow"
    @hide="onPopHide"
  >
    <div class="op-sheet__header">
      <div class="op-sheet__titles">
        <h2 :id="titleId" class="op-sheet__title">{{ title }}</h2>
        <p v-if="description" class="op-sheet__description">{{ description }}</p>
      </div>
      <slot name="actions" />
      <button v-if="dismissable" type="button" class="op-sheet__close" aria-label="Close" @click="visible = false">
        <i class="pi pi-times" aria-hidden="true" />
      </button>
    </div>
    <div class="op-sheet__content">
      <slot />
    </div>
    <div v-if="$slots.footer" class="op-sheet__footer">
      <slot name="footer" />
    </div>
  </Popover>
  <Drawer
    v-else
    ref="drawer"
    v-model:visible="visible"
    :position="mode === 'side' ? 'right' : 'bottom'"
    :dismissable="dismissable"
    :close-on-escape="dismissable"
    :show-close-icon="false"
    class="op-sheet"
    :class="mode === 'side' ? 'op-sheet--side' : 'op-sheet--bottom'"
    :style="{ '--op-sheet-width': width }"
    :aria-labelledby="titleId"
    :pt="{
      header: { class: 'op-sheet__header' },
      content: { class: 'op-sheet__content' },
      footer: { class: 'op-sheet__footer' },
    }"
    @show="onShow"
    @hide="onHide"
  >
    <template #header>
      <div class="op-sheet__titles">
        <h2 :id="titleId" class="op-sheet__title">{{ title }}</h2>
        <p v-if="description" class="op-sheet__description">{{ description }}</p>
      </div>
      <slot name="actions" />
      <button v-if="dismissable" type="button" class="op-sheet__close" aria-label="Close" @click="visible = false">
        <i class="pi pi-times" aria-hidden="true" />
      </button>
    </template>
    <slot />
    <template v-if="$slots.footer" #footer>
      <slot name="footer" />
    </template>
  </Drawer>
</template>

<!-- Unscoped: the sheet is teleported to <body>, outside this component's
     scope attribute. Every rule is under the skin scope and names only the
     classes this component puts on the Drawer. -->
<style>
html.tds-admin .op-sheet {
  display: flex;
  flex-direction: column;
  color: var(--tds-ink);
  font-size: var(--op-text, 16px);
}
html.tds-admin .op-sheet--side {
  width: min(var(--op-sheet-width, 28rem), 100vw);
  height: 100%;
  border-width: 0 0 0 1px;
  border-radius: var(--admin-radius-rail, 22px) 0 0 var(--admin-radius-rail, 22px);
  padding-right: env(safe-area-inset-right);
}
html.tds-admin .op-sheet--bottom {
  width: 100%;
  height: auto;
  max-height: min(88dvh, calc(100% - 24px));
  border-width: 1px 0 0;
  border-radius: var(--admin-radius-rail, 22px) var(--admin-radius-rail, 22px) 0 0;
}

/* The popup: under its button, as wide as the sheet would be, its own body
   scrolling. Colour, edge, radius and shadow come from PrimeVue's popover
   tokens, which admin.css points at the admin's overlay. No arrow: the
   button it hangs from is right above it. */
html.tds-admin .op-sheet--menu {
  width: min(var(--op-sheet-width, 28rem), calc(100vw - 24px));
  border-radius: var(--admin-radius-panel, 18px);
}
html.tds-admin .op-sheet--menu::before,
html.tds-admin .op-sheet--menu::after {
  display: none;
}
html.tds-admin .op-sheet__menu {
  display: flex;
  flex-direction: column;
  max-height: min(72vh, 680px);
  padding: 0;
}

html.tds-admin .op-sheet__header {
  display: flex;
  flex: none;
  align-items: flex-start;
  gap: 12px;
  padding: 16px 14px 10px 22px;
}
html.tds-admin .op-sheet__titles {
  flex: 1 1 auto;
  min-width: 0;
  padding-top: 6px;
}
html.tds-admin .op-sheet__title {
  margin: 0;
  font: 600 22px/1.15 var(--admin-font-display);
  letter-spacing: 0.005em;
  overflow-wrap: anywhere;
}
html.tds-admin .op-sheet__description {
  margin: 4px 0 0;
  font-size: 14.5px;
  line-height: 1.4;
  color: var(--tds-ink-2);
}
html.tds-admin .op-sheet__close {
  display: grid;
  flex: none;
  place-items: center;
  width: 44px;
  height: 44px;
  margin-left: auto;
  border-radius: var(--admin-radius-control, 11px);
  color: var(--tds-ink-2);
  font-size: 15px;
  cursor: pointer;
  touch-action: manipulation;
}
html.tds-admin .op-sheet__close:hover {
  background: var(--admin-hover);
}
html.tds-admin .op-sheet__close:focus-visible {
  outline: 2px solid var(--tds-accent);
  outline-offset: -2px;
}
html.tds-admin .op-sheet__content {
  flex: 1 1 auto;
  min-height: 0;
  padding: 4px 22px 22px;
  overflow-y: auto;
  overscroll-behavior: contain;
}
html.tds-admin .op-sheet--bottom .op-sheet__content:last-child {
  padding-bottom: calc(22px + env(safe-area-inset-bottom));
}
html.tds-admin .op-sheet__footer {
  display: flex;
  flex: none;
  flex-wrap: wrap;
  gap: var(--op-gap, 8px);
  padding: 14px 22px;
  border-top: 1px solid var(--tds-glass-edge);
}
html.tds-admin .op-sheet--bottom .op-sheet__footer {
  padding-bottom: calc(14px + env(safe-area-inset-bottom));
}

@media (pointer: coarse) {
  html.tds-admin .op-sheet__close {
    width: 48px;
    height: 48px;
  }
}
@media (max-width: 599.98px) {
  html.tds-admin .op-sheet__header {
    padding: 14px 10px 8px 16px;
  }
  html.tds-admin .op-sheet__content {
    padding: 4px 16px 16px;
  }
  html.tds-admin .op-sheet__footer {
    padding: 12px 16px;
  }
}
@media (prefers-reduced-motion: reduce) {
  html.tds-admin .op-sheet {
    animation: none;
  }
}
</style>
