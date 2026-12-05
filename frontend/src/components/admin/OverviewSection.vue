<script setup lang="ts">
/**
 * Overview: the admin's landing page. Top to bottom: the four headline
 * tiles, the printer wall, what needs attention beside the latest prints,
 * and the most recent imports.
 *
 * Three sources, none of which waits for another:
 *   - the server's overview (stores/adminOverview.ts), one database read that
 *     paints the tiles, the attention rows, the prints and the imports;
 *   - the printers store and each printer's state (its connection and what
 *     it reports itself: cover open, no labels), which the shell re-reads
 *     quietly every minute: the wall, the first tile and the attention rows
 *     for printers that stopped answering or report a fault;
 *   - /api/printers/usage, read here: the second phrase on each wall chip and
 *     the ids behind the printer and template names in Latest prints.
 * The shell owns the timer; this page refreshes everything when it is
 * returned to. A failed refresh keeps the last good data under an error.
 */
import { computed, onActivated, onDeactivated, ref, watch } from "vue";
import Button from "primevue/button";
import { api } from "@/api/client";
import type { PrinterUsage } from "@/api/types";
import OverviewAttention from "@/components/admin/overview/OverviewAttention.vue";
import OverviewImports from "@/components/admin/overview/OverviewImports.vue";
import OverviewPrinters from "@/components/admin/overview/OverviewPrinters.vue";
import OverviewPrints from "@/components/admin/overview/OverviewPrints.vue";
import OverviewTiles from "@/components/admin/overview/OverviewTiles.vue";
import AdminPage from "@/components/admin/ui/AdminPage.vue";
import LoadError from "@/components/admin/ui/LoadError.vue";
import PageStamp from "@/components/admin/ui/PageStamp.vue";
import { attentionSummary, idsByName, printerHealth, printerWall } from "@/data/adminOverview";
import { formatWhen } from "@/data/adminTime";
import { useAdminNav } from "@/stores/adminNav";
import { useAdminOverview } from "@/stores/adminOverview";
import { usePrinters } from "@/stores/printers";

const nav = useAdminNav();
const overview = useAdminOverview();
const printers = usePrinters();

// ── the overview ────────────────────────────────────────────────────────────

/** No overview yet, and one may still arrive: skeletons. */
const pending = computed(() => !overview.data && (overview.loading || !overview.error));
/** No overview, and the last attempt failed: only what the printers say is shown. */
const unavailable = computed(() => !overview.data && !pending.value);

const iso = (at: number | null) => (at === null ? null : new Date(at).toISOString());
const loadedAt = computed(() => iso(overview.loadedAt));

const sentence = (text: string) => (/[.!?…]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`);
const errorMessage = computed(() =>
  overview.data
    ? `The overview could not be refreshed, so the numbers below are from ${formatWhen(loadedAt.value)}. ${sentence(overview.error)}`
    : `The overview could not be loaded. ${sentence(overview.error)}`,
);

// ── printers: the list, the pings and what prints on each ───────────────────

const usage = ref<PrinterUsage[] | null>(null);
let usageAt = 0;
let usageRequest: Promise<void> | null = null;

/**
 * Reads what prints on each printer unless the answer in hand is younger
 * than `maxAgeMs`. Quiet: a chip without its second phrase still shows the
 * printer and its state, and the next refresh tries again.
 */
function loadUsage(maxAgeMs: number): Promise<void> {
  if (usageRequest) return usageRequest;
  if (usage.value && Date.now() - usageAt <= maxAgeMs) return Promise.resolve();
  usageRequest = (async () => {
    try {
      usage.value = await api.get<PrinterUsage[]>("/api/printers/usage", { auth: "admin" });
      usageAt = Date.now();
    } catch {
      // Keeps the usage it had.
    } finally {
      usageRequest = null;
    }
  })();
  return usageRequest;
}

// `statusByPrinter`, like the Printers page: the latest check with the printer's own last report kept.
const health = computed(() => printerHealth(printers.printers, printers.statusByPrinter));
const wall = computed(() => printerWall(printers.printers, printers.statusByPrinter, usage.value));
const wallState = computed<"ready" | "loading" | "empty" | "failed">(() => {
  if (printers.printers.length) return "ready";
  if (overview.pinging) return "loading";
  // A check has completed against an empty list, or the server counts none.
  if (overview.pingedAt !== null || overview.data?.printers.total === 0) return "empty";
  return pending.value ? "loading" : "failed";
});
const wallNote = computed(() => {
  const checked = iso(overview.pingedAt);
  if (checked) return `Checked ${formatWhen(checked)}`;
  return overview.pinging ? "Checking connections…" : "Not checked yet";
});

/** A print row keeps names, not ids: these turn a name back into a link. */
const printerIds = computed(() => idsByName(printers.printers));
const templateIds = computed(() => idsByName((usage.value ?? []).flatMap(entry => entry.templates)));

// ── attention ───────────────────────────────────────────────────────────────

const summary = computed(() => attentionSummary(overview.attention));
const attentionPanel = ref<InstanceType<typeof OverviewAttention> | null>(null);

// ── refreshing ──────────────────────────────────────────────────────────────

/** False while the page sits deactivated in <KeepAlive>. */
let onScreen = false;

// Coming back to this page refreshes at once, unless the answers are only
// seconds old (inside <KeepAlive> this also runs on the first mount, right
// after the shell has asked for everything). Nothing here is awaited: each
// part paints when its own answer arrives.
onActivated(() => {
  onScreen = true;
  void overview.ensureFresh(10_000);
  void loadUsage(10_000);
});
onDeactivated(() => {
  onScreen = false;
});
// The shell reloads the overview every minute; the usage follows it while the
// page is on screen, so the wall and the attention list do not disagree about
// which printer has a template.
watch(
  () => overview.loadedAt,
  () => {
    if (onScreen) void loadUsage(30_000);
  },
);

/** Pressed: an expired session goes to sign-in from here, as any request the admin makes does. */
function retry() {
  void overview.refresh({ asked: true });
  if (!printers.printers.length) void overview.refreshPrinters({ asked: true });
}
</script>

<template>
  <AdminPage
    title="Overview"
    description="Printers, label data and today’s printing at a glance. Anything that needs you is listed first."
  >
    <template #actions>
      <PageStamp :at="overview.loadedAt" />
      <Button label="Import labels" icon="pi pi-upload" severity="secondary" @click="nav.go({ section: 'import' })" />
      <Button label="Add printer" icon="pi pi-plus" @click="nav.go({ section: 'printers', action: 'create' })" />
    </template>

    <div class="overview">
      <LoadError v-if="overview.error" :message="errorMessage" @retry="retry" />

      <OverviewTiles
        :overview="overview.data"
        :pending="pending"
        :health="health"
        :printers="wallState"
        :pinging="overview.pinging"
        :summary="summary"
        @attention="attentionPanel?.reveal()"
      />

      <OverviewPrinters :groups="wall" :state="wallState" :note="wallNote" @retry="overview.refreshPrinters({ asked: true })" />

      <div class="overview__cols" :class="{ 'overview__cols--single': unavailable }">
        <OverviewAttention
          ref="attentionPanel"
          :rows="overview.attention"
          :pending="pending"
          :unavailable="unavailable"
          :health="health"
        />
        <OverviewPrints
          v-if="!unavailable"
          :rows="overview.data?.prints.recent ?? null"
          :printer-ids="printerIds"
          :template-ids="templateIds"
        />
      </div>

      <OverviewImports v-if="!unavailable" :imports="overview.data?.imports ?? null" />
    </div>
  </AdminPage>
</template>

<style scoped>
/* A size container: the tiles and the two columns follow the width this page
   really has, which the rail changes by 176px in the same window. */
.overview {
  container-type: inline-size;
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
}

.overview__cols {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 16px;
}
@container (min-width: 1040px) {
  .overview__cols:not(.overview__cols--single) {
    grid-template-columns: minmax(0, 5fr) minmax(0, 6fr);
  }
}

</style>
