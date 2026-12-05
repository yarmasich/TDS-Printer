<script setup lang="ts">
/**
 * Print's site switcher (the site chip in the bar, and Ctrl/Cmd+K): one
 * filterable list. Each project is a header with its disciplines as
 * "Hall / Discipline" rows (label count, and the printer with its LED or why
 * it cannot print), then "All of <project>"; the list ends with "Everything
 * this station can see". Arrow keys move through the rows, Enter chooses.
 *
 * Presentational: the page passes the catalogue it has loaded once
 * (GET /api/projects, /api/halls, /api/disciplines) and saves what is chosen
 * (`writeSite` in data/operatorContext.ts). Choosing closes the sheet; the page
 * puts focus back in the search field on `hide`.
 */
import { computed, nextTick, ref, watch } from "vue";
import type { DataHall, Discipline, PingResult, Project } from "@/api/types";
import OpSheet from "@/components/operator/OpSheet.vue";
import StatusLed from "@/components/admin/ui/StatusLed.vue";
import { siteRows, type SiteChoice, type SiteRow } from "@/data/operatorContext";
import { ledFor } from "@/data/operatorShell";
import { pillFor, stateWord } from "@/data/printerPill";
import type { Station } from "@/stores/stationAuth";

const visible = defineModel<boolean>("visible", { required: true });

const props = defineProps<{
  projects: readonly Project[];
  halls: readonly Pick<DataHall, "id" | "project_id">[];
  disciplines: readonly Discipline[];
  station: Station | null;
  /** Latest pings by printer id (the page's printer watch), for the LEDs. */
  pings?: Record<number, PingResult | null | undefined>;
  /** The site in use, marked in the list. */
  current?: SiteChoice | null;
  /** The catalogue is still loading, or failed (with its message). */
  loading?: boolean;
  error?: string;
}>();

const emit = defineEmits<{ choose: [choice: SiteChoice]; retry: []; hide: [] }>();

const filter = ref("");
const rows = computed(() =>
  siteRows({
    projects: props.projects, halls: props.halls, disciplines: props.disciplines,
    station: props.station, filter: filter.value, current: props.current ?? null,
  }),
);
type Choosable = Extract<SiteRow, { kind: "site" }>;
const options = computed(() => rows.value.filter((r): r is Choosable => r.kind === "site"));
const active = ref(0);
const listId = "op-site-list";
const optionId = (key: string) => `op-site-${key.replace(/[^\w-]/g, "-")}`;
const activeKey = computed(() => options.value[active.value]?.key ?? "");

watch(filter, () => (active.value = 0));
watch(visible, (open) => {
  if (!open) return;
  filter.value = "";
  const current = options.value.findIndex((o) => o.current);
  active.value = Math.max(0, current);
  void nextTick(scrollActive);
});

function scrollActive() {
  if (!activeKey.value) return;
  document.getElementById(optionId(activeKey.value))?.scrollIntoView({ block: "nearest" });
}

function move(step: number) {
  const count = options.value.length;
  if (!count) return;
  active.value = (active.value + step + count) % count;
  void nextTick(scrollActive);
}

function onKey(event: KeyboardEvent) {
  if (event.key === "ArrowDown") move(1);
  else if (event.key === "ArrowUp") move(-1);
  else if (event.key === "Home" && options.value.length) active.value = 0;
  else if (event.key === "End" && options.value.length) active.value = options.value.length - 1;
  else if (event.key === "Enter") {
    if (event.repeat) return;
    const option = options.value[active.value];
    if (option) choose(option);
  } else return;
  event.preventDefault();
}

function choose(option: Choosable) {
  emit("choose", { ...option.choice });
  visible.value = false;
}

function printerState(option: Choosable): { tone: "ok" | "warn" | "bad" | "idle"; pulse: boolean; text: string } {
  switch (option.status) {
    case "ok": {
      const pill = pillFor(props.pings?.[option.printer!.id]);
      const led = ledFor(pill);
      return { tone: led.tone, pulse: led.pulse, text: `${option.printer!.name} · ${stateWord(pill)}` };
    }
    case "choose":
      return { tone: "warn", pulse: false, text: "Printer chosen at print" };
    case "noPrinter":
      return { tone: "bad", pulse: false, text: "No printer for this station" };
    case "noTemplate":
      return { tone: "bad", pulse: false, text: "No template" };
    default:
      return { tone: "idle", pulse: false, text: "" };
  }
}

const countText = (n: number | undefined) => (n == null ? "" : n === 1 ? "1 label" : `${n.toLocaleString("en-US")} labels`);
</script>

<template>
  <OpSheet v-model:visible="visible" placement="menu" anchor="[data-shell='site-chip']" title="Choose site" description="Searches and the batch use this site." width="34rem" :return-focus="false" @hide="emit('hide')">
    <div class="site-switcher">
      <label class="site-filter">
        <i class="pi pi-search" aria-hidden="true" />
        <input
          v-model="filter"
          type="text"
          role="combobox"
          aria-label="Filter sites"
          aria-autocomplete="list"
          aria-expanded="true"
          :aria-controls="listId"
          :aria-activedescendant="activeKey ? optionId(activeKey) : undefined"
          placeholder="Project, hall or discipline"
          autocomplete="off"
          autocapitalize="off"
          spellcheck="false"
          enterkeyhint="go"
          autofocus
          @keydown="onKey"
        />
      </label>

      <p v-if="loading" class="site-note" role="status">Loading sites…</p>
      <div v-else-if="error" class="site-error" role="alert">
        <span>Could not load sites: {{ error }}</span>
        <button type="button" class="site-retry" @click="emit('retry')">Retry</button>
      </div>
      <p v-else-if="!rows.length" class="site-note" role="status">No site matches “{{ filter }}”.</p>

      <ul v-else :id="listId" class="site-list" role="listbox" aria-label="Sites">
        <template v-for="row in rows" :key="row.key">
          <li v-if="row.kind === 'project'" class="site-project" role="presentation">{{ row.name }}</li>
          <li
            v-else
            :id="optionId(row.key)"
            class="site-option"
            role="option"
            :aria-selected="row.current ? 'true' : 'false'"
            :data-active="row.key === activeKey ? '' : undefined"
            :data-current="row.current ? '' : undefined"
            @click="choose(row)"
            @pointermove="active = options.indexOf(row)"
          >
            <span class="site-option__name">
              <template v-if="row.discipline">
                <span class="site-option__hall">{{ row.hall }} /</span>
                <b>{{ row.discipline }}</b>
              </template>
              <b v-else>{{ row.title }}</b>
            </span>
            <span v-if="row.status" class="site-option__meta">
              <span class="site-option__count">{{ countText(row.count) }}</span>
              <span class="site-option__printer" :data-tone="printerState(row).tone">
                <StatusLed :tone="printerState(row).tone" :label="printerState(row).text" :pulse="printerState(row).pulse" />
                {{ printerState(row).text }}
              </span>
            </span>
            <i v-if="row.current" class="pi pi-check site-option__check" aria-hidden="true" />
          </li>
        </template>
      </ul>
    </div>
  </OpSheet>
</template>

<!-- Unscoped (teleported with the sheet), under the skin scope. -->
<style>
html.tds-admin .site-switcher {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
html.tds-admin .site-filter {
  position: sticky;
  top: 0;
  z-index: 1;
  display: flex;
  align-items: center;
  gap: 10px;
  height: var(--op-ctl, 48px);
  padding: 0 14px;
  border: 1px solid var(--admin-field-edge);
  border-radius: var(--admin-radius-control, 11px);
  background: var(--tds-surface);
  color: var(--tds-ink-3);
}
html.tds-admin .site-filter:focus-within {
  border-color: var(--tds-accent);
  box-shadow: var(--admin-focus-halo);
}
html.tds-admin .site-filter input {
  flex: 1;
  min-width: 0;
  height: 100%;
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--tds-ink);
  font: inherit;
  font-size: max(16px, 1em);
}
html.tds-admin .site-filter input::placeholder {
  color: var(--tds-ink-3);
}
html.tds-admin .site-list {
  margin: 0;
  padding: 0;
  list-style: none;
}
html.tds-admin .site-project {
  padding: 14px 4px 6px;
  font: 600 15px/1.2 var(--admin-font-display);
  letter-spacing: 0.01em;
  color: var(--tds-ink-2);
}
html.tds-admin .site-project:first-child {
  padding-top: 2px;
}
html.tds-admin .site-option {
  position: relative;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  column-gap: 10px;
  min-height: var(--op-row, 48px);
  padding: 6px 12px 6px 14px;
  border-radius: var(--admin-radius-control, 11px);
  cursor: pointer;
  touch-action: manipulation;
}
html.tds-admin .site-option[data-active] {
  background: var(--admin-hover);
}
/* The site in use carries the orange "you are here" edge. */
html.tds-admin .site-option[data-current]::before {
  content: "";
  position: absolute;
  top: 8px;
  bottom: 8px;
  left: 0;
  width: 4px;
  border-radius: 0 4px 4px 0;
  background: var(--tds-selected);
}
html.tds-admin .site-option__name {
  min-width: 0;
  overflow-wrap: anywhere;
}
html.tds-admin .site-option__name b {
  font-weight: 600;
}
html.tds-admin .site-option__hall {
  margin-right: 4px;
  color: var(--tds-ink-2);
}
html.tds-admin .site-option__meta {
  grid-column: 1;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 12px;
  margin-top: 2px;
  font-size: 13.5px;
  color: var(--tds-ink-2);
}
html.tds-admin .site-option__count {
  font-variant-numeric: tabular-nums;
}
html.tds-admin .site-option__count:empty {
  display: none;
}
html.tds-admin .site-option__printer {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}
html.tds-admin .site-option__printer[data-tone="bad"] {
  color: var(--tds-danger);
}
html.tds-admin .site-option__check {
  grid-column: 2;
  grid-row: 1 / span 2;
  color: var(--tds-accent-ink);
}
html.tds-admin .site-note {
  margin: 8px 4px;
  color: var(--tds-ink-2);
}
html.tds-admin .site-error {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
  padding: 12px 14px;
  border: 1px solid var(--tds-danger-edge);
  border-radius: var(--admin-radius-control, 11px);
  background: var(--tds-danger-soft);
  color: var(--tds-danger);
}
html.tds-admin .site-retry {
  min-height: 40px;
  padding: 0 14px;
  border: 1px solid var(--tds-danger-edge);
  border-radius: 10px;
  background: var(--tds-surface);
  color: var(--tds-ink);
  font-weight: 600;
  cursor: pointer;
}
@media (pointer: coarse) {
  html.tds-admin .site-retry {
    min-height: 48px;
  }
}
</style>
