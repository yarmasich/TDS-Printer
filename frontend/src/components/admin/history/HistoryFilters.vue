<script setup lang="ts">
/**
 * What the page is counting: the period, then project, station and operator.
 * A preset or a select applies at once. Custom dates apply with their own
 * button, because a date is typed a part at a time and half a date is not a
 * filter; a period that cannot be applied leaves the results as they were
 * and says why here, next to the dates.
 */
import { computed } from "vue";
import Button from "primevue/button";
import InputText from "primevue/inputtext";
import Select from "primevue/select";
import SegmentedControl from "@/components/admin/ui/SegmentedControl.vue";
import { HISTORY_PERIODS, filterOptions, operatorOptions, type HistoryEntry, type HistoryPeriod, type OperatorSummary } from "@/data/history";
import type { NamedId } from "./lookups";

const props = defineProps<{
  period: HistoryPeriod;
  /** `null` while the list has not loaded (or could not be). */
  projects: readonly NamedId[] | null;
  stations: readonly NamedId[] | null;
  /** The loaded entries: they name projects and stations that no longer exist. */
  entries: readonly HistoryEntry[];
  /** The operators of the period, from the summary. */
  operators: readonly OperatorSummary[];
  /** Why the custom dates were not applied; empty when they were. */
  rangeError: string;
  /** Why the project and station lists are missing; empty when they are not. */
  optionsError: string;
  busy: boolean;
  /** A project, station, operator or result filter is on. */
  clearable: boolean;
}>();

const since = defineModel<string>("since", { required: true });
const until = defineModel<string>("until", { required: true });
const projectId = defineModel<number | null>("projectId", { required: true });
const stationId = defineModel<number | null>("stationId", { required: true });
/** `null` is everyone; an empty string is "no operator recorded". */
const operator = defineModel<string | null>("operator", { required: true });

const emit = defineEmits<{
  "update:period": [period: HistoryPeriod];
  /** The custom dates were submitted. */
  apply: [];
  clear: [];
  "retry-options": [];
}>();

const projectOptions = computed(() =>
  filterOptions(props.projects, props.entries.map(e => ({ id: e.project_id, name: e.project_name })), projectId.value, "Project"),
);
const stationOptions = computed(() =>
  filterOptions(props.stations, props.entries.map(e => ({ id: e.station_id, name: e.station_name })), stationId.value, "Station"),
);

/**
 * "No operator recorded" is the empty string to the API, and an empty value
 * is "nothing chosen" to the select; inside the control it gets a value of
 * its own that no name can be.
 */
const NOT_RECORDED = "\u0000";
const operatorChoices = computed(() =>
  operatorOptions(props.operators, operator.value).map(option => ({
    value: option.value === "" ? NOT_RECORDED : option.value,
    label: option.label,
  })),
);
const operatorChoice = computed<string | null>({
  get: () => (operator.value === "" ? NOT_RECORDED : operator.value),
  set: value => {
    operator.value = value === NOT_RECORDED ? "" : value ?? null;
  },
});
</script>

<template>
  <SegmentedControl
    :model-value="period"
    :options="HISTORY_PERIODS"
    label="Period"
    @update:model-value="emit('update:period', $event)"
  />

  <div class="filters__selects">
    <Select
      v-model="projectId"
      class="filters__select"
      :options="projectOptions"
      option-label="label"
      option-value="value"
      placeholder="All projects"
      aria-label="Project"
      show-clear
    />
    <Select
      v-model="stationId"
      class="filters__select"
      :options="stationOptions"
      option-label="label"
      option-value="value"
      placeholder="All stations"
      aria-label="Station"
      show-clear
    />
    <Select
      v-model="operatorChoice"
      class="filters__select"
      :options="operatorChoices"
      option-label="label"
      option-value="value"
      placeholder="All operators"
      aria-label="Operator"
      empty-message="No operators in this period"
      :filter="operatorChoices.length > 8"
      filter-placeholder="Find an operator"
      show-clear
    />
    <Button
      v-if="clearable"
      label="Clear filters"
      icon="pi pi-filter-slash"
      severity="secondary"
      text
      @click="emit('clear')"
    />
  </div>

  <form v-if="period === 'custom'" class="filters__range admin-glass" @submit.prevent="emit('apply')">
    <label class="admin-field filters__date">
      <span class="admin-label">From</span>
      <InputText v-model="since" type="datetime-local" :invalid="!!rangeError" :aria-describedby="rangeError ? 'history-range-error' : undefined" />
    </label>
    <label class="admin-field filters__date">
      <span class="admin-label">Until <span class="filters__aside">(not included)</span></span>
      <InputText v-model="until" type="datetime-local" :invalid="!!rangeError" :aria-describedby="rangeError ? 'history-range-error' : undefined" />
    </label>
    <Button type="submit" label="Apply dates" :loading="busy" />
    <p class="admin-hint filters__zone">Your local time. Leave a field empty for no limit on that side.</p>
    <p v-if="rangeError" id="history-range-error" class="admin-error filters__error" role="alert">{{ rangeError }}</p>
  </form>

  <p v-if="optionsError" class="filters__warning admin-glass" role="status">
    <i class="pi pi-exclamation-triangle" aria-hidden="true" />
    <span>{{ optionsError }}</span>
    <button type="button" class="filters__retry" @click="emit('retry-options')">Try again</button>
  </p>
</template>

<style scoped>
.filters__selects {
  display: flex;
  flex: 1 1 28rem;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
/* Wide enough for "All operators" and a clear button; a long name is cut
   with an ellipsis by the control itself. */
.filters__select {
  flex: 1 1 9.5rem;
  min-width: min(9rem, 100%);
  max-width: 13.5rem;
}

/* The custom dates sit on a strip of their own, so their labels are on a
   surface and not on the backdrop. */
.filters__range {
  display: flex;
  flex: 1 1 100%;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 10px 12px;
  padding: 14px 18px;
  border-radius: var(--admin-radius-panel);
}
.filters__date {
  flex: 0 1 15rem;
  min-width: min(13rem, 100%);
}
.filters__aside {
  font-weight: 400;
  color: var(--tds-ink-3);
}
.filters__zone,
.filters__error {
  flex: 1 1 100%;
  margin: 0;
}
.filters__error {
  font-weight: 500;
}

.filters__warning {
  display: flex;
  flex: 1 1 100%;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 10px;
  margin: 0;
  padding: 8px 14px;
  border-radius: 14px;
  font-size: 13.5px;
  color: var(--tds-ink-2);
}
.filters__warning i {
  color: var(--tds-warn);
}
.filters__retry {
  border-radius: 4px;
  color: var(--tds-accent-ink);
  font-weight: 500;
  cursor: pointer;
}
.filters__retry:hover {
  text-decoration: underline;
  text-underline-offset: 3px;
}

@media (max-width: 640px) {
  /* Two to a line, the third across. */
  .filters__select {
    max-width: 100%;
  }
  .filters__date {
    flex: 1 1 100%;
  }
}
@media (pointer: coarse) {
  .filters__retry {
    min-height: 44px;
    padding: 0 8px;
  }
}
</style>
