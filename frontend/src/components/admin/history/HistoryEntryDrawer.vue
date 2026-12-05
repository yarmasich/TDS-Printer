<script setup lang="ts">
/**
 * One print attempt in full: the result and what it means, why it failed,
 * the whole text of the label, and everything the log recorded about who,
 * where and with what, each as a link to its section while it still exists.
 *
 * Read only. The entry is usually the row the list already holds; one that
 * a link asked for by number is fetched by the section, and `problem` says
 * why when that failed.
 */
import { computed } from "vue";
import Button from "primevue/button";
import Drawer from "primevue/drawer";
import EntityLink from "@/components/admin/ui/EntityLink.vue";
import LoadError from "@/components/admin/ui/LoadError.vue";
import StatusChip from "@/components/admin/ui/StatusChip.vue";
import { formatExact, relativeTime, serverTimeIso } from "@/data/adminTime";
import { entryLinks, entryReason, historyRow, labelEnds, statusNote, type HistoryEntry } from "@/data/history";
import { useHistoryLookups, type NamedId } from "./lookups";

const props = defineProps<{
  /** The entry on show; kept while the sheet slides out. `null` while one is fetched, or when it could not be. */
  entry: HistoryEntry | null;
  /** The number in the title; known before the entry when a link asked for it. */
  entryId: number | null;
  /** Why the entry could not be opened; empty when it could. */
  problem: string;
  projects: readonly NamedId[] | null;
  stations: readonly NamedId[] | null;
  templates: readonly NamedId[];
}>();

const visible = defineModel<boolean>("visible", { required: true });

const emit = defineEmits<{
  /** The sheet has gone: time to give focus back to the row. */
  closed: [];
  /** Narrow the log to this entry's operator and close. */
  "show-operator": [operator: string];
  /** Fetch the entry again. */
  retry: [];
}>();

const title = computed(() => (props.entryId === null ? "Entry" : `Entry #${props.entryId}`));
const problemMessage = computed(() => {
  const reason = props.problem.trim();
  return `This entry could not be opened. ${/[.!?…]$/.test(reason) ? reason : `${reason}.`}`;
});

const lookups = useHistoryLookups({
  projects: () => props.projects,
  stations: () => props.stations,
  templates: () => props.templates,
});

const PURPOSES: Record<string, string> = { cable_labels: "Cable labels", qr_labels: "QR labels" };

const view = computed(() => {
  const entry = props.entry;
  if (!entry) return null;
  const row = historyRow(entry);
  const purpose = entry.print_purpose?.trim() ?? "";
  return {
    entry,
    row,
    links: entryLinks(entry, lookups.value),
    exact: formatExact(entry.ts),
    ago: relativeTime(entry.ts),
    iso: serverTimeIso(entry.ts),
    note: statusNote(entry.status),
    ends: labelEnds(entry),
    project: entry.project_name.trim(),
    station: entry.station_name.trim(),
    printer: entry.printer_name.trim(),
    address: entry.printer_ip.trim(),
    // "QR label" is what a QR print stores as its template; it is not one.
    template: row.qr ? "" : entry.template_name.trim(),
    reason: entryReason(entry),
    qrScan: entry.qr_scan.trim(),
    media: [entry.media_code.trim(), entry.printer_model.trim()].filter(Boolean).join(" · "),
    source: entry.source_reference.trim(),
    externalProject: entry.external_project_id?.trim() ?? "",
    purpose: PURPOSES[purpose] ?? purpose,
  };
});
</script>

<template>
  <Drawer
    v-model:visible="visible"
    position="right"
    class="admin-drawer admin-touch"
    style="--admin-drawer-width: 34rem"
    :header="title"
    :aria-label="entryId === null ? 'Print history entry' : `Print history entry ${entryId}`"
    @after-hide="emit('closed')"
  >
    <LoadError v-if="problem" :message="problemMessage" @retry="emit('retry')" />
    <p v-else-if="!view" class="entry__none" role="status">Loading the entry…</p>
    <div v-else class="entry">
      <div class="entry__result">
        <StatusChip :tone="view.row.tone">{{ view.row.status }}</StatusChip>
        <time class="entry__when" :datetime="view.iso">{{ view.exact }}</time>
        <span class="entry__ago">{{ view.ago }}</span>
      </div>
      <p v-if="view.note" class="entry__note">{{ view.note }}</p>
      <p v-if="view.row.problem" class="entry__problem" role="note">
        <i class="pi pi-exclamation-circle" aria-hidden="true" />
        <span>{{ view.row.problem }}</span>
      </p>

      <section v-if="view.ends.length || view.qrScan" class="entry__block">
        <template v-for="end in view.ends" :key="end.heading">
          <h3 class="entry__h">{{ end.heading }}</h3>
          <p class="entry__text">{{ end.text }}</p>
        </template>
        <template v-if="view.qrScan">
          <h3 class="entry__h">QR contents</h3>
          <p class="entry__text entry__text--code">{{ view.qrScan }}</p>
        </template>
      </section>
      <p v-else class="entry__none">No label text was recorded for this attempt.</p>

      <section class="entry__block">
        <h3 class="entry__h">Who and where</h3>
        <dl class="entry__facts">
          <div>
            <dt>Operator</dt>
            <dd>
              <span v-if="view.row.operator">{{ view.row.operator }}</span>
              <span v-else class="entry__none">Not recorded</span>
              <StatusChip v-if="view.row.operator" :tone="view.row.identity.tone">{{ view.row.identity.label }}</StatusChip>
            </dd>
          </div>
          <div v-if="view.entry.operator_employee_id">
            <dt>Employee ID</dt>
            <dd>{{ view.entry.operator_employee_id }}</dd>
          </div>
          <div>
            <dt>Project</dt>
            <dd>
              <EntityLink v-if="view.project && view.links.project !== null" section="projects" :params="{ project: view.links.project }">{{ view.project }}</EntityLink>
              <span v-else-if="view.project">{{ view.project }}</span>
              <span v-else class="entry__none">Not recorded</span>
            </dd>
          </div>
          <div>
            <dt>Station</dt>
            <dd>
              <EntityLink v-if="view.station && view.links.station !== null" section="stations" :id="view.links.station">{{ view.station }}</EntityLink>
              <span v-else-if="view.station">{{ view.station }}</span>
              <span v-else class="entry__none">None</span>
            </dd>
          </div>
          <div>
            <dt>Printer</dt>
            <dd>
              <EntityLink v-if="view.printer && view.links.printer !== null" section="printers" :id="view.links.printer">{{ view.printer }}</EntityLink>
              <span v-else-if="view.printer">{{ view.printer }}</span>
              <span v-else-if="!view.address" class="entry__none">Not recorded</span>
              <span v-if="view.address" class="entry__address">{{ view.address }}</span>
            </dd>
          </div>
          <div v-if="view.template">
            <dt>Template</dt>
            <dd>
              <EntityLink v-if="view.links.template !== null" section="templates" :id="view.links.template">{{ view.template }}</EntityLink>
              <span v-else>{{ view.template }}</span>
            </dd>
          </div>
          <div v-if="view.reason">
            <dt>Reason</dt>
            <dd>{{ view.reason }}</dd>
          </div>
        </dl>
      </section>

      <section v-if="view.row.qr && (view.media || view.source)" class="entry__block">
        <h3 class="entry__h">QR label</h3>
        <dl class="entry__facts">
          <div v-if="view.media">
            <dt>Media and model</dt>
            <dd>{{ view.media }}</dd>
          </div>
          <div v-if="view.source">
            <dt>Source reference</dt>
            <dd class="entry__wrap">{{ view.source }}</dd>
          </div>
        </dl>
      </section>

      <section v-if="view.links.integration || view.externalProject || view.purpose" class="entry__block">
        <h3 class="entry__h">Integration</h3>
        <dl class="entry__facts">
          <div v-if="view.links.integration">
            <dt>Integration</dt>
            <dd><EntityLink section="integrations" :id="view.links.integration">Open the integration</EntityLink></dd>
          </div>
          <div v-if="view.purpose">
            <dt>Request</dt>
            <dd>{{ view.purpose }}</dd>
          </div>
          <div v-if="view.externalProject">
            <dt>External project</dt>
            <dd class="entry__wrap entry__code">{{ view.externalProject }}</dd>
          </div>
        </dl>
      </section>
    </div>

    <template #footer>
      <Button
        v-if="entry && entry.operator.trim()"
        label="Show this operator’s entries"
        severity="secondary"
        text
        @click="emit('show-operator', entry.operator)"
      />
      <Button label="Close" severity="secondary" @click="visible = false" />
    </template>
  </Drawer>
</template>

<style scoped>
.entry {
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-width: 0;
}
.entry p,
.entry dl,
.entry dd {
  margin: 0;
}

.entry__result {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 12px;
}
.entry__when {
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}
.entry__ago,
.entry__note,
.entry__none,
.entry__address {
  color: var(--tds-ink-3);
}
.entry__ago {
  font-size: 13.5px;
}
.entry__note {
  font-size: 13.5px;
  color: var(--tds-ink-2);
}

/* Opaque, like the status chips: the reason must read the same on any
   surface the sheet is drawn over. */
.entry__problem {
  display: flex;
  gap: 10px;
  padding: 10px 14px;
  border: 1px solid var(--tds-danger-edge);
  border-radius: 12px;
  background: var(--tds-danger-soft);
  color: var(--tds-danger);
  font-weight: 500;
  overflow-wrap: anywhere;
}
.entry__problem i {
  flex: none;
  margin-top: 3px;
}

.entry__block {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}
.entry__h {
  margin: 4px 0 0;
  font-size: 13.5px;
  font-weight: 600;
  color: var(--tds-ink-2);
}
/* The label as it was written, line for line. */
.entry__text {
  padding: 12px 14px;
  border: 1px solid var(--tds-glass-edge);
  border-radius: 12px;
  background: var(--tds-glass-sunken);
  font-weight: 500;
  line-height: 1.5;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
/* What a QR code holds is a literal key. */
.entry__text--code,
.entry__code {
  font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
  font-size: 13.5px;
  font-weight: 400;
}

.entry__facts {
  display: grid;
  border-top: 1px solid var(--tds-glass-edge);
}
.entry__facts > div {
  display: grid;
  grid-template-columns: minmax(7rem, 9rem) minmax(0, 1fr);
  gap: 12px;
  align-items: baseline;
  padding: 9px 0;
  border-bottom: 1px solid var(--tds-glass-edge);
}
.entry__facts dt {
  font-size: 13.5px;
  color: var(--tds-ink-3);
}
.entry__facts dd {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 10px;
  min-width: 0;
  overflow-wrap: anywhere;
}
.entry__address {
  font-size: 13.5px;
  font-variant-numeric: tabular-nums;
}
.entry__wrap {
  overflow-wrap: anywhere;
}
</style>
