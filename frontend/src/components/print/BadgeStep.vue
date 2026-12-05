<script setup lang="ts">
/**
 * "Scan your badge": in two panes it takes the place of the batch pane; in
 * one column it is a full-height sheet (`sheet`). Not a dialog and no close
 * button, so nothing can take the focus from the scan (the old dialog's
 * Close did, about 0.3 s after opening, and a scan typed nowhere).
 *
 * useBadgeCapture listens on the whole document while the step is open:
 * a badge reader types the code and Enter wherever the focus is. Enter
 * submits and never closes; Escape cancels unless the badge is being
 * checked. The code lives only in useRfidPrint's ref; the field shows dots.
 * A refusal clears the code: a fresh scan is needed, nothing retries. A busy
 * badge directory counts down from its Retry-After ("Scan again in 0:05").
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { usePrintSessionContext } from "@/composables/usePrintSession";
import { useBadgeCapture } from "@/composables/useBadgeCapture";
import { badgeMessage, badgeTarget } from "@/data/batchPane";

/** `sheet`: shown full height in one column (the pane hides the sheet's own header). */
defineProps<{ sheet?: boolean }>();

const session = usePrintSessionContext();
const rfid = session.print.rfid;
const capture = useBadgeCapture(rfid);
onBeforeUnmount(() => capture.stop());

const field = ref<HTMLInputElement | null>(null);
const target = computed(() => badgeTarget(session.view.value));
// The busy directory's countdown: a one-second tick while a wait is running.
const now = ref(Date.now());
let tick: ReturnType<typeof setInterval> | null = null;
function stopTick() {
  if (tick) clearInterval(tick);
  tick = null;
}
watch(
  () => rfid.retryAt.value,
  (at) => {
    stopTick();
    now.value = Date.now();
    if (at == null) return;
    tick = setInterval(() => {
      now.value = Date.now();
      if (now.value >= at) stopTick();
    }, 250);
  },
  { immediate: true },
);
onBeforeUnmount(stopTick);
const wait = computed(() => (rfid.retryAt.value == null ? null : Math.max(0, (rfid.retryAt.value - now.value) / 1000)));
const message = computed(() => badgeMessage(rfid.error.value, rfid.ready.value, wait.value));
const masked = computed(() => "•".repeat(rfid.code.value.length));
const busy = computed(() => rfid.busy.value);

function focusField() {
  void nextTick(() => field.value?.focus({ preventScroll: true }));
}
onMounted(focusField);
// After each attempt that leaves the step open, the field takes the focus back.
watch(busy, (now) => {
  if (!now) focusField();
});
</script>

<template>
  <div
    class="bs"
    :class="{ 'bs--sheet': sheet }"
    role="region"
    aria-labelledby="badge-step-title"
    data-badge-step
  >
    <h2 id="badge-step-title" class="bs__title">Scan your badge</h2>
    <p class="bs__what">
      to print <b>{{ target.count }}</b>:<br />{{ target.where }}
    </p>
    <div class="bs__ring" :class="{ 'bs__ring--busy': busy }" aria-hidden="true">
      <i class="pi" :class="busy ? 'pi-spin pi-spinner' : 'pi-id-card'" />
    </div>

    <p v-if="busy" class="bs__say" role="status">Checking the badge and sending…</p>
    <div v-else-if="message.kind !== 'none'" class="bs__error" :data-kind="message.kind" role="alert">
      <b>{{ message.text }}</b>
      <span v-if="message.next">{{ message.next }}</span>
    </div>
    <p v-else class="bs__say">Hold the badge to the reader.<br />The labels are sent as soon as it is read.</p>

    <label v-if="rfid.ready.value" class="bs__scan" :class="{ 'bs__scan--busy': busy }">
      <i class="pi pi-id-card" aria-hidden="true" />
      <input
        id="rfid-scan"
        ref="field"
        class="bs__input"
        :value="masked"
        placeholder="Waiting for badge"
        aria-label="Badge code"
        autocomplete="off"
        autocapitalize="off"
        spellcheck="false"
        inputmode="none"
        readonly
        autofocus
      />
    </label>
    <button type="button" class="bs__cancel" :disabled="busy" @click="rfid.close()">Cancel, nothing is sent</button>
  </div>
</template>

<style scoped>
.bs {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  align-items: center;
  gap: 14px;
  min-height: 0;
  padding: 26px 20px 16px;
  overflow-y: auto;
  text-align: center;
}
.bs--sheet {
  padding: calc(26px + env(safe-area-inset-top)) 20px calc(16px + env(safe-area-inset-bottom));
}
.bs__title {
  margin: 0;
  font: 600 34px/1.1 var(--admin-font-display);
}
.bs__what {
  margin: 0;
  color: var(--tds-ink-2);
  line-height: 1.4;
}
.bs__what b {
  color: var(--tds-ink);
  font-weight: 600;
}
.bs__ring {
  display: grid;
  flex: none;
  place-items: center;
  width: 124px;
  height: 124px;
  margin: 22px 0 26px;
  border-radius: 50%;
  background: var(--admin-accent-tint);
  color: var(--tds-accent-ink);
  box-shadow:
    0 0 0 14px color-mix(in srgb, var(--tds-accent) 7%, transparent),
    0 0 0 30px color-mix(in srgb, var(--tds-accent) 4%, transparent);
}
.bs__ring .pi {
  font-size: 52px;
}
.bs__say {
  margin: 0;
  color: var(--tds-ink-2);
  line-height: 1.4;
}
.bs__error {
  display: flex;
  flex-direction: column;
  gap: 4px;
  width: 100%;
  padding: 12px 14px;
  border: 1px solid var(--tds-danger-edge);
  border-radius: 14px;
  background: color-mix(in srgb, var(--tds-danger-soft) 62%, var(--tds-surface));
  text-align: left;
}
.bs__error b {
  color: var(--tds-danger);
  font-weight: 600;
  line-height: 1.35;
}
.bs__error[data-kind="busy"] {
  border-color: var(--tds-warn-edge);
  background: color-mix(in srgb, var(--tds-warn-soft) 72%, var(--tds-surface));
}
.bs__error[data-kind="busy"] b {
  color: var(--tds-warn);
}
.bs__scan {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  width: 100%;
  height: 56px;
  margin-top: auto;
  padding: 0 14px;
  border: 1.5px solid var(--tds-accent);
  border-radius: 12px;
  background: var(--tds-glass-sunken);
  box-shadow: var(--admin-focus-halo);
  color: var(--tds-ink-2);
}
.bs__scan--busy {
  opacity: 0.6;
}
.bs__input {
  width: 11rem;
  min-width: 0;
  border: 0;
  background: transparent;
  color: var(--tds-ink);
  font: 600 18px/1 var(--admin-font);
  letter-spacing: 0.18em;
  text-align: center;
  caret-color: var(--tds-accent);
  outline: none;
}
.bs__input::placeholder {
  color: var(--tds-ink-2);
  font-weight: 500;
  letter-spacing: normal;
}
.bs__cancel {
  width: 100%;
  min-height: var(--op-ctl, 48px);
  padding: 0 16px;
  border: 1px solid var(--admin-field-edge);
  border-radius: var(--admin-radius-control, 11px);
  background: var(--tds-glass);
  color: var(--tds-ink);
  font: inherit;
  font-weight: 600;
  cursor: pointer;
  touch-action: manipulation;
}
.bs__cancel:focus-visible {
  outline: 2px solid var(--tds-accent);
  outline-offset: 2px;
}
.bs__cancel:disabled {
  cursor: default;
  opacity: 0.55;
}
.bs__error + .bs__cancel,
.bs__say + .bs__cancel {
  margin-top: auto;
}
</style>
