<script setup lang="ts">
/**
 * The read-back line under the search field (`id="search-help"`, which the
 * field names with aria-describedby), in two halves:
 *
 *   left   how the text is read before the search ("Legs 7.1 to 7.12 ·
 *          12 cables in 16K-EW-LS"), what the server found after it
 *          ("12 of 12 found in 16K-EW-LS"; missing cables on a warning chip)
 *   right  desk only: what the keys do next ("Enter adds the 9 left ·
 *          Ctrl+Enter prints the batch"), or on a warning chip why Enter
 *          will not add. Enter never prints.
 *
 * The words come from data/findPane.ts (readbackLeft, hintParts, hintWarn).
 */
import type { HintPart, ReadbackLeft } from "@/data/findPane";

defineProps<{
  left: ReadbackLeft;
  /** The right half as key caps and words; empty for none. */
  hint: HintPart[][];
  hintWarn?: boolean;
}>();

const isKey = (part: HintPart): part is { kbd: string } => "kbd" in part;
</script>

<template>
  <div id="search-help" class="readback">
    <p class="readback__left" :class="`readback__left--${left.tone}`">
      <b v-if="left.main" class="readback__main">{{ left.main }}</b>
      <span v-if="left.main && left.rest && left.tone !== 'warn'" class="readback__sep" aria-hidden="true">·</span>
      <span v-if="left.rest && left.tone === 'warn'" class="readback__chip">
        <i class="pi pi-exclamation-triangle" aria-hidden="true" />{{ left.rest }}
      </span>
      <span v-else-if="left.rest" class="readback__rest">{{ left.rest }}</span>
    </p>
    <p v-if="hint.length" class="readback__next" :class="{ 'readback__next--warn': hintWarn }" aria-live="polite">
      <i v-if="hintWarn" class="pi pi-question-circle" aria-hidden="true" />
      <template v-for="(segment, i) in hint" :key="i">
        <span v-if="i > 0" class="readback__sep" aria-hidden="true">·</span>
        <template v-for="(part, j) in segment" :key="j">
          <kbd v-if="isKey(part)" class="readback__kbd">{{ part.kbd }}</kbd>
          <span v-else>{{ part.text }}</span>
        </template>
      </template>
    </p>
  </div>
</template>

<style scoped>
.readback {
  display: flex;
  flex: none;
  align-items: center;
  gap: 8px;
  min-width: 0;
  min-height: 28px;
  padding: 0 6px;
  font-size: 0.94em;
  color: var(--admin-page-muted, var(--tds-ink-2));
}
.readback__left,
.readback__next {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  margin: 0;
}
.readback__left {
  flex: 1 1 auto;
}
.readback__main {
  flex: none;
  color: var(--tds-ink);
  font-weight: 600;
  white-space: nowrap;
}
.readback__rest {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.readback__sep {
  flex: none;
}
/* State colour never sits on the bare backdrop: warnings are chips. */
.readback__chip,
.readback__next--warn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  min-height: 28px;
  padding: 0 11px 0 9px;
  border-radius: 999px;
  background: var(--tds-warn-soft);
  box-shadow: inset 0 0 0 1px var(--tds-warn-edge);
  color: var(--tds-warn);
  font-size: 13.5px;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.readback__next {
  flex: none;
  margin-left: auto;
  gap: 7px;
  white-space: nowrap;
}
.readback__kbd {
  padding: 4px 6px;
  border: 1px solid var(--tds-glass-edge);
  border-radius: 6px;
  background: var(--tds-glass-sunken);
  color: var(--tds-ink-2);
  font: 500 12px/1 var(--admin-font);
  white-space: nowrap;
}
</style>
