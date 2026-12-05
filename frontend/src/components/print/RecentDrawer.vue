<script setup lang="ts">
/**
 * Recent: this station's last batches, newest first, from every tablet of
 * the station (GET /api/cart/recent), or this device's own memory while the
 * server cannot say. Each batch: when, which cables, where it was sent, what
 * needs a look (unconfirmed, not sent), its labels under "Labels", and
 * "Print again".
 *
 * "Print again" re-adds the labels that were sent, by label id, on a tap. It
 * never sends: printing stays the batch's Print. A label that no longer
 * exists is named ("7.12 no longer exists.") and left out. The drawer closes
 * after a clean re-add, so Print is the next tap.
 */
import { computed, ref, shallowRef } from "vue";
import OpSheet from "@/components/operator/OpSheet.vue";
import { usePrintSessionContext } from "@/composables/usePrintSession";
import { recentRows } from "@/data/batchPane";

const visible = defineModel<boolean>("visible", { required: true });
const emit = defineEmits<{ hide: [] }>();

const session = usePrintSessionContext();
const loading = ref(false);
const working = ref<string | null>(null);
const said = shallowRef<{ id: string; tone: "info" | "danger"; text: string } | null>(null);
const opened = ref(new Set<string>());

const recent = computed(() => session.recent.value);
const rows = computed(() => recentRows(recent.value.batches));
const description = computed(() =>
  recent.value.source === "server" ? "This station's last prints, from every device." : "Prints from this device.",
);

async function refresh() {
  loading.value = true;
  try {
    await session.refreshRecent();
  } finally {
    loading.value = false;
  }
}

function onShow() {
  said.value = null;
  void refresh();
}

function toggle(id: string) {
  const next = new Set(opened.value);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  opened.value = next;
}

async function again(id: string) {
  const batch = recent.value.batches.find((b) => b.id === id);
  if (!batch || working.value) return;
  working.value = id;
  said.value = null;
  try {
    const result = await session.printAgain(batch);
    if (!result.ok) {
      said.value = { id, tone: "danger", text: "message" in result && result.message ? `Not added: ${result.message}` : result.note || "Nothing was added." };
    } else if (result.note) {
      said.value = { id, tone: "info", text: `Added ${result.added} to the batch. ${result.note}` };
    } else {
      visible.value = false;
    }
  } finally {
    working.value = null;
  }
}
</script>

<template>
  <OpSheet v-model:visible="visible" title="Recent" :description="description" width="30rem" :return-focus="false" @show="onShow" @hide="emit('hide')">
    <template #actions>
      <button type="button" class="rd__refresh" :disabled="loading" aria-label="Check again" title="Check again" @click="refresh">
        <i class="pi pi-refresh" :class="{ 'pi-spin': loading }" aria-hidden="true" />
      </button>
    </template>
    <div class="rd">
      <p v-if="recent.error" class="rd__error" role="alert">
        Could not load recent prints: {{ recent.error }}
        <button type="button" class="rd__link" @click="refresh">Retry</button>
      </p>
      <p v-if="!rows.length && !loading" class="rd__empty">
        <b>Nothing sent yet</b>
        Batches you print appear here, with a way to print them again.
      </p>
      <ul v-else class="rd__list">
        <li v-for="row in rows" :key="row.id" class="rd__row">
          <div class="rd__head">
            <div class="rd__what">
              <b class="rd__range">{{ row.range || "Labels" }}<span v-if="row.where" class="rd__where"> · {{ row.where }}</span><time class="rd__time">{{ row.time }}</time></b>
              <small class="rd__line">{{ row.line }}</small>
              <span v-if="row.flags.length" class="rd__flags">
                <span v-for="flag in row.flags" :key="flag.text" class="rd__flag" :data-tone="flag.tone">{{ flag.text }}</span>
              </span>
            </div>
            <button
              v-if="row.canPrintAgain"
              type="button"
              class="rd__again"
              :disabled="!!working || session.print.locked.value"
              @click="again(row.id)"
            >
              <i class="pi pi-refresh" :class="{ 'pi-spin': working === row.id }" aria-hidden="true" />{{ working === row.id ? "Adding…" : "Print again" }}
            </button>
          </div>
          <p v-if="said && said.id === row.id" class="rd__said" :data-tone="said.tone" role="status">{{ said.text }}</p>
          <button type="button" class="rd__more" :aria-expanded="opened.has(row.id) ? 'true' : 'false'" @click="toggle(row.id)">
            <i class="pi" :class="opened.has(row.id) ? 'pi-chevron-up' : 'pi-chevron-down'" aria-hidden="true" />
            {{ row.labels.length === 1 ? "1 label" : `${row.labels.length} labels` }}
          </button>
          <ul v-if="opened.has(row.id)" class="rd__labels">
            <li v-for="(label, i) in row.labels" :key="i" class="rd__label">
              <b class="rd__cable">{{ label.cable || "—" }}</b>
              <span class="rd__text">{{ label.text }}</span>
              <span class="rd__word" :data-tone="label.tone">{{ label.word }}</span>
            </li>
          </ul>
        </li>
      </ul>
    </div>
  </OpSheet>
</template>

<style scoped>
.rd {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.rd__refresh {
  display: grid;
  flex: none;
  place-items: center;
  width: 44px;
  height: 44px;
  border: 0;
  border-radius: var(--admin-radius-control, 11px);
  background: none;
  color: var(--tds-ink-2);
  cursor: pointer;
  touch-action: manipulation;
}
.rd__refresh:hover:not(:disabled) {
  background: var(--admin-hover);
}
.rd__refresh:focus-visible,
.rd__again:focus-visible,
.rd__more:focus-visible,
.rd__link:focus-visible {
  outline: 2px solid var(--tds-accent);
  outline-offset: 2px;
}
.rd__error {
  margin: 0;
  padding: 10px 12px;
  border: 1px solid var(--tds-danger-edge);
  border-radius: 12px;
  background: color-mix(in srgb, var(--tds-danger-soft) 62%, var(--tds-surface));
  color: var(--tds-ink);
  font-size: 14.5px;
}
.rd__link {
  margin-left: 6px;
  border: 0;
  background: none;
  color: var(--tds-accent-ink);
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}
.rd__empty {
  margin: 24px 0;
  color: var(--tds-ink-2);
  text-align: center;
}
.rd__empty b {
  display: block;
  margin-bottom: 4px;
  color: var(--tds-ink);
  font-size: 1.1em;
}
.rd__list {
  margin: 0;
  padding: 4px 6px 4px 14px;
  border: 1px solid var(--tds-glass-edge);
  border-radius: 16px;
  background: var(--tds-glass-sunken);
  list-style: none;
}
.rd__row {
  padding: 10px 0 6px;
  border-top: 1px solid var(--tds-glass-edge);
}
.rd__row:first-child {
  border-top: 0;
}
.rd__head {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  column-gap: 8px;
}
.rd__what {
  min-width: 0;
}
.rd__range {
  display: block;
  font: 600 19px/1.15 var(--admin-font-display);
  font-variant-numeric: tabular-nums;
}
/* The discipline beside the cables: what was printed, recognisable at a glance. */
.rd__where {
  color: var(--tds-ink-2);
  font: 500 15px/1 var(--admin-font);
}
.rd__time {
  margin-left: 8px;
  color: var(--tds-ink-2);
  font: 500 14px/1 var(--admin-font);
}
.rd__line {
  display: block;
  margin-top: 2px;
  overflow: hidden;
  color: var(--tds-ink-2);
  font-size: 13.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.rd__flags {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 6px;
}
.rd__flag,
.rd__word {
  display: inline-flex;
  align-items: center;
  height: 22px;
  padding: 0 8px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
}
.rd__flag[data-tone="warn"],
.rd__word[data-tone="warn"] {
  background: var(--tds-warn-soft);
  color: var(--tds-warn);
}
.rd__flag[data-tone="danger"],
.rd__word[data-tone="danger"] {
  background: var(--tds-danger-soft);
  color: var(--tds-danger);
}
.rd__word[data-tone="ok"] {
  background: var(--tds-ok-soft);
  color: var(--tds-ok);
}
.rd__again {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: var(--op-ctl, 48px);
  padding: 0 10px;
  border: 0;
  border-radius: 9px;
  background: none;
  color: var(--tds-accent-ink);
  font: inherit;
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
  touch-action: manipulation;
}
.rd__again:hover:not(:disabled) {
  background: var(--admin-hover);
}
.rd__again:disabled {
  cursor: default;
  opacity: 0.55;
}
.rd__said {
  margin: 6px 0 0;
  padding: 8px 10px;
  border-radius: 10px;
  font-size: 14px;
}
.rd__said[data-tone="info"] {
  background: color-mix(in srgb, var(--tds-accent-soft) 70%, var(--tds-surface));
}
.rd__said[data-tone="danger"] {
  background: color-mix(in srgb, var(--tds-danger-soft) 62%, var(--tds-surface));
}
.rd__more {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 36px;
  margin-top: 2px;
  padding: 0 4px;
  border: 0;
  background: none;
  color: var(--tds-ink-2);
  font: inherit;
  font-size: 13.5px;
  cursor: pointer;
  touch-action: manipulation;
}
.rd__more .pi {
  font-size: 11px;
}
.rd__labels {
  margin: 4px 0 4px;
  padding: 0;
  list-style: none;
}
.rd__label {
  display: grid;
  grid-template-columns: 48px minmax(0, 1fr) auto;
  align-items: center;
  column-gap: 8px;
  min-height: 34px;
  border-top: 1px solid var(--tds-glass-edge);
}
.rd__cable {
  font: 600 16px/1 var(--admin-font-display);
  font-variant-numeric: tabular-nums;
}
.rd__text {
  overflow: hidden;
  color: var(--tds-ink-2);
  font: 500 12.5px/1.3 var(--op-mono);
  text-overflow: ellipsis;
  white-space: nowrap;
}
@media (pointer: coarse) {
  .rd__more {
    min-height: 44px;
  }
}
</style>
