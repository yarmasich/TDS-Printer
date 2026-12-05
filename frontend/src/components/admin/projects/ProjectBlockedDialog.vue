<script setup lang="ts">
/**
 * Shown instead of the delete question when a station is limited to the
 * project: the server would refuse the delete, so the page says why first
 * and links to the stations that have to change.
 */
import Button from "primevue/button";
import Dialog from "primevue/dialog";
import EntityLink from "@/components/admin/ui/EntityLink.vue";
import type { StationProjects } from "@/data/projectTree";

const visible = defineModel<boolean>("visible", { required: true });

defineProps<{
  /** The project's name. */
  name: string;
  /** The stations limited to it; at least one. */
  stations: StationProjects[];
}>();
</script>

<template>
  <Dialog
    v-model:visible="visible"
    modal
    header="This project cannot be deleted yet"
    class="admin-dialog admin-touch"
    style="--admin-dialog-width: 30rem"
  >
    <div class="blocked">
      <p>
        {{ stations.length === 1 ? "A station is" : `${stations.length} stations are` }} limited to “{{ name }}”.
        Deleting it would leave {{ stations.length === 1 ? "that station" : "them" }} with every project open, so the
        server refuses.
      </p>
      <ul class="blocked__links">
        <li v-for="station in stations" :key="station.id">
          <EntityLink section="stations" :id="station.id">{{ station.display_name }}</EntityLink>
        </li>
      </ul>
      <p class="admin-hint">
        Change the projects of {{ stations.length === 1 ? "that station" : "those stations" }} first, then delete the project.
      </p>
    </div>
    <template #footer>
      <Button label="Close" severity="secondary" autofocus @click="visible = false" />
    </template>
  </Dialog>
</template>

<style scoped>
.blocked {
  display: grid;
  gap: 14px;
  min-width: 0;
}
.blocked p {
  margin: 0;
}
.blocked__links {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 18px;
  margin: 0;
  padding: 0;
  list-style: none;
}
</style>
