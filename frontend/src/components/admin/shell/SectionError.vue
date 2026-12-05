<script setup lang="ts">
/**
 * What the content area shows when a section cannot be shown: its code did
 * not load (a dropped connection, or the app was updated under an open tab),
 * or it threw while starting or drawing. The rest of the shell keeps working,
 * so the admin can go elsewhere or try again.
 */
import { computed } from "vue";
import Button from "primevue/button";
import AdminPage from "@/components/admin/ui/AdminPage.vue";
import LoadError from "@/components/admin/ui/LoadError.vue";

const props = defineProps<{
  /** The section's name, e.g. "Printers". */
  label: string;
  /** `load`: its code did not arrive. `crash`: it threw. */
  kind: "load" | "crash";
  /** The technical reason, shown small for whoever has to look into it. */
  detail?: string;
}>();

const emit = defineEmits<{ retry: [] }>();

const message = computed(() =>
  props.kind === "load"
    ? `${props.label} could not be loaded. Check the connection to the server and try again.`
    : `${props.label} ran into a problem and stopped. Try again; your other pages are not affected.`,
);

function reloadApp() {
  window.location.reload();
}
</script>

<template>
  <AdminPage :title="label">
    <LoadError :message="message" @retry="emit('retry')" />
    <p class="section-error__more">
      If trying again does not help, the app may have been updated while this tab was open.
      <Button label="Reload the app" icon="pi pi-replay" severity="secondary" text size="small" @click="reloadApp" />
    </p>
    <p v-if="detail" class="section-error__detail">{{ detail }}</p>
  </AdminPage>
</template>

<style scoped>
.section-error__more {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
  margin: 0 4px;
  color: var(--tds-ink-2);
}
.section-error__detail {
  margin: 0 4px;
  font-size: 12.5px;
  color: var(--admin-page-muted);
  overflow-wrap: anywhere;
}
</style>
