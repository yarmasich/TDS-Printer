<script setup lang="ts">
/**
 * The one "nothing matches" state of every admin list: a list that has
 * loaded and holds things, but none that the search or filter on screen
 * lets through. Title, icon and button are the same on every page; the
 * sentence names only what was applied (src/data/adminNoMatches.ts).
 * The button is "Show all <things>" and clears both the search and the
 * filter (`clear`). Further buttons go in the `actions` slot, after it.
 */
import { computed } from "vue";
import Button from "primevue/button";
import EmptyState from "./EmptyState.vue";
import { noMatches } from "@/data/adminNoMatches";

const props = defineProps<{
  /** What the list holds: `{ one: 'printer', many: 'printers' }`. */
  things: { one: string; many: string };
  /** The search as typed. */
  query: string;
  /** The applied filter's label as the page shows it; omit for "All". */
  filter?: string;
  /** Said instead when only a "needs attention" filter is applied and it is empty. */
  filterOnly?: { title: string; text: string };
  /** A sentence added after the text. */
  note?: string;
}>();

const emit = defineEmits<{ clear: [] }>();

defineSlots<{
  /** More ways out, after "Show all …". */
  actions?(): unknown;
}>();

const view = computed(() => noMatches(props));
</script>

<template>
  <EmptyState :icon="view.icon" :title="view.title" :text="view.text">
    <template #actions>
      <Button :label="view.action" severity="secondary" @click="emit('clear')" />
      <slot name="actions" />
    </template>
  </EmptyState>
</template>
