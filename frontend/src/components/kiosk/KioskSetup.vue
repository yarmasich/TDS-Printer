<script setup lang="ts">
/**
 * The kiosk's site chooser: list rows, not dropdowns, sized for a finger.
 * Step 1 the project (`id="kiosk-project"`), step 2 its disciplines grouped by
 * hall (`id="kiosk-discipline"`), each with its label count and the printer it
 * comes out of with its LED ("Printer Test 150 · Ready"), or why it cannot
 * print here ("No template": shown, not chosen).
 *
 * Presentational: KioskPanel passes the catalogue it loaded once (the same
 * one PrintPanel uses) and owns what is chosen (`v-model:project`,
 * `v-model:discipline`) and the Start kiosk button, which sits in the
 * first-run screen's footer or in the sheet's. Rows are native radio buttons,
 * so a keyboard moves through them with the arrow keys.
 *
 * `layout="columns"`: the two steps side by side, each list scrolling inside
 * itself (the first-run screen on a landscape tablet). `stack`: one under the
 * other, inside a sheet that scrolls.
 */
import { computed, useId } from "vue";
import type { DataHall, Discipline, PingResult, Project } from "@/api/types";
import LoadError from "@/components/admin/ui/LoadError.vue";
import SkeletonRows from "@/components/admin/ui/SkeletonRows.vue";
import StatusLed from "@/components/admin/ui/StatusLed.vue";
import { setupDisciplines, setupProjects, type KioskSaved } from "@/data/kioskSite";
import type { Station } from "@/stores/stationAuth";

const project = defineModel<number | null>("project", { required: true });
const discipline = defineModel<number | null>("discipline", { required: true });

const props = withDefaults(
  defineProps<{
    projects: readonly Project[];
    halls: readonly DataHall[];
    disciplines: readonly Discipline[];
    station: Station | null;
    pings: Record<number, PingResult | null | undefined>;
    /** The kiosk's site now, marked "In use". */
    current?: KioskSaved | null;
    loading?: boolean;
    /** "Could not load projects: …" */
    error?: string;
    layout?: "columns" | "stack";
  }>(),
  { current: null, loading: false, error: "", layout: "stack" },
);

const emit = defineEmits<{ retry: [] }>();

const uid = useId();
const projectRows = computed(() => setupProjects(props.projects, props.halls, props.disciplines));
const groups = computed(() => setupDisciplines({
  projectId: project.value, halls: props.halls, disciplines: props.disciplines,
  station: props.station, pings: props.pings, current: props.current,
}));
const firstLoad = computed(() => props.loading && !props.projects.length);
const failed = computed(() => !!props.error && !props.projects.length);

function pickProject(id: number) {
  if (project.value === id) return;
  project.value = id;
  const inProject = setupDisciplines({
    projectId: id, halls: props.halls, disciplines: props.disciplines, station: props.station, pings: {}, current: props.current,
  }).some((g) => g.rows.some((r) => r.id === discipline.value));
  if (!inProject) discipline.value = null;
}
</script>

<template>
  <div class="ks" :class="`ks--${layout}`">
    <section class="ks-step ks-step--projects" :aria-labelledby="`${uid}-p`">
      <h3 :id="`${uid}-p`" class="ks-step__title"><span class="ks-step__n" aria-hidden="true">1</span>Project</h3>
      <div v-if="firstLoad" class="ks-list" aria-busy="true" aria-label="Loading projects"><SkeletonRows :rows="3" /></div>
      <LoadError v-else-if="failed" :message="error" @retry="emit('retry')" />
      <p v-else-if="!projectRows.length" class="ks-empty">No project is open to this station. Ask an administrator.</p>
      <div v-else id="kiosk-project" class="ks-list" role="radiogroup" :aria-labelledby="`${uid}-p`">
        <label v-for="p in projectRows" :key="p.id" class="ks-row" :data-checked="project === p.id ? '' : undefined">
          <input
            type="radio"
            class="ks-radio"
            :name="`${uid}-project`"
            :value="p.id"
            :checked="project === p.id"
            @change="pickProject(p.id)"
          />
          <span class="ks-row__mark" aria-hidden="true" />
          <span class="ks-row__main">
            <b class="ks-row__name">{{ p.name }}</b>{{ " " }}
            <span class="ks-row__meta">{{ p.note }}</span>
          </span>
        </label>
      </div>
    </section>

    <section class="ks-step ks-step--disciplines" :aria-labelledby="`${uid}-d`">
      <h3 :id="`${uid}-d`" class="ks-step__title"><span class="ks-step__n" aria-hidden="true">2</span>Discipline</h3>
      <div v-if="firstLoad" class="ks-list" aria-busy="true" aria-label="Loading disciplines"><SkeletonRows :rows="4" /></div>
      <p v-else-if="failed" class="ks-empty">Disciplines appear once the projects have loaded.</p>
      <p v-else-if="project == null" class="ks-empty">Choose a project first.</p>
      <p v-else-if="!groups.length" class="ks-empty">This project has no disciplines yet.</p>
      <div v-else id="kiosk-discipline" class="ks-list" role="radiogroup" :aria-labelledby="`${uid}-d`">
        <template v-for="g in groups" :key="g.hallId">
          <h4 class="ks-hall">{{ g.hall }}</h4>
          <label
            v-for="r in g.rows"
            :key="r.id"
            class="ks-row ks-row--discipline"
            :data-checked="discipline === r.id ? '' : undefined"
            :data-disabled="r.disabled ? '' : undefined"
            :data-current="r.current ? '' : undefined"
          >
            <input
              type="radio"
              class="ks-radio"
              :name="`${uid}-discipline`"
              :value="r.id"
              :checked="discipline === r.id"
              :disabled="r.disabled"
              @change="discipline = r.id"
            />
            <span class="ks-row__mark" aria-hidden="true" />
            <span class="ks-row__main">
              <span class="ks-row__top">
                <b class="ks-row__name">{{ r.name }}</b>{{ " " }}
                <span class="ks-row__count">{{ r.countText }}</span>
              </span>{{ " " }}
              <span class="ks-row__printer" :data-tone="r.tone">
                <StatusLed :tone="r.tone" :label="r.stateText" :pulse="r.pulse" />
                {{ r.stateText }}
              </span>
            </span>{{ " " }}
            <span v-if="r.current" class="ks-row__now">In use</span>
          </label>
        </template>
      </div>
    </section>
  </div>
</template>

<style scoped>
.ks {
  display: flex;
  flex-direction: column;
  gap: 18px;
}
/* One under the other: as tall as the rows, inside something that scrolls. */
.ks--stack {
  flex: none;
}
.ks--columns {
  display: grid;
  grid-template-columns: minmax(0, 5fr) minmax(0, 7fr);
  flex: 1 1 auto;
  gap: 20px;
  min-height: 0;
}
.ks-step {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
  min-height: 0;
}
.ks-step__title {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 0;
  font: 600 18px/1.2 var(--admin-font-display);
  letter-spacing: 0.01em;
  color: var(--tds-ink);
}
.ks-step__n {
  display: grid;
  place-items: center;
  width: 26px;
  height: 26px;
  border-radius: 999px;
  background: var(--admin-accent-tint-strong);
  color: var(--tds-accent-ink);
  font: 600 15px/1 var(--admin-font-display);
  font-variant-numeric: tabular-nums;
}
.ks-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-height: 0;
}
/* Side by side, each list scrolls inside its own column: the page never does. */
.ks--columns .ks-list {
  flex: 1 1 auto;
  padding: 2px 4px 4px 2px;
  overflow-y: auto;
  overscroll-behavior: contain;
}
.ks-hall {
  margin: 10px 4px 2px;
  font: 600 15px/1.2 var(--admin-font-display);
  letter-spacing: 0.01em;
  color: var(--tds-ink-2);
}
.ks-hall:first-child {
  margin-top: 0;
}

/* A row is a label around a hidden native radio: the whole row is the target. */
.ks-row {
  position: relative;
  display: flex;
  flex: none;
  align-items: center;
  gap: 14px;
  min-height: var(--op-row, 56px);
  padding: 10px 16px 10px 14px;
  border: 1px solid var(--tds-glass-edge);
  border-radius: var(--admin-radius-control, 11px);
  background: var(--tds-glass);
  cursor: pointer;
  touch-action: manipulation;
  -webkit-tap-highlight-color: transparent;
}
.ks-row:hover:not([data-disabled]) {
  background: var(--tds-glass-strong);
}
.ks-row[data-checked] {
  border-color: var(--tds-accent-edge);
  background: var(--admin-accent-tint);
  box-shadow: inset 0 0 0 1px var(--tds-accent-edge);
}
.ks-row[data-disabled] {
  cursor: default;
  background: transparent;
  border-style: dashed;
}
.ks-row:has(.ks-radio:focus-visible) {
  outline: 2px solid var(--tds-accent);
  outline-offset: 2px;
}
.ks-radio {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: 0;
  opacity: 0;
  pointer-events: none;
}
.ks-row__mark {
  flex: none;
  width: 22px;
  height: 22px;
  border: 2px solid var(--admin-field-edge);
  border-radius: 999px;
  background: var(--tds-surface);
}
.ks-row[data-checked] .ks-row__mark {
  border: 7px solid var(--tds-accent);
}
.ks-row[data-disabled] .ks-row__mark {
  border-style: dashed;
  background: transparent;
}
.ks-row__main {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}
.ks-row__top {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 2px 12px;
}
.ks-row__name {
  font: 600 18px/1.2 var(--admin-font-display);
  letter-spacing: 0.01em;
  overflow-wrap: anywhere;
}
.ks-row__meta,
.ks-row__count {
  color: var(--tds-ink-2);
  font-size: 15px;
  font-variant-numeric: tabular-nums;
}
.ks-row__printer {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 15px;
  color: var(--tds-ink-2);
}
.ks-row__printer[data-tone="bad"] {
  color: var(--tds-danger);
}
.ks-row__printer[data-tone="warn"] {
  color: var(--tds-warn);
}
.ks-row[data-disabled] .ks-row__name {
  color: var(--tds-ink-2);
}
/* The site in use: the orange "you are here" edge and a word beside it. */
.ks-row[data-current]::before {
  content: "";
  position: absolute;
  top: 10px;
  bottom: 10px;
  left: -1px;
  width: 4px;
  border-radius: 0 4px 4px 0;
  background: var(--tds-selected);
}
.ks-row__now {
  flex: none;
  padding: 3px 10px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--tds-selected) 16%, transparent);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--tds-selected) 45%, transparent);
  color: var(--tds-ink);
  font-size: 13.5px;
  font-weight: 600;
}
.ks-empty {
  margin: 4px 2px;
  color: var(--tds-ink-2);
  line-height: 1.45;
}

@media (max-width: 599.98px) {
  .ks-row {
    padding: 10px 12px;
    gap: 12px;
  }
  .ks-row__name {
    font-size: 17px;
  }
}
</style>
