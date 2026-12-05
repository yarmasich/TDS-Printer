<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import fontCatalog from '@/data/fontCatalog.json';
import { clampMinimumFont } from '@/data/templateEditorSafety';
import { boundedNumber } from '@/data/numericInput';
import type { Template } from '@/api/types';
const props = defineProps<{ model: Omit<Template, 'id'> }>();
const fontFamilies = Object.keys(fontCatalog);
const fontStyles = computed(() => (fontCatalog as Record<string, string[]>)[props.model.font_name] ?? ['Regular']);
watch(() => props.model.font_name, () => {
  if (!fontStyles.value.includes(props.model.font_style)) props.model.font_style = 'Regular';
}, { immediate: true });
watch(() => [props.model.left_pt, props.model.right_pt], () => {
  props.model.min_font_pt = clampMinimumFont(props.model.min_font_pt, props.model.left_pt, props.model.right_pt);
}, { flush: 'sync' });
const units = ref('mm');
const linked = ref(false);
const step = () => units.value === 'mm' ? 0.1 : 1;
const positionKeys = ['gap_top','gap_bottom','gap_left','gap_right','left_offset','right_offset'] as const;
type PositionKey = typeof positionKeys[number];
const labels = ['Top inset','Bottom inset','Left inset','Right inset','Left vertical shift','Right vertical shift'];
function display(key: PositionKey) { return Number((props.model[key] * (units.value === 'mm' ? 25.4 / 300 : 1)).toFixed(3)); }
function position(key: PositionKey, e: Event) {
  const value = (e.target as HTMLInputElement).valueAsNumber;
  if (Number.isFinite(value)) props.model[key] = value * (units.value === 'mm' ? 300 / 25.4 : 1);
  (e.target as HTMLInputElement).value = String(display(key));
}
function size(side: 'left_pt'|'right_pt', value: number) {
  if (!Number.isFinite(value)) return;
  props.model[side] = Math.max(1, Math.min(72, value));
  if (linked.value) props.model.left_pt = props.model.right_pt = props.model[side];
}
function sizeInput(side: 'left_pt'|'right_pt', e: Event) {
  const input = e.target as HTMLInputElement;
  size(side, input.valueAsNumber);
  input.value = String(props.model[side]);
}
function spacingInput(key: 'min_font_pt' | 'letter_spacing_px' | 'line_spacing_px', e: Event) {
  const input = e.target as HTMLInputElement;
  if (key === 'line_spacing_px' && input.value === '') { props.model[key] = null; return; }
  const max = key === 'min_font_pt' ? Math.min(props.model.left_pt, props.model.right_pt) : key === 'letter_spacing_px' ? 20 : 100;
  props.model[key] = boundedNumber(input.valueAsNumber, props.model[key] ?? 0, key === 'min_font_pt' ? 1 : 0, max);
  input.value = String(props.model[key]);
}
function reset() { Object.assign(props.model, { font_name:'Microsoft Sans Serif',font_style:'Regular',left_pt:7,right_pt:7,h_align:'CENTER',v_align:'CENTER',scale_x:1,left_offset:0,right_offset:0,auto_fit:false,min_font_pt:4,letter_spacing_px:0,line_spacing_px:null }); }
</script>
<template>
  <section class="type-panel" aria-label="Typography">
    <label class="type-font">Font family<select name="typography_font_name" v-model="model.font_name"><option v-for="family in fontFamilies" :key="family">{{ family }}</option></select></label>
    <div class="type-row" role="group" aria-label="Font style">
      <label class="type-style">Style<select name="typography_font_style" v-model="model.font_style"><option v-for="style in fontStyles" :key="style">{{ style }}</option></select></label>
      <label class="type-link"><input type="checkbox" name="typography_linked" v-model="linked" @change="linked && (model.right_pt = model.left_pt)" /> Link sizes</label>
    </div>
    <div class="type-grid type-sizes">
      <label v-for="side in (['left_pt','right_pt'] as const)" :key="side">{{ side === 'left_pt' ? 'Left size · pt' : 'Right size · pt' }}
        <div class="type-stepper"><button type="button" :aria-label="side === 'left_pt' ? 'Decrease left font size' : 'Decrease right font size'" @click="size(side, model[side] - .5)">−</button><input type="number" :name="`typography_${side}`" min="1" max="72" step="0.5" :aria-label="side === 'left_pt' ? 'Left font size' : 'Right font size'" :value="model[side]" @change="sizeInput(side, $event)" /><button type="button" :aria-label="side === 'left_pt' ? 'Increase left font size' : 'Increase right font size'" @click="size(side, model[side] + .5)">+</button></div>
      </label>
    </div>
    <div class="type-row type-presets" role="group" aria-label="Font size presets"><span>Both labels</span><button v-for="pt in [5,6,7,8,10,12]" :key="pt" type="button" :aria-label="`${pt} pt on both labels`" @click="model.left_pt = model.right_pt = pt">{{ pt }}</button></div>
    <div class="type-grid">
      <label class="type-link"><input type="checkbox" name="typography_auto_fit" v-model="model.auto_fit" /> Auto-fit</label>
      <label>Minimum size · pt<input type="number" name="typography_min_font_pt" :value="model.min_font_pt" @change="spacingInput('min_font_pt', $event)" min="1" :max="Math.min(model.left_pt, model.right_pt)" step="0.5" :disabled="!model.auto_fit" /></label>
    </div>
    <p v-if="model.auto_fit" class="type-help">Sizes above are maximums. Each label shrinks independently, down to the minimum. Text that still cannot fit is rejected.</p>
    <div class="type-grid">
      <label>Horizontal<select name="typography_h_align" v-model="model.h_align"><option value="LEFT">Left</option><option value="CENTER">Center</option><option value="RIGHT">Right</option></select></label>
      <label>Vertical<select name="typography_v_align" v-model="model.v_align"><option value="TOP">Top</option><option value="CENTER">Middle</option><option value="BOTTOM">Bottom</option></select></label>
    </div>
    <label>Character width · {{ Math.round(model.scale_x * 100) }}%<input type="range" name="typography_scale_x" v-model.number="model.scale_x" min="1" max="1.5" step="0.01" aria-label="Character width" /></label>
    <label class="type-link"><input type="checkbox" name="typography_mirror_legend" v-model="model.mirror_legend" /> Repeat text rotated 180° for wrap reading</label>
    <details class="type-spacing"><summary>Line & character spacing</summary>
      <div class="type-grid">
        <label>Character gap · px<input type="number" name="typography_letter_spacing_px" :value="model.letter_spacing_px" @change="spacingInput('letter_spacing_px', $event)" min="0" max="20" step="0.5" /></label>
        <label>Line gap · px<input type="number" name="typography_line_spacing_px" :value="model.line_spacing_px ?? ''" min="0" max="100" step="0.5" placeholder="Auto" @change="spacingInput('line_spacing_px', $event)" /></label>
      </div>
      <p class="type-help">300 dpi design pixels. Blank line gap keeps automatic spacing; 0 adds no gap between line boxes. Character gap adds space without stretching glyphs.</p>
    </details>
    <details><summary>Position & spacing <select name="typography_units" v-model="units" aria-label="Position units" @click.stop><option value="mm">mm</option><option value="px">px @ 300 dpi</option></select></summary>
      <div class="type-grid"><label v-for="(key, i) in positionKeys" :key="key">{{ labels[i] }}<input type="number" :name="`typography_${key}`" :aria-label="`${labels[i]} in ${units}`" :step="step()" :value="display(key)" @change="position(key, $event)" /></label></div>
      <p class="type-help">Insets shrink each text area from its edges; shifts move the text up or down inside it.</p>
    </details>
    <div class="type-foot"><button type="button" @click="reset" title="Back to Microsoft Sans Serif Regular 7 pt, centred, 100% width, no auto-fit, spacing or vertical shifts">Reset typography</button></div>
  </section>
</template>
<style scoped>
.type-panel { display:grid; gap:12px; font-size:13.5px; color:var(--tds-ink-2); }
.type-row,summary { display:flex; gap:10px; align-items:center; }
.type-row { align-items:flex-end; }
.type-row .type-style { flex:1; min-width:0; }
.type-panel label { display:grid; gap:5px; font-size:13px; font-weight:500; color:var(--tds-ink-2); min-width:0; }
.type-panel select,.type-panel input[type=number] { width:100%; min-width:0; min-height:36px; padding:0 10px; border:1px solid var(--admin-field-edge); border-radius:var(--admin-radius-control, 8px); background:var(--tds-glass-sunken); color:var(--tds-ink); font:inherit; font-size:14px; font-weight:400; font-variant-numeric:tabular-nums; }
.type-panel select:hover,.type-panel input[type=number]:hover { border-color:var(--admin-field-edge-hover); }
.type-panel input:disabled { color:var(--tds-ink-3); background:var(--admin-press); }
.type-panel button { min-height:36px; padding:0 11px; border:1px solid var(--admin-field-edge); border-radius:var(--admin-radius-control, 8px); background:var(--tds-glass); color:var(--tds-ink); cursor:pointer; font:inherit; font-size:14px; font-weight:500; }
.type-panel button:hover { background-image:linear-gradient(var(--admin-hover) 0 0); border-color:var(--admin-field-edge-hover); }
.type-grid { display:grid; grid-template-columns:1fr 1fr; gap:10px; align-items:end; } .type-stepper { display:flex; gap:4px; } .type-stepper input { text-align:center; }
.type-panel .type-link { display:flex; align-items:center; gap:8px; min-height:36px; font-weight:400; color:var(--tds-ink); cursor:pointer; }
.type-link input { width:18px; height:18px; flex:none; accent-color:var(--tds-accent-ink); }
.type-presets { align-items:center; flex-wrap:wrap; justify-content:flex-start; gap:6px; } .type-presets span { font-size:13px; color:var(--tds-ink-3); margin-right:4px; } .type-presets button { min-width:36px; padding:0 8px; font-variant-numeric:tabular-nums; }
details { border-top:1px solid var(--tds-glass-edge); }
summary { cursor:pointer; padding:10px 0; font-size:13.5px; font-weight:500; color:var(--tds-ink-2); } summary:hover { color:var(--tds-ink); }
summary::before { content:""; flex:none; width:7px; height:7px; margin:0 2px 0 3px; border-right:2px solid currentColor; border-bottom:2px solid currentColor; transform:rotate(-45deg); transition:transform .15s; }
details[open] > summary::before { transform:rotate(45deg); }
summary::-webkit-details-marker { display:none; }
summary select { width:auto!important; margin-left:auto; }
@media (prefers-reduced-motion: reduce) { summary::before { transition:none; } }
details[open] { padding-bottom:4px; } details .type-help { margin-top:8px; }
.type-panel :focus-visible { outline:2px solid var(--tds-accent); outline-offset:2px; } input[type=range] { width:100%; accent-color:var(--tds-accent-ink); }
.type-sizes .type-stepper { display:grid; grid-template-columns:36px minmax(0, 1fr) 36px; }
.type-sizes .type-stepper button { padding:0; font-size:16px; }
.type-sizes .type-stepper input { padding:0 4px; appearance:textfield; -moz-appearance:textfield; }
.type-sizes input::-webkit-inner-spin-button, .type-sizes input::-webkit-outer-spin-button { -webkit-appearance:none; margin:0; }
.type-help { margin:0; font-size:12.5px; font-weight:400; color:var(--tds-ink-3); line-height:1.45; }
.type-foot { display:flex; justify-content:flex-end; padding-top:10px; border-top:1px solid var(--tds-glass-edge); }
.type-foot button { color:var(--tds-ink-2); }
@media (pointer: coarse), (max-width: 1100px) {
  .type-panel button, .type-panel select, .type-panel input[type=number] { min-height:44px; }
  .type-sizes .type-stepper { grid-template-columns:44px minmax(0,1fr) 44px; }
  .type-presets button { min-width:44px; }
  .type-panel .type-link { min-height:44px; }
  .type-panel input[type=range] { min-height:44px; }
  summary { min-height:44px; }
}
@media(max-width:480px) { .type-sizes { grid-template-columns:1fr; } }
</style>
