<script setup lang="ts">
/**
 * A row's "Sticker": the real sticker, on demand. Both rendered ends (loaded
 * through the shared queue of two when the sheet opens), the material and
 * "Template preview" notes, "Retry preview", the label's text, and where it
 * comes from ("Trunk 7 · Leg 1 · Nscale / 8k&16k / 16K-EW-LS · Sheet:12").
 * The footer carries the row's one action, so the label can be added from
 * here. A side panel on wide screens, a bottom sheet on narrow ones (OpSheet).
 */
import { computed } from "vue";
import type { SearchHit } from "@/api/types";
import OpSheet from "@/components/operator/OpSheet.vue";
import AddAction from "@/components/print/AddAction.vue";
import StickerStage from "@/components/print/StickerStage.vue";
import { useLabelPreview } from "@/composables/useLabelPreview";
import { labelSides, rowLead, type RowAction, type RowNote } from "@/data/findPane";
import { trunkCaption, type TrunkMode } from "@/data/trunks";

const visible = defineModel<boolean>("visible", { required: true });
const props = defineProps<{
  hit: SearchHit | null;
  action: RowAction | null;
  /** The row's note: why the last add failed ("Not added: …"), or a hint. */
  note?: RowNote | null;
}>();
const emit = defineEmits<{ add: [trunk: TrunkMode]; copy: []; stepDown: []; resolve: []; legOnly: []; hide: [] }>();

const sticker = useLabelPreview(() => (visible.value ? props.hit?.label_id : null));
const lead = computed(() => (props.hit ? rowLead(props.hit) : null));
const name = computed(() => lead.value?.cable || lead.value?.title || "");
const title = computed(() => (name.value ? `Sticker ${name.value}` : "Sticker"));
const sides = computed(() => (props.hit ? labelSides(props.hit, { both: true }).sides : []));
const source = computed(() => {
  const h = props.hit;
  if (!h) return "";
  const where = [h.project_name, h.data_hall_name, h.discipline_name].filter(Boolean).join(" / ");
  return [trunkCaption(h), where, h.sheet_name ? `${h.sheet_name}:${h.row_idx}` : ""].filter(Boolean).join(" · ");
});
const material = computed(() => {
  const p = sticker.preview.value;
  if (!p) return "";
  const size = p.material ? `${p.material.width_mm.toFixed(1)} × ${p.material.height_mm.toFixed(1)} mm each` : "Text area preview";
  return `${p.material_sku || "Custom material"} · ${size}`;
});

function onShow() {
  // A sheet opened again for the same label reloads by itself (useLabelPreview).
  if (!sticker.preview.value && !sticker.loading.value) void sticker.load();
}
</script>

<template>
  <OpSheet v-model:visible="visible" :title="title" :description="source" width="30rem" @show="onShow" @hide="emit('hide')">
    <div v-if="hit" class="sheet">
      <section v-for="side in sides" :key="side.caption" class="sheet__end">
        <h3 class="sheet__side">
          {{ side.caption }}<span v-if="side.matched" class="sheet__matched"><i class="pi pi-check" aria-hidden="true" />Matched</span>
        </h3>
        <StickerStage
          class="sheet__stage"
          :preview="sticker.preview.value"
          :side="side.caption === 'Left end' ? 'Left' : 'Right'"
          :text="side.caption === 'Left end' ? hit.left_text : hit.right_text"
          :matched="side.matched"
          :loading="sticker.loading.value"
        />
        <div class="lt">
          <div v-for="(line, i) in side.lines" :key="i" class="lt__line">
            <template v-for="(part, j) in line" :key="j"><mark v-if="part.mark">{{ part.text }}</mark><template v-else>{{ part.text }}</template></template>
          </div>
        </div>
      </section>
      <p v-if="sticker.error.value" class="sheet__error" role="status">
        <span>Preview unavailable: {{ sticker.error.value }} Label text is shown.</span>
        <button type="button" class="sheet__link" @click="sticker.load()">Retry preview</button>
      </p>
      <p v-else-if="sticker.preview.value" class="sheet__notes">
        <span>{{ material }}</span>
        <span v-if="sticker.preview.value.template_only">Template preview. Printer calibration is applied when printing.</span>
        <span v-if="sticker.preview.value.stock">Ink is shown where it will print on the label.</span>
      </p>
      <p v-else class="sheet__notes" role="status">Preparing sticker preview…</p>
    </div>
    <template v-if="hit && action" #footer>
      <p v-if="note || action.reason" class="sheet__note" :class="`sheet__note--${note?.tone ?? 'info'}`" :role="note?.tone === 'danger' ? 'alert' : 'status'">
        <span>{{ note?.text ?? action.reason }}</span>
        <button v-if="note?.legOnly" type="button" class="sheet__link" @click="emit('legOnly')">Add the leg only</button>
      </p>
      <AddAction
        class="sheet__act"
        :action="action"
        :name="name"
        long
        @add="(t) => emit('add', t)"
        @copy="emit('copy')"
        @step-down="emit('stepDown')"
        @resolve="emit('resolve')"
      />
    </template>
  </OpSheet>
</template>

<style scoped>
.sheet {
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.sheet__end {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.sheet__side {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  color: var(--tds-ink-2);
  font: 500 13.5px/1 var(--admin-font);
}
.sheet__matched {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--tds-ok);
  font-weight: 600;
}
.sheet__matched i {
  font-size: 11px;
}
.sheet__stage {
  height: 220px;
}
.lt {
  color: var(--tds-ink);
  font: 500 var(--op-label, 14px) / var(--op-label-lh, 20px) var(--op-mono);
  overflow-wrap: anywhere;
}
.lt__line {
  white-space: pre-wrap;
}
.lt mark {
  margin: 0 -2px;
  padding: 0 2px;
  border-radius: 4px;
  background: var(--admin-accent-tint-strong);
  color: inherit;
}
.sheet__notes,
.sheet__error {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 14px;
  margin: 0;
  color: var(--tds-ink-2);
  font-size: 13.5px;
}
.sheet__error span {
  color: var(--tds-danger);
}
.sheet__link {
  min-height: 44px;
  padding: 0 10px;
  border-radius: 9px;
  color: var(--tds-accent-ink);
  font-weight: 600;
  cursor: pointer;
}
.sheet__link:focus-visible {
  outline: 2px solid var(--tds-accent);
  outline-offset: 2px;
}
.sheet__act {
  flex: 1 1 auto;
}
.sheet__note {
  display: flex;
  flex: 1 1 100%;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 12px;
  margin: 0;
  padding: 6px 10px;
  border-radius: 10px;
  font-size: 13.5px;
  line-height: 1.35;
}
.sheet__note--danger {
  background: var(--tds-danger-soft);
  color: var(--tds-danger);
  font-weight: 600;
}
.sheet__note--info {
  background: var(--tds-glass-sunken);
  color: var(--tds-ink-2);
}
</style>
