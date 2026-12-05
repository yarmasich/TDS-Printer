<script setup lang="ts">
/**
 * The batch in one column: the same content as the batch pane in the one
 * sheet of the operator pages (OpSheet, from the bottom). The pane passes the
 * blocks and groups as the default slot and the pickers with Print as the
 * footer, which stays in view while the rows scroll. Clear sits beside the
 * title, never beside Print. Focus goes back to the search field on close
 * (the pane does that in `hide`).
 */
import OpSheet from "@/components/operator/OpSheet.vue";

const visible = defineModel<boolean>("visible", { required: true });

defineProps<{
  /** "5 labels · 1 to check" */
  count: string;
  canClear?: boolean;
  locked?: boolean;
  /** A step is running (badge): no closing by Escape or a tap outside. */
  busy?: boolean;
}>();

const emit = defineEmits<{ clear: []; show: []; hide: [] }>();

defineSlots<{ default?(): unknown; footer?(): unknown }>();
</script>

<template>
  <OpSheet
    v-model:visible="visible"
    title="This batch"
    :description="count"
    placement="bottom"
    :dismissable="!busy"
    :return-focus="false"
    @show="emit('show')"
    @hide="emit('hide')"
  >
    <template #actions>
      <button v-if="canClear" type="button" class="bsh__clear" :disabled="locked" @click="emit('clear')">Clear</button>
    </template>
    <div class="bsh" data-batch-sheet>
      <slot />
    </div>
    <template v-if="$slots.footer" #footer>
      <div class="bsh__foot" data-batch-sheet>
        <slot name="footer" />
      </div>
    </template>
  </OpSheet>
</template>

<style scoped>
.bsh {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.bsh__foot {
  display: flex;
  flex: 1 1 100%;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
}
.bsh__clear {
  align-self: center;
  min-height: 44px;
  padding: 0 12px;
  border: 0;
  border-radius: 9px;
  background: none;
  color: var(--tds-accent-ink);
  font: inherit;
  font-weight: 600;
  cursor: pointer;
  touch-action: manipulation;
}
.bsh__clear:hover:not(:disabled) {
  background: var(--admin-hover);
}
.bsh__clear:focus-visible {
  outline: 2px solid var(--tds-accent);
  outline-offset: -2px;
}
.bsh__clear:disabled {
  cursor: default;
  opacity: 0.5;
}
</style>
