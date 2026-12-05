<script setup lang="ts">
/**
 * The QR labels sent lately, with their result: the record of what just
 * happened that the page itself never kept. Rows come from print history
 * (`qrRecentRows` in data/qrWorkspace.ts), and why one did not go through is
 * said in the words Overview and Print history use (`printProblem` in
 * data/adminOverview.ts), never the server's raw text; "Use again" hands one back to the
 * page, which refills the form. History keeps the QR contents, the roll and
 * the reference, not the caption or the description, and the page says so.
 */
import Button from "primevue/button";
import AdminPanel from "@/components/admin/ui/AdminPanel.vue";
import EmptyState from "@/components/admin/ui/EmptyState.vue";
import EntityLink from "@/components/admin/ui/EntityLink.vue";
import LoadError from "@/components/admin/ui/LoadError.vue";
import SkeletonRows from "@/components/admin/ui/SkeletonRows.vue";
import StatusChip from "@/components/admin/ui/StatusChip.vue";
import { formatExact, formatWhen, serverTimeIso } from "@/data/adminTime";
import type { QrRecentRow } from "@/data/qrWorkspace";

defineProps<{
  /** `null` until the first answer. */
  rows: readonly QrRecentRow[] | null;
  /** Why the latest read failed; empty when it worked. */
  error: string;
  /** Whose labels these are, for the panel's note; empty when unknown. */
  operator: string;
  /** Printer ids by name, to link the ones that still exist. */
  printerIds: ReadonlyMap<string, number>;
  /** False while a label is being sent or checked: the form is frozen then. */
  canReuse: boolean;
}>();

const emit = defineEmits<{ retry: []; reuse: [row: QrRecentRow] }>();
</script>

<template>
  <AdminPanel
    title="Recent QR labels"
    :description="operator ? `Sent from this page by ${operator}` : 'Sent from this page'"
    flush
  >
    <template #actions>
      <!-- All time: the rows above are the latest of any age, and History would otherwise open on 7 days. -->
      <EntityLink section="history" :params="operator ? { operator, period: 'all' } : { period: 'all' }">Open print history</EntityLink>
    </template>

    <LoadError
      v-if="error"
      :message="`Recent QR labels could not be loaded. ${/[.!?…]$/.test(error) ? error : `${error}.`}`"
      @retry="emit('retry')"
    />
    <SkeletonRows v-if="rows === null && !error" :rows="3" />
    <ul v-else-if="rows?.length" class="qr-recent" role="list">
      <li v-for="row in rows" :key="row.id" class="qr-recent__row">
        <time class="qr-recent__when" :datetime="serverTimeIso(row.ts)" :title="formatExact(row.ts)">{{ formatWhen(row.ts) }}</time>
        <div class="qr-recent__what">
          <span class="qr-recent__scan">{{ row.scan || "No contents recorded" }}</span>
          <span class="qr-recent__meta">
            <template v-if="row.media">{{ row.media }} · </template>
            <EntityLink v-if="printerIds.has(row.printer)" section="printers" :id="printerIds.get(row.printer)">{{ row.printer }}</EntityLink>
            <template v-else>{{ row.printer || "Unknown printer" }}</template>
            <template v-if="row.reference"> · {{ row.reference }}</template>
          </span>
          <span v-if="row.problem" class="qr-recent__problem">{{ row.problem }}</span>
        </div>
        <StatusChip class="qr-recent__result" :tone="row.tone">{{ row.result }}</StatusChip>
        <Button
          class="qr-recent__again"
          label="Use again"
          icon="pi pi-replay"
          severity="secondary"
          size="small"
          text
          :disabled="!canReuse || !row.scan"
          :aria-label="`Use again: ${row.scan}`"
          :title="canReuse ? 'Put these QR contents, roll and reference back into the form' : 'Finish the current label first'"
          @click="emit('reuse', row)"
        />
      </li>
    </ul>
    <EmptyState
      v-else-if="rows && !error"
      icon="pi pi-qrcode"
      title="No QR labels sent yet"
      text="Labels sent from this page are listed here with their result."
    />
  </AdminPanel>
</template>

<style scoped>
.qr-recent {
  margin: 0;
  padding: 0;
  list-style: none;
}
.qr-recent__row {
  display: grid;
  grid-template-columns: 7.5rem minmax(0, 1fr) auto auto;
  align-items: center;
  gap: 4px 14px;
  padding: 10px 18px;
  border-top: 1px solid var(--tds-glass-edge);
}
.qr-recent__row:first-child {
  border-top: 0;
}

.qr-recent__when {
  font-size: 13.5px;
  font-variant-numeric: tabular-nums;
  color: var(--tds-ink-2);
}
.qr-recent__what {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}
/* The payload, exactly as it was encoded: spaces are part of it. */
.qr-recent__scan {
  overflow: hidden;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: pre;
}
.qr-recent__meta {
  min-width: 0;
  font-size: 13.5px;
  color: var(--tds-ink-3);
  overflow-wrap: anywhere;
}
.qr-recent__problem {
  font-size: 13.5px;
  color: var(--tds-ink-2);
  overflow-wrap: anywhere;
}

/* A phone: the time and the result share the first line, the label takes
   the second, and the button sits under it. */
@media (max-width: 640px) {
  .qr-recent__row {
    grid-template-columns: minmax(0, 1fr) auto;
    grid-template-areas:
      "when result"
      "what what"
      "again again";
  }
  .qr-recent__when {
    grid-area: when;
  }
  .qr-recent__result {
    grid-area: result;
  }
  .qr-recent__what {
    grid-area: what;
  }
  .qr-recent__again {
    grid-area: again;
    justify-self: start;
    margin-left: -10px;
  }
}
</style>
