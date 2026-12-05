<script setup lang="ts">
/**
 * Which printers an integration can be given, and for what. The list is the
 * same for every integration (the server derives it from each printer's
 * protocol), so it stands beside the integrations rather than inside one.
 */
import { computed } from "vue";
import AdminPanel from "@/components/admin/ui/AdminPanel.vue";
import EmptyState from "@/components/admin/ui/EmptyState.vue";
import EntityLink from "@/components/admin/ui/EntityLink.vue";
import { printersByPurpose, type IntegrationPrinter } from "@/data/integrationView";

const props = defineProps<{ printers: IntegrationPrinter[] }>();

const groups = computed(() => printersByPurpose(props.printers));
</script>

<template>
  <AdminPanel title="Assignable printers" description="the same for every integration">
    <EmptyState
      v-if="!printers.length"
      icon="pi pi-print"
      title="No printers yet"
      text="An integration can only be given printers that exist here."
    >
      <template #actions>
        <EntityLink section="printers" action="create">Add a printer</EntityLink>
      </template>
    </EmptyState>

    <div v-else class="assignable">
      <section v-for="group in groups" :key="group.purpose" class="assignable__group" :data-purpose="group.purpose">
        <h3 class="assignable__title">
          <i v-if="group.purpose === 'none'" class="pi pi-exclamation-triangle" aria-hidden="true" />
          {{ group.label }}
          <span class="assignable__count">{{ group.printers.length }}</span>
        </h3>
        <p v-if="group.purpose === 'none'" class="assignable__note">
          These use a protocol integrations can’t print with, so they can’t be assigned.
        </p>
        <ul class="assignable__list" role="list">
          <li v-for="printer in group.printers" :key="printer.id">
            <EntityLink section="printers" :id="printer.id">{{ printer.name }}</EntityLink>
          </li>
        </ul>
      </section>
    </div>
  </AdminPanel>
</template>

<style scoped>
/* Side by side while there is room, one under the other in the narrow column. */
.assignable {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(200px, 100%), 1fr));
  gap: 16px 24px;
}
.assignable__group {
  min-width: 0;
}

.assignable__title {
  display: flex;
  align-items: center;
  gap: 7px;
  margin: 0 0 4px;
  font-size: 13.5px;
  font-weight: 500;
  color: var(--tds-ink-3);
}
.assignable__title i {
  font-size: 12px;
}
.assignable__group[data-purpose="none"] .assignable__title {
  color: var(--tds-warn);
}
.assignable__count {
  font-variant-numeric: tabular-nums;
  color: var(--tds-ink-3);
}
.assignable__note {
  margin: 0 0 4px;
  font-size: 13.5px;
  color: var(--tds-ink-3);
}

.assignable__list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.assignable__list li {
  min-width: 0;
}

/* One link per line: on a touch screen each gets a 44px line of its own, so
   the tap areas EntityLink centres on the names never overlap. */
@media (pointer: coarse) {
  .assignable__list {
    gap: 0;
  }
  .assignable__list li {
    display: flex;
    align-items: center;
    min-height: 44px;
  }
}
</style>
