<script setup lang="ts">
/**
 * The admin's top bar: the search button that opens the command palette, the
 * way out to Print and Kiosk, the theme toggle and Sign out. Below 900px it
 * also carries the menu button, because the rail is gone; below 640px the
 * three links move into that menu and the bar keeps menu, search and theme.
 */
import { ref } from "vue";
import { RouterLink } from "vue-router";
import ThemeToggle from "@/components/ThemeToggle.vue";

defineProps<{
  /** No rail on screen: show the menu button. */
  compact: boolean;
  /** Whether the navigation drawer is open, for the menu button's state. */
  menuOpen?: boolean;
}>();

const emit = defineEmits<{ menu: []; search: []; "sign-out": [] }>();

const menuButton = ref<HTMLButtonElement | null>(null);
defineExpose({
  /** For the shell, when the drawer closes without a choice. */
  focusMenu: () => menuButton.value?.focus(),
});

const SEARCH_HINT = "Find a printer, template, discipline or station";
/** ⌘K where the key exists, Ctrl K everywhere else. Both work on either. */
const shortcut = /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent) ? "⌘K" : "Ctrl K";
</script>

<template>
  <header class="admin-topbar admin-glass admin-glass--strong admin-glass--blur">
    <button
      v-if="compact"
      ref="menuButton"
      type="button"
      class="bar-btn bar-btn--icon"
      aria-label="Open menu"
      aria-haspopup="dialog"
      :aria-expanded="menuOpen ? 'true' : 'false'"
      data-shell="menu"
      @click="emit('menu')"
    >
      <i class="pi pi-bars" aria-hidden="true" />
    </button>

    <button
      type="button"
      class="bar-search"
      :aria-label="SEARCH_HINT"
      aria-haspopup="dialog"
      aria-keyshortcuts="Meta+K Control+K"
      data-shell="search"
      @click="emit('search')"
    >
      <i class="pi pi-search" aria-hidden="true" />
      <span class="bar-search__long">{{ SEARCH_HINT }}</span>
      <span class="bar-search__short">Search</span>
      <kbd aria-hidden="true">{{ shortcut }}</kbd>
    </button>

    <div class="bar-actions">
      <RouterLink to="/" class="bar-btn bar-btn--leaves">
        <i class="pi pi-print" aria-hidden="true" /><span>Print</span>
      </RouterLink>
      <RouterLink to="/kiosk" class="bar-btn bar-btn--leaves">
        <i class="pi pi-tablet" aria-hidden="true" /><span>Kiosk</span>
      </RouterLink>
      <ThemeToggle variant="glass" />
      <button type="button" class="bar-btn bar-btn--leaves" data-shell="sign-out" @click="emit('sign-out')">
        <i class="pi pi-sign-out" aria-hidden="true" /><span>Sign out</span>
      </button>
    </div>
  </header>
</template>

<style scoped>
.admin-topbar {
  position: sticky;
  top: var(--shell-gap, 16px);
  z-index: 5;
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
  padding: 8px 10px 8px 8px;
  border-radius: var(--admin-radius-bar);
  color: var(--tds-ink);
}

/* A button dressed as the field it opens. */
.bar-search {
  display: flex;
  flex: 1 1 auto;
  align-items: center;
  gap: 10px;
  min-width: 0;
  max-width: 520px;
  height: 40px;
  padding: 0 8px 0 12px;
  border: 1px solid var(--tds-glass-edge);
  border-radius: var(--admin-radius-control);
  background: var(--tds-glass-sunken);
  color: var(--tds-ink-3);
  font-size: 15px;
  text-align: left;
  cursor: pointer;
  transition: border-color 0.15s;
}
.bar-search:hover {
  border-color: var(--admin-field-edge-hover);
}
.bar-search:focus-visible {
  border-color: var(--tds-accent);
  outline: none;
  box-shadow: var(--admin-focus-halo);
}
.bar-search > i {
  flex: none;
  font-size: 15px;
}
.bar-search__long,
.bar-search__short {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.bar-search__short {
  display: none;
}
.bar-search kbd {
  flex: none;
  margin-left: auto;
  padding: 4px 6px;
  border: 1px solid var(--tds-glass-edge);
  border-radius: 6px;
  color: var(--tds-ink-3);
  font: 500 12px/1 var(--admin-font);
  white-space: nowrap;
}

.bar-actions {
  display: flex;
  flex: none;
  align-items: center;
  gap: 12px;
  margin-left: auto;
}
.bar-btn {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 8px;
  height: 36px;
  padding: 0 12px;
  border-radius: 10px;
  color: var(--tds-ink-2);
  font-weight: 500;
  text-decoration: none;
  white-space: nowrap;
  cursor: pointer;
}
.bar-btn > i {
  font-size: 15px;
}
.bar-btn--icon {
  justify-content: center;
  width: 36px;
  padding: 0;
}
.bar-btn:hover {
  background: var(--admin-hover);
}
.bar-btn:active {
  background: var(--admin-press);
}
.bar-btn:focus-visible {
  outline: 2px solid var(--tds-accent);
  outline-offset: -2px;
}

@media (max-width: 1099.98px) {
  .bar-actions {
    gap: 2px;
  }
}
/* No keyboard to press the shortcut on, and no room to show it. */
@media (max-width: 759.98px), (pointer: coarse) and (hover: none) {
  .bar-search kbd {
    display: none;
  }
}
@media (max-width: 639.98px) {
  .admin-topbar {
    gap: 8px;
    padding: 6px;
  }
  /* Print, Kiosk and Sign out are in the menu at this width. */
  .bar-btn--leaves {
    display: none;
  }
  .bar-search__long {
    display: none;
  }
  .bar-search__short {
    display: block;
  }
}
@media (pointer: coarse) {
  .bar-search,
  .bar-btn {
    height: 44px;
  }
  .bar-btn--icon {
    width: 44px;
  }
}
@media (prefers-reduced-motion: reduce) {
  .bar-search {
    transition: none;
  }
}
</style>
