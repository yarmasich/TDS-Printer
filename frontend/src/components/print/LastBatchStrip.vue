<script setup lang="ts">
/**
 * One line under the results once this station has printed: the LED of how
 * the last batch went, "Last batch 10:42 · 6.1 to 6.12 · Sent 12 to Printer
 * Test 150" (and what needs a look: "1 unconfirmed", "2 not sent"),
 * "Print again" and "Details". It replaces the old 3 s success toast.
 *
 * "Print again" re-adds the labels that were sent, by label id, through the
 * print session. It never sends: printing stays the batch's Print button.
 * "Details" opens Recent.
 */
import { computed, ref, watch } from "vue";
import StatusLed from "@/components/admin/ui/StatusLed.vue";
import { usePrintSessionContext } from "@/composables/usePrintSession";
import { batchLine } from "@/data/findPane";
import type { RecentBatch } from "@/data/recentBatches";

const props = defineProps<{ batch: RecentBatch }>();
const emit = defineEmits<{ details: [] }>();

const session = usePrintSessionContext();
const line = computed(() => batchLine(props.batch));
const working = ref(false);
const said = ref<{ tone: "info" | "danger"; text: string } | null>(null);
const LED = { ok: "ok", warn: "warn", bad: "bad" } as const;

watch(() => props.batch.id, () => (said.value = null));

async function again() {
  if (working.value) return;
  working.value = true;
  said.value = null;
  try {
    const result = await session.printAgain(props.batch);
    if (!result.ok) {
      said.value = { tone: "danger", text: "message" in result && result.message ? `Not added: ${result.message}` : result.note || "Nothing was added." };
    } else {
      const added = result.added === 1 ? "Added 1 label to the batch." : `Added ${result.added} labels to the batch.`;
      said.value = { tone: "info", text: [added, result.note].filter(Boolean).join(" ") };
    }
  } finally {
    working.value = false;
  }
}
</script>

<template>
  <section class="strip admin-glass" aria-label="Last batch">
    <StatusLed :tone="LED[line.tone]" :label="line.detail" />
    <p class="strip__text">
      <b>{{ line.title }}</b><span class="strip__sep" aria-hidden="true"> · </span><span>{{ line.detail }}</span>
    </p>
    <p v-if="said" class="strip__said" :class="`strip__said--${said.tone}`" :role="said.tone === 'danger' ? 'alert' : 'status'">{{ said.text }}</p>
    <div class="strip__acts">
      <button
        v-if="line.canPrintAgain"
        type="button"
        class="strip__btn"
        :disabled="working || session.print.locked.value"
        aria-label="Print the last batch again: adds its labels to the batch"
        @click="again"
      >
        <i class="pi" :class="working ? 'pi-spin pi-spinner' : 'pi-replay'" aria-hidden="true" />Print again
      </button>
      <button type="button" class="strip__btn" @click="emit('details')">Details</button>
    </div>
  </section>
</template>

<style scoped>
.strip {
  display: flex;
  flex: none;
  align-items: center;
  gap: 10px;
  min-width: 0;
  min-height: 44px;
  padding: 0 8px 0 16px;
  border-radius: 14px;
  color: var(--tds-ink-2);
  font-size: 0.94em;
}
.strip__text {
  min-width: 0;
  margin: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.strip__text b {
  color: var(--tds-ink);
  font-weight: 600;
}
.strip__said {
  flex: none;
  max-width: 40%;
  margin: 0;
  padding: 3px 9px;
  overflow: hidden;
  border-radius: 999px;
  font-size: 13px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.strip__said--info {
  background: var(--tds-glass-sunken);
  color: var(--tds-ink-2);
}
.strip__said--danger {
  background: var(--tds-danger-soft);
  color: var(--tds-danger);
  font-weight: 600;
}
.strip__acts {
  display: flex;
  flex: none;
  gap: 2px;
  margin-left: auto;
}
.strip__btn {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: 40px;
  padding: 0 11px;
  border-radius: 10px;
  color: var(--tds-accent-ink);
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
  touch-action: manipulation;
}
.strip__btn:hover:not(:disabled) {
  background: var(--admin-accent-tint);
}
.strip__btn:disabled {
  opacity: 0.55;
  cursor: default;
}
.strip__btn:focus-visible {
  outline: 2px solid var(--tds-accent);
  outline-offset: 2px;
}
@media (pointer: coarse), (max-width: 1099.98px) {
  .strip {
    min-height: 52px;
  }
  .strip__btn {
    height: 48px;
  }
}
</style>
