<script setup lang="ts">
/**
 * The first load of a list: grey rows in the shape of what is coming, so the
 * page does not jump when the data lands. Only for a first load; a refresh
 * keeps the rows it already has on screen.
 */
withDefaults(
  defineProps<{
    /** How many placeholder rows to draw. */
    rows?: number;
  }>(),
  { rows: 5 },
);

/** Uneven on purpose: equal bars read as a broken table, not as text. */
const widths = ["46%", "62%", "38%", "55%", "70%", "42%"];
</script>

<template>
  <div class="skeleton-rows" role="status">
    <span class="skeleton-rows__label">Loading…</span>
    <div v-for="n in Math.max(1, Math.floor(rows))" :key="n" class="skeleton-rows__row" aria-hidden="true">
      <span class="skeleton-rows__dot" />
      <span class="skeleton-rows__lines">
        <span class="skeleton-rows__bar" :style="{ width: widths[(n - 1) % widths.length] }" />
        <span class="skeleton-rows__bar skeleton-rows__bar--thin" :style="{ width: widths[(n + 2) % widths.length] }" />
      </span>
      <span class="skeleton-rows__chip" />
    </div>
  </div>
</template>

<style scoped>
.skeleton-rows {
  --bone: var(--admin-press);
  position: relative;
  display: flex;
  flex-direction: column;
}
/* Announced, not shown. Positioned against the block above, so it can never
   add to the page's scroll width from inside a scrolling table. */
.skeleton-rows__label {
  position: absolute;
  top: 0;
  left: 0;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}

.skeleton-rows__row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 13px var(--admin-panel-inset, 0px);
  border-top: 1px solid var(--tds-glass-edge);
}
.skeleton-rows__row:first-of-type {
  border-top: 0;
}

.skeleton-rows__dot,
.skeleton-rows__bar,
.skeleton-rows__chip {
  background: linear-gradient(90deg, var(--bone) 25%, var(--admin-hover) 37%, var(--bone) 63%) 0 0 / 400% 100%;
  animation: skeleton-rows-sweep 1.4s ease infinite;
}
.skeleton-rows__dot {
  flex: none;
  width: 10px;
  height: 10px;
  border-radius: 50%;
}
.skeleton-rows__lines {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 7px;
  min-width: 0;
}
.skeleton-rows__bar {
  height: 12px;
  border-radius: 6px;
}
.skeleton-rows__bar--thin {
  height: 9px;
  opacity: 0.7;
}
.skeleton-rows__chip {
  flex: none;
  width: 64px;
  height: 24px;
  border-radius: 999px;
}

@keyframes skeleton-rows-sweep {
  from {
    background-position: 100% 0;
  }
  to {
    background-position: 0 0;
  }
}
@media (prefers-reduced-motion: reduce) {
  .skeleton-rows__dot,
  .skeleton-rows__bar,
  .skeleton-rows__chip {
    animation: none;
  }
}
</style>
