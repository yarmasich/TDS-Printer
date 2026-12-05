<script setup lang="ts">
/**
 * The four headline numbers. Each tile is a way in: Printers, Print history,
 * Projects, and the Needs attention list further down this page.
 *
 * Printers online is counted from the browser's own ping results; the other
 * three come from the server's overview. A tile whose source has not answered
 * yet shows a skeleton in place of its number, never a zero.
 *
 * The grid follows the width of the nearest size container (the Overview
 * page sets one), not the viewport: the rail takes 72 or 248px of the same
 * window.
 */
import { computed } from "vue";
import type { AdminOverview } from "@/api/types";
import StatTile from "@/components/admin/ui/StatTile.vue";
import { compactNumber, type AttentionSummary, type PrinterHealth } from "@/data/adminOverview";
import { formatExact, formatWhen, serverTimeIso } from "@/data/adminTime";
import SkeletonBar from "./SkeletonBar.vue";

const props = defineProps<{
  /** The last overview that loaded, if any. */
  overview: AdminOverview | null;
  /** No overview yet, and one may still arrive. */
  pending: boolean;
  health: PrinterHealth;
  /** Whether the printer list is there: see the wall's `state`. */
  printers: "ready" | "loading" | "empty" | "failed";
  /** A printer check is running right now. */
  pinging: boolean;
  summary: AttentionSummary;
}>();

const emit = defineEmits<{
  /** The Needs attention tile was pressed: the list is on this page. */
  attention: [];
}>();

/** What a waiting tile holds in place of its number: a no-break space keeps
 *  the line's height for the bone and gives a screen reader nothing to say. */
const BLANK = "\u00a0";

const count = (n: number) => n.toLocaleString("en-US");
const plural = (n: number, one: string, many = `${one}s`) => `${count(n)} ${n === 1 ? one : many}`;

// ── printers ────────────────────────────────────────────────────────────────
const printerTotal = computed(() => props.health.total || props.overview?.printers.total || 0);
/** At least one printer has answered: only then is "online" a real number. */
const anyChecked = computed(() =>
  props.health.total > 0 && props.health.checking + props.health.unknown < props.health.total);

// ── prints and labels ───────────────────────────────────────────────────────
const today = computed(() => props.overview?.prints.last_24h ?? null);
const lastPrint = computed(() => props.overview?.prints.last_at ?? null);
const labels = computed(() => compactNumber(props.overview?.labels.total));

// ── attention ───────────────────────────────────────────────────────────────
const attentionShown = computed(() => props.summary.urgent + props.summary.notes > 0);
/** The printers alone can put rows on the list before the overview has loaded. */
const attentionPending = computed(() => props.pending && !attentionShown.value);
</script>

<template>
  <div class="tiles">
    <StatTile
      label="Printers online"
      icon="pi pi-print"
      :class="{ 'tile--pending': printers === 'loading' }"
      :value="printers === 'loading' ? BLANK : printers === 'empty' ? 0 : anyChecked ? health.online : '—'"
      :unit="printers === 'ready' && printerTotal ? `of ${count(printerTotal)}` : undefined"
      :to="{ section: 'printers' }"
    >
      <template v-if="printers === 'loading'">
        <span class="visually-hidden">Loading</span><SkeletonBar width="72%" />
      </template>
      <template v-else-if="printers === 'failed'">Not loaded</template>
      <template v-else-if="printers === 'empty'">No printers yet</template>
      <template v-else-if="!anyChecked">{{ pinging || health.checking ? "Checking connections…" : "Connections not checked" }}</template>
      <span v-else-if="health.offline || health.faults || health.warnings" class="facts">
        <b v-if="health.offline" class="fact fact--bad">{{ count(health.offline) }} offline</b>
        <b v-if="health.faults" class="fact fact--bad">{{ plural(health.faults, "fault") }}</b>
        <span v-if="health.warnings" class="fact">{{ count(health.warnings) }} low on supplies</span>
      </span>
      <template v-else-if="health.checking">Checking the rest…</template>
      <template v-else>All reachable</template>
    </StatTile>

    <StatTile
      label="Sent in 24 hours"
      icon="pi pi-send"
      :class="{ 'tile--pending': pending }"
      :value="pending ? BLANK : today ? today.sent : '—'"
      :to="{ section: 'history' }"
    >
      <template v-if="pending">
        <span class="visually-hidden">Loading</span><SkeletonBar width="64%" />
      </template>
      <template v-else-if="!today">Not loaded</template>
      <span v-else-if="today.errors || today.uncertain" class="facts">
        <b v-if="today.errors" class="fact fact--bad">{{ count(today.errors) }} not sent</b>
        <span v-if="today.uncertain" class="fact">{{ count(today.uncertain) }} unconfirmed</span>
      </span>
      <template v-else-if="today.sent">All sent in the last 24 hours</template>
      <template v-else-if="lastPrint">
        Last print
        <time :datetime="serverTimeIso(lastPrint)" :title="formatExact(lastPrint)">{{ formatWhen(lastPrint) }}</time>
      </template>
      <template v-else>Nothing printed yet</template>
    </StatTile>

    <StatTile
      label="Labels loaded"
      icon="pi pi-database"
      :class="{ 'tile--pending': pending }"
      :value="pending ? BLANK : labels.value"
      :unit="labels.unit || undefined"
      :to="{ section: 'projects' }"
    >
      <template v-if="pending">
        <span class="visually-hidden">Loading</span><SkeletonBar width="80%" />
      </template>
      <template v-else-if="!overview">Not loaded</template>
      <template v-else-if="!overview.projects.total">No projects yet</template>
      <template v-else>
        {{ plural(overview.projects.disciplines, "discipline") }} in {{ plural(overview.projects.total, "project") }}
      </template>
    </StatTile>

    <StatTile
      label="Needs attention"
      icon="pi pi-exclamation-triangle"
      :class="{ 'tile--pending': attentionPending }"
      :value="attentionPending ? BLANK : overview || attentionShown ? summary.urgent : '—'"
      :tone="summary.urgent ? 'attention' : 'default'"
      @click="emit('attention')"
    >
      <template v-if="attentionPending">
        <span class="visually-hidden">Loading</span><SkeletonBar width="68%" />
      </template>
      <span v-else-if="summary.urgent" class="facts">
        <b v-if="summary.setupGaps" class="fact fact--warn">{{ plural(summary.setupGaps, "setup gap") }}</b>
        <span v-if="summary.fromPrinting" class="fact">{{ count(summary.fromPrinting) }} from printing</span>
      </span>
      <template v-else-if="summary.notes">{{ plural(summary.notes, "note") }}, nothing urgent</template>
      <template v-else-if="!overview">Setup not checked</template>
      <template v-else>Nothing needs you right now</template>
    </StatTile>
  </div>
</template>

<style scoped>
.tiles {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}
@container (max-width: 319.98px) {
  .tiles {
    grid-template-columns: minmax(0, 1fr);
  }
}
@container (min-width: 760px) {
  .tiles {
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 16px;
  }
}

/* Short facts side by side; each one stays whole when the line wraps. */
.facts {
  display: inline-flex;
  flex-wrap: wrap;
  gap: 0 12px;
}
.fact {
  font-weight: inherit;
  white-space: nowrap;
}
.fact--bad {
  font-weight: 600;
  color: var(--tds-danger);
}
.fact--warn {
  font-weight: 600;
  color: var(--tds-warn);
}

/* A tile that is still waiting keeps its box, its label and its place in the
   tab order; the number is drawn as a bone standing on the text baseline at
   the height of a digit, so nothing moves when the figure lands.
   `.tile-number` is StatTile's value element. */
.tile--pending :deep(.tile-number) {
  display: inline-block;
  width: 2.4ch;
  height: 0.68em;
  overflow: hidden;
  border-radius: 7px;
  background: linear-gradient(90deg, var(--admin-press) 25%, var(--admin-hover) 37%, var(--admin-press) 63%) 0 0 / 400% 100%;
  color: transparent;
  animation: tile-bone-sweep 1.4s ease infinite;
  user-select: none;
}
.tile--pending :deep(.tile-hint) {
  display: flex;
  align-items: center;
  min-height: 1.45em;
}
@keyframes tile-bone-sweep {
  from {
    background-position: 100% 0;
  }
  to {
    background-position: 0 0;
  }
}
@media (prefers-reduced-motion: reduce) {
  .tile--pending :deep(.tile-number) {
    animation: none;
  }
}

.visually-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
</style>
