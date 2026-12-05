<script setup lang="ts">
/**
 * The stations as rows: who signs in, the printers it may use (default
 * marked, each with its LED), the projects it sees, whether it is enabled,
 * and the row's actions (Delete is in the row's menu, as on every admin
 * list). Under a row, when the station cannot print some of its disciplines
 * or makes the operator pick a printer, the reason and the way to fix it.
 *
 * A table at desktop widths; below that each row stacks into a card inside
 * the same panel (the breakpoints follow the width the list really has, not
 * the window's, because the rail takes a different share of each).
 */
import { computed } from "vue";
import Button from "primevue/button";
import type { PingResult, PrinterUsage } from "@/api/types";
import EntityLink from "@/components/admin/ui/EntityLink.vue";
import RowMenu from "@/components/admin/ui/RowMenu.vue";
import StatusChip from "@/components/admin/ui/StatusChip.vue";
import {
  coverageGroups, coverageLine, gapSummary, listNames,
  type CoverageDiscipline, type CoverageGroup, type StationCoverage,
} from "@/data/stationCoverage";
import { deleteBlocked } from "@/data/stationAdmin";
import type { Station } from "@/stores/stationAuth";
import PrinterChip from "./PrinterChip.vue";

const props = defineProps<{
  stations: readonly Station[];
  /** Last ping per printer id: `null` while checking, absent before the first check. */
  pings: Readonly<Record<number, PingResult | null | undefined>>;
  /** What each station can print; empty until the printers' usage has loaded. */
  coverage: ReadonlyMap<number, StationCoverage>;
  usage: readonly PrinterUsage[] | null;
  /** The station whose Disable / Enable request is in flight. */
  toggling: number | null;
  /** The station whose delete request is in flight. */
  removing: number | null;
  /** Another action holds the page; the row buttons wait for it. */
  locked: boolean;
}>();

const emit = defineEmits<{ edit: [station: Station]; toggle: [station: Station]; remove: [station: Station] }>();

function menuItems(station: Station) {
  const blocked = deleteBlocked(props.stations, station);
  return [{
    label: "Delete station…",
    icon: "pi pi-trash",
    danger: true,
    disabled: blocked !== null,
    note: blocked ?? undefined,
    command: () => emit("remove", station),
  }];
}

/** How many discipline names a gap spells out before it counts the rest. */
const NAMED = 6;

interface GapGroup extends CoverageGroup {
  /** The printers the sentence names: the template's, or for a choice the ones allowed here. */
  printerNames: string;
  named: CoverageDiscipline[];
  more: number;
}

function gapGroups(disciplines: readonly CoverageDiscipline[], station: Station, onlyAllowed: boolean): GapGroup[] {
  const allowed = new Set(station.allowed_printers.map(printer => printer.id));
  return coverageGroups(disciplines, props.usage ?? []).map(group => ({
    ...group,
    printerNames: listNames(group.printers.filter(printer => !onlyAllowed || allowed.has(printer.id)).map(printer => printer.name)),
    named: group.disciplines.slice(0, NAMED),
    more: Math.max(0, group.disciplines.length - NAMED),
  }));
}

const rows = computed(() =>
  props.stations.map(station => {
    const coverage = props.coverage.get(station.id) ?? null;
    // A disabled station prints nothing, so what it could not print is not a
    // problem to raise; the line stays as a plain fact for when it is enabled.
    const gaps = coverage && station.enabled ? coverage : null;
    return {
      station,
      limited: (station.projects?.length ?? 0) > 0,
      line: coverage ? coverageLine(coverage) : "",
      short: Boolean(gaps?.blocked.length),
      gaps: gaps ? gapSummary(gaps) : "",
      blocked: gaps ? gapGroups(gaps.blocked, station, false) : [],
      asks: gaps ? gapGroups(gaps.asks, station, true) : [],
    };
  }),
);
</script>

<template>
  <div class="stations">
    <div class="stations__head" aria-hidden="true">
      <span>Station</span>
      <span>Printers</span>
      <span>Projects</span>
      <span>Status</span>
      <span />
    </div>

    <ul class="stations__rows" role="list" aria-label="Stations">
      <li
        v-for="row in rows"
        :id="`station-${row.station.id}`"
        :key="row.station.id"
        class="station"
        :data-enabled="row.station.enabled"
      >
        <div class="station__grid">
          <div class="station__who">
            <span class="station__name">{{ row.station.display_name }}</span>
            <span class="station__user"><span class="visually-hidden">Username: </span>{{ row.station.username }}</span>
          </div>

          <div class="station__cell station__cell--printers">
            <span class="station__label">Printers</span>
            <ul v-if="row.station.allowed_printers.length" class="station__chips" role="list">
              <li v-for="printer in row.station.allowed_printers" :key="printer.id">
                <PrinterChip
                  :id="printer.id"
                  :name="printer.name"
                  :is-default="printer.id === row.station.default_printer_id"
                  :ping="pings[printer.id]"
                />
              </li>
            </ul>
            <span v-else class="station__warn">No printers: this station cannot print</span>
          </div>

          <div class="station__cell station__cell--projects">
            <span class="station__label">Projects</span>
            <ul v-if="row.limited" class="station__links" role="list">
              <li v-for="project in row.station.projects" :key="project.id">
                <EntityLink section="projects" :params="{ project: project.id }">{{ project.name }}</EntityLink>
              </li>
            </ul>
            <span v-else class="station__all">All projects</span>
            <span v-if="row.line" class="station__sub" :class="{ 'station__sub--short': row.short }">{{ row.line }}</span>
          </div>

          <div class="station__cell station__cell--status">
            <span class="station__label">Status</span>
            <StatusChip :tone="row.station.enabled ? 'ok' : 'muted'">{{ row.station.enabled ? "Enabled" : "Disabled" }}</StatusChip>
          </div>

          <div class="station__acts">
            <EntityLink
              class="station__icon-link"
              section="history"
              :params="{ station: row.station.id }"
              :aria-label="`Print history of ${row.station.display_name}`"
              title="Print history"
            >
              <i class="pi pi-history" aria-hidden="true" />
            </EntityLink>
            <Button
              icon="pi pi-pencil"
              severity="secondary"
              text
              :aria-label="`Edit ${row.station.display_name}`"
              title="Edit station"
              :disabled="locked"
              @click="emit('edit', row.station)"
            />
            <Button
              class="station__toggle"
              :label="row.station.enabled ? 'Disable' : 'Enable'"
              severity="secondary"
              text
              :aria-label="`${row.station.enabled ? 'Disable' : 'Enable'} ${row.station.display_name}`"
              :title="row.station.enabled ? 'Sign this station out and stop it signing in' : 'Let this station sign in again'"
              :loading="toggling === row.station.id"
              :disabled="locked && toggling !== row.station.id"
              @click="emit('toggle', row.station)"
            />
            <RowMenu
              :label="row.station.display_name"
              :items="menuItems(row.station)"
              :loading="removing === row.station.id"
              :disabled="locked && removing !== row.station.id"
            />
          </div>
        </div>

        <details v-if="row.gaps" class="gaps">
          <summary class="gaps__summary">
            <i class="pi pi-exclamation-triangle gaps__icon" aria-hidden="true" />
            <span class="gaps__headline">{{ row.gaps }}</span>
            <i class="pi pi-chevron-right gaps__chevron" aria-hidden="true" />
          </summary>
          <div class="gaps__body">
            <div v-if="row.blocked.length" class="gaps__block">
              <p class="gaps__title">Cannot print here</p>
              <p class="gaps__fix">
                Allow one of the template’s printers on this station, or add one of this station’s printers to the template.
              </p>
              <ul class="gaps__list" role="list">
                <li v-for="group in row.blocked" :key="group.template">
                  <p class="gaps__why">
                    <EntityLink v-if="group.templateId !== null" section="templates" :id="group.templateId">{{ group.template }}</EntityLink>
                    <b v-else>{{ group.template }}</b>
                    <template v-if="group.printerNames"> prints on {{ group.printerNames }}; this station is allowed none of them.</template>
                    <template v-else> has no printer this station is allowed.</template>
                  </p>
                  <p class="gaps__names">
                    <template v-for="(discipline, index) in group.named" :key="discipline.id">
                      <template v-if="index">, </template>
                      <EntityLink section="projects" :id="discipline.id">{{ discipline.name }}</EntityLink>
                      <span class="gaps__place"> ({{ discipline.project }} › {{ discipline.hall }})</span>
                    </template>
                    <template v-if="group.more"> and {{ group.more }} more</template>
                  </p>
                </li>
              </ul>
            </div>

            <div v-if="row.asks.length" class="gaps__block">
              <p class="gaps__title">The operator chooses the printer each time</p>
              <p class="gaps__fix">Set one of the printers named below as this station’s default printer to skip the question.</p>
              <ul class="gaps__list" role="list">
                <li v-for="group in row.asks" :key="group.template">
                  <p class="gaps__why">
                    <EntityLink v-if="group.templateId !== null" section="templates" :id="group.templateId">{{ group.template }}</EntityLink>
                    <b v-else>{{ group.template }}</b>
                    can print here on {{ group.printerNames }}, and none of them is the default.
                  </p>
                  <p class="gaps__names">
                    <template v-for="(discipline, index) in group.named" :key="discipline.id">
                      <template v-if="index">, </template>
                      <EntityLink section="projects" :id="discipline.id">{{ discipline.name }}</EntityLink>
                      <span class="gaps__place"> ({{ discipline.project }} › {{ discipline.hall }})</span>
                    </template>
                    <template v-if="group.more"> and {{ group.more }} more</template>
                  </p>
                </li>
              </ul>
            </div>
          </div>
        </details>
      </li>
    </ul>
  </div>
</template>

<style scoped>
/* A size container: the rows follow the width the list really has. */
.stations {
  --cols: minmax(10rem, 1.15fr) minmax(12rem, 2fr) minmax(9rem, 1.35fr) 6.5rem 14.375rem;
  container-type: inline-size;
  min-width: 0;
}

.stations__head {
  display: none;
  grid-template-columns: var(--cols);
  column-gap: 16px;
  padding: 10px 18px;
  font-size: 13.5px;
  font-weight: 500;
  color: var(--tds-ink-3);
}

.stations__rows {
  margin: 0;
  padding: 0;
  list-style: none;
}
/* `relative`: the row holds its visually hidden captions. */
.station {
  position: relative;
  border-top: 1px solid var(--tds-glass-edge);
}
.station:first-child {
  border-top: 0;
}
.station:hover {
  background-color: var(--admin-row-hover);
}

/* Stacked (a phone, a narrow tablet): name and status, then the printers,
   the projects and the actions, each on its own line. */
.station__grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  grid-template-areas:
    "who status"
    "printers printers"
    "projects projects"
    "acts acts";
  gap: 12px 16px;
  align-items: start;
  padding: 14px 18px 10px;
}

.station__who {
  grid-area: who;
  min-width: 0;
}
.station__name {
  display: block;
  font-weight: 600;
  overflow-wrap: anywhere;
}
.station__user {
  display: block;
  font-size: 13px;
  color: var(--tds-ink-3);
  overflow-wrap: anywhere;
}
.station[data-enabled="false"] .station__name {
  color: var(--tds-ink-2);
}

.station__cell {
  display: flex;
  flex-direction: column;
  gap: 5px;
  min-width: 0;
}
.station__cell--printers {
  grid-area: printers;
}
.station__cell--projects {
  grid-area: projects;
}
.station__cell--status {
  grid-area: status;
  align-items: flex-end;
}
.station__label {
  font-size: 12.5px;
  color: var(--tds-ink-3);
}
/* The chip says "Enabled"; a caption over it adds nothing a sighted reader
   needs, in either layout. */
.station__cell--status .station__label {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}

.station__chips,
.station__links {
  display: flex;
  flex-wrap: wrap;
  margin: 0;
  padding: 0;
  list-style: none;
}
.station__chips {
  gap: 6px;
}
.station__chips li {
  display: flex;
  min-width: 0;
  max-width: 100%;
}
.station__links {
  gap: 2px 14px;
}
.station__all {
  color: var(--tds-ink-2);
}
.station__sub {
  font-size: 13px;
  color: var(--tds-ink-3);
}
.station__sub--short,
.station__warn {
  color: var(--tds-warn);
  font-weight: 500;
}

.station__acts {
  grid-area: acts;
  display: flex;
  align-items: center;
  gap: 2px;
  margin-left: -10px;
}
.station__toggle {
  min-width: 5.25rem;
}
/* The history link, drawn as the icon button it sits beside. */
a.station__icon-link {
  display: inline-grid;
  flex: none;
  place-items: center;
  width: 2.5rem;
  height: 2.5rem;
  border-radius: var(--admin-radius-control);
  color: var(--tds-ink-2);
  font-size: 1rem;
}
a.station__icon-link:hover {
  background: var(--admin-hover);
  color: var(--tds-ink);
  text-decoration: none;
}
a.station__icon-link:active {
  background: var(--admin-press);
}

/* ── gaps: what the station cannot print, or asks about ─────────────────── */
.gaps {
  padding: 0 18px 12px;
}
.gaps__summary {
  display: flex;
  align-items: center;
  gap: 9px;
  width: fit-content;
  max-width: 100%;
  min-height: 32px;
  padding: 4px 10px 4px 8px;
  margin-left: -8px;
  border-radius: var(--admin-radius-control);
  color: var(--tds-warn);
  font-size: 14px;
  font-weight: 500;
  cursor: pointer;
  list-style: none;
}
.gaps__summary::-webkit-details-marker {
  display: none;
}
.gaps__summary:hover {
  background: var(--admin-hover);
}
.gaps__icon {
  flex: none;
  font-size: 13px;
}
.gaps__headline {
  min-width: 0;
}
.gaps__chevron {
  flex: none;
  font-size: 11px;
  color: var(--tds-ink-3);
  transition: rotate 0.15s;
}
.gaps[open] .gaps__chevron {
  rotate: 90deg;
}

.gaps__body {
  display: grid;
  gap: 14px;
  margin-top: 8px;
  padding: 12px 14px;
  border: 1px solid var(--tds-glass-edge);
  border-radius: 12px;
  background: var(--tds-glass-sunken);
}
.gaps__title {
  margin: 0;
  font-weight: 600;
}
.gaps__fix {
  max-width: 92ch;
  margin: 2px 0 0;
  font-size: 13.5px;
  color: var(--tds-ink-2);
}
.gaps__list {
  display: grid;
  gap: 10px;
  margin: 10px 0 0;
  padding: 0;
  list-style: none;
}
.gaps__why,
.gaps__names {
  margin: 0;
}
.gaps__names {
  margin-top: 2px;
  font-size: 13.5px;
}
.gaps__place {
  color: var(--tds-ink-3);
}

.visually-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}

/* Two columns once there is room: printers beside projects, actions up top. */
@container (min-width: 620px) {
  .station__grid {
    grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr) auto auto;
    grid-template-areas:
      "who who status acts"
      "printers projects projects projects";
    align-items: center;
    padding-bottom: 14px;
  }
  .station__cell--printers,
  .station__cell--projects {
    align-self: start;
  }
  .station__acts {
    margin-left: 0;
  }
}

/* The table: one line per station under a row of column names. */
@container (min-width: 900px) {
  .stations__head {
    display: grid;
  }
  .station:first-child {
    border-top: 1px solid var(--tds-glass-edge);
  }
  .station__grid {
    grid-template-columns: var(--cols);
    grid-template-areas: "who printers projects status acts";
    column-gap: 16px;
    padding: 11px 18px;
  }
  .station__cell--printers,
  .station__cell--projects {
    align-self: center;
  }
  .station__cell--status {
    align-items: flex-start;
  }
  /* The column names say it; the captions stay for a screen reader. */
  .station__label {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  .station__acts {
    justify-content: flex-end;
  }
}

@media (pointer: coarse) {
  a.station__icon-link {
    width: 44px;
    height: 44px;
  }
  /* Sized above; EntityLink's wider invisible tap area would overlap Edit. */
  a.station__icon-link::after {
    content: none;
  }
  .gaps__summary {
    min-height: 44px;
  }
  .station__links {
    gap: 0 18px;
  }
  .station__links li {
    display: flex;
    align-items: center;
    min-height: 44px;
  }
}
@media (prefers-reduced-motion: reduce) {
  .gaps__chevron {
    transition: none;
  }
}
</style>
