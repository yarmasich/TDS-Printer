<script setup lang="ts">
/**
 * One end of a label on the sticker plate: the rendered sticker when the
 * preview has arrived, the label's own text until then (or when the preview
 * failed). The plate is the non-flipping `--tds-stage-*` colour in both
 * themes, as the printed sticker is white in both.
 */
import type { LabelPreview } from "@/data/labelPreview";
import StickerPreview from "@/components/print/StickerPreview.vue";

defineProps<{
  preview: LabelPreview | null;
  side: "Left" | "Right";
  /** Shown until the sticker arrives. */
  text: string;
  matched?: boolean;
  loading?: boolean;
  /** text: only the template's text area (StickerPreview), for a compact view. */
  crop?: "label" | "text";
}>();
</script>

<template>
  <div class="stage" :class="{ 'stage--matched': matched }" :aria-busy="loading || undefined">
    <StickerPreview v-if="preview" :preview="preview" :side="side" :crop="crop" />
    <div v-else class="stage__text">{{ text || "—" }}</div>
  </div>
</template>

<style scoped>
.stage {
  display: grid;
  place-items: center;
  min-width: 0;
  min-height: 0;
  height: 100%;
  padding: 10px;
  border-radius: 12px;
  background: var(--tds-stage);
  box-shadow: inset 0 0 0 1px var(--tds-stage-edge-strong);
  color: var(--tds-stage-ink);
}
.stage--matched {
  box-shadow: inset 0 0 0 1px var(--tds-stage-accent-edge, var(--tds-stage-edge-strong));
}
.stage :deep(.sticker) {
  max-width: 100%;
  max-height: 100%;
}
.stage__text {
  width: 100%;
  padding: 8px;
  color: var(--tds-stage-ink);
  font: 600 12px/1.5 var(--op-mono);
  text-align: center;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
</style>
