<script setup lang="ts">
/**
 * What the Find pane shows before a search: how to type a cable, as a plain
 * hint (four examples with what each means; the owner asked for a hint, not
 * buttons, 2026-12-05). On touch the cable keypad takes the left column:
 * the page passes it in the `keypad` slot.
 *
 * What this station sent before, with "Print again", is under Recent in the
 * bar (RecentDrawer); the owner removed the copy of that list from this
 * screen (2026-12-05).
 */
import { computed } from "vue";
import { grammar } from "@/data/findPane";

const props = defineProps<{
  kiosk?: boolean;
  /** The site's discipline links trunks: "one leg", "whole trunk". */
  trunked?: boolean;
  /** The print shortcut as this platform writes it: "Ctrl+Enter" or "⌘ Enter". */
  printKey?: string;
  /** Touch: no keyboard hints. */
  touch?: boolean;
}>();

// Kept declared while PrintPanel still listens for it; the hint no longer emits it.

defineSlots<{ keypad?(): unknown }>();

const examples = computed(() => grammar(!!props.trunked));
</script>

<template>
  <section class="start" :class="{ 'start--keypad': !!$slots.keypad }" aria-label="Start">
    <div class="start__type">
      <slot name="keypad" />
      <h3 class="start__h">How to type</h3>
      <dl class="start__grammar">
        <div v-for="g in examples" :key="g.text" class="start__ex">
          <dt>{{ g.text }}</dt>
          <dd>{{ g.note }}</dd>
        </div>
      </dl>
      <p v-if="!touch" class="start__keys">
        <kbd>Enter</kbd> finds. <kbd>Enter</kbd> again adds what was found. <kbd>{{ printKey || "Ctrl+Enter" }}</kbd> prints the batch.
      </p>
    </div>
  </section>
</template>

<style scoped>
.start {
  display: grid;
  flex: 1 1 auto;
  grid-template-columns: minmax(0, 1fr);
  align-content: start;
  gap: 20px 24px;
  min-height: 0;
  padding: 6px 2px 0;
  overflow-y: auto;
  overscroll-behavior: contain;
}
.start--keypad {
  grid-template-columns: max-content;
}
.start__type {
  min-width: 0;
}
.start__h {
  margin: 6px 0 8px;
  color: var(--tds-ink-2);
  font: 600 1em/1.2 var(--admin-font);
}
.start--keypad .start__type .start__h {
  margin-top: 18px;
}
.start__grammar {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, max-content));
  gap: 4px 22px;
  margin: 0;
}
.start--keypad .start__grammar {
  width: calc(4 * var(--op-key-w, 84px) + 24px);
  max-width: 100%;
}
.start__ex {
  min-width: 0;
}
.start__ex dt {
  color: var(--tds-ink);
  font: 600 17px/1.2 var(--admin-font-display);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.start__ex dd {
  margin: 1px 0 0;
  color: var(--tds-ink-2);
  font-size: 13.5px;
  white-space: nowrap;
}
.start__keys {
  margin: 14px 2px 0;
  color: var(--tds-ink-2);
  font-size: 0.94em;
  line-height: 1.7;
}
.start__keys kbd {
  padding: 3px 6px;
  border: 1px solid var(--tds-glass-edge);
  border-radius: 6px;
  background: var(--tds-glass-sunken);
  color: var(--tds-ink-2);
  font: 500 12px/1 var(--admin-font);
}
@media (max-width: 899.98px) {
  .start--keypad {
    grid-template-columns: minmax(0, 1fr);
  }
  .start--keypad .start__grammar {
    width: auto;
  }
}
@media (max-width: 599.98px) {
  .start {
    gap: 14px;
    padding-top: 2px;
  }
  .start__grammar {
    grid-template-columns: repeat(2, minmax(0, max-content));
  }
}
</style>
