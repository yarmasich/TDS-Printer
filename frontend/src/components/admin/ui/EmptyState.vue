<script setup lang="ts">
/**
 * What a list shows after it has loaded and there is nothing in it. Not for
 * loading (SkeletonRows) and not for a failed load (LoadError): an empty
 * state claims the list really is empty, and offers the way to fill it.
 */
defineProps<{
  /** PrimeIcons classes, e.g. `pi pi-print`. */
  icon?: string;
  /** What is missing, plainly: "No printers yet". */
  title: string;
  /** One sentence on what to do about it. */
  text?: string;
}>();

defineSlots<{
  /** The call to action, usually the page's create button. */
  actions?(): unknown;
}>();
</script>

<template>
  <div class="empty-state">
    <span v-if="icon" class="empty-state__icon" aria-hidden="true"><i :class="icon" /></span>
    <p class="empty-state__title">{{ title }}</p>
    <p v-if="text" class="empty-state__text">{{ text }}</p>
    <div v-if="$slots.actions" class="empty-state__actions">
      <slot name="actions" />
    </div>
  </div>
</template>

<style scoped>
.empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  padding: 36px max(20px, var(--admin-panel-inset, 0px));
  text-align: center;
}
.empty-state__icon {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  margin-bottom: 8px;
  border: 1px solid var(--tds-glass-edge);
  border-radius: 14px;
  background: var(--tds-glass-sunken);
  color: var(--tds-ink-3);
  font-size: 18px;
}
.empty-state__title {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
  color: var(--tds-ink);
  overflow-wrap: anywhere;
}
.empty-state__text {
  max-width: 46ch;
  margin: 0;
  color: var(--tds-ink-3);
  text-wrap: balance;
}
.empty-state__actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
  margin-top: 12px;
}
</style>
