<script setup lang="ts">
/**
 * The pinned blocks at the top of the batch, in the order data/batchPane.ts
 * gives them: labels that may have printed (warning, orange edge, the two
 * answers), the result of the last attempt (sent, not sent, lost contact, a
 * refusal), leftovers on the kiosk, a note after "Print again". Each says
 * what happened in plain words and offers one next step; the server's own
 * text sits under "Details".
 *
 * "It printed" and "It did not print" appear under a finger, so they ignore
 * input for CONFIRM_INERT_MS after the block appears.
 */
import { ref, watch } from "vue";
import type { AttentionBlock, BlockAction } from "@/data/batchPane";
import { CONFIRM_INERT_MS } from "@/data/printPlan";

const props = defineProps<{
  blocks: AttentionBlock[];
  /** The batch is being sent: the answers wait. */
  locked?: boolean;
  checking?: (printerId: number) => boolean;
}>();

const emit = defineEmits<{ action: [block: AttentionBlock, action: BlockAction] }>();

const ICONS: Record<AttentionBlock["kind"], string> = {
  unconfirmed: "pi-question-circle",
  sent: "pi-check-circle",
  notSent: "pi-times-circle",
  lost: "pi-exclamation-triangle",
  unreadable: "pi-exclamation-triangle",
  error: "pi-times-circle",
  leftover: "pi-history",
  note: "pi-info-circle",
};

/** When each block (or each label inside one) first appeared. */
const appeared = new Map<string, number>();
const busy = ref<string | null>(null);
watch(
  () => props.blocks.flatMap((b) => [b.key, ...b.items.map((i) => `${b.key}:${i.itemId}`)]),
  (keys) => {
    const now = Date.now();
    for (const key of keys) if (!appeared.has(key)) appeared.set(key, now);
    for (const key of [...appeared.keys()]) if (!keys.includes(key)) appeared.delete(key);
  },
  { immediate: true },
);

function run(block: AttentionBlock, action: BlockAction, itemKey?: string) {
  if (action.inert) {
    const since = appeared.get(itemKey ?? block.key) ?? 0;
    if (Date.now() - since < CONFIRM_INERT_MS) return;
  }
  emit("action", block, action);
}

/** The single label's cable leads the sentence, set large like the mockup. */
function leading(block: AttentionBlock): { id: string; rest: string } | null {
  const only = block.items.length === 1 ? block.items[0]! : null;
  if (!only?.cable || !block.body.startsWith(only.cable)) return null;
  return { id: only.cable, rest: block.body.slice(only.cable.length) };
}

const actionBusy = (action: BlockAction) => action.id === "checkAgain" && action.printerId != null && !!props.checking?.(action.printerId);
defineExpose({ busy });
</script>

<template>
  <div class="ba" aria-live="polite">
    <section
      v-for="block in blocks"
      :key="block.key"
      class="ba__block"
      :data-tone="block.tone"
      :data-edge="block.edge ? 'true' : undefined"
      :data-block-kind="block.kind"
      tabindex="-1"
    >
      <h3 class="ba__title"><i class="pi" :class="ICONS[block.kind]" aria-hidden="true" />{{ block.title }}</h3>
      <p v-if="leading(block)" class="ba__body"><b class="ba__id">{{ leading(block)!.id }}</b>{{ leading(block)!.rest }}</p>
      <p v-else-if="block.body" class="ba__body">{{ block.body }}</p>

      <template v-if="block.items.length === 1">
        <div class="ba__two">
          <button
            v-for="action in block.items[0]!.actions"
            :key="action.id"
            type="button"
            class="ba__btn"
            :class="{ 'ba__btn--inert': action.inert }"
            :disabled="locked"
            @click="run(block, action, `${block.key}:${block.items[0]!.itemId}`)"
          >
            {{ action.label }}
          </button>
        </div>
      </template>
      <ul v-else-if="block.items.length" class="ba__items">
        <li v-for="item in block.items" :key="item.itemId" class="ba__item">
          <div class="ba__label">
            <b v-if="item.cable" class="ba__id ba__id--small">{{ item.cable }}</b>
            <span class="ba__text">{{ item.text }}</span>
          </div>
          <div class="ba__two">
            <button
              v-for="action in item.actions"
              :key="action.id"
              type="button"
              class="ba__btn"
              :class="{ 'ba__btn--inert': action.inert }"
              :disabled="locked"
              :aria-label="`${action.label} (${item.cable || item.text})`"
              @click="run(block, action, `${block.key}:${item.itemId}`)"
            >
              {{ action.label }}
            </button>
          </div>
        </li>
      </ul>

      <div v-if="block.actions.length" class="ba__acts">
        <button
          v-for="action in block.actions"
          :key="action.id"
          type="button"
          class="ba__btn"
          :class="{ 'ba__btn--quiet': action.id === 'done' || action.id === 'dismiss' }"
          :disabled="actionBusy(action) || (locked && action.id !== 'done' && action.id !== 'dismiss')"
          @click="run(block, action)"
        >
          <i v-if="action.id === 'printAgain'" class="pi pi-refresh" aria-hidden="true" />
          {{ actionBusy(action) ? "Checking…" : action.label }}
        </button>
      </div>
      <details v-if="block.details.length" class="ba__details">
        <summary>Details</summary>
        <p v-for="detail in block.details" :key="detail">{{ detail }}</p>
      </details>
    </section>
  </div>
</template>

<style scoped>
.ba {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.ba__block {
  --ba-fill: var(--tds-glass-sunken);
  --ba-edge: var(--tds-glass-edge);
  --ba-ink: var(--tds-ink);
  padding: 12px 12px 12px 16px;
  border: 1px solid var(--ba-edge);
  border-radius: 14px;
  background: var(--ba-fill);
  outline: none;
}
.ba__block:focus-visible {
  box-shadow: var(--admin-focus-halo);
}
/* State colour never sits on the bare backdrop: each block is an opaque mix
   of its soft tint and the card colour. */
.ba__block[data-tone="ok"] {
  --ba-fill: color-mix(in srgb, var(--tds-ok-soft) 60%, var(--tds-surface));
  --ba-edge: color-mix(in srgb, var(--tds-ok) 35%, transparent);
  --ba-ink: var(--tds-ok);
}
.ba__block[data-tone="warn"] {
  --ba-fill: color-mix(in srgb, var(--tds-warn-soft) 72%, var(--tds-surface));
  --ba-edge: var(--tds-warn-edge);
  --ba-ink: var(--tds-warn);
}
.ba__block[data-tone="danger"] {
  --ba-fill: color-mix(in srgb, var(--tds-danger-soft) 62%, var(--tds-surface));
  --ba-edge: var(--tds-danger-edge);
  --ba-ink: var(--tds-danger);
}
.ba__block[data-tone="info"] {
  --ba-fill: color-mix(in srgb, var(--tds-accent-soft) 70%, var(--tds-surface));
  --ba-edge: var(--tds-accent-edge);
  --ba-ink: var(--tds-accent-ink);
}
/* The orange attention edge: a label that may have printed. */
.ba__block[data-edge="true"] {
  box-shadow: inset 4px 0 0 var(--tds-selected);
}
.ba__title {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  color: var(--ba-ink);
  font: 600 1.06em/1.25 var(--admin-font);
}
.ba__title .pi {
  font-size: 0.95em;
}
.ba__body {
  margin: 6px 0 0;
  color: var(--tds-ink);
  font-size: 0.94em;
  line-height: 1.4;
}
.ba__id {
  margin-right: 4px;
  font: 600 1.3em/1 var(--admin-font-display);
  font-variant-numeric: tabular-nums;
}
.ba__id--small {
  font-size: 18px;
}
.ba__two {
  display: grid;
  grid-template-columns: 1fr 1.25fr;
  gap: 8px;
  margin-top: 10px;
}
.ba__two:has(> :only-child) {
  grid-template-columns: 1fr;
}
.ba__items {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin: 10px 0 0;
  padding: 0;
  list-style: none;
}
.ba__item {
  padding-top: 10px;
  border-top: 1px solid var(--ba-edge);
}
.ba__label {
  display: flex;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
}
.ba__text {
  overflow: hidden;
  font: 500 12.5px/1.3 var(--op-mono);
  color: var(--tds-ink-2);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ba__item .ba__two {
  margin-top: 8px;
}
.ba__acts {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 10px;
}
.ba__btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-height: var(--op-ctl, 48px);
  padding: 4px 12px;
  border: 1px solid var(--admin-field-edge);
  border-radius: var(--admin-radius-control, 11px);
  background: var(--tds-surface);
  color: var(--tds-ink);
  font: inherit;
  font-size: 0.94em;
  font-weight: 600;
  line-height: 1.15;
  text-align: center;
  cursor: pointer;
  touch-action: manipulation;
}
.ba__btn:hover:not(:disabled) {
  border-color: var(--admin-field-edge-hover);
}
.ba__btn:focus-visible {
  outline: 2px solid var(--tds-accent);
  outline-offset: 2px;
}
.ba__btn:disabled {
  cursor: default;
  opacity: 0.55;
}
.ba__btn--quiet {
  border-color: transparent;
  background: transparent;
  color: var(--tds-accent-ink);
}
/* Appears under a finger: the pointer passes through it for 600 ms
   (op-inert is declared in the operator block of style.css). */
.ba__btn--inert {
  animation: op-inert 600ms;
}
.ba__details {
  margin-top: 8px;
  font-size: 13.5px;
  color: var(--tds-ink-2);
}
.ba__details summary {
  min-height: 32px;
  color: var(--tds-accent-ink);
  font-weight: 600;
  line-height: 32px;
  cursor: pointer;
}
.ba__details p {
  margin: 2px 0 0;
  overflow-wrap: anywhere;
}
</style>

<!-- The dark theme's denser tints need the theme class on <html>, which a
     scoped rule cannot name; the class names are this component's own. -->
<style>
html.tds-dark .ba__block[data-tone="ok"] {
  --ba-fill: color-mix(in srgb, var(--tds-ok-soft) 46%, var(--tds-surface));
}
html.tds-dark .ba__block[data-tone="warn"] {
  --ba-fill: color-mix(in srgb, var(--tds-warn-soft) 46%, var(--tds-surface));
}
html.tds-dark .ba__block[data-tone="danger"] {
  --ba-fill: color-mix(in srgb, var(--tds-danger-soft) 46%, var(--tds-surface));
}
html.tds-dark .ba__block[data-tone="info"] {
  --ba-fill: color-mix(in srgb, var(--tds-accent-soft) 46%, var(--tds-surface));
}
</style>
