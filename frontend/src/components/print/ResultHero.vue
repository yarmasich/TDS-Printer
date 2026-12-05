<script setup lang="ts">
/**
 * One exact hit, read large: the cable number at 60 px, its caption and
 * site, the two ends side by side, each as its rendered sticker (cropped to
 * the text area, as in the result rows) under its
 * caption and "Matched" mark (loaded at once, through the shared queue; the
 * sticker carries the text, which a screen reader reads from a hidden copy;
 * owner, 2026-12-05: "left and right in one line, just the label with its
 * text"), the material note, and
 * the one action ("Add to batch"; the stepper once it is in). Adding is the
 * session's, as for a row; nothing here prints.
 */
import { computed, onMounted, ref } from "vue";
import type { SearchHit } from "@/api/types";
import AddAction from "@/components/print/AddAction.vue";
import StickerStage from "@/components/print/StickerStage.vue";
import { useLabelPreview } from "@/composables/useLabelPreview";
import { keyAct, labelSides, rowKey, rowLead, type KeyAct, type RowAction } from "@/data/findPane";
import type { TrunkMode } from "@/data/trunks";

const props = defineProps<{
  hit: SearchHit;
  action: RowAction;
  /** "Not added: …" for the last try. */
  note?: { tone: "danger" | "info"; text: string; legOnly?: boolean } | null;
  sentToday?: string;
}>();

const emit = defineEmits<{
  add: [trunk: TrunkMode]; copy: []; stepDown: []; resolve: []; legOnly: [];
  /** A key's passing hint ("Already in the batch…"); Escape: back to the field. */
  hint: [text: string]; field: [];
}>();

const lead = computed(() => rowLead(props.hit));
const sides = computed(() => labelSides(props.hit, { both: true }).sides);
const site = computed(() => [props.hit.project_name, props.hit.data_hall_name, props.hit.discipline_name].filter(Boolean).join(" / "));
const name = computed(() => lead.value.cable || lead.value.title);
const sticker = useLabelPreview(() => props.hit.label_id);
const material = computed(() => {
  const p = sticker.preview.value;
  if (!p) return "";
  const size = p.material ? `${p.material.width_mm.toFixed(1)} × ${p.material.height_mm.toFixed(1)} mm each` : "Text area preview";
  return `${p.material_sku || "Custom material"} · ${size}`;
});
const root = ref<HTMLElement | null>(null);

// Loaded at once; a different hit reloads by itself (useLabelPreview).
onMounted(() => void sticker.load());

/**
 * Keys on the hero, as on a result row (data/findPane.ts `keyAct`): Enter adds
 * a label not in the batch and only says so for one that is; + copies, - or
 * Delete removes one; Escape goes back to the field. Keys typed in one of its
 * buttons are the button's own, except Escape.
 */
function onKeydown(event: KeyboardEvent) {
  const key = rowKey(event);
  if (!key || key === "next" || key === "prev" || key === "first" || key === "last" || key === "sticker") return;
  if (event.target !== root.value && key !== "field") return;
  const act: KeyAct = keyAct(key, props.action);
  event.preventDefault();
  if (!act) return;
  if (act.do === "add") emit("add", "none");
  else if (act.do === "copy") emit("copy");
  else if (act.do === "stepDown") emit("stepDown");
  else if (act.do === "resolve") emit("resolve");
  else if (act.do === "hint") emit("hint", act.text);
  else if (act.do === "field") emit("field");
}

/** Down from the field: the hero itself takes the focus (never one of its buttons, so Enter cannot remove). */
defineExpose({ focus: () => root.value?.focus({ preventScroll: true }) });
</script>

<template>
  <section ref="root" class="hero admin-glass" tabindex="-1" :aria-label="`One label found: ${name}`" @keydown="onKeydown">
    <header class="hero__head">
      <b v-if="lead.cable" class="hero__no">{{ lead.cable }}</b>
      <b v-else class="hero__first">{{ lead.title }}</b>
      <div class="hero__cap">
        <b v-if="lead.caption">{{ lead.caption }}</b>
        <span>{{ site }}</span>
      </div>
      <div class="hero__act">
        <AddAction
          :action="props.action"
          :name="name"
          long
          @add="(t) => emit('add', t)"
          @copy="emit('copy')"
          @step-down="emit('stepDown')"
          @resolve="emit('resolve')"
        />
      </div>
    </header>
    <p v-if="note || props.action.reason || sentToday" class="hero__note" :class="`hero__note--${note?.tone ?? (props.action.reason ? 'info' : 'ok')}`" :role="note?.tone === 'danger' ? 'alert' : undefined">
      <span>{{ note?.text ?? (props.action.reason || `Sent today ${sentToday}`) }}</span>
      <button v-if="note?.legOnly" type="button" class="hero__link" @click="emit('legOnly')">Add the leg only</button>
    </p>

    <div class="hero__ends">
      <div v-for="side in sides" :key="side.caption" class="hero__end">
        <h3 class="hero__side">
          {{ side.caption }}<span v-if="side.matched" class="hero__matched"><i class="pi pi-check" aria-hidden="true" />Matched</span>
        </h3>
        <div class="hero__said">
          <div v-for="(line, i) in side.lines" :key="i">{{ line.map((part) => part.text).join("") }}</div>
          <div v-if="!side.lines.length">Nothing printed on this end</div>
        </div>
        <StickerStage
          class="hero__stage"
          :preview="sticker.preview.value"
          :side="side.caption === 'Left end' ? 'Left' : 'Right'"
          :text="side.caption === 'Left end' ? hit.left_text : hit.right_text"
          :matched="side.matched"
          :loading="sticker.loading.value"
          crop="text"
        />
      </div>
    </div>

    <footer class="hero__foot">
      <template v-if="sticker.error.value">
        <span class="hero__warn">Preview unavailable: {{ sticker.error.value }} Label text is shown.</span>
        <button type="button" class="hero__link" @click="sticker.load()">Retry preview</button>
      </template>
      <template v-else-if="sticker.preview.value">
        <span>{{ material }}</span>
        <span v-if="sticker.preview.value.template_only">Template preview. Printer calibration is applied when printing.</span>
        <span v-if="sticker.preview.value.stock">Ink is shown where it will print on the label.</span>
      </template>
      <span v-else role="status">Preparing sticker preview…</span>
    </footer>
  </section>
</template>

<style scoped>
/* As tall as what it shows, at the top of the pane (owner, 2026-12-05: one hit
   stretched to the pane's height spread the two ends and their stickers far
   apart). It scrolls inside itself only when the pane is shorter. */
.hero {
  display: flex;
  flex: 0 1 auto;
  flex-direction: column;
  gap: 14px;
  min-height: 0;
  padding: 18px 18px 14px 20px;
  overflow: auto;
  overscroll-behavior: contain;
  border-radius: 18px;
  background: var(--tds-glass-strong);
}
.hero:focus-visible {
  outline: none;
  box-shadow: inset 0 0 0 2px color-mix(in srgb, var(--tds-accent) 60%, transparent), var(--tds-glass-shadow);
}
.hero__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px 16px;
}
.hero__no {
  font: 600 60px/0.9 var(--admin-font-display);
  font-variant-numeric: tabular-nums;
  letter-spacing: -0.005em;
}
.hero__first {
  font: 600 20px/1.2 var(--op-mono);
  overflow-wrap: anywhere;
}
.hero__cap {
  min-width: 0;
  color: var(--tds-ink-2);
  line-height: 1.35;
}
.hero__cap b {
  display: block;
  color: var(--tds-ink);
  font-weight: 600;
}
.hero__act {
  width: 210px;
  margin-left: auto;
}
.hero__note {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 12px;
  margin: -4px 0 0;
  padding: 6px 10px;
  border-radius: 10px;
  font-size: 13.5px;
}
.hero__note--danger {
  background: var(--tds-danger-soft);
  color: var(--tds-danger);
  font-weight: 600;
}
.hero__note--info {
  background: var(--tds-glass-sunken);
  color: var(--tds-ink-2);
}
.hero__note--ok {
  align-self: flex-start;
  background: var(--tds-ok-soft);
  color: var(--tds-ok);
  font-weight: 600;
}
.hero__ends {
  display: grid;
  flex: none;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
  padding-top: 14px;
  border-top: 1px solid var(--tds-glass-edge);
}
/* Each end: its caption, then the sticker it prints, large enough to read. */
.hero__end {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}
.hero .hero__stage {
  align-self: flex-start;
  width: min(100%, 440px);
  height: auto;
  padding: 10px;
}
.hero .hero__stage :deep(.sticker) {
  width: 100%;
  max-width: 420px;
  max-height: 170px;
  filter: none;
}
/* The sticker is an image to a screen reader: its text is read from here. */
.hero__said {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
.hero__side {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  color: var(--tds-ink-2);
  font: 500 13.5px/1 var(--admin-font);
}
.hero__matched {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--tds-ok);
  font-weight: 600;
}
.hero__matched i {
  font-size: 11px;
}
.hero__foot {
  display: flex;
  flex: none;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 14px;
  color: var(--tds-ink-2);
  font-size: 13.5px;
}
.hero__foot span:first-child {
  font-variant-numeric: tabular-nums;
}
.hero__warn {
  color: var(--tds-danger);
}
.hero__link {
  min-height: 40px;
  padding: 0 10px;
  border-radius: 9px;
  color: var(--tds-accent-ink);
  font-weight: 600;
  cursor: pointer;
}
.hero__link:hover {
  background: var(--admin-accent-tint);
}
.hero__link:focus-visible {
  outline: 2px solid var(--tds-accent);
  outline-offset: 2px;
}
@media (max-width: 699.98px) {
  .hero {
    padding: 14px;
  }
  .hero__no {
    font-size: 48px;
  }
  .hero__act {
    width: 100%;
  }
  .hero__ends {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
