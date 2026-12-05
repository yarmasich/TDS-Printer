<script setup lang="ts">
/**
 * A printer's state, spelled out: the LED and the state in words, why or
 * what to do, what the printer itself reported, and a button to ask again.
 *
 * The same block sits in a printer's details in the list and in the settings
 * dialog, and both read the printers store, so the two cannot disagree.
 */
import { computed } from "vue";
import Button from "primevue/button";
import type { PingResult } from "@/api/types";
import StatusLed from "@/components/admin/ui/StatusLed.vue";
import { formatExact, formatWhen, serverTimeIso } from "@/data/adminTime";
import { deviceFacts, printerState } from "@/data/printerStatus";

const props = withDefaults(
  defineProps<{
    /** The printer's status as the store holds it: `null` being checked, `undefined` never checked. */
    ping: PingResult | null | undefined;
    /** A check this block asked for is running. */
    checking?: boolean;
    checkLabel?: string;
    /** Why the check cannot run right now; also disables the button. */
    blocked?: string;
    /** Set when the loaded roll is not the configured default (QR printers). */
    mismatch?: boolean;
    /** Announce state changes: for the one block in a dialog, not for a list of them. */
    live?: boolean;
  }>(),
  { checkLabel: "Check now" },
);

const emit = defineEmits<{ check: [] }>();

const state = computed(() => printerState(props.ping));
const facts = computed(() => deviceFacts(props.ping));
const checkedIso = computed(() => (facts.value.checkedAt ? serverTimeIso(facts.value.checkedAt) : undefined));
</script>

<template>
  <div class="status-block">
    <div class="status-block__head">
      <p class="status-block__state" :role="live ? 'status' : undefined">
        <!-- The state is written out beside it, so the LED itself is decoration here. -->
        <span class="status-block__led" aria-hidden="true">
          <StatusLed :tone="state.led" :label="state.label" :pulse="state.pulse" />
        </span>
        <strong>{{ state.label }}</strong>
      </p>
      <Button
        class="status-block__check"
        :label="checkLabel"
        icon="pi pi-bolt"
        severity="secondary"
        size="small"
        :loading="checking"
        :disabled="Boolean(blocked)"
        @click="emit('check')"
      />
    </div>
    <p v-if="blocked" class="status-block__note">{{ blocked }}</p>
    <template v-else>
      <p v-if="state.advice" class="status-block__advice">{{ state.advice }}</p>
      <p v-if="mismatch" class="status-block__warning" :role="live ? 'status' : undefined">
        Loaded media differs from the configured default.
      </p>
      <dl v-if="facts.latency || facts.media || facts.counter || checkedIso" class="status-block__facts">
        <div v-if="facts.latency"><dt>Answered in</dt><dd>{{ facts.latency }}</dd></div>
        <div v-if="facts.media"><dt>Detected</dt><dd>{{ facts.media }}</dd></div>
        <div
          v-if="facts.counter"
          title="Lifetime media length reported by the printer (DP4600H reports whole meters); informational only"
        >
          <dt>Printed so far</dt><dd>{{ facts.counter }}</dd>
        </div>
        <div v-if="checkedIso">
          <dt>Device read</dt>
          <dd><time :datetime="checkedIso" :title="formatExact(facts.checkedAt)">{{ formatWhen(facts.checkedAt) }}</time></dd>
        </div>
      </dl>
    </template>
  </div>
</template>

<style scoped>
.status-block {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}
.status-block__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
}
.status-block__state {
  display: flex;
  flex: 1 1 auto;
  align-items: center;
  gap: 10px;
  min-width: 0;
  margin: 0;
  font-size: 15px;
}
.status-block__led {
  display: grid;
  flex: none;
  place-items: center;
}
.status-block__state strong {
  font-weight: 600;
  overflow-wrap: anywhere;
}
.status-block__check {
  flex: none;
}
.status-block__advice,
.status-block__note {
  margin: 0;
  font-size: 13.5px;
  color: var(--tds-ink-2);
}
.status-block__note {
  color: var(--tds-ink-3);
}
.status-block__warning {
  margin: 0;
  font-size: 13.5px;
  font-weight: 500;
  color: var(--tds-warn);
}

.status-block__facts {
  display: flex;
  flex-wrap: wrap;
  gap: 2px 18px;
  margin: 2px 0 0;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}
.status-block__facts > div {
  display: flex;
  gap: 6px;
}
.status-block__facts dt {
  color: var(--tds-ink-3);
}
.status-block__facts dd {
  margin: 0;
  color: var(--tds-ink);
}
</style>
