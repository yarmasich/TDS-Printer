<script setup lang="ts">
/**
 * The raw geometry of a template: material feed, the bitmap page and the two
 * text areas, in 300 dpi design pixels. Rarely touched once a catalog
 * material has been applied, so the editor keeps it folded away.
 *
 * `model` is the editor's reactive form itself and is edited in place, the
 * same way TypographyPanel edits it: every field here is one of its keys.
 */
import InputNumber from "primevue/inputnumber";
import type { Template } from "@/api/types";

defineProps<{
  model: Omit<Template, "id">;
  /** Feed settings apply to JScript and EZPL printers only. */
  showFeed: boolean;
}>();

const edges = [
  ["top", "Top"],
  ["bottom", "Bottom"],
  ["left", "Left"],
  ["right", "Right"],
] as const;
</script>

<template>
  <div class="advanced">
    <fieldset v-if="showFeed" class="advanced-group">
      <legend>Material feed</legend>
      <div class="advanced-grid">
        <div class="advanced-field">
          <label for="template-media_height_mm">Label height (mm; 0 = automatic)</label>
          <InputNumber input-id="template-media_height_mm" aria-label="Label height (mm; 0 = automatic)" v-model="model.media_height_mm" :min="0" :max="2000" :max-fraction-digits="3" fluid />
        </div>
        <div class="advanced-field">
          <label for="template-media_gap_mm">Gap between labels (mm)</label>
          <InputNumber input-id="template-media_gap_mm" aria-label="Gap between labels (mm)" v-model="model.media_gap_mm" :min="0" :max="100" :max-fraction-digits="3" fluid />
        </div>
      </div>
      <p class="advanced-hint">Use the dimensions of the loaded material. Automatic height preserves the existing feed setting. Gap detection remains enabled.</p>
    </fieldset>

    <fieldset class="advanced-group">
      <legend>Page (bitmap)</legend>
      <div class="advanced-grid">
        <div class="advanced-field">
          <label for="template-bytes_per_row">Bytes per row</label>
          <InputNumber input-id="template-bytes_per_row" aria-label="Bytes per row" v-model="model.bytes_per_row" :use-grouping="false" fluid />
        </div>
        <div class="advanced-field">
          <label for="template-height">Height (px)</label>
          <InputNumber input-id="template-height" aria-label="Height (px)" v-model="model.height" :use-grouping="false" fluid />
        </div>
      </div>
      <p class="advanced-hint">{{ model.bytes_per_row * 8 }} × {{ model.height }} px at 300 dpi.</p>
    </fieldset>

    <fieldset v-for="side in (['left', 'right'] as const)" :key="side" class="advanced-group">
      <legend>{{ side === 'left' ? 'Left text area (edges, px)' : 'Right text area (edges, px)' }}</legend>
      <div class="advanced-grid advanced-grid--four">
        <div v-for="[edge, label] in edges" :key="edge" class="advanced-field">
          <label :for="`template-${side}_${edge}`">{{ label }}</label>
          <InputNumber
            :input-id="`template-${side}_${edge}`"
            :aria-label="`${side === 'left' ? 'Left' : 'Right'} rectangle ${edge} (px)`"
            v-model="model[`${side}_${edge}`]"
            :min-fraction-digits="0"
            :use-grouping="false"
            fluid
          />
        </div>
      </div>
    </fieldset>
    <p class="advanced-hint">Insets inside the text areas and vertical shifts are under Text and typography, in “Position &amp; spacing”.</p>
  </div>
</template>

<style scoped>
.advanced {
  display: grid;
  gap: 18px;
  min-width: 0;
}
.advanced-group {
  display: grid;
  gap: 8px;
  min-width: 0;
  margin: 0;
  padding: 0;
  border: 0;
}
.advanced-group legend {
  margin-bottom: 8px;
  padding: 0;
  font-size: 13.5px;
  font-weight: 600;
  color: var(--tds-ink);
}
.advanced-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
.advanced-field {
  display: grid;
  gap: 5px;
  min-width: 0;
  align-content: end;
}
.advanced-field label {
  font-size: 13px;
  font-weight: 500;
  color: var(--tds-ink-2);
}
.advanced-hint {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.45;
  color: var(--tds-ink-3);
  font-variant-numeric: tabular-nums;
}
@container (min-width: 30rem) {
  .advanced-grid--four {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
}
</style>
