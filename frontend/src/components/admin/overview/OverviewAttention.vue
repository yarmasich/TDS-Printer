<script setup lang="ts">
/**
 * Needs attention: what stops or limits printing right now, most urgent
 * first, each row with the link to where it gets fixed. The rows themselves
 * (wording, order, targets) come from `attentionRows` in data/adminOverview.ts.
 */
import { computed, ref } from "vue";
import AdminPanel from "@/components/admin/ui/AdminPanel.vue";
import EmptyState from "@/components/admin/ui/EmptyState.vue";
import EntityLink from "@/components/admin/ui/EntityLink.vue";
import SkeletonRows from "@/components/admin/ui/SkeletonRows.vue";
import { flashAdminTarget } from "@/composables/adminTarget";
import { attentionSummary, type AttentionRow, type AttentionTone, type PrinterHealth } from "@/data/adminOverview";

const props = defineProps<{
  rows: AttentionRow[];
  /** The server's findings have not arrived yet (the printers' may have). */
  pending: boolean;
  /** The server's findings could not be loaded at all. */
  unavailable: boolean;
  health: PrinterHealth;
}>();

/** Said before the title to a screen reader: the icon's colour is not the only signal. */
const TONE_WORD: Record<AttentionTone, string> = { danger: "Urgent", warn: "Warning", info: "Note" };

const plural = (n: number, one: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : `${one}s`}`;

const summary = computed(() => attentionSummary(props.rows));
/** "9 items", "9 items and 1 note", "2 notes": the count the tile and the rail show, then the rest. */
const description = computed(() => {
  const { urgent, notes } = summary.value;
  if (!urgent && !notes) return undefined;
  return [urgent ? plural(urgent, "item") : "", notes ? plural(notes, "note") : ""].filter(Boolean).join(" and ");
});

/** Only claims what has been checked: printers that have not answered are not "fine". */
const calm = computed(() => {
  const { total, checking, unknown } = props.health;
  if (!total) return "The setup has no gaps.";
  return checking + unknown > 0
    ? "The setup has no gaps. Not every printer has answered yet."
    : "Every printer answers and the setup has no gaps.";
});

const panel = ref<InstanceType<typeof AdminPanel> | null>(null);

/** Brings the list into view and moves focus to it: the Needs attention tile leads here. */
function reveal() {
  const element = panel.value?.$el as HTMLElement | undefined;
  if (!element) return;
  flashAdminTarget(element);
  element.focus({ preventScroll: true });
}
defineExpose({ reveal });
</script>

<template>
  <AdminPanel ref="panel" class="attention-panel" title="Needs attention" :description="description" tabindex="-1">
    <ul v-if="rows.length" class="attention" role="list">
      <li v-for="row in rows" :key="row.key" class="attention__row" :data-tone="row.tone">
        <span class="attention__icon" aria-hidden="true"><i :class="row.icon" /></span>
        <div class="attention__text">
          <p class="attention__title"><span class="visually-hidden">{{ TONE_WORD[row.tone] }}: </span>{{ row.title }}</p>
          <p v-if="row.detail" class="attention__detail">{{ row.detail }}</p>
        </div>
        <EntityLink
          class="attention__action"
          :section="row.target.section"
          :id="row.target.id"
          :action="row.target.action"
          :params="row.target.params"
          :aria-label="`${row.actionLabel}: ${row.title}`"
        >
          {{ row.actionLabel }}
        </EntityLink>
      </li>
    </ul>

    <SkeletonRows v-else-if="pending" :rows="3" />

    <p v-else-if="unavailable" class="attention__note">
      The setup could not be checked because the overview did not load. Printers that stop answering still show up here.
    </p>

    <EmptyState v-else class="attention-calm" icon="pi pi-check" title="Nothing needs attention" :text="calm" />

    <p v-if="rows.length && unavailable" class="attention__note attention__note--after">
      These are the printers only. The setup could not be checked because the overview did not load.
    </p>
  </AdminPanel>
</template>

<style scoped>
/* Focused by script when the tile is pressed; the flash is the signal, and
   once it has faded a ring around the whole panel would say nothing. */
.attention-panel:focus:not(.admin-target-flash) {
  outline: none;
}

.attention {
  container-type: inline-size;
  margin: 0;
  padding: 0;
  list-style: none;
}
.attention__row {
  display: grid;
  grid-template-columns: 34px minmax(0, 1fr);
  align-items: center;
  gap: 2px 12px;
  padding: 10px 2px;
  border-top: 1px solid var(--tds-glass-edge);
}
.attention__row:first-child {
  border-top: 0;
}

.attention__icon {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  border-radius: 10px;
  background: var(--tds-muted);
  color: var(--tds-ink-2);
  font-size: 15px;
}
.attention__row[data-tone="danger"] .attention__icon {
  background: var(--tds-danger-soft);
  color: var(--tds-danger);
}
.attention__row[data-tone="warn"] .attention__icon {
  background: var(--tds-warn-soft);
  color: var(--tds-warn);
}

.attention__text {
  min-width: 0;
}
.attention__title {
  margin: 0;
  font-weight: 600;
  overflow-wrap: anywhere;
}
.attention__detail {
  margin: 0;
  font-size: 13.5px;
  color: var(--tds-ink-3);
  overflow-wrap: anywhere;
}

/* Under the text while the panel is narrow, beside it once there is room. */
.attention__action {
  grid-column: 2;
  justify-self: start;
  font-size: 14px;
  white-space: nowrap;
}
@container (min-width: 400px) {
  .attention__row {
    grid-template-columns: 34px minmax(0, 1fr) auto;
  }
  .attention__action {
    grid-column: auto;
    justify-self: end;
  }
}

.attention__note {
  margin: 0;
  padding: 6px 2px 2px;
  font-size: 13.5px;
  color: var(--tds-ink-3);
}
.attention__note--after {
  margin-top: 4px;
  padding-top: 12px;
  border-top: 1px solid var(--tds-glass-edge);
}

/* The one place the empty state's icon carries a colour: all clear. */
.attention-calm :deep(.empty-state__icon) {
  color: var(--tds-ok);
}

.visually-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
</style>
