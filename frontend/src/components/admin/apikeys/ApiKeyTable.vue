<script setup lang="ts">
/**
 * The key list. A table where the panel is wide enough for one, and one card
 * per key where it is not: the panel's own width decides, which is not the
 * window's (the rail takes 72 or 248px of it).
 *
 * The explicit ARIA roles are not decoration: the narrow layout changes
 * `display` on the table's parts, which would otherwise strip their table
 * semantics in the accessibility tree.
 */
import { computed, useTemplateRef } from "vue";
import Button from "primevue/button";
import type { ApiKey } from "@/api/types";
import EntityLink from "@/components/admin/ui/EntityLink.vue";
import RowMenu from "@/components/admin/ui/RowMenu.vue";
import StatusChip from "@/components/admin/ui/StatusChip.vue";
import { flashAdminTarget } from "@/composables/adminTarget";
import { formatExact, serverTimeIso } from "@/data/adminTime";
import { historyOperator, isDormant, keyPrints, printParts, type OperatorPrints } from "@/data/apiKeys";
import { createdLabel, lastUsedLabel } from "@/data/integrationKeys";

const props = defineProps<{
  keys: ApiKey[];
  /** Operators of the last seven days from the history summary; `null` while there is none. */
  operators: OperatorPrints[] | null;
  /** Whether `operators` is still on its way or could not be read. */
  prints: "loading" | "ready" | "failed";
  /** The clock the relative times are measured against: when the list was read. */
  now: number;
  /** A change is being saved, so every action waits for it. */
  busy: boolean;
  /** The key whose change is being saved. */
  changingId: number | null;
}>();

const emit = defineEmits<{
  /** Enable a disabled key, disable an active one. */
  toggle: [key: ApiKey];
  revoke: [key: ApiKey];
}>();

const rows = computed(() =>
  props.keys.map(key => {
    const prints = props.operators ? keyPrints(key.name, props.operators) : null;
    return {
      key,
      dormant: isDormant(key, props.now),
      lastUsed: lastUsedLabel(key.last_used_at, props.now),
      lastUsedIso: serverTimeIso(key.last_used_at),
      lastUsedExact: formatExact(key.last_used_at),
      created: createdLabel(key.created_at),
      createdIso: serverTimeIso(key.created_at),
      createdExact: formatExact(key.created_at),
      cable: prints ? printParts(prints.cable) : null,
      /** Shown only when the key has printed QR labels at all. */
      qr: prints && prints.qr.attempts > 0 ? prints.qr.attempts : 0,
      operator: historyOperator(key.name),
    };
  }),
);

const root = useTemplateRef<HTMLElement>("root");

defineExpose({
  /** Scrolls to a key's row and flashes it; false when the row is not on screen. */
  flash(id: number): boolean {
    const row = root.value?.querySelector(`[data-key-id="${id}"]`);
    flashAdminTarget(row);
    return !!row;
  },
});
</script>

<template>
  <div ref="root" class="keys">
    <table class="keys__table" role="table" aria-label="Legacy API keys">
      <thead class="keys__head" role="rowgroup">
        <tr role="row">
          <th role="columnheader" scope="col">Key</th>
          <th role="columnheader" scope="col">Status</th>
          <th role="columnheader" scope="col">Activity</th>
          <th role="columnheader" scope="col">Prints, last 7 days</th>
          <th role="columnheader" scope="col"><span class="keys__sr">Actions</span></th>
        </tr>
      </thead>
      <tbody class="keys__body" role="rowgroup">
        <tr v-for="row in rows" :key="row.key.id" class="keys__row" role="row" :data-key-id="row.key.id">
          <th class="keys__cell keys__cell--name" role="rowheader" scope="row">
            <span class="keys__name">{{ row.key.name }}</span>
            <span class="keys__prefix">
              <span class="keys__sr">Key starting with </span>{{ row.key.prefix }}<span aria-hidden="true">••••••</span>
            </span>
          </th>

          <td class="keys__cell keys__cell--status" role="cell">
            <!-- "Enabled", as on Integrations, where "Active" means used lately. -->
            <StatusChip :tone="row.key.enabled ? 'ok' : 'muted'">{{ row.key.enabled ? "Enabled" : "Disabled" }}</StatusChip>
          </td>

          <td class="keys__cell keys__cell--activity" role="cell">
            <span class="keys__used">
              <time v-if="row.lastUsedIso" :datetime="row.lastUsedIso" :title="row.lastUsedExact">{{ row.lastUsed }}</time>
              <template v-else>{{ row.lastUsed }}</template>
              <StatusChip v-if="row.dormant" tone="warn" icon="pi pi-clock">Unused 30+ days</StatusChip>
            </span>
            <time class="keys__sub" :datetime="row.createdIso" :title="row.createdExact">{{ row.created }}</time>
          </td>

          <td class="keys__cell keys__cell--prints" role="cell">
            <!-- The column header is hidden in the card layout; this stands in for it there. -->
            <span class="keys__label" aria-hidden="true">Prints, last 7 days</span>
            <span v-if="row.cable" class="keys__counts">
              <template v-for="(part, index) in row.cable" :key="part.text">
                <span v-if="index" class="keys__dot" aria-hidden="true"> · </span>
                <span class="keys__count" :data-tone="part.tone">{{ part.text }}</span>
                <span v-if="index < row.cable.length - 1" class="keys__sr">, </span>
              </template>
            </span>
            <span v-else-if="prints === 'loading'" class="keys__counts">
              <span class="keys__bone" aria-hidden="true" /><span class="keys__sr">Loading</span>
            </span>
            <span v-else class="keys__counts keys__counts--missing" title="The print counts could not be loaded.">
              <span aria-hidden="true">—</span><span class="keys__sr">Not available</span>
            </span>
            <span class="keys__sub keys__links">
              <EntityLink
                section="history"
                :params="{ operator: row.operator }"
                :aria-label="`Prints made with ${row.key.name}, in print history`"
              >
                Open in history
              </EntityLink>
              <EntityLink
                v-if="row.qr"
                section="history"
                :params="{ operator: row.key.name }"
                :aria-label="`QR labels printed with ${row.key.name}, in print history`"
              >
                {{ row.qr.toLocaleString("en-US") }} QR {{ row.qr === 1 ? "label" : "labels" }}
              </EntityLink>
            </span>
          </td>

          <td class="keys__cell keys__cell--actions" role="cell">
            <div class="keys__actions">
              <Button
                :label="row.key.enabled ? 'Disable' : 'Enable'"
                severity="secondary"
                text
                :loading="changingId === row.key.id"
                :disabled="busy"
                :aria-label="`${row.key.enabled ? 'Disable' : 'Enable'} key ${row.key.name}`"
                @click="emit('toggle', row.key)"
              />
              <RowMenu
                :label="`key ${row.key.name}`"
                :disabled="busy"
                :items="[{ label: 'Revoke key', icon: 'pi pi-trash', danger: true, command: () => emit('revoke', row.key) }]"
              />
            </div>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>

<style scoped>
/* `relative` so the visually hidden texts are positioned (and clipped)
   inside the list; left static they could widen the whole page. */
.keys {
  container-type: inline-size;
  position: relative;
}

.keys__sr {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}

/* ── Narrow (the default): one card per key ──────────────────────────────── */
.keys__table,
.keys__body {
  display: block;
  width: 100%;
}
/* Still read out as the column names; not drawn. */
.keys__head {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
}
.keys__row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 10px 12px;
  padding: 14px var(--admin-panel-inset, 18px) 8px;
  border-top: 1px solid var(--tds-glass-edge);
}
.keys__row:first-child {
  border-top: 0;
}
.keys__cell {
  display: block;
  min-width: 0;
  padding: 0;
  font-weight: 400;
  text-align: left;
}
.keys__cell--status {
  grid-row: 1;
  grid-column: 2;
  justify-self: end;
}
.keys__cell--activity,
.keys__cell--prints,
.keys__cell--actions {
  grid-column: 1 / -1;
}

.keys__name {
  display: block;
  font-weight: 600;
  overflow-wrap: anywhere;
}
/* A literal fragment of the key: the one thing here set in a monospace face. */
.keys__prefix {
  display: block;
  margin-top: 1px;
  color: var(--tds-ink-3);
  font: 400 13px/1.5 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  overflow-wrap: anywhere;
}

.keys__used {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
}
.keys__sub {
  display: block;
  font-size: 13px;
  color: var(--tds-ink-3);
}

.keys__label {
  display: block;
  margin-bottom: 1px;
  font-size: 12.5px;
  color: var(--tds-ink-3);
}
.keys__counts {
  display: block;
  font-variant-numeric: tabular-nums;
}
.keys__count[data-tone="muted"],
.keys__counts--missing,
.keys__dot {
  color: var(--tds-ink-3);
}
.keys__count[data-tone="danger"] {
  color: var(--tds-danger);
  font-weight: 500;
}
.keys__count[data-tone="warn"] {
  color: var(--tds-warn);
  font-weight: 500;
}
/* A count that has not arrived yet: a bar the height of the text. */
.keys__bone {
  display: inline-block;
  width: 5.5em;
  height: 0.8em;
  border-radius: 6px;
  background: var(--admin-press);
  vertical-align: baseline;
}
/* Two links side by side, never one above the other: far enough apart that
   their 44px tap areas on a touch screen do not meet, which on two lines
   they would. In the table the column widens to hold them. */
.keys__links {
  display: flex;
  gap: 20px;
  white-space: nowrap;
}

.keys__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 2px;
  /* A text button has no edge: pull it out by its padding so the label,
     not the invisible box, lines up with the text above. */
  margin-left: -12px;
}

/* On a touch screen the history link answers taps 13px above and below its
   text (EntityLink), so the buttons under it stand that far away. */
@media (pointer: coarse) {
  .keys__row {
    row-gap: 14px;
  }
}

/* ── In between: the same card in two lines instead of five ──────────────── */
@container (min-width: 520px) and (max-width: 779.98px) {
  /* Each card is its own grid, so the last column has a floor wide enough
     for either chip: otherwise "Disabled" would push its card's middle
     column out of line with the cards around it. */
  .keys__row {
    grid-template-columns: minmax(0, 1.1fr) minmax(0, 1fr) minmax(4.75rem, auto);
    grid-template-areas:
      "name   activity status"
      "prints prints   actions";
    align-items: start;
    padding-bottom: 10px;
  }
  .keys__cell--name {
    grid-area: name;
  }
  .keys__cell--activity {
    grid-area: activity;
  }
  .keys__cell--status {
    grid-area: status;
  }
  .keys__cell--prints {
    grid-area: prints;
  }
  .keys__cell--actions {
    grid-area: actions;
    align-self: end;
  }
  .keys__actions {
    flex-wrap: nowrap;
    justify-content: flex-end;
    margin-left: 0;
    margin-right: -8px;
  }
}

/* ── Wide: a table ───────────────────────────────────────────────────────── */
@container (min-width: 780px) {
  .keys__table {
    display: table;
    border-collapse: collapse;
  }
  .keys__head {
    position: static;
    display: table-header-group;
    width: auto;
    height: auto;
    overflow: visible;
    clip-path: none;
  }
  .keys__head th {
    padding: 10px 18px;
    font-size: 13.5px;
    font-weight: 500;
    color: var(--tds-ink-3);
    text-align: left;
    white-space: nowrap;
  }
  .keys__body {
    display: table-row-group;
  }
  .keys__row {
    display: table-row;
    padding: 0;
    border-top: 0;
  }
  .keys__row:hover {
    background-color: var(--admin-row-hover);
  }
  .keys__cell {
    display: table-cell;
    padding: 11px 18px;
    border-top: 1px solid var(--tds-glass-edge);
    vertical-align: middle;
  }
  .keys__cell--name {
    width: 30%;
    max-width: 26rem;
  }
  .keys__cell--status,
  .keys__cell--actions {
    width: 1%;
    white-space: nowrap;
  }
  .keys__label {
    display: none;
  }
  .keys__actions {
    flex-wrap: nowrap;
    justify-content: flex-end;
    margin-left: 0;
    /* The same trick on the other side: the last label ends at the column edge. */
    margin-right: -8px;
  }
}
</style>
