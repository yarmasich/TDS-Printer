<script setup lang="ts">
/**
 * The admin's navigation: Overview, then the sections in their groups. The
 * rail and the mobile drawer both render this list, so the two can never
 * drift apart.
 *
 * Every item is a real link (`#printers`), so it can be opened in a new tab
 * or copied; a plain click is handed to the shell instead, which asks the
 * current section about unsaved changes before it switches.
 */
import { useId } from "vue";
import { ADMIN_GROUPS, formatAdminHash, type AdminSectionKey, type AdminTarget } from "@/data/adminNav";

const props = defineProps<{
  /** The section on screen; `null` when none of the listed ones is (the dev kit). */
  active: AdminSectionKey | null;
  /** Icons only. Labels stay in the accessibility tree and move to a tooltip. */
  collapsed?: boolean;
  /** How many things a section holds, shown beside its label. */
  counts?: Partial<Record<AdminSectionKey, number>>;
  /** How many things need attention; shown on Overview when above zero. */
  badge?: number;
  /** Marks the current item for a container that focuses `[autofocus]` when it opens (the drawer). */
  focusCurrent?: boolean;
}>();

const emit = defineEmits<{ go: [target: AdminTarget] }>();

const groupId = useId();

function count(key: AdminSectionKey): string | null {
  const value = props.counts?.[key];
  return typeof value === "number" ? value.toLocaleString("en-US") : null;
}

/** What the collapsed rail shows on hover or focus. */
function tip(key: AdminSectionKey, label: string): string {
  if (key === "overview" && props.badge) return `${label} · ${props.badge.toLocaleString("en-US")} need attention`;
  const shown = count(key);
  return shown === null ? label : `${label} · ${shown}`;
}

function follow(event: MouseEvent, section: AdminSectionKey) {
  // New tab, new window, download: those belong to the browser.
  if (event.defaultPrevented || event.button !== 0) return;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  emit("go", { section });
}
</script>

<template>
  <div class="nav-list" :class="{ 'nav-list--collapsed': collapsed }">
    <div
      v-for="(group, index) in ADMIN_GROUPS"
      :key="group.key ?? 'top'"
      class="nav-group"
      :role="group.label ? 'group' : undefined"
      :aria-labelledby="group.label ? `${groupId}-${index}` : undefined"
    >
      <p v-if="group.label" :id="`${groupId}-${index}`" class="nav-group__label">
        <span>{{ group.label }}</span>
      </p>
      <ul class="nav-group__items">
        <li v-for="section in group.sections" :key="section.key">
          <a
            class="nav-item"
            :href="formatAdminHash({ section: section.key })"
            :aria-current="active === section.key ? 'page' : undefined"
            :autofocus="focusCurrent && active === section.key ? true : undefined"
            :data-tip="collapsed ? tip(section.key, section.label) : undefined"
            :data-nav="section.key"
            @click="follow($event, section.key)"
          >
            <i :class="section.icon" aria-hidden="true" />
            <span class="nav-item__label">{{ section.label }}</span>
            <span v-if="section.key === 'overview' && badge" class="nav-item__flag">
              {{ badge.toLocaleString("en-US") }}<span class="nav-item__spoken"> need attention</span>
            </span>
            <span v-else-if="count(section.key) !== null" class="nav-item__count">
              <span class="nav-item__spoken">, </span>{{ count(section.key) }}
            </span>
          </a>
        </li>
      </ul>
    </div>
  </div>
</template>

<style scoped>
.nav-list {
  display: flex;
  flex-direction: column;
}

.nav-group__label {
  margin: 14px 12px 4px;
  font-size: 12.5px;
  line-height: 1.45;
  color: var(--tds-ink-3);
}
.nav-group__items {
  display: flex;
  flex-direction: column;
  margin: 0;
  padding: 0;
  list-style: none;
}

.nav-item {
  position: relative;
  display: flex;
  align-items: center;
  gap: 11px;
  min-height: 40px;
  padding: 0 12px;
  border-radius: var(--admin-radius-control);
  color: var(--tds-ink-2);
  font-weight: 500;
  text-decoration: none;
  transition: background-color 0.12s;
}
.nav-item > i {
  flex: none;
  width: 18px;
  font-size: 15px;
  text-align: center;
  color: var(--tds-ink-3);
}
.nav-item__label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.nav-item:hover {
  background: var(--admin-hover);
}
.nav-item:active {
  background: var(--admin-press);
}
.nav-item:focus-visible {
  outline: 2px solid var(--tds-accent);
  outline-offset: -2px;
}

.nav-item__count {
  margin-left: auto;
  font-size: 12.5px;
  font-variant-numeric: tabular-nums;
  color: var(--tds-ink-3);
}
/* Orange is "you are here" and "needs you". The fill is the deeper of the two
   selected tokens: white on it is 5.2:1, on the brighter one only 3.6:1. */
.nav-item__flag {
  flex: none;
  min-width: 20px;
  margin-left: auto;
  padding: 0 6px;
  border-radius: 999px;
  background: var(--tds-selected-edge);
  color: var(--tds-selected-ink);
  font-size: 12px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  line-height: 20px;
  text-align: center;
}
/* For a screen reader only: "Overview 3 need attention", "Printers, 13". */
.nav-item__spoken {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}

.nav-item[aria-current] {
  background: var(--admin-press);
  box-shadow: inset 0 0 0 1px var(--tds-glass-edge);
  color: var(--tds-ink);
}
.nav-item[aria-current] > i {
  color: var(--tds-accent);
}
/* The current page carries the label-tape marker, flush with the edge of the
   surface the list sits on (`--nav-gutter` is that surface's side padding). */
.nav-item[aria-current]::before {
  content: "";
  position: absolute;
  top: 9px;
  bottom: 9px;
  left: calc(-1 * var(--nav-gutter, 10px));
  width: 4px;
  border-radius: 0 4px 4px 0;
  background: var(--tds-selected);
}

/* ── collapsed: icons, a rule where a group starts, the badge on the icon ── */
.nav-list--collapsed .nav-group__label {
  height: 1px;
  margin: 9px 10px;
  background: var(--tds-glass-edge);
}
.nav-list--collapsed .nav-group__label > span,
.nav-list--collapsed .nav-item__label {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
.nav-list--collapsed .nav-item {
  justify-content: center;
  padding: 0;
}
.nav-list--collapsed .nav-item__count {
  display: none;
}
.nav-list--collapsed .nav-item__flag {
  position: absolute;
  top: 2px;
  right: 2px;
  min-width: 17px;
  margin: 0;
  padding: 0 4px;
  font-size: 11px;
  line-height: 17px;
}

@media (pointer: coarse) {
  .nav-item {
    min-height: 44px;
  }
}
@media (prefers-reduced-motion: reduce) {
  .nav-item {
    transition: none;
  }
}
</style>
