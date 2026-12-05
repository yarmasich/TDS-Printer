<script setup lang="ts">
/**
 * The Refresh action of a page header: the same label, icon and weight on
 * every page, so it is found in the same place and never mistaken for the
 * page's primary action. A `click` listener, `title` and `class` pass through
 * to the button.
 */
import Button from "primevue/button";

defineProps<{
  /** A refresh the admin asked for is on its way. */
  loading?: boolean;
  disabled?: boolean;
}>();
</script>

<template>
  <Button label="Refresh" icon="pi pi-refresh" severity="secondary" :loading="loading" :disabled="disabled" />
</template>
