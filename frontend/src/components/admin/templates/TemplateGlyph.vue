<script setup lang="ts">
/**
 * A template's shape at a glance: its page and the two text areas, drawn to
 * scale from the saved geometry (no request, no rendering). It tells a wide
 * wrap label from a tall flag in a list of names that differ by a digit.
 *
 * Like every picture of label stock it sits on the non-flipping
 * `--tds-stage-*` plate: white stock in both themes.
 */
import { computed } from "vue";
import type { Template } from "@/api/types";
import { previewAreas } from "@/data/previewGeometry";

const props = defineProps<{ template: Template }>();

const page = computed(() => ({
  w: Math.max(1, props.template.bytes_per_row * 8),
  h: Math.max(1, props.template.height),
}));
/** The text areas as the preview shows them, kept inside the page so a stray value cannot draw outside the tile. */
const areas = computed(() =>
  previewAreas(props.template)
    .map((area) => {
      const x = Math.max(0, area.x), y = Math.max(0, area.y);
      return { x, y, w: Math.min(page.value.w, area.x + area.width) - x, h: Math.min(page.value.h, area.y + area.height) - y };
    })
    .filter(area => area.w > 0 && area.h > 0),
);
</script>

<template>
  <svg class="tpl-glyph" :viewBox="`0 0 ${page.w} ${page.h}`" aria-hidden="true" focusable="false">
    <rect v-for="(area, i) in areas" :key="i" :x="area.x" :y="area.y" :width="area.w" :height="area.h" rx="14" class="tpl-glyph__area" />
  </svg>
</template>

<style scoped>
/* 44px on the long side: the viewBox keeps the page's proportions. */
.tpl-glyph {
  flex: none;
  width: auto;
  height: auto;
  max-width: 44px;
  max-height: 44px;
  border: 1px solid var(--tds-stage-edge-strong);
  border-radius: 4px;
  background: var(--tds-stage-sheet);
}
.tpl-glyph__area {
  fill: var(--tds-stage-accent-soft);
  stroke: var(--tds-stage-accent);
  stroke-width: 1.5;
  vector-effect: non-scaling-stroke;
}
</style>
