<script setup lang="ts">
/**
 * The printer list. One set of rows, two layouts: a table where the panel is
 * wide enough for six columns, stacked cards below that, so no width needs a
 * sideways scroll to reach a button. It stays a table to a screen reader in
 * both (the roles are written out, since the layout is CSS grid).
 *
 * A row's name is a disclosure button: it opens the printer's details
 * (PrinterDetails) under the row. What a row says is decided in
 * data/printerList.ts; this file draws it and reports what was pressed.
 *
 * The rows come in sections (data/printerProjectGroups.ts). Flat, there is
 * one, without a header: the table as it always was. Grouped by project, each
 * section is a group named by its header and holds a table of its own; the
 * columns still line up across them (one grid, subgrids inside) and are named
 * once at the top. A printer in two projects is drawn in both, and its
 * details open in one of them.
 */
import { useId, useTemplateRef } from "vue";
import Button from "primevue/button";
import type { PingResult } from "@/api/types";
import EntityLink from "@/components/admin/ui/EntityLink.vue";
import RowMenu from "@/components/admin/ui/RowMenu.vue";
import StatusChip from "@/components/admin/ui/StatusChip.vue";
import StatusLed from "@/components/admin/ui/StatusLed.vue";
import { printerAddress, type PrinterRow } from "@/data/printerList";
import { alsoInText, type PrinterSection } from "@/data/printerProjectGroups";
import { keepPhrases } from "@/data/printerStatus";
import PrinterDetails from "./PrinterDetails.vue";

const props = defineProps<{
  /** The rows, in sections; one section without a header when the list is not grouped. */
  sections: PrinterSection[];
  /** The sections have headers. */
  grouped: boolean;
  /** For each section (by key), the ids of the printers whose details it shows. */
  open: ReadonlyMap<string, ReadonlySet<number>>;
  /** Printer status by id, as the store holds it. */
  pings: Readonly<Record<number, PingResult | null | undefined>>;
  usageState: "loading" | "ready" | "failed";
  /** Ids of printers a single check is running for. */
  checkingIds: ReadonlySet<number>;
  /** The printer a test print is being sent to. */
  testingId: number | null;
  /** A save, delete or test print is in flight: actions wait. */
  busy: boolean;
  stationsExist: boolean;
}>();

const emit = defineEmits<{
  /** The details of printer `id` were asked for, or closed, in section `section`. */
  toggle: [id: number, section: string];
  test: [row: PrinterRow];
  qr: [row: PrinterRow];
  edit: [row: PrinterRow];
  check: [row: PrinterRow];
  remove: [row: PrinterRow];
}>();

const uid = useId();
const root = useTemplateRef<HTMLElement>("root");
/** By position: a section key is a project name, which may hold anything. */
const sectionHeadId = (index: number) => `${uid}-section-${index}`;
const detailsId = (index: number, id: number) => `${uid}-details-${index}-${id}`;
const isOpen = (section: string, id: number) => props.open.get(section)?.has(id) ?? false;

const hasReason = (row: PrinterRow, key: PrinterRow["attention"][number]["key"]) =>
  row.attention.some(reason => reason.key === key);

// ── the row's "More actions" menu (the kit's RowMenu, as on every admin list) ──

function menuItems(row: PrinterRow, section: string) {
  const open = isOpen(section, row.printer.id);
  return [
    { label: "Check connection", icon: "pi pi-bolt", disabled: props.checkingIds.has(row.printer.id), command: () => emit("check", row) },
    { label: open ? "Hide details" : "Show details", icon: open ? "pi pi-chevron-up" : "pi pi-chevron-down", command: () => emit("toggle", row.printer.id, section) },
    { label: "Delete printer", icon: "pi pi-trash", danger: true, disabled: props.busy, command: () => emit("remove", row) },
  ];
}
const menus = useTemplateRef<InstanceType<typeof RowMenu>[]>("menus");

defineExpose({
  /** The row element of a printer, for scrolling to it and flashing it: the copy showing its details, else the first. */
  rowElement: (id: number): HTMLElement | null =>
    root.value?.querySelector<HTMLElement>(`[data-printer-row="${id}"][data-open="true"]`)
    ?? root.value?.querySelector<HTMLElement>(`[data-printer-row="${id}"]`)
    ?? null,
  closeMenu: () => menus.value?.forEach(menu => menu.hide()),
});
</script>

<template>
  <div ref="root" class="printer-list">
    <div class="printer-grid" :data-grouped="grouped ? '' : undefined">
      <!-- Grouped: the column names, drawn once above every section. Each section's table names its own to a screen reader. -->
      <div v-if="grouped" class="printer-table__header printer-grid__columns" aria-hidden="true">
        <span>Printer</span>
        <span>Address</span>
        <span>Prints</span>
        <span>Used by</span>
        <span>Status</span>
        <span />
      </div>
      <div
        v-for="(section, sectionIndex) in sections"
        :key="section.key"
        class="printer-section"
        :role="grouped ? 'group' : undefined"
        :aria-labelledby="grouped ? sectionHeadId(sectionIndex) : undefined"
        :data-section="section.kind"
      >
        <!-- Named in words ("XAI, 4 printers"): the group and its table take their name from here. -->
        <h2
          v-if="grouped"
          :id="sectionHeadId(sectionIndex)"
          class="printer-section__head"
          :aria-label="`${section.title}, ${section.countLabel}`"
        >
          <span class="printer-section__title">{{ section.title }}</span>
          <span class="printer-section__count">{{ section.count.toLocaleString("en-US") }}</span>
        </h2>
        <div
          class="printer-table"
          role="table"
          :aria-label="grouped ? undefined : 'Printers'"
          :aria-labelledby="grouped ? sectionHeadId(sectionIndex) : undefined"
        >
          <div class="printer-table__head" role="rowgroup">
            <div class="printer-table__header" role="row">
              <span role="columnheader">Printer</span>
              <span role="columnheader">Address</span>
              <span role="columnheader">Prints</span>
              <span role="columnheader">Used by</span>
              <span role="columnheader">Status</span>
              <span role="columnheader"><span class="visually-hidden">Actions</span></span>
            </div>
          </div>

          <div class="printer-table__body" role="rowgroup">
            <div
              v-for="{ row, alsoIn } in section.entries"
              :key="row.printer.id"
              class="printer-row"
              role="row"
              :data-printer-row="row.printer.id"
              :data-open="isOpen(section.key, row.printer.id)"
            >
              <div class="cell cell--printer" role="cell">
                <!-- The state is written in the Status column, so the LED is decoration here. -->
                <span class="printer-led" aria-hidden="true">
                  <StatusLed :tone="row.led" :label="row.state.label" :pulse="row.state.pulse" />
                </span>
                <div class="printer-id">
                  <div class="printer-title">
                    <button
                      type="button"
                      class="printer-name"
                      :aria-expanded="isOpen(section.key, row.printer.id)"
                      :aria-controls="isOpen(section.key, row.printer.id) ? detailsId(sectionIndex, row.printer.id) : undefined"
                      :aria-label="`${row.printer.name}, details`"
                      @click="emit('toggle', row.printer.id, section.key)"
                    >
                      <span class="printer-name__text">{{ row.printer.name }}</span>
                      <i class="pi pi-chevron-down printer-name__chevron" aria-hidden="true" />
                    </button>
                    <span v-if="alsoIn.length" class="printer-also" :title="alsoIn.join(', ')">{{ alsoInText(alsoIn) }}</span>
                  </div>
                  <span class="cell-sub">{{ row.modelLine }}</span>
                  <span v-if="row.printer.notes" class="cell-sub cell-sub--notes" :title="row.printer.notes">{{ row.printer.notes }}</span>
                </div>
              </div>

              <div class="cell cell--address" role="cell">
                <span class="cell-label" aria-hidden="true">Address</span>
                <span class="cell-value tabular-nums">
                  {{ printerAddress(row.printer).ip }}<span class="address-port">{{ printerAddress(row.printer).port }}</span>
                </span>
              </div>

              <div class="cell cell--prints" role="cell">
                <span class="cell-label" aria-hidden="true">Prints</span>
                <div class="cell-value">
                  <template v-if="row.prints.kind === 'templates'">
                    <span v-if="row.prints.named" class="cell-line">
                      <template v-for="(template, index) in row.prints.templates" :key="template.id">
                        <template v-if="index">, </template>
                        <EntityLink section="templates" :id="template.id">{{ template.name }}</EntityLink>
                      </template>
                    </span>
                    <button v-else type="button" class="cell-more" @click="emit('toggle', row.printer.id, section.key)">
                      {{ row.prints.templates.length }} templates
                    </button>
                    <span class="cell-sub">{{ row.prints.detail }}</span>
                  </template>
                  <template v-else-if="row.prints.kind === 'none'">
                    <span class="cell-line cell-warn">{{ row.prints.title }}</span>
                    <span class="cell-sub">{{ row.prints.detail }}</span>
                  </template>
                  <template v-else-if="row.prints.kind === 'qr'">
                    <span class="cell-line">{{ row.prints.title }}</span>
                    <span class="cell-sub">{{ row.prints.detail }}</span>
                    <span v-if="hasReason(row, 'media_mismatch')" class="cell-sub cell-warn">Another roll is loaded</span>
                  </template>
                  <template v-else>
                    <span v-if="usageState === 'loading'" class="cell-bone" aria-hidden="true" />
                    <span v-else class="cell-muted" :title="usageState === 'failed' ? 'Could not be loaded' : undefined">—</span>
                  </template>
                </div>
              </div>

              <div class="cell cell--usedby" role="cell">
                <span class="cell-label" aria-hidden="true">Used by</span>
                <div class="cell-value">
                  <template v-if="row.usedBy.known">
                    <span v-if="hasReason(row, 'no_station')" class="cell-line cell-warn">No station</span>
                    <span v-if="row.usedBy.stations.length || row.usedBy.integrations.length" class="cell-line">
                      <template v-if="row.usedBy.named">
                        <template v-for="(station, index) in row.usedBy.stations" :key="station.id">
                          <template v-if="index">, </template>
                          <EntityLink section="stations" :id="station.id">{{ station.name }}</EntityLink>
                        </template>
                      </template>
                      <button v-else type="button" class="cell-more" @click="emit('toggle', row.printer.id, section.key)">
                        {{ row.usedBy.stations.length }} stations
                      </button>
                      <template v-for="(integration, index) in row.usedBy.integrations" :key="integration">
                        <span v-if="index || row.usedBy.stations.length" class="cell-dot" aria-hidden="true"> · </span>
                        <span>{{ integration }}</span>
                      </template>
                    </span>
                    <span v-else-if="!hasReason(row, 'no_station')" class="cell-muted">Nothing yet</span>
                  </template>
                  <template v-else>
                    <span v-if="usageState === 'loading'" class="cell-bone" aria-hidden="true" />
                    <span v-else class="cell-muted" :title="usageState === 'failed' ? 'Could not be loaded' : undefined">—</span>
                  </template>
                </div>
              </div>

              <div class="cell cell--status" role="cell">
                <StatusChip :tone="row.state.tone" :title="row.state.advice || undefined">{{ keepPhrases(row.state.label) }}</StatusChip>
              </div>

              <div class="cell cell--actions" role="cell">
                <Button
                  v-if="row.group === 'qr'"
                  icon="pi pi-qrcode"
                  severity="secondary"
                  text
                  :aria-label="`Print QR labels on ${row.printer.name}`"
                  title="Print QR labels on it"
                  @click="emit('qr', row)"
                />
                <Button
                  v-else
                  icon="pi pi-print"
                  severity="secondary"
                  text
                  :aria-label="`Test print on ${row.printer.name}`"
                  title="Send a test label"
                  :loading="testingId === row.printer.id"
                  :disabled="busy"
                  @click="emit('test', row)"
                />
                <Button
                  icon="pi pi-pencil"
                  severity="secondary"
                  text
                  :aria-label="`Edit ${row.printer.name}`"
                  title="Edit"
                  :disabled="busy"
                  @click="emit('edit', row)"
                />
                <RowMenu ref="menus" :label="row.printer.name" :items="menuItems(row, section.key)" />
              </div>

              <div
                v-if="isOpen(section.key, row.printer.id)"
                :id="detailsId(sectionIndex, row.printer.id)"
                class="printer-row__details"
                role="cell"
                aria-colspan="6"
              >
                <PrinterDetails
                  :row="row"
                  :ping="pings[row.printer.id]"
                  :usage-state="usageState"
                  :checking="checkingIds.has(row.printer.id)"
                  :stations-exist="stationsExist"
                  @check="emit('check', row)"
                />
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* A size container: the layout follows the width the panel really has, which
   the rail changes by 176px in the same window. */
.printer-list {
  container: printers / inline-size;
  min-width: 0;
}

.visually-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}

/* ── shared by both layouts ──────────────────────────────────────────────── */

.printer-table {
  position: relative;
}

/* A section's header: the project (or QR labels, Not used yet) and how many
   printers it holds, on a band the width of the panel. */
.printer-section__head {
  display: flex;
  align-items: baseline;
  gap: 8px;
  margin: 0;
  padding: 9px 18px;
  border-top: 1px solid var(--tds-glass-edge);
  background: var(--tds-glass-sunken);
  font-size: 14px;
  font-weight: 600;
  line-height: 1.35;
  color: var(--tds-ink);
}
.printer-section__title {
  min-width: 0;
  overflow-wrap: anywhere;
}
.printer-section__count {
  flex: none;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  color: var(--tds-ink-3);
}

/* Beside the name of a printer that prints for other projects too. */
.printer-title {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  column-gap: 12px;
}
.printer-also {
  min-width: 0;
  font-size: 12.5px;
  color: var(--tds-ink-3);
  overflow-wrap: anywhere;
}
.printer-row {
  border-top: 1px solid var(--tds-glass-edge);
}
.printer-row:hover {
  background-color: var(--admin-row-hover);
}
.cell {
  min-width: 0;
}
.cell-value {
  display: block;
  min-width: 0;
}
.cell-line {
  display: block;
  overflow-wrap: anywhere;
}
.cell-sub {
  display: block;
  font-size: 13px;
  color: var(--tds-ink-3);
  overflow-wrap: anywhere;
}
.cell-sub--notes {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.cell-warn {
  font-weight: 500;
  color: var(--tds-warn);
}
.cell-muted {
  color: var(--tds-ink-3);
}
.cell-dot {
  color: var(--tds-ink-3);
}
.address-port {
  color: var(--tds-ink-3);
}

/* Usage is on its way: a bar where the text will be. */
.cell-bone {
  display: block;
  width: min(9rem, 80%);
  height: 12px;
  margin: 5px 0;
  border-radius: 6px;
  background: var(--admin-press);
}

.cell--printer {
  display: flex;
  align-items: flex-start;
  gap: 11px;
}
.printer-led {
  display: grid;
  flex: none;
  place-items: center;
  height: 22px;
}
.printer-id {
  flex: 1;
  min-width: 0;
}

/* The name opens the details. It reads as the name, with a chevron that says
   there is more; the whole thing is one button. */
.printer-name {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  max-width: 100%;
  margin: -2px -6px;
  padding: 2px 6px;
  border-radius: 8px;
  color: var(--tds-ink);
  font: inherit;
  font-weight: 600;
  text-align: left;
  cursor: pointer;
}
/* Only where a pointer can hover: after a tap the tint would stay on. */
@media (hover: hover) {
  .printer-name:hover {
    background: var(--admin-hover);
  }
}
.printer-name:focus-visible {
  outline: 2px solid var(--tds-accent);
  outline-offset: 1px;
}
.printer-name__text {
  min-width: 0;
  overflow-wrap: anywhere;
}
.printer-name__chevron {
  flex: none;
  font-size: 11px;
  color: var(--tds-ink-3);
  transition: transform 0.15s ease;
}
.printer-row[data-open="true"] .printer-name__chevron {
  transform: rotate(180deg);
}

/* "3 templates": too many to name in the cell, so the count opens the details. */
.cell-more {
  display: inline;
  padding: 0;
  border-radius: 4px;
  color: var(--tds-accent-ink);
  font: inherit;
  font-weight: 500;
  cursor: pointer;
}
.cell-more:hover {
  text-decoration: underline;
  text-underline-offset: 3px;
}
.cell-more:focus-visible {
  outline: 2px solid var(--tds-accent);
  outline-offset: 2px;
}

/* A state with warnings ("Ready · ribbon low · labels low · maintenance due")
   is the part the admin needs, and touch has no hover to read a cut-off one:
   the chip wraps inside its column instead. One line still reads as a pill. */
.cell--status :deep(.status-chip) {
  border-radius: 12px;
  padding-block: 3px;
}
.cell--status :deep(.status-chip__text) {
  white-space: normal;
  overflow-wrap: break-word;
}

.cell--actions {
  display: flex;
  justify-content: flex-end;
  gap: 2px;
}

.printer-row__details {
  min-width: 0;
}

/* ── table: the panel is wide enough for six columns ─────────────────────── */

@container printers (min-width: 1040px) {
  /* One grid for every section, so the columns line up from one to the next. */
  .printer-grid {
    display: grid;
    grid-template-columns:
      minmax(220px, 1.45fr)
      max-content
      minmax(180px, 1.35fr)
      minmax(140px, 1fr)
      fit-content(220px)
      max-content;
  }
  .printer-section,
  .printer-table,
  .printer-table__head,
  .printer-table__body,
  .printer-table__header,
  .printer-row {
    display: grid;
    grid-column: 1 / -1;
    grid-template-columns: subgrid;
  }
  .printer-section__head {
    grid-column: 1 / -1;
  }
  /* Grouped: the names are drawn once at the top; each table's own are still announced. */
  .printer-grid[data-grouped] .printer-table__head {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }
  .printer-table__header > span {
    padding: 10px 18px;
    font-size: 13.5px;
    font-weight: 500;
    color: var(--tds-ink-3);
  }
  .printer-row {
    align-items: center;
  }
  .cell {
    padding: 11px 18px;
  }
  .cell-label {
    display: none;
  }
  .cell--address {
    white-space: nowrap;
  }
  .cell--actions {
    padding-left: 6px;
    padding-right: 12px;
  }
  /* Under the name, clear of the LED. */
  .printer-row__details {
    grid-column: 1 / -1;
    padding: 2px 18px 16px 39px;
  }
}

/* ── cards: stacked, nothing off to the side ─────────────────────────────── */

@container printers (max-width: 1039.98px) {
  /* Still announced, no longer drawn: each fact carries its own caption. */
  .printer-table__head {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }
  .printer-grid__columns {
    display: none;
  }
  .printer-row:first-child {
    border-top: 0;
  }
  /* The first band starts the panel: nothing above it to set it off from. */
  .printer-grid__columns + .printer-section > .printer-section__head {
    border-top: 0;
  }
  .printer-row {
    display: grid;
    grid-template-columns: minmax(0, 1.2fr) minmax(0, 1.4fr) minmax(0, 1.1fr) auto;
    grid-template-areas:
      "printer printer status actions"
      "address prints usedby usedby";
    gap: 10px 18px;
    align-items: start;
    padding: 14px 18px;
  }
  .cell--printer { grid-area: printer; }
  .cell--address { grid-area: address; }
  .cell--prints { grid-area: prints; }
  .cell--usedby { grid-area: usedby; }
  .cell--status { grid-area: status; justify-self: end; align-self: center; }
  .cell--actions { grid-area: actions; align-self: center; margin-right: -6px; }
  /* Placed after the named areas, in a row of its own that exists only while it is open. */
  .printer-row__details { grid-column: 1 / -1; }

  .cell-label {
    display: block;
    margin-bottom: 1px;
    font-size: 12.5px;
    color: var(--tds-ink-3);
  }
  .cell--address {
    padding-left: 21px; /* under the name, clear of the LED */
  }
}

@container printers (max-width: 619.98px) {
  .printer-row {
    /* The state takes at most half the card: a long one ("Ready · ribbon low · labels low · …") wraps
       in its chip instead of squeezing the name beside it to a letter a line. */
    grid-template-columns: minmax(0, 1fr) fit-content(50%);
    grid-template-areas:
      "printer status"
      "address address"
      "prints prints"
      "usedby usedby"
      "actions actions";
    gap: 8px 12px;
  }
  /* Caption and value side by side: three short facts read as a list. */
  .cell--address,
  .cell--prints,
  .cell--usedby {
    display: grid;
    grid-template-columns: 4.6rem minmax(0, 1fr);
    gap: 0 8px;
    padding-left: 21px;
  }
  .cell-label {
    margin: 0;
    padding-top: 1px;
  }
  .cell--status {
    align-self: start;
  }
  .cell--actions {
    justify-content: flex-end;
    margin-top: -4px;
  }
}


@media (pointer: coarse) {
  .printer-name,
  .cell-more {
    position: relative;
  }
  /* The text keeps its place and its size; the tap area grows around it to
     44px, as it does for an EntityLink. */
  .printer-name::after,
  .cell-more::after {
    content: "";
    position: absolute;
    top: 50%;
    right: min(-6px, (100% - 44px) / 2);
    left: min(-6px, (100% - 44px) / 2);
    height: 44px;
    transform: translateY(-50%);
  }
}
@media (prefers-reduced-motion: reduce) {
  .printer-name__chevron {
    transition: none;
  }
}
</style>
