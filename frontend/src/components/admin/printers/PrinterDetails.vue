<script setup lang="ts">
/**
 * What opens under a printer's row: its state in full, then everything that
 * is tied to it, each as a link to where it is managed — templates,
 * disciplines, stations, integration projects — and its saved calibrations.
 * Nothing here is editable; the row's own buttons act on the printer.
 */
import { computed } from "vue";
import type { PingResult } from "@/api/types";
import EntityLink from "@/components/admin/ui/EntityLink.vue";
import StatusChip from "@/components/admin/ui/StatusChip.vue";
import { assignmentLine } from "@/data/printerActions";
import { calibrationLines, snmpLine, type PrinterRow } from "@/data/printerList";
import { disciplinePlaces } from "@/data/printerUsage";
import PrinterStatusBlock from "./PrinterStatusBlock.vue";

const props = defineProps<{
  row: PrinterRow;
  /** The printer's status as the store holds it. */
  ping: PingResult | null | undefined;
  /** `loading` until the usage has answered once; `failed` when it could not be read. */
  usageState: "loading" | "ready" | "failed";
  /** A check of this printer is running. */
  checking: boolean;
  stationsExist: boolean;
}>();

const emit = defineEmits<{ check: [] }>();

const printer = computed(() => props.row.printer);
const usage = computed(() => props.row.usage);
const isQr = computed(() => props.row.group === "qr");
const mismatch = computed(() => props.row.attention.some(reason => reason.key === "media_mismatch"));

/** Disciplines by "Project › Hall", each with its id for the link. */
const places = computed(() => {
  const used = usage.value;
  if (!used) return [];
  let next = 0;
  // `disciplinePlaces` keeps the server's order, so the names line up with the list they came from.
  return disciplinePlaces(used).map(place => ({
    place: place.place,
    disciplines: place.names.map(() => used.disciplines[next++]!),
  }));
});

/** Integration project assignments in words, each once, with whether any of them is the default. */
const assignments = computed(() => {
  const lines = new Map<string, boolean>();
  for (const entry of usage.value?.integrations ?? []) {
    const line = assignmentLine(entry);
    lines.set(line, (lines.get(line) ?? false) || entry.default);
  }
  return [...lines].map(([text, isDefault]) => ({ text, isDefault }));
});

const calibrations = computed(() => calibrationLines(printer.value));
/** Calibration is offered for a model profile on JScript or EZPL (CalibrationPanel). */
const calibratable = computed(() => printer.value.model !== "custom" && ["jscript", "ezpl"].includes(printer.value.protocol));
/** Where a calibration is edited: the template editor of a template this printer is on. */
const calibrationTemplate = computed(() => usage.value?.templates.find(template => template.main) ?? usage.value?.templates[0]);

const usageMissing = computed(() =>
  props.usageState === "failed" ? "Could not be loaded." : props.usageState === "loading" ? "Loading…" : "Not known yet. Refresh the list.",
);
</script>

<template>
  <div class="printer-details">
    <section class="detail detail--status" :aria-label="`Status of ${printer.name}`">
      <h3 class="detail__title">Status</h3>
      <PrinterStatusBlock :ping="ping" :checking="checking" :mismatch="mismatch" @check="emit('check')" />
      <p class="detail__note">{{ snmpLine(printer) }}</p>
      <p v-if="printer.notes" class="detail__note"><span class="detail__key">Notes</span> {{ printer.notes }}</p>
    </section>

    <section v-if="isQr" class="detail">
      <h3 class="detail__title">QR labels</h3>
      <p class="detail__text">
        New labels start on {{ printer.qr_media_id ?? "DK-2246" }}, {{ row.prints.kind === "qr" ? row.prints.detail : "" }}.
      </p>
      <p class="detail__text">
        <EntityLink section="qr-labels" :params="{ printer: printer.id }">Print QR labels on it</EntityLink>
      </p>
    </section>

    <template v-else>
      <section class="detail">
        <h3 class="detail__title">Templates</h3>
        <p v-if="!usage" class="detail__muted">{{ usageMissing }}</p>
        <template v-else-if="usage.templates.length">
          <ul class="detail__list" role="list">
            <li v-for="template in usage.templates" :key="template.id">
              <EntityLink section="templates" :id="template.id">{{ template.name }}</EntityLink>
              <StatusChip v-if="template.main" tone="accent">Default printer</StatusChip>
              <span v-else class="detail__muted">allowed</span>
            </li>
          </ul>
          <p v-if="!usage.templates.some(template => template.main)" class="detail__note">
            It is the default printer of none of them, so there is no template to send a test print with.
          </p>
        </template>
        <template v-else>
          <p class="detail__warn">No template reaches this printer, so Print and Kiosk can’t use it.</p>
          <p class="detail__text">
            Add it to a template’s printers:
            <EntityLink section="templates">open Templates</EntityLink>
            or
            <EntityLink section="templates" action="create" :params="{ printer: row.printer.id }">create a template</EntityLink>.
          </p>
        </template>
      </section>

      <section class="detail">
        <h3 class="detail__title">
          Disciplines <span v-if="usage?.disciplines.length" class="detail__count">{{ usage.disciplines.length }}</span>
        </h3>
        <p v-if="!usage" class="detail__muted">{{ usageMissing }}</p>
        <div v-else-if="places.length" class="detail__scroll">
          <p v-for="group in places" :key="group.place" class="detail__place">
            <span class="detail__key">{{ group.place }}</span>
            <template v-for="(discipline, index) in group.disciplines" :key="discipline.id">
              <template v-if="index">, </template>
              <EntityLink section="projects" :id="discipline.id">{{ discipline.name }}</EntityLink>
            </template>
          </p>
        </div>
        <p v-else class="detail__muted">
          {{ usage.templates.length ? "No discipline uses its templates yet." : "None." }}
        </p>
      </section>
    </template>

    <section v-if="!isQr || usage?.stations.length" class="detail">
      <h3 class="detail__title">Stations</h3>
      <p v-if="!usage" class="detail__muted">{{ usageMissing }}</p>
      <ul v-else-if="usage.stations.length" class="detail__list" role="list">
        <li v-for="station in usage.stations" :key="station.id">
          <EntityLink section="stations" :id="station.id">{{ station.name }}</EntityLink>
          <StatusChip v-if="station.default" tone="accent">Default</StatusChip>
          <StatusChip v-if="!station.enabled" tone="muted">Disabled</StatusChip>
        </li>
      </ul>
      <template v-else>
        <p :class="stationsExist ? 'detail__warn' : 'detail__muted'">
          {{ stationsExist ? "No station allows it, so nobody can choose it in Print or Kiosk." : "No station allows it." }}
        </p>
        <p class="detail__text"><EntityLink section="stations">Open Stations</EntityLink></p>
      </template>
    </section>

    <section class="detail">
      <h3 class="detail__title">Integrations</h3>
      <p v-if="!usage" class="detail__muted">{{ usageMissing }}</p>
      <template v-else-if="assignments.length">
        <ul class="detail__list" role="list">
          <li v-for="assignment in assignments" :key="assignment.text">
            <span>{{ assignment.text }}</span>
            <StatusChip v-if="assignment.isDefault" tone="accent">Default</StatusChip>
          </li>
        </ul>
        <p class="detail__text"><EntityLink section="integrations">Open Integrations</EntityLink></p>
      </template>
      <p v-else class="detail__muted">No integration project sends to it.</p>
    </section>

    <section v-if="!isQr" class="detail">
      <h3 class="detail__title">Calibrations</h3>
      <template v-if="calibrations.length">
        <ul class="detail__list" role="list">
          <li v-for="calibration in calibrations" :key="calibration.sku">
            <span class="detail__sku">{{ calibration.sku }}</span>
            <span class="detail__muted tabular-nums">{{ calibration.text }}</span>
          </li>
        </ul>
        <p class="detail__note">Changing the model, the IP address or the port clears them.</p>
      </template>
      <p v-else-if="calibratable" class="detail__muted">None saved for this printer.</p>
      <p v-else class="detail__muted">Not available: calibration needs a Panduit model profile.</p>
      <p v-if="calibratable && calibrationTemplate" class="detail__text">
        Measured in the template editor:
        <EntityLink section="templates" :id="calibrationTemplate.id">{{ calibrationTemplate.name }}</EntityLink>
      </p>
    </section>
  </div>
</template>

<style scoped>
.printer-details {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 250px), 1fr));
  gap: 18px 28px;
  padding: 16px 18px 18px;
  border: 1px solid var(--tds-glass-edge);
  border-radius: 14px;
  background: var(--tds-glass-sunken);
  font-size: 14px;
}

.detail {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}
/* The state is the widest block and the one looked at first. */
.detail--status {
  grid-column: span 2;
}
@container printers (max-width: 620px) {
  .detail--status {
    grid-column: auto;
  }
}

.detail__title {
  margin: 0 0 2px;
  font-size: 13px;
  font-weight: 600;
  color: var(--tds-ink-2);
}
.detail__count {
  margin-left: 4px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  color: var(--tds-ink-3);
}

.detail__text,
.detail__note,
.detail__muted,
.detail__warn {
  margin: 0;
  overflow-wrap: anywhere;
}
.detail__note {
  font-size: 13px;
  color: var(--tds-ink-3);
}
.detail__muted {
  color: var(--tds-ink-3);
}
.detail__warn {
  font-weight: 500;
  color: var(--tds-warn);
}
.detail__key {
  margin-right: 6px;
  color: var(--tds-ink-3);
}
.detail__sku {
  font-weight: 500;
}

.detail__list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.detail__list li {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
  min-width: 0;
  overflow-wrap: anywhere;
}

/* A printer can serve dozens of disciplines: the list scrolls inside the
   block instead of pushing the next printer off the screen. Its links are
   focusable, so the keyboard reaches all of it. */
.detail__scroll {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 11.5rem;
  margin: -2px;
  padding: 2px;
  overflow-y: auto;
  border-radius: 6px;
}
.detail__place {
  margin: 0;
  overflow-wrap: anywhere;
}

@media (pointer: coarse) {
  /* Links in a list are tap targets of their own: give each line room. */
  .detail__list {
    gap: 12px;
  }
  .detail__place {
    line-height: 2.1;
  }
}
</style>
