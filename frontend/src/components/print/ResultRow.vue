<script setup lang="ts">
/**
 * One search hit as a row: the cable number (Barlow Semi Condensed) and its
 * caption, the two ends side by side as their printed stickers (owner,
 * 2026-12-05: "картинки этикеток"; cropped to the text area so the print
 * reads; the label's text stands in the same frame until the picture
 * arrives, or if it cannot), the chips that matter ("Sent today 09:15",
 * "Unconfirmed 10:42", the discipline on a wider search), and the one action
 * (AddAction). A failed add is said here, in the row. A sticker is loaded
 * only once its row is on screen, through the shared queue of two, so a long
 * list never floods the server that also prints; a press on a sticker opens
 * it large.
 *
 * Keys (data/findPane.ts `rowKey`) are the list's: this row only reports
 * them. The row the keys act on carries the orange marker ("you are here").
 * On touch the row body opens the sticker too.
 */
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import type { SearchHit } from "@/api/types";
import AddAction from "@/components/print/AddAction.vue";
import StatusChip from "@/components/admin/ui/StatusChip.vue";
import StickerPreview from "@/components/print/StickerPreview.vue";
import { useLabelPreview } from "@/composables/useLabelPreview";
import { rowKey, type LabelSide, type RowAction, type RowKey } from "@/data/findPane";
import type { TrunkMode } from "@/data/trunks";

const props = defineProps<{
  hit: SearchHit;
  lead: { cable: string; caption: string; title: string };
  sides: LabelSide[];
  action: RowAction;
  /** "09:15" when sent today. */
  sentToday?: string;
  /** Set when the label may have printed: its time, or '' when unknown. */
  unconfirmed?: string | null;
  /** The discipline, on a search wider than one. */
  discipline?: string;
  /** What happened to the last try, in the row ("Not added: …"), or a key hint. */
  note?: { tone: "danger" | "info"; text: string; legOnly?: boolean } | null;
  /** The row the keys act on. */
  cursor?: boolean;
  /** Touch layout: "Sticker" under the number, and the row body opens it. */
  touch?: boolean;
}>();

const emit = defineEmits<{
  add: [trunk: TrunkMode];
  copy: [];
  stepDown: [];
  resolve: [];
  sticker: [];
  legOnly: [];
  key: [key: RowKey, event: KeyboardEvent];
  focus: [];
}>();

const el = ref<HTMLElement | null>(null);
const name = computed(() => props.lead.cable || props.lead.title);

// ── the two stickers ────────────────────────────────────────────────────
const sticker = useLabelPreview(() => props.hit.label_id);
const ends = computed(() => [
  { side: "Left" as const, text: props.hit.left_text ?? "" },
  { side: "Right" as const, text: props.hit.right_text ?? "" },
]);
let seen: IntersectionObserver | null = null;
onMounted(() => {
  if (typeof IntersectionObserver === "undefined" || !el.value) {
    void sticker.load();
    return;
  }
  seen = new IntersectionObserver((entries) => {
    if (!entries.some((e) => e.isIntersecting)) return;
    seen?.disconnect();
    seen = null;
    void sticker.load();
  });
  seen.observe(el.value);
});
onBeforeUnmount(() => seen?.disconnect());
const unsure = computed(() => props.unconfirmed !== undefined && props.unconfirmed !== null);
const hasMeta = computed(() => !!props.discipline || unsure.value || !!props.sentToday);
const label = computed(() => {
  const parts = [name.value, props.lead.caption];
  if (props.action.kind === "stepper") parts.push(`${props.action.copies} in batch`);
  if (unsure.value) parts.push("may have printed");
  return parts.filter(Boolean).join(", ");
});

function onKeydown(event: KeyboardEvent) {
  // Keys typed in a control of the row (its buttons) are the control's own, except the arrows and Escape.
  const inner = event.target !== el.value;
  const key = rowKey(event);
  if (!key) return;
  if (inner && (key === "add" || key === "copy" || key === "remove")) return;
  event.preventDefault();
  emit("key", key, event);
}

function onClick(event: MouseEvent) {
  if (!props.touch) return;
  if ((event.target as Element).closest("button, a, [role=menu]")) return;
  emit("sticker");
}

defineExpose({ focus: () => el.value?.focus({ preventScroll: false }), element: el });
</script>

<template>
  <li
    ref="el"
    class="row"
    :class="{
      'row--in': action.kind === 'stepper',
      'row--check': action.kind === 'resolve',
      'row--cursor': cursor,
      'row--touch': touch,
    }"
    :tabindex="cursor ? 0 : -1"
    :aria-label="label"
    :data-label-id="hit.label_id"
    @keydown="onKeydown"
    @focus="emit('focus')"
    @click="onClick"
  >
    <div class="row__id">
      <b v-if="lead.cable" class="row__no">{{ lead.cable }}</b>
      <b v-else class="row__first">{{ lead.title }}</b>
      <small v-if="lead.caption" class="row__caption">{{ lead.caption }}</small>
    </div>

    <div class="row__text">
      <div class="row__labels">
        <button
          v-for="end in ends"
          :key="end.side"
          type="button"
          tabindex="-1"
          class="row__label"
          :aria-label="`${end.side} end of ${name}: open the sticker`"
          :title="`${end.side} end: open the sticker`"
          @click.stop="emit('sticker')"
        >
          <StickerPreview v-if="sticker.preview.value" :preview="sticker.preview.value" :side="end.side" crop="text" />
          <span v-else class="row__label-text" :aria-busy="sticker.loading.value || undefined">{{ end.text || "—" }}</span>
        </button>
      </div>
      <!-- The stickers are images to a screen reader: the lines are read from here. -->
      <div class="row__said">
        <div v-for="side in sides" :key="side.caption || 'one'">
          <span v-if="side.caption">{{ side.caption }}: </span>{{ side.lines.map((line) => line.map((part) => part.text).join("")).join(" / ") }}
        </div>
      </div>
    </div>

    <div v-if="hasMeta" class="row__meta">
      <span v-if="discipline" class="row__where" :title="`From ${discipline}`">{{ discipline }}</span>
      <StatusChip v-if="unsure" tone="warn">{{ unconfirmed ? `Unconfirmed ${unconfirmed}` : "Unconfirmed" }}</StatusChip>
      <StatusChip v-else-if="sentToday" tone="ok">Sent today {{ sentToday }}</StatusChip>
    </div>

    <div class="row__act">
      <AddAction
        :action="action"
        :name="name"
        @add="(t) => emit('add', t)"
        @copy="emit('copy')"
        @step-down="emit('stepDown')"
        @resolve="emit('resolve')"
      />
    </div>

    <p v-if="note || action.reason" class="row__note" :class="`row__note--${note?.tone ?? 'info'}`" :role="note?.tone === 'danger' ? 'alert' : 'status'">
      <span>{{ note?.text ?? action.reason }}</span>
      <button v-if="note?.legOnly" type="button" class="row__link" @click="emit('legOnly')">Add the leg only</button>
    </p>
  </li>
</template>

<style scoped>
.row {
  position: relative;
  display: grid;
  grid-template-columns: 112px minmax(0, 1fr) auto 152px;
  align-items: center;
  column-gap: 14px;
  padding: 10px 12px 10px 20px;
  border-top: 1px solid var(--tds-glass-edge);
  outline: none;
}
.row--in {
  background: color-mix(in srgb, var(--tds-accent) 7%, transparent);
}
.row--check {
  background: color-mix(in srgb, var(--tds-warn-soft) 62%, transparent);
}
html.tds-dark .row--check {
  background: color-mix(in srgb, var(--tds-warn-soft) 34%, transparent);
}
/* The row the keys act on carries the label-tape marker: "you are here". */
.row--cursor::before {
  content: "";
  position: absolute;
  top: 10px;
  bottom: 10px;
  left: 0;
  width: 4px;
  border-radius: 0 4px 4px 0;
  background: var(--tds-selected);
}
.row:focus-visible {
  background: var(--admin-hover);
  box-shadow: inset 0 0 0 2px color-mix(in srgb, var(--tds-accent) 60%, transparent);
}
.row--touch {
  cursor: pointer;
}

.row__id {
  grid-column: 1;
  min-width: 0;
}
.row__text {
  grid-column: 2;
  min-width: 0;
}
.row__meta {
  grid-column: 3;
}
.row__act {
  grid-column: 4;
}
.row__no {
  display: block;
  font: 600 var(--op-id, 30px) / 1 var(--admin-font-display);
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.005em;
  overflow-wrap: anywhere;
}
.row__first {
  display: block;
  font: 600 var(--op-label, 14px) / var(--op-label-lh, 20px) var(--op-mono);
  overflow-wrap: anywhere;
}
.row__caption {
  display: block;
  margin-top: 5px;
  color: var(--tds-ink-2);
  font-size: 13px;
  line-height: 1.2;
  white-space: nowrap;
}

/* The two ends as their stickers, side by side, on the sticker plate (the
   printed label is white in both themes). */
.row__labels {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 320px));
  gap: 10px;
}
.row__label {
  display: grid;
  place-items: center;
  min-width: 0;
  min-height: 64px;
  padding: 6px;
  border-radius: 10px;
  background: var(--tds-stage);
  box-shadow: inset 0 0 0 1px var(--tds-stage-edge-strong);
  color: var(--tds-stage-ink);
  cursor: zoom-in;
  touch-action: manipulation;
}
.row__label:hover {
  box-shadow: inset 0 0 0 1px var(--tds-accent);
}
.row__label :deep(.sticker) {
  width: 100%;
  max-width: 100%;
  max-height: 110px;
  filter: none;
}
/* Until the picture arrives: the label's own lines, centred like the print. */
.row__label-text {
  display: block;
  width: 100%;
  padding: 6px 8px;
  border-radius: 6px;
  background: #fff;
  color: #1f2937;
  font: 600 11.5px/1.45 var(--op-mono);
  text-align: center;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.row__said {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}

.row__meta {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 5px;
  min-width: 0;
  color: var(--tds-ink-2);
  font-size: 13px;
  white-space: nowrap;
}
/* The discipline of a hit from a wider search: the orange "you are here" edge, ink text. */
.row__where {
  max-width: 14rem;
  padding: 2px 9px 2px 10px;
  overflow: hidden;
  border-radius: 4px 999px 999px 4px;
  background: var(--tds-glass-sunken);
  box-shadow: inset 3px 0 0 var(--tds-selected), inset 0 0 0 1px var(--tds-glass-edge);
  color: var(--tds-ink);
  font-size: 12.5px;
  font-weight: 600;
  text-overflow: ellipsis;
}
.row__link:focus-visible {
  outline: 2px solid var(--tds-accent);
  outline-offset: 1px;
}

.row__act {
  min-width: 0;
}
.row__note {
  grid-column: 1 / -1;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 12px;
  margin: 8px 0 0;
  padding: 6px 10px;
  border-radius: 10px;
  font-size: 13.5px;
  line-height: 1.35;
}
.row__note--danger {
  background: var(--tds-danger-soft);
  color: var(--tds-danger);
  font-weight: 600;
}
.row__note--info {
  background: var(--tds-glass-sunken);
  color: var(--tds-ink-2);
}
.row__link {
  min-height: 32px;
  padding: 0 8px;
  border-radius: 8px;
  background: var(--tds-surface);
  color: var(--tds-accent-ink);
  font-weight: 600;
  cursor: pointer;
}

/* Touch, tablets and the kiosk, and every phone: the number and Add on top,
   the two stickers under them across the row, large enough to read, then the
   chips. The whole row opens the sticker on touch. */
.row--touch {
  grid-template-columns: minmax(0, 1fr) 140px;
  row-gap: 8px;
  padding: 10px 12px 12px 18px;
}
.row--touch .row__id {
  grid-column: 1;
  grid-row: 1;
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  align-self: center;
  column-gap: 10px;
  row-gap: 4px;
}
.row--touch .row__caption {
  margin: 0;
}
.row--touch .row__act {
  grid-column: 2;
  grid-row: 1;
}
.row--touch .row__text {
  grid-column: 1 / -1;
  grid-row: 2;
}
.row--touch .row__meta {
  grid-column: 1 / -1;
  grid-row: 3;
  flex-direction: row;
  align-items: center;
  gap: 10px;
  margin: 0;
}
.row--touch .row__note {
  grid-row: 4;
  margin-top: 0;
}

@media (max-width: 599.98px) {
  .row,
  .row--touch {
    grid-template-columns: minmax(0, 1fr) 128px;
    row-gap: 8px;
    padding: 12px 12px 12px 14px;
  }
  .row .row__id {
    grid-column: 1;
    grid-row: 1;
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    column-gap: 10px;
    row-gap: 4px;
  }
  .row .row__caption {
    margin: 0;
  }
  .row .row__act {
    grid-column: 2;
    grid-row: 1;
  }
  .row .row__text {
    grid-column: 1 / -1;
    grid-row: 2;
  }
  .row .row__meta {
    grid-column: 1 / -1;
    grid-row: 3;
    flex-direction: row;
    align-items: center;
    gap: 10px;
    margin: 0;
  }
  .row .row__note {
    grid-row: 4;
    margin-top: 0;
  }
}
</style>
