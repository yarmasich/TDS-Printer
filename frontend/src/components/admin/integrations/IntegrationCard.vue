<script setup lang="ts">
/**
 * One integration at a glance: can it connect, when was it last heard from,
 * how much hangs on it. With several integrations the cards are the selector
 * for the panels beside them (toggle buttons, exactly one pressed); a single
 * integration is shown as a plain summary, since there is nothing to choose.
 */
import { computed } from "vue";
import StatusChip from "@/components/admin/ui/StatusChip.vue";
import { formatExact } from "@/data/adminTime";
import { integrationFacts, integrationHealth, integrationLastUsed, unlinkedNote, type Integration } from "@/data/integrationView";

const props = defineProps<{
  integration: Integration;
  selected: boolean;
  /** False when it is the only integration. */
  selectable: boolean;
}>();

const emit = defineEmits<{ select: [] }>();

const health = computed(() => integrationHealth(props.integration));
const facts = computed(() => integrationFacts(props.integration));
const unlinked = computed(() => unlinkedNote(props.integration));
/** The exact time behind "Last used 2 weeks ago", for a hover. */
const lastUsedExact = computed(() => {
  const at = integrationLastUsed(props.integration);
  return at ? formatExact(at) : undefined;
});
</script>

<template>
  <component
    :is="selectable ? 'button' : 'div'"
    class="integration-card"
    :class="{ 'integration-card--button': selectable }"
    :type="selectable ? 'button' : undefined"
    :aria-pressed="selectable ? selected : undefined"
    :data-integration="integration.id"
    @click="selectable && emit('select')"
  >
    <span class="integration-card__body">
      <span class="integration-card__head">
        <span class="integration-card__name">{{ integration.name }}</span>
        <StatusChip class="integration-card__chip" :tone="health.tone">{{ health.label }}</StatusChip>
      </span>
      <span class="integration-card__detail" :title="lastUsedExact">{{ health.detail }}</span>
      <span class="integration-card__facts">{{ facts }}</span>
      <span v-if="unlinked" class="integration-card__warn">
        <i class="pi pi-exclamation-triangle" aria-hidden="true" />{{ unlinked }}
      </span>
    </span>
  </component>
</template>

<style scoped>
/* A size container: alone on a wide page the card is a strip, and its lines
   run side by side instead of leaving most of it empty. */
.integration-card {
  --card-ring: transparent;
  container-type: inline-size;
  /* A flex column, so a card stretched to its neighbour's height keeps its
     text at the top (a button centres its content otherwise). */
  display: flex;
  flex-direction: column;
  justify-content: flex-start;
  width: 100%;
  min-width: 0;
  padding: 14px 16px 13px;
  border: 1px solid var(--tds-glass-edge);
  border-radius: var(--admin-radius-panel);
  background: var(--tds-glass);
  box-shadow:
    inset 0 1px 0 var(--tds-glass-shine),
    inset 0 0 0 1px var(--card-ring),
    var(--tds-glass-shadow);
  color: var(--tds-ink);
  font: inherit;
  text-align: left;
}
.integration-card__body {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.integration-card__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 10px;
  margin-bottom: 4px;
}
.integration-card__name {
  flex: 1 1 8rem;
  min-width: 0;
  font-size: 16px;
  font-weight: 600;
  line-height: 1.25;
  overflow-wrap: anywhere;
}
.integration-card__chip {
  flex: none;
}

.integration-card__detail,
.integration-card__facts {
  font-size: 13.5px;
  color: var(--tds-ink-3);
  overflow-wrap: anywhere;
}
.integration-card__detail {
  color: var(--tds-ink-2);
}
.integration-card__facts {
  font-variant-numeric: tabular-nums;
}

.integration-card__warn {
  display: flex;
  align-items: center;
  gap: 7px;
  margin-top: 6px;
  font-size: 13.5px;
  font-weight: 500;
  color: var(--tds-warn);
}
.integration-card__warn i {
  flex: none;
  font-size: 12px;
}

@container (min-width: 560px) {
  .integration-card__body {
    flex-flow: row wrap;
    align-items: center;
    gap: 4px 28px;
  }
  .integration-card__head {
    margin-bottom: 0;
  }
  .integration-card__name {
    flex: 0 1 auto;
  }
  .integration-card__warn {
    margin-top: 0;
    margin-left: auto;
  }
}

.integration-card--button {
  cursor: pointer;
  transition: border-color 0.15s, box-shadow 0.15s;
}
/* The tint is an image over the glass, so the fill keeps its own alpha. */
.integration-card--button:hover {
  background-image: linear-gradient(var(--admin-hover) 0 0);
}
.integration-card--button:active {
  background-image: linear-gradient(var(--admin-press) 0 0);
}
.integration-card--button:focus-visible {
  outline: 2px solid var(--tds-accent);
  outline-offset: 2px;
}
.integration-card[aria-pressed="true"] {
  --card-ring: var(--tds-accent);
  border-color: var(--tds-accent);
  background-color: var(--tds-glass-strong);
}

@media (prefers-reduced-motion: reduce) {
  .integration-card--button {
    transition: none;
  }
}
</style>
