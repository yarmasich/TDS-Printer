<script setup lang="ts">
/**
 * The navigation rail of the admin shell, from 900px up. Expanded it shows
 * icon, label and count; collapsed it shows icons, and the label of whatever
 * is hovered or focused appears beside it.
 */
import { nextTick, onMounted, ref, watch } from "vue";
import type { AdminSectionKey, AdminTarget } from "@/data/adminNav";
import AdminBrand from "./AdminBrand.vue";
import AdminNavList from "./AdminNavList.vue";

const props = defineProps<{
  active: AdminSectionKey | null;
  collapsed: boolean;
  counts?: Partial<Record<AdminSectionKey, number>>;
  badge?: number;
  /** The signed-in admin's name; empty when it cannot be read. */
  user?: string;
}>();

const emit = defineEmits<{ go: [target: AdminTarget]; toggle: [] }>();

const rail = ref<HTMLElement | null>(null);
/** The label beside a collapsed item. One element for the whole rail, placed
 *  outside the scrolling list so the list's overflow cannot clip it. */
const tip = ref<{ text: string; top: number } | null>(null);

function showTip(event: Event) {
  const source = (event.target as Element | null)?.closest<HTMLElement>("[data-tip]");
  if (!source || !rail.value) {
    tip.value = null; // moved on to something that has its label on show
    return;
  }
  const box = source.getBoundingClientRect();
  tip.value = {
    text: source.dataset.tip ?? "",
    top: box.top + box.height / 2 - rail.value.getBoundingClientRect().top,
  };
}
function hideTip() {
  tip.value = null;
}
watch(() => props.collapsed, hideTip);

/**
 * In a short window the list scrolls. Wherever the page was opened from (the
 * palette, a link, the address bar), the current item is brought into view,
 * so "you are here" is never below the fold. Only the list moves, never the
 * page, and only as far as it has to.
 */
const scroller = ref<HTMLElement | null>(null);
function revealCurrent() {
  const box = scroller.value;
  const item = box?.querySelector<HTMLElement>('[aria-current="page"]');
  if (!box || !item) return;
  const frame = box.getBoundingClientRect();
  const at = item.getBoundingClientRect();
  const margin = 8;
  if (at.top < frame.top + margin) box.scrollTop -= frame.top + margin - at.top;
  else if (at.bottom > frame.bottom - margin) box.scrollTop += at.bottom - (frame.bottom - margin);
}
onMounted(revealCurrent);
watch(() => [props.active, props.collapsed], () => void nextTick(revealCurrent));
</script>

<template>
  <nav
    ref="rail"
    class="admin-rail admin-glass admin-glass--strong"
    :class="{ 'admin-rail--collapsed': collapsed }"
    aria-label="Admin sections"
    @mouseover="showTip"
    @mouseleave="hideTip"
    @focusin="showTip"
    @focusout="hideTip"
    @keydown.esc="hideTip"
  >
    <AdminBrand class="rail-brand" :mark-only="collapsed" />

    <div ref="scroller" class="rail-scroll" @scroll.passive="hideTip">
      <AdminNavList :active="active" :collapsed="collapsed" :counts="counts" :badge="badge" @go="emit('go', $event)" />
    </div>

    <div class="rail-foot">
      <span class="rail-foot__who">{{ user ? `Signed in as ${user}` : "Signed in" }}</span>
      <button
        type="button"
        class="rail-toggle"
        :aria-label="collapsed ? 'Expand menu' : 'Collapse menu'"
        :aria-expanded="!collapsed"
        :data-tip="collapsed ? 'Expand menu' : undefined"
        :title="collapsed ? undefined : 'Collapse menu'"
        @click="emit('toggle')"
      >
        <i :class="collapsed ? 'pi pi-angle-double-right' : 'pi pi-angle-double-left'" aria-hidden="true" />
      </button>
    </div>

    <!-- Says nothing new to a screen reader: every item already has its name. -->
    <div v-if="collapsed && tip" class="rail-tip" aria-hidden="true" :style="{ top: `${tip.top}px` }">{{ tip.text }}</div>
  </nav>
</template>

<style scoped>
.admin-rail {
  --nav-gutter: 10px;
  position: sticky;
  top: var(--shell-gap, 16px);
  /* Above the top bar, so a collapsed item's label can reach over it. */
  z-index: 6;
  display: flex;
  flex-direction: column;
  align-self: start;
  min-width: 0;
  height: calc(100vh - 2 * var(--shell-gap, 16px));
  height: calc(100dvh - 2 * var(--shell-gap, 16px));
  padding: 14px var(--nav-gutter) 10px;
  border-radius: var(--admin-radius-rail);
  color: var(--tds-ink);
}

.rail-brand {
  flex: none;
  padding: 6px 10px 14px;
  overflow: hidden;
}

/* The list scrolls on a short screen; the brand and the footer stay put.
   Pulled out to the rail's edges so the current-page marker sits on the edge
   and is not clipped by this element's overflow. */
.rail-scroll {
  flex: 1;
  min-height: 0;
  margin-inline: calc(-1 * var(--nav-gutter));
  padding-inline: var(--nav-gutter);
  overflow-x: hidden;
  overflow-y: auto;
  scrollbar-width: thin;
}

.rail-foot {
  display: flex;
  flex: none;
  align-items: center;
  gap: 8px;
  margin-top: 10px;
  padding: 10px 2px 0 8px;
  border-top: 1px solid var(--tds-glass-edge);
  color: var(--tds-ink-3);
  font-size: 13px;
}
.rail-foot__who {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.rail-toggle {
  display: grid;
  flex: none;
  place-items: center;
  width: 36px;
  height: 36px;
  border-radius: 10px;
  color: var(--tds-ink-2);
  cursor: pointer;
}
.rail-toggle:hover {
  background: var(--admin-hover);
}
.rail-toggle:active {
  background: var(--admin-press);
}
.rail-toggle:focus-visible {
  outline: 2px solid var(--tds-accent);
  outline-offset: -2px;
}

.admin-rail--collapsed .rail-brand {
  justify-content: center;
  padding-inline: 0;
}
.admin-rail--collapsed .rail-foot {
  justify-content: center;
  padding-inline: 0;
}
.admin-rail--collapsed .rail-foot__who {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
}

.rail-tip {
  position: absolute;
  left: calc(100% + 8px);
  z-index: 1;
  max-width: 18rem;
  padding: 6px 10px;
  border-radius: 8px;
  background: var(--tds-ink);
  box-shadow: 0 6px 18px -6px rgb(0 0 0 / 0.45);
  color: var(--tds-surface);
  font-size: 13px;
  font-weight: 500;
  line-height: 1.3;
  white-space: nowrap;
  pointer-events: none;
  translate: 0 -50%;
}

@media (pointer: coarse) {
  .rail-toggle {
    width: 44px;
    height: 44px;
  }
}
</style>
