<script setup lang="ts">
/**
 * The period in five numbers, and the result filter of the list below: a
 * tile is a toggle. The counts are for the period and the project, station
 * and operator filters, never for the result filter itself, so every tile
 * keeps its number while another one is pressed.
 */
import { computed } from "vue";
import StatTile from "@/components/admin/ui/StatTile.vue";
import { historyCounts, type HistoryCounts, type HistoryStatus, type HistoryTotals } from "@/data/history";

const props = defineProps<{
  /** `null` until the first summary has loaded. */
  totals: HistoryTotals | null;
}>();

/** `null` is "All attempts". */
const status = defineModel<HistoryStatus | null>("status", { required: true });

interface Tile {
  key: HistoryStatus | null;
  count: keyof HistoryCounts;
  label: string;
  icon: string;
  hint: string;
  /** The tone the tile takes when its count is above zero. */
  alert?: "danger" | "attention";
}

const TILES: readonly Tile[] = [
  { key: null, count: "all", label: "All attempts", icon: "pi pi-list", hint: "Every result" },
  { key: "sent", count: "sent", label: "Sent", icon: "pi pi-check-circle", hint: "Handed to the printer" },
  { key: "errors", count: "errors", label: "Not sent", icon: "pi pi-times-circle", hint: "Nothing reached the printer", alert: "danger" },
  { key: "uncertain", count: "uncertain", label: "Unconfirmed", icon: "pi pi-question-circle", hint: "Check the printer before reprinting", alert: "attention" },
  { key: "denied", count: "denied", label: "Refused", icon: "pi pi-ban", hint: "API requests turned away" },
];

const counts = computed(() => historyCounts(props.totals));

const tiles = computed(() =>
  TILES.map(tile => {
    const value = counts.value ? counts.value[tile.count] : null;
    return {
      ...tile,
      value: value ?? "—",
      /** How many characters the tile writes ("187,654" is 7): its number is sized to fit them on one line. */
      chars: value === null ? 1 : value.toLocaleString("en-US").length,
      tone: tile.alert && value ? tile.alert : tile.key === "sent" ? ("ok" as const) : ("default" as const),
    };
  }),
);

/** Pressing the tile that is on, or "All attempts", shows every result again. */
function toggle(key: HistoryStatus | null) {
  status.value = key === null || status.value === key ? null : key;
}
</script>

<template>
  <div class="history-tiles" role="group" aria-label="Filter entries by result">
    <StatTile
      v-for="tile in tiles"
      :key="tile.count"
      class="history-tiles__tile"
      :label="tile.label"
      :value="tile.value"
      :icon="tile.icon"
      :tone="tile.tone"
      :pressed="status === tile.key"
      :style="{ '--tile-chars': tile.chars }"
      @click="toggle(tile.key)"
    >
      {{ tile.hint }}
    </StatTile>
  </div>
</template>

<style scoped>
/* Two across with the total on a line of its own; five across once there is
   room for five, which a tablet held upright just has. The page's own width
   decides, not the window's: the rail takes 176px of it or gives them back. */
.history-tiles {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}
.history-tiles__tile:first-child {
  grid-column: 1 / -1;
}
/* A count stays on one line: "187,654" broken after "187,65" reads as two
   numbers. Each tile is its own size container, and its number takes the
   tile's usual size unless that many characters would not fit the tile, in
   which case it gets just small enough to (a digit of the display face is
   0.50em wide, a comma less; 0.54em leaves room to spare). */
.history-tiles__tile {
  container-type: inline-size;
}
.history-tiles__tile :deep(.tile-value) {
  font-size: min(clamp(30px, 14px + 2.2vw, 40px), calc(100cqi / (var(--tile-chars, 1) * 0.54)));
  white-space: nowrap;
}
@container history (min-width: 720px) {
  .history-tiles {
    grid-template-columns: repeat(5, minmax(0, 1fr));
  }
  .history-tiles__tile:first-child {
    grid-column: auto;
  }
  /* Five tiles in 720px leave a label about 100px: enough for "Unconfirmed"
     on one line, not for an icon beside it. */
  .history-tiles__tile :deep(.tile-label i) {
    display: none;
  }
}
@container history (min-width: 860px) {
  .history-tiles {
    gap: 16px;
  }
  .history-tiles__tile :deep(.tile-label i) {
    display: inline;
  }
}
</style>
