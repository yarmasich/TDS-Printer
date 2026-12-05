<script setup lang="ts">
/**
 * What is set per project: whether an RFID badge is required before
 * printing. Beside it, read only, the stations limited to the project (they
 * are what stops it from being deleted) and the way to its print history.
 * The page owns the request; a failed save is reported here, as an alert.
 */
import Button from "primevue/button";
import Checkbox from "primevue/checkbox";
import Dialog from "primevue/dialog";
import EntityLink from "@/components/admin/ui/EntityLink.vue";
import type { StationProjects } from "@/data/projectTree";

const visible = defineModel<boolean>("visible", { required: true });
const requireRfid = defineModel<boolean>("requireRfid", { required: true });

defineProps<{
  projectId: number;
  name: string;
  /** The project requires RFID now and the lookup service is not configured. */
  unconfigured: boolean;
  /** Stations limited to this project; `null` when the stations could not be read. */
  stations: StationProjects[] | null;
  /** The choice differs from what is saved. */
  dirty: boolean;
  saving: boolean;
  /** Why the last save failed. */
  error?: string;
  locked: boolean;
}>();

const emit = defineEmits<{ save: [] }>();
</script>

<template>
  <Dialog
    v-model:visible="visible"
    modal
    :header="`Settings for ${name}`"
    class="admin-dialog admin-touch"
    style="--admin-dialog-width: 32rem"
    :closable="!locked"
    :close-on-escape="!locked"
  >
    <div class="settings">
      <h3 class="settings__h">Before printing</h3>
      <label class="settings__check">
        <Checkbox
          v-model="requireRfid"
          binary
          input-id="projectstree-rfid"
          :disabled="saving"
          :pt="{ input: { autofocus: true } }"
        />
        <span>
          <span class="settings__title">Require an RFID badge</span>
          <span class="admin-hint">
            Operators scan their badge before each job of this project. It needs the RFID lookup service to be
            configured on the server; without it nothing of this project prints. Off by default.
          </span>
        </span>
      </label>
      <p v-if="unconfigured" class="settings__note" role="note">
        The RFID lookup service is not configured, so labels of this project cannot be printed while this is on.
      </p>
      <p v-if="saving" role="status" class="admin-hint">Saving…</p>
      <p v-if="error" role="alert" class="admin-error">Could not save: {{ error }}</p>

      <h3 class="settings__h">Stations limited to this project</h3>
      <p v-if="stations === null" class="admin-hint">The stations could not be read.</p>
      <p v-else-if="!stations.length" class="admin-hint">
        None. A station with no project list of its own can print every project, this one included.
      </p>
      <template v-else>
        <ul class="settings__links">
          <li v-for="station in stations" :key="station.id">
            <EntityLink section="stations" :id="station.id">{{ station.display_name }}</EntityLink>
          </li>
        </ul>
        <p class="admin-hint">The project cannot be deleted while a station is limited to it.</p>
      </template>

      <h3 class="settings__h">Activity</h3>
      <p>
        <EntityLink section="history" :params="{ project: projectId }">Print history of {{ name }}</EntityLink>
      </p>
    </div>
    <template #footer>
      <Button :disabled="saving" label="Close" severity="secondary" @click="visible = false" />
      <Button :disabled="locked || !dirty" :loading="saving" label="Save changes" @click="emit('save')" />
    </template>
  </Dialog>
</template>

<style scoped>
.settings {
  display: grid;
  gap: 14px;
  min-width: 0;
}
.settings p {
  margin: 0;
}
.settings__h {
  margin: 6px 0 -4px;
  font: 600 15px/1.3 var(--admin-font);
}
.settings__h:first-child {
  margin-top: 0;
}
.settings__check {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  min-height: 48px;
  cursor: pointer;
}
.settings__check > :first-child {
  flex: none;
  margin-top: 2px;
}
.settings__title {
  display: block;
  font-weight: 600;
}
.settings__check .admin-hint {
  display: block;
  margin-top: 2px;
}
.settings__note {
  padding: 8px 12px;
  border: 1px solid var(--tds-warn-edge);
  border-radius: 12px;
  background: var(--tds-warn-soft);
  color: var(--tds-warn);
  font-size: 14px;
}
.settings__links {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 18px;
  margin: 0;
  padding: 0;
  list-style: none;
}
</style>
