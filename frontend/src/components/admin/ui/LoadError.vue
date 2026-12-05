<script setup lang="ts">
/**
 * A failed load, with the way out. It is a banner, not a page: put it above
 * the last good data rather than instead of it, so a dropped connection does
 * not blank a list the admin was reading.
 */
import Button from "primevue/button";

defineProps<{
  /** What failed and, if known, why: "Printers could not be loaded. The server did not answer." */
  message: string;
}>();

const emit = defineEmits<{ retry: [] }>();
</script>

<template>
  <div class="load-error" role="alert">
    <i class="pi pi-exclamation-triangle load-error__icon" aria-hidden="true" />
    <p class="load-error__message">{{ message }}</p>
    <Button
      class="load-error__retry"
      label="Try again"
      icon="pi pi-refresh"
      severity="secondary"
      @click="emit('retry')"
    />
  </div>
</template>

<style scoped>
.load-error {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px 12px;
  /* In a flush panel: in from the edges like the table's cells, with room
     above and below (the panel has no padding of its own to give). */
  margin-block: var(--admin-panel-gap, 0px);
  margin-inline: var(--admin-panel-inset, 0px);
  padding: 10px 10px 10px 14px;
  border: 1px solid var(--tds-danger-edge);
  border-radius: 14px;
  /* Opaque, like the status chips: an error must read the same wherever the
     banner lands. */
  background: var(--tds-danger-soft);
  color: var(--tds-danger);
}
.load-error__icon {
  flex: none;
  font-size: 16px;
}
.load-error__message {
  flex: 1 1 14rem;
  min-width: 0;
  margin: 0;
  font-weight: 500;
  overflow-wrap: anywhere;
}
.load-error__retry {
  flex: none;
  margin-left: auto;
}
</style>
