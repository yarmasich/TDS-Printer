<script setup lang="ts">
/**
 * The command palette: one field that finds a section, an action or an
 * entity (printer, template, station, discipline) and goes there. Opened by
 * the top bar's search button and by ⌘K / Ctrl+K.
 *
 * What matches, and in what order, is decided in data/commandPalette.ts; this
 * component loads the entity lists (each time it opens), keeps
 * the highlighted row and the keyboard, and reports the choice. The choice is
 * emitted only after the dialog has gone: a closing dialog hands focus back
 * to whatever opened it, and the shell moves focus to the new page after
 * that, not before.
 */
import { computed, nextTick, ref, useId, watch } from "vue";
import Dialog from "primevue/dialog";
import { api } from "@/api/client";
import type { DataHall, Discipline, Project, Template } from "@/api/types";
import type { AdminTarget } from "@/data/adminNav";
import {
  buildPaletteIndex, groupPaletteResults, searchPalette, type PaletteItem, type PaletteStation,
} from "@/data/commandPalette";
import { usePrinters } from "@/stores/printers";

const visible = defineModel<boolean>("visible", { required: true });
const emit = defineEmits<{ go: [target: AdminTarget] }>();

// ── data: loaded each time the palette opens ────────────────────────────────

const printers = usePrinters();
const templates = ref<Template[]>([]);
const stations = ref<PaletteStation[]>([]);
const disciplines = ref<Discipline[]>([]);
const halls = ref<DataHall[]>([]);
const projects = ref<Project[]>([]);

const loading = ref(false);
/** Some list failed to load; the rest of the palette still works. */
const incomplete = ref(false);
/** The palette opened again while a load was running: load once more after it. */
let loadAgain = false;

/**
 * Every opening loads the lists again, so a template, station or discipline
 * created or deleted a moment ago in a section is found, or no longer
 * offered. What the last load found stays usable meanwhile (the footer says
 * it is loading), and a list that fails keeps its previous entries.
 */
async function load() {
  if (loading.value) {
    loadAgain = true;
    return;
  }
  loading.value = true;
  try {
    do {
      loadAgain = false;
      // Catalogue reads name the admin token: on a tablet that also holds a
      // station session they would otherwise list only that station's projects.
      const results = await Promise.allSettled([
        printers.loadAll(),
        api.get<Template[]>("/api/templates").then(list => { templates.value = list; }),
        api.get<PaletteStation[]>("/api/stations").then(list => { stations.value = list; }),
        api.get<Discipline[]>("/api/disciplines", { auth: "admin" }).then(list => { disciplines.value = list; }),
        api.get<DataHall[]>("/api/halls", { auth: "admin" }).then(list => { halls.value = list; }),
        api.get<Project[]>("/api/projects", { auth: "admin" }).then(list => { projects.value = list; }),
      ]);
      incomplete.value = results.some(result => result.status === "rejected");
    } while (loadAgain);
  } finally {
    loading.value = false;
  }
}

// ── results and the highlighted row ─────────────────────────────────────────

const query = ref("");
const index = computed(() => buildPaletteIndex({
  printers: printers.printers,
  templates: templates.value,
  stations: stations.value,
  disciplines: disciplines.value,
  halls: halls.value,
  projects: projects.value,
}));
const results = computed(() => searchPalette(index.value, query.value));
const groups = computed(() => groupPaletteResults(results.value));

const activeKey = ref<string | null>(null);
const listId = useId();
const optionId = (key: string) => `${listId}-${key.replace(/[^a-zA-Z0-9]/g, "-")}`;
const list = ref<HTMLElement | null>(null);

// A new query starts at its best match. Lists arriving in the background keep
// the row the user is on, if it is still there.
watch(query, () => { activeKey.value = results.value[0]?.key ?? null; });
watch(results, items => {
  if (!items.some(item => item.key === activeKey.value)) activeKey.value = items[0]?.key ?? null;
}, { immediate: true });

function reveal() {
  void nextTick(() => {
    if (!activeKey.value) return;
    list.value?.querySelector(`#${CSS.escape(optionId(activeKey.value))}`)?.scrollIntoView({ block: "nearest" });
  });
}

function move(step: 1 | -1) {
  const items = results.value;
  if (!items.length) return;
  const at = items.findIndex(item => item.key === activeKey.value);
  activeKey.value = items[(at + step + items.length) % items.length]!.key;
  reveal();
}

// ── choosing ────────────────────────────────────────────────────────────────

let chosen: AdminTarget | null = null;

function choose(item: PaletteItem | undefined) {
  if (!item) return;
  chosen = item.target;
  visible.value = false;
}

function onKeydown(event: KeyboardEvent) {
  if (event.isComposing) return;
  if (event.key === "ArrowDown") {
    event.preventDefault();
    move(1);
  } else if (event.key === "ArrowUp") {
    event.preventDefault();
    move(-1);
  } else if (event.key === "Enter") {
    event.preventDefault();
    choose(results.value.find(item => item.key === activeKey.value));
  }
}

function onShow() {
  chosen = null;
  query.value = "";
  activeKey.value = results.value[0]?.key ?? null;
  if (list.value) list.value.scrollTop = 0;
  void load();
}
function onAfterHide() {
  const target = chosen;
  chosen = null;
  if (target) emit("go", target);
}
</script>

<template>
  <Dialog
    v-model:visible="visible"
    modal
    position="top"
    dismissable-mask
    block-scroll
    :draggable="false"
    :show-header="false"
    class="admin-dialog admin-palette"
    style="--admin-dialog-width: 40rem"
    aria-label="Search the admin"
    v-bind="{ 'aria-labelledby': null }"
    :pt="{ mask: { class: 'admin-palette__mask' }, content: { class: 'admin-palette__content' } }"
    @show="onShow"
    @after-hide="onAfterHide"
  >
    <div class="palette">
      <div class="palette-field">
        <i class="pi pi-search" aria-hidden="true" />
        <input
          v-model="query"
          class="palette-field__input"
          type="text"
          role="combobox"
          aria-label="Find a printer, template, discipline or station"
          aria-autocomplete="list"
          aria-expanded="true"
          :aria-controls="listId"
          :aria-activedescendant="activeKey ? optionId(activeKey) : undefined"
          placeholder="Find a printer, template, discipline or station"
          autocomplete="off"
          autocapitalize="off"
          spellcheck="false"
          enterkeyhint="go"
          autofocus
          @keydown="onKeydown"
        />
        <kbd class="palette-key" aria-hidden="true">Esc</kbd>
      </div>

      <div :id="listId" ref="list" class="palette-list" role="listbox" aria-label="Results">
        <div v-for="group in groups" :key="group.kind" class="palette-group" role="group" :aria-label="group.label">
          <p class="palette-group__label" aria-hidden="true">{{ group.label }}</p>
          <div
            v-for="item in group.items"
            :id="optionId(item.key)"
            :key="item.key"
            class="palette-option"
            role="option"
            :aria-selected="item.key === activeKey"
            :data-key="item.key"
            @mousedown.prevent
            @mousemove="activeKey = item.key"
            @click="choose(item)"
          >
            <i :class="item.icon" aria-hidden="true" />
            <span class="palette-option__title">{{ item.title }}</span>
            <span class="palette-option__context">{{ item.context }}</span>
            <kbd v-if="item.key === activeKey" class="palette-key palette-option__go" aria-hidden="true">↵</kbd>
          </div>
        </div>
        <p v-if="!results.length" class="palette-empty">
          <template v-if="loading">Looking through printers, templates, stations and disciplines…</template>
          <template v-else>Nothing matches “{{ query.trim() }}”. Try a name, an address or a template.</template>
        </p>
      </div>

      <div class="palette-foot">
        <span class="palette-foot__keys" aria-hidden="true">
          <kbd class="palette-key">↑</kbd><kbd class="palette-key">↓</kbd> move
          <kbd class="palette-key">↵</kbd> open
        </span>
        <span class="palette-foot__status" role="status">
          <template v-if="loading && results.length">Loading printers, templates and stations…</template>
          <template v-else-if="incomplete">Some results could not be loaded. Sections and actions still work.</template>
        </span>
      </div>
    </div>
  </Dialog>
</template>

<style scoped>
.palette {
  display: flex;
  flex-direction: column;
  min-height: 0;
  color: var(--tds-ink);
}

.palette-field {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 6px 14px 6px 18px;
  border-bottom: 1px solid var(--tds-glass-edge);
  color: var(--tds-ink-3);
}
.palette-field > i {
  flex: none;
  font-size: 16px;
}
.palette-field__input {
  flex: 1;
  min-width: 0;
  height: 44px;
  padding: 0;
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--tds-ink);
  font: inherit;
  font-size: 17px;
  text-overflow: ellipsis;
}
.palette-field__input::placeholder {
  color: var(--tds-ink-3);
  opacity: 1;
  text-overflow: ellipsis;
}

.palette-key {
  flex: none;
  min-width: 22px;
  padding: 4px 6px;
  border: 1px solid var(--tds-glass-edge);
  border-radius: 6px;
  color: var(--tds-ink-3);
  font: 500 12px/1 var(--admin-font);
  text-align: center;
}

.palette-list {
  max-height: min(56vh, 26rem);
  padding: 6px 8px 8px;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
}
.palette-group__label {
  margin: 8px 10px 4px;
  font-size: 12.5px;
  color: var(--tds-ink-3);
}
.palette-option {
  display: flex;
  align-items: center;
  gap: 11px;
  min-height: 40px;
  padding: 4px 8px 4px 10px;
  border-radius: var(--admin-radius-control);
  cursor: pointer;
  scroll-margin: 6px;
}
.palette-option > i {
  flex: none;
  width: 18px;
  font-size: 15px;
  text-align: center;
  color: var(--tds-ink-3);
}
.palette-option__title {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.palette-option__context {
  flex: 1 1 0;
  min-width: 0;
  overflow: hidden;
  font-size: 13.5px;
  color: var(--tds-ink-3);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.palette-option__go {
  margin-left: auto;
}
.palette-option[aria-selected="true"] {
  background: var(--admin-accent-tint);
}
.palette-option[aria-selected="true"] > i {
  color: var(--tds-accent);
}

.palette-empty {
  margin: 0;
  padding: 28px 16px 30px;
  color: var(--tds-ink-3);
  text-align: center;
  text-wrap: balance;
}

.palette-foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 16px;
  min-height: 40px;
  padding: 6px 16px;
  border-top: 1px solid var(--tds-glass-edge);
  font-size: 12.5px;
  color: var(--tds-ink-3);
}
.palette-foot__keys {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
.palette-foot__keys .palette-key:nth-of-type(3) {
  margin-left: 10px;
}
.palette-foot__status {
  margin-left: auto;
}

/* On a narrow screen a row is two lines: the name, then its context. */
@media (max-width: 559.98px) {
  .palette-option {
    display: grid;
    grid-template-columns: 18px minmax(0, 1fr);
    gap: 0 11px;
    align-items: center;
    padding-block: 6px;
  }
  .palette-option > i {
    grid-row: 1 / span 2;
  }
  .palette-option__context {
    grid-column: 2;
  }
  .palette-option__go,
  .palette-field > .palette-key {
    display: none;
  }
}
/* No keyboard: the key hints are noise, and rows need a finger's height. */
@media (pointer: coarse) {
  .palette-option {
    min-height: 44px;
  }
}
@media (pointer: coarse) and (hover: none) {
  .palette-foot__keys,
  .palette-option__go,
  .palette-field > .palette-key {
    display: none;
  }
  .palette-foot:not(:has(.palette-foot__status:not(:empty))) {
    display: none;
  }
}
</style>

<!-- PrimeVue's own dialog parts, teleported to <body>: global, anchored on
     the classes this component puts on them. -->
<style>
/* Near the top of the screen, like every command palette, with room above. */
html.tds-admin .admin-palette__mask {
  padding-top: min(12vh, 7rem);
}
html.tds-admin .admin-palette__content {
  padding: 0;
  overflow: hidden;
}
@media (max-width: 559.98px) {
  html.tds-admin .admin-palette__mask {
    padding-top: 8px;
  }
}
</style>
