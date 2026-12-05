<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { calibrationPending } from '@/data/templateEditorSafety';
import { api } from '@/api/client';
import type { Printer } from '@/api/types';
const props = defineProps<{ printer?: Printer; sku: string; testing: boolean }>();
const emit = defineEmits<{ saved: [Printer]; test: []; state: [state: { dirty: boolean; busy: boolean }] }>();
const x = ref(0), y = ref(0), measuredX = ref(0), measuredY = ref(0);
const busy = ref(false), error = ref(''), message = ref('');
const enabled = computed(() => !!props.sku && !!props.printer && props.printer.model !== 'custom' && ['jscript', 'ezpl'].includes(props.printer.protocol));
const saved = computed(() => props.printer?.material_calibrations?.[props.sku] ?? { x_mm: 0, y_mm: 0 });
const dirty = computed(() => x.value !== saved.value.x_mm || y.value !== saved.value.y_mm);
const pending = computed(() => calibrationPending(x.value, y.value, saved.value.x_mm, saved.value.y_mm, measuredX.value, measuredY.value));
watch([pending, busy], () => emit('state', { dirty: pending.value, busy: busy.value }), { immediate: true, flush: 'sync' });
watch(() => [props.printer?.id, props.sku, saved.value.x_mm, saved.value.y_mm], () => {
  x.value = saved.value.x_mm; y.value = saved.value.y_mm;
  measuredX.value = 0; measuredY.value = 0; error.value = ''; message.value = '';
}, { immediate: true });
function correctMeasured() {
  if (![x.value, y.value, measuredX.value, measuredY.value].every(v => typeof v === 'number' && Number.isFinite(v))) { error.value = 'Enter a number for both measured displacements.'; return; }
  const nextX = Math.round((x.value - measuredX.value) * 100) / 100;
  const nextY = Math.round((y.value - measuredY.value) * 100) / 100;
  if (![nextX,nextY].every(v => Number.isFinite(v) && Math.abs(v) <= 5)) { error.value = 'Correction must be within ±5 mm. Check material and feed settings.'; return; }
  x.value = nextX; y.value = nextY; measuredX.value = 0; measuredY.value = 0; error.value = '';
}
async function save() {
  if (busy.value || props.testing || !props.printer || !enabled.value) return;
  if (![x.value,y.value].every(v => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 5)) { error.value = 'Enter corrections between −5 and +5 mm.'; return; }
  busy.value = true; error.value = ''; message.value = '';
  const printerId = props.printer.id, sku = props.sku;
  try {
    const result = await api.put<Printer>(`/api/printers/${printerId}/calibration/${encodeURIComponent(sku)}`, { x_mm: x.value, y_mm: y.value });
    emit('saved', result);
    if (props.printer?.id === printerId && props.sku === sku) message.value = 'Calibration saved. Print another test to verify alignment.';
  } catch (e) { if (props.printer?.id === printerId && props.sku === sku) error.value = e instanceof Error ? e.message : String(e); }
  finally { busy.value = false; }
}
</script>
<template>
  <details class="calibration-panel">
    <summary><span class="calibration-title">Printer & material calibration</span><span class="calibration-state">{{ pending ? 'Unsaved correction or measurement' : enabled ? `${printer?.name}: X ${saved.x_mm} mm, Y ${saved.y_mm} mm` : 'Needs a catalog material and a Panduit printer' }}</span></summary>
    <p v-if="!enabled">Select a catalog material and a Panduit printer model to calibrate this pair.</p>
    <template v-else>
      <p><strong>{{ printer?.name }} · {{ sku }}</strong><br>Shared by all templates using this printer and material. Saved separately from the template.</p>
      <ol><li>Load the matching roll and send one test label.</li><li>Compare the text position with the carrier preview; measure the displacement in mm.</li><li>Save the opposite correction and print again to verify.</li></ol>
      <div class="calibration-fields">
        <label>X correction · mm<input name="calibration_x" v-model.number="x" type="number" min="-5" max="5" step="0.01" :disabled="busy || testing"></label>
        <label>Y correction · mm<input name="calibration_y" v-model.number="y" type="number" min="-5" max="5" step="0.01" :disabled="busy || testing"></label>
      </div>
      <p>Positive X moves right; positive Y moves down in the carrier view. Corrections are limited to ±5 mm.</p>
      <details class="calibration-measure"><summary>Calculate from a measured displacement</summary>
        <div class="calibration-fields">
          <label>Printed too far right · mm<input name="calibration_measuredX" v-model.number="measuredX" type="number" step="0.01" :disabled="busy || testing"></label>
          <label>Printed too far down · mm<input name="calibration_measuredY" v-model.number="measuredY" type="number" step="0.01" :disabled="busy || testing"></label>
        </div>
        <p>Use negative values for left/up. Measure from the latest test with the saved correction.</p>
        <button type="button" :disabled="dirty || busy || testing" @click="correctMeasured">Calculate correction</button>
      </details>
      <div class="calibration-actions">
        <button type="button" :disabled="busy || testing || pending" @click="emit('test')">{{ testing ? 'Sending…' : 'Send test print' }}</button>
        <button type="button" class="calibration-save" :disabled="busy || testing || !dirty" @click="save">{{ busy ? 'Saving…' : 'Save calibration' }}</button>
        <button type="button" :disabled="busy || testing" @click="x = 0; y = 0">Reset to zero</button>
        <button type="button" :disabled="busy || testing || !pending" @click="x = saved.x_mm; y = saved.y_mm; measuredX = 0; measuredY = 0">Discard correction changes</button>
      </div>
      <p v-if="pending">Calculate and save the correction, or discard changes, before testing. The preview shows the saved profile.</p>
      <p v-if="error" role="alert" class="calibration-error">{{ error }}</p>
      <p v-if="message" role="status" class="calibration-ok">{{ message }}</p>
    </template>
  </details>
</template>
<style scoped>
.calibration-panel { min-width:0; border:1px solid var(--tds-glass-edge); border-radius:14px; padding:0 16px; color:var(--tds-ink-2); font-size:13.5px; }
.calibration-panel[open] { padding-bottom:16px; }
summary { display:flex; align-items:center; gap:10px; cursor:pointer; }
summary::-webkit-details-marker { display:none; }
summary::before { content:""; flex:none; width:7px; height:7px; margin:0 2px 0 3px; border-right:2px solid currentColor; border-bottom:2px solid currentColor; transform:rotate(-45deg); transition:transform .15s; }
details[open] > summary::before { transform:rotate(45deg); }
.calibration-panel > summary { flex-wrap:wrap; min-height:52px; padding:8px 0; }
.calibration-title { font-size:15px; font-weight:600; color:var(--tds-ink); }
.calibration-state { margin-left:auto; font-size:13px; color:var(--tds-ink-3); font-variant-numeric:tabular-nums; }
.calibration-measure { border-top:1px solid var(--tds-glass-edge); }
.calibration-measure > summary { min-height:40px; font-weight:500; }
p, ol { margin:10px 0; line-height:1.5; } ol { padding-left:20px; list-style:decimal; }
p strong { color:var(--tds-ink); font-variant-numeric:tabular-nums; }
.calibration-fields { display:grid; grid-template-columns:1fr 1fr; gap:10px; margin:10px 0; }
label { display:grid; gap:5px; font-size:13px; font-weight:500; min-width:0; }
input { display:block; width:100%; min-width:0; min-height:36px; border:1px solid var(--admin-field-edge); border-radius:var(--admin-radius-control, 8px); padding:0 10px; background:var(--tds-glass-sunken); color:var(--tds-ink); font:inherit; font-size:14px; font-weight:400; font-variant-numeric:tabular-nums; }
input:hover { border-color:var(--admin-field-edge-hover); } input:disabled { color:var(--tds-ink-3); background:var(--admin-press); }
button { min-height:36px; border:1px solid var(--admin-field-edge); background:var(--tds-glass); color:var(--tds-ink); border-radius:var(--admin-radius-control, 8px); padding:0 12px; font:inherit; font-size:14px; font-weight:500; cursor:pointer; }
button:hover:not(:disabled) { background-image:linear-gradient(var(--admin-hover) 0 0); border-color:var(--admin-field-edge-hover); }
button:disabled { opacity:.5; cursor:default; }
.calibration-save:not(:disabled) { border-color:var(--tds-accent-edge); background:var(--tds-accent-soft); color:var(--tds-accent-ink); }
.calibration-actions { display:flex; flex-wrap:wrap; gap:8px; margin-top:12px; }
.calibration-error { color:var(--tds-danger); } .calibration-ok { color:var(--tds-ok); }
:focus-visible { outline:2px solid var(--tds-accent); outline-offset:2px; }
@media (prefers-reduced-motion: reduce) { summary::before { transition:none; } }
@media (max-width:420px) { .calibration-state { margin-left:0; flex-basis:100%; padding-left:22px; } }
@media (pointer: coarse), (max-width:1100px) { button, input { min-height:44px; } summary, .calibration-measure > summary { min-height:44px; } }
</style>
