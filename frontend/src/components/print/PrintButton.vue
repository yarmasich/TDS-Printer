<script setup lang="ts">
/**
 * The batch's one sending control, in whatever shape the moment needs
 * (data/batchPane.ts footerView):
 *
 *   button     "Print 12 labels" / "to Printer Test 150", the act in two lines
 *   question   "Print 137 labels?" with Cancel and "Print 137" (an unusual batch)
 *   progress   "Sending 5 of 12" / "to Printer Test 150", a bar, "Still sending…"
 *   choosing   "Choose a printer" while the group above asks for one
 *   badge      "Scan your badge" while the badge step is open
 *   offline    no answer from the print server: Print, off, with that reason
 *   held       every destination faulted: the remedy, "Check again", a quiet "Send anyway";
 *              for the printer the notice row speaks of, one short line only (its
 *              sentence and "Check again" are the notice row's, owner decision 7)
 *
 * It only emits; the pane calls useBatchPrint through the print session, so
 * every print goes through run() and its guards. Two rules of its own:
 * a held key does not press it again (key repeat is refused), and after its
 * words change it ignores input for CONFIRM_INERT_MS, so a finger that was on
 * its way to something else does not print.
 */
import { computed, watch } from "vue";
import type { FooterView } from "@/data/batchPane";
import { holdView, inertGate, shortcutLabel } from "@/data/batchPane";

const props = defineProps<{
  footer: FooterView;
  /** Desk: show the Ctrl+Enter hint. */
  desk?: boolean;
  checking?: (printerId: number) => boolean;
  /** The printer whose fault the notice row states (it is said once). */
  noticed?: number | null;
}>();

const emit = defineEmits<{
  print: [];
  confirm: [];
  cancel: [];
  checkAgain: [printerIds: number[]];
  sendAnyway: [];
  /** Kiosk leftovers: go to their question. */
  review: [];
}>();

const gate = inertGate();
const shortcut = shortcutLabel(typeof navigator === "undefined" ? "" : navigator.platform || navigator.userAgent);
const state = computed(() => (props.footer.kind === "button" ? props.footer.state : null));
const words = computed(() => (state.value ? `${state.value.title}|${state.value.sub}` : props.footer.kind));
watch(words, () => gate.arm());

const off = computed(() => !state.value || state.value.disabled);
const hold = computed(() => (props.footer.kind === "held" ? holdView(props.footer.holds, props.noticed) : null));
const heldIds = computed(() => hold.value?.checkIds ?? []);
const checkingHeld = computed(() => heldIds.value.some((id) => props.checking?.(id)));
const percent = computed(() =>
  props.footer.kind === "progress" && props.footer.total ? Math.round((props.footer.done / props.footer.total) * 100) : 0,
);

function press() {
  const s = state.value;
  if (!s || s.disabled || !gate.open()) return;
  if (s.kind === "leftover") emit("review");
  else emit("print");
}

/** The question's confirm and "Send anyway" take the button's place: inert for 600 ms as well. */
function confirmQuestion() {
  if (gate.open()) emit("confirm");
}
function sendAnyway() {
  if (gate.open()) emit("sendAnyway");
}

/** A held Enter or Space repeats; a repeat never presses again. */
function refuseRepeat(event: KeyboardEvent) {
  if (event.repeat && (event.key === "Enter" || event.key === " ")) event.preventDefault();
}
</script>

<template>
  <div v-if="footer.kind === 'question'" class="pq" role="group" aria-labelledby="print-question-title">
    <p id="print-question-title" class="pq__title">{{ footer.title }}</p>
    <p class="pq__detail">{{ footer.detail }}</p>
    <ul v-if="footer.notes.length" class="pq__notes">
      <li v-for="note in footer.notes" :key="note">{{ note }}</li>
    </ul>
    <div class="pq__acts">
      <button type="button" class="pq__btn" @click="emit('cancel')">Cancel</button>
      <button type="button" class="pq__btn pq__btn--go" @keydown="refuseRepeat" @click="confirmQuestion">{{ footer.confirmLabel }}</button>
    </div>
  </div>

  <div v-else-if="footer.kind === 'progress'" class="pp" role="status">
    <div class="pp__text">
      <b class="pp__title">{{ footer.title }}</b>
      <span v-if="footer.sub" class="pp__sub">{{ footer.sub }}</span>
    </div>
    <div class="pp__track" aria-hidden="true">
      <span class="pp__fill" :class="{ 'pp__fill--busy': !footer.done }" :style="{ width: `${Math.max(percent, 6)}%` }" />
    </div>
    <p v-if="footer.note" class="pp__note">{{ footer.note }}</p>
  </div>

  <div v-else-if="footer.kind === 'choosing'" class="pp pp--choose" role="status">
    <div class="pp__text">
      <b class="pp__title">{{ footer.title }}</b>
      <span class="pp__sub">{{ footer.sub }}</span>
    </div>
    <button type="button" class="pq__btn" @click="emit('cancel')">Cancel</button>
  </div>

  <div v-else-if="footer.kind === 'badge'" class="pp" role="status">
    <div class="pp__text">
      <b class="pp__title">{{ footer.title }}</b>
      <span class="pp__sub">{{ footer.sub }}</span>
    </div>
  </div>

  <button v-else-if="footer.kind === 'offline'" type="button" class="pb print-all-btn pb--off pb--offline" aria-disabled="true">
    <span class="pb__text">
      <b class="pb__title">{{ footer.title }}</b>
      <span class="pb__sub">{{ footer.sub }}</span>
    </span>
    <i class="pi pi-wifi pb__icon" aria-hidden="true" />
  </button>

  <div v-else-if="footer.kind === 'held' && hold" class="ph" role="alert">
    <div v-for="line in hold.lines" :key="line.key" class="ph__hold">
      <b class="ph__title">{{ line.title }}</b>
      <span v-if="line.remedy" class="ph__remedy">{{ line.remedy }}</span>
    </div>
    <div class="ph__acts" :class="{ 'ph__acts--anyway': !heldIds.length }">
      <button v-if="heldIds.length" type="button" class="pq__btn pq__btn--go" :disabled="checkingHeld" @click="emit('checkAgain', heldIds)">
        <i class="pi pi-refresh" aria-hidden="true" />{{ checkingHeld ? "Checking…" : "Check again" }}
      </button>
      <button type="button" class="ph__anyway" @keydown="refuseRepeat" @click="sendAnyway">Send anyway</button>
    </div>
  </div>

  <button
    v-else-if="state"
    type="button"
    class="pb print-all-btn"
    :class="{ 'pb--off': off, [`pb--${state.kind}`]: true }"
    :aria-disabled="off ? 'true' : 'false'"
    @keydown="refuseRepeat"
    @click="press"
  >
    <span class="pb__text">
      <b class="pb__title">{{ state.title }}</b>
      <span v-if="state.sub" class="pb__sub">{{ state.sub }}</span>
    </span>
    <kbd v-if="desk && state.kind === 'print'" class="pb__kbd">{{ shortcut }}</kbd>
    <i v-else-if="state.kind === 'print'" class="pi pi-print pb__icon" aria-hidden="true" />
    <i v-else-if="state.kind === 'checking'" class="pi pi-spin pi-spinner pb__icon" aria-hidden="true" />
  </button>
</template>

<style scoped>
.pb {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  column-gap: 10px;
  width: 100%;
  min-height: var(--op-print, 76px);
  padding: 10px 14px 11px 18px;
  border: 0;
  border-radius: 16px;
  background: var(--p-primary-color);
  color: var(--p-primary-contrast-color);
  font: inherit;
  text-align: left;
  cursor: pointer;
  touch-action: manipulation;
  box-shadow:
    inset 0 1px 0 rgb(255 255 255 / 0.22),
    0 14px 28px -14px color-mix(in srgb, var(--p-primary-color) 70%, transparent);
}
.pb:hover:not(.pb--off) {
  background: color-mix(in srgb, var(--p-primary-color) 90%, var(--tds-ink));
}
.pb:focus-visible {
  outline: 3px solid var(--tds-accent);
  outline-offset: 3px;
}
.pb--off {
  background: var(--tds-glass-sunken);
  color: var(--tds-ink-2);
  box-shadow: inset 0 0 0 1px var(--tds-glass-edge);
  cursor: default;
}
.pb--checking {
  color: var(--tds-ink);
}
.pb__text {
  min-width: 0;
}
.pb__title {
  display: block;
  overflow: hidden;
  font: 600 26px/1.1 var(--admin-font-display);
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.005em;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.pb__sub {
  display: block;
  margin-top: 3px;
  font-size: 14.5px;
  font-weight: 500;
  line-height: 1.25;
}
.pb__kbd {
  padding: 4px 6px;
  border: 1px solid rgb(255 255 255 / 0.3);
  border-radius: 6px;
  background: rgb(255 255 255 / 0.14);
  color: inherit;
  font: 500 12px/1 var(--admin-font);
  white-space: nowrap;
}
.pb__icon {
  font-size: 24px;
}

/* The question, the progress and the hold stand where the button stands. */
.pq,
.pp,
.ph {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-height: var(--op-print, 76px);
  padding: 12px 14px 12px 16px;
  border: 1px solid var(--tds-glass-edge);
  border-radius: 16px;
  background: var(--tds-glass-sunken);
}
.pq {
  border-color: var(--tds-accent-edge);
  background: color-mix(in srgb, var(--tds-accent-soft) 70%, var(--tds-surface));
}
.pq__title {
  margin: 0;
  font: 600 22px/1.15 var(--admin-font-display);
  font-variant-numeric: tabular-nums;
}
.pq__detail {
  margin: 0;
  font-size: 0.94em;
  line-height: 1.4;
}
.pq__notes {
  margin: 0;
  padding-left: 18px;
  font-size: 0.9em;
  line-height: 1.4;
  color: var(--tds-ink);
}
.pq__acts,
.ph__acts {
  display: grid;
  grid-template-columns: 1fr 1.4fr;
  gap: var(--op-gap, 8px);
  margin-top: 6px;
}
/* The notice row has the only "Check again": "Send anyway" stands alone, at the start. */
.ph__acts--anyway {
  grid-template-columns: auto;
  justify-content: start;
}
.pq__btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-height: var(--op-ctl, 48px);
  padding: 0 14px;
  border: 1px solid var(--admin-field-edge);
  border-radius: var(--admin-radius-control, 11px);
  background: var(--tds-surface);
  color: var(--tds-ink);
  font: inherit;
  font-weight: 600;
  cursor: pointer;
  touch-action: manipulation;
}
.pq__btn:focus-visible,
.ph__anyway:focus-visible {
  outline: 2px solid var(--tds-accent);
  outline-offset: 2px;
}
.pq__btn:disabled {
  cursor: default;
  opacity: 0.6;
}
.pq__btn--go {
  border-color: transparent;
  background: var(--p-primary-color);
  color: var(--p-primary-contrast-color);
}
/* The confirm appears where the finger was: inert for 600 ms (op-inert is in
   the operator block of style.css; useBatchPrint refuses an early confirm too). */
.pq .pq__btn--go,
.ph__anyway {
  animation: op-inert 600ms;
}

.pp {
  justify-content: center;
  border-color: var(--tds-accent-edge);
}
.pp__text {
  min-width: 0;
}
.pp__title {
  display: block;
  font: 600 24px/1.1 var(--admin-font-display);
  font-variant-numeric: tabular-nums;
}
.pp__sub {
  display: block;
  margin-top: 2px;
  font-size: 14.5px;
  color: var(--tds-ink-2);
}
.pp__track {
  height: 6px;
  overflow: hidden;
  border-radius: 999px;
  background: var(--admin-accent-tint);
}
.pp__fill {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--tds-accent);
  transition: width 0.4s ease-out;
}
.pp__note {
  margin: 0;
  font-size: 13.5px;
  color: var(--tds-warn);
  font-weight: 600;
}
.pp--choose {
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  border-color: var(--tds-warn-edge);
}
.ph {
  border-color: var(--tds-danger-edge);
  background: color-mix(in srgb, var(--tds-danger-soft) 62%, var(--tds-surface));
}
.ph__hold {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.ph__title {
  color: var(--tds-danger);
  font: 600 18px/1.2 var(--admin-font-display);
}
.ph__remedy {
  font-size: 0.94em;
}
.ph__anyway {
  min-height: var(--op-ctl, 48px);
  padding: 0 12px;
  border: 0;
  border-radius: var(--admin-radius-control, 11px);
  background: transparent;
  color: var(--tds-ink-2);
  font: inherit;
  font-weight: 500;
  text-decoration: underline;
  text-underline-offset: 3px;
  cursor: pointer;
  touch-action: manipulation;
}
@media (prefers-reduced-motion: no-preference) {
  .pp__fill--busy {
    animation: pp-pulse 1.2s ease-in-out infinite;
  }
}
@keyframes pp-pulse {
  50% {
    opacity: 0.45;
  }
}
@media (prefers-reduced-motion: reduce) {
  .pp__fill {
    transition: none;
  }
}
</style>

<!-- The kiosk's larger title, and the hint chip on the dark primary: theme and
     mode live on <html>, which a scoped rule cannot name. -->
<style>
html.tds-kiosk .print-all-btn.pb .pb__title {
  font-size: 29px;
}
html.tds-dark .print-all-btn.pb .pb__kbd {
  border-color: rgb(15 23 42 / 0.28);
  background: rgb(15 23 42 / 0.1);
}
</style>
