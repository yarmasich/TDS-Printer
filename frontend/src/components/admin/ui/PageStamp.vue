<script setup lang="ts">
/**
 * "Updated 14:32": when the data on a page was last read. It goes first in
 * the `actions` slot of `AdminPage`, before the Refresh button it explains.
 * Renders nothing until there is a time to show.
 */
import { computed } from "vue";
import { formatExact, formatWhen } from "@/data/adminTime";

const props = withDefaults(
  defineProps<{
    /** Epoch ms (a time taken in the browser) or a timestamp from the server. */
    at: number | string | null | undefined;
    /** The word before the time: "Updated" for data, "Checked" for a printer check. */
    label?: string;
  }>(),
  { label: "Updated" },
);

const iso = computed(() => {
  if (typeof props.at === "number") return Number.isFinite(props.at) ? new Date(props.at).toISOString() : null;
  return props.at || null;
});
</script>

<template>
  <p v-if="iso" class="page-stamp">
    {{ label }} <time :datetime="iso" :title="formatExact(iso)">{{ formatWhen(iso) }}</time>
  </p>
</template>

<style scoped>
/* Quiet, beside the actions. It sits on the backdrop, not on a panel, so it
   takes the page's own muted ink (see `--admin-page-muted` in style.css). */
.page-stamp {
  align-self: center;
  margin: 0 4px 0 0;
  font-size: 12.5px;
  font-variant-numeric: tabular-nums;
  color: var(--admin-page-muted);
  white-space: nowrap;
}
@media (max-width: 640px) {
  /* The actions run full width here; the stamp takes the line under them. */
  .page-stamp {
    order: 1;
    flex-basis: 100%;
  }
}
</style>
