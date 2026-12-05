<script setup lang="ts">
import { onUnmounted, ref, watch } from 'vue';
import Button from 'primevue/button';
import InputText from 'primevue/inputtext';
import { api } from '@/api/client';
import { useLatestResource } from '@/composables/latestResource';
import type { Template } from '@/api/types';

type Material = {
  sku: string; printer_type: string; cut_type: string; supported: boolean; limitation: string;
  rows: number; columns: number; page_width_mm: number; page_height_mm: number;
  print_width_mm: number; print_height_mm: number; gap_mm: number; pitch_mm: number;
};
type Detail = { material: Material; geometry: Partial<Template> | null };
const props = defineProps<{
  sku: string;
  enabled: boolean;
  /** Why a layout cannot be applied right now, shown beside the disabled buttons. */
  disabledReason?: string;
}>();
const emit = defineEmits<{ apply: [geometry: Partial<Template>] }>();
const query = ref('');
const showResults = ref(true);
const results = useLatestResource<{ items: Material[]; total: number }>();
const selected = useLatestResource<Detail>();
function search() {
  showResults.value = true;
  return results.run(() => api.get(`/api/materials?q=${encodeURIComponent(query.value)}&limit=30`));
}
async function choose(sku: string) {
  await selected.run(() => api.get(`/api/materials/${encodeURIComponent(sku)}`));
  if (selected.data.value) showResults.value = false;
}
watch(() => props.sku, sku => {
  if (sku) { query.value = sku; choose(sku); }
  else selected.clear();
}, { immediate: true });
function apply(layout: boolean) {
  const g = selected.data.value?.geometry;
  if (!g || !props.enabled) return;
  if (layout) emit('apply', g);
  else emit('apply', { material_sku: g.material_sku, bytes_per_row: g.bytes_per_row,
    height: g.height, media_height_mm: g.media_height_mm, media_gap_mm: g.media_gap_mm });
}
onUnmounted(() => { results.clear(); selected.clear(); });
</script>

<template>
  <fieldset class="material-picker">
    <legend class="material-legend">Material catalog</legend>
    <p class="material-lead">Enter the full part number from the roll.</p>
    <div class="material-search">
      <InputText name="material_part_number" v-model="query" aria-label="Material part number" placeholder="e.g. R200X150V1T" fluid @keydown.enter.prevent="search" />
      <Button label="Find material" icon="pi pi-search" severity="secondary" :loading="results.loading.value" @click="search" />
    </div>
    <p v-if="results.error.value || selected.error.value" role="alert" class="material-error">{{ results.error.value || selected.error.value }}</p>
    <div v-if="results.data.value && showResults" class="material-results">
      <p class="material-count">{{ results.data.value.items.length }} shown / {{ results.data.value.total }} found</p>
      <div class="material-options">
        <button v-for="item in results.data.value.items" :key="item.sku" type="button" class="material-option" @click="choose(item.sku)">
          <span class="material-option__sku">{{ item.sku }}</span>
          <span class="material-option__meta">{{ item.printer_type }} · {{ item.columns }} per row · {{ item.supported ? 'Layout available' : 'Reference only' }}</span>
        </button>
      </div>
    </div>
    <p v-if="selected.loading.value" class="material-count" role="status">Loading material…</p>
    <button v-if="results.data.value && !showResults" type="button" class="material-again" @click="showResults = true">Choose another result ({{ results.data.value.total }})</button>
    <div v-if="selected.data.value" class="material-selection">
      <div class="material-selection__head">
        <strong>{{ selected.data.value.material.sku }}</strong>
        <span class="material-state" :data-applied="sku === selected.data.value.material.sku">{{ sku === selected.data.value.material.sku ? 'Applied to draft' : 'Not applied' }}</span>
      </div>
      <dl class="material-facts">
        <div><dt>Page / carrier</dt><dd>{{ selected.data.value.material.page_width_mm }} × {{ selected.data.value.material.page_height_mm }} mm</dd></div>
        <div><dt>Print area per label</dt><dd>{{ selected.data.value.material.print_width_mm }} × {{ selected.data.value.material.print_height_mm }} mm</dd></div>
        <div><dt>Gap</dt><dd>{{ selected.data.value.material.gap_mm }} mm</dd></div>
        <div><dt>Feed pitch</dt><dd>{{ selected.data.value.material.pitch_mm }} mm</dd></div>
      </dl>
      <p v-if="!selected.data.value.material.supported" class="material-warn">{{ selected.data.value.material.limitation }}</p>
      <template v-else>
        <p v-if="!enabled" class="material-warn" role="status">{{ disabledReason || 'Printer setup required — set the default printer’s model in Printers.' }}</p>
        <!-- A draft with no material yet needs the whole layout; one that is
             already laid out is usually only being re-sized. -->
        <div class="material-actions">
          <Button :disabled="!enabled" label="Apply sizes only" size="small" :severity="sku ? undefined : 'secondary'" :outlined="!sku" @click="apply(false)" />
          <Button :disabled="!enabled" label="Apply full layout" size="small" :severity="sku ? 'secondary' : undefined" :outlined="!!sku" @click="apply(true)" />
        </div>
        <p class="material-count">Sizes only keeps your text positions. Full layout also replaces text areas and padding.</p>
      </template>
    </div>
  </fieldset>
</template>

<style scoped>
.material-picker { display: grid; gap: 12px; min-width: 0; margin: 0; padding: 0; border: 0; }
/* The group this sits in already says "Material": the legend stays for a
   screen reader and is not drawn a second time. */
.material-legend { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.material-lead { margin: 0; font-size: 13.5px; color: var(--tds-ink-2); }
.material-search { display: flex; gap: 8px; }
.material-search > :first-child { min-width: 0; flex: 1; }
.material-search > :last-child { flex-shrink: 0; }
.material-error { margin: 0; font-size: 13.5px; color: var(--tds-danger); }
.material-warn { margin: 0; font-size: 13.5px; color: var(--tds-warn); }
.material-count { margin: 0; font-size: 12.5px; color: var(--tds-ink-3); }
.material-results { display: grid; gap: 6px; }
.material-options { max-height: 11.5rem; overflow-y: auto; border: 1px solid var(--tds-glass-edge); border-radius: var(--admin-radius-control, 8px); background: var(--tds-glass-sunken); }
.material-option { display: block; width: 100%; padding: 8px 12px; border-top: 1px solid var(--tds-glass-edge); text-align: left; cursor: pointer; }
.material-option:first-child { border-top: 0; }
.material-option:hover { background: var(--admin-accent-tint); }
.material-option:focus-visible, .material-again:focus-visible { outline: 2px solid var(--tds-accent); outline-offset: -2px; }
.material-option__sku { display: block; font-size: 14px; font-weight: 600; color: var(--tds-ink); font-variant-numeric: tabular-nums; }
.material-option__meta { display: block; font-size: 12.5px; color: var(--tds-ink-3); }
.material-again { justify-self: start; min-height: 32px; font-size: 13.5px; font-weight: 500; color: var(--tds-accent-ink); text-decoration: underline; text-underline-offset: 4px; cursor: pointer; }
.material-selection { display: grid; gap: 12px; border-top: 1px solid var(--tds-glass-edge); padding-top: 12px; }
.material-selection__head { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 4px 12px; color: var(--tds-ink); font-variant-numeric: tabular-nums; }
.material-state { font-size: 12.5px; color: var(--tds-ink-3); }
.material-state[data-applied="true"] { color: var(--tds-ok); font-weight: 600; }
.material-facts { display: grid; grid-template-columns: 1fr 1fr; gap: 8px 12px; margin: 0; font-size: 13.5px; }
.material-facts dt { font-size: 12.5px; color: var(--tds-ink-3); }
.material-facts dd { margin: 1px 0 0; color: var(--tds-ink); font-variant-numeric: tabular-nums; }
.material-actions { display: flex; flex-wrap: wrap; gap: 8px; }
@media (max-width: 540px) { .material-search { flex-direction: column; } }
@media (pointer: coarse), (max-width: 1100px) {
  .material-option { min-height: 44px; }
  .material-again { min-height: 44px; }
}
</style>
