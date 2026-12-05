<script setup lang="ts">
/**
 * QR labels: compose one label, see the exact bitmap the server will print,
 * send it to a Brother QL-1110NWBc, then check the physical label.
 *
 * A workspace, not a list: the form on the left (where it prints, what it
 * says), the label on its light table on the right with the actions under
 * it, and one banner that reports what happened.
 *
 * Three rules this file keeps exactly as they were:
 *   - the body sent to both endpoints is `JSON.stringify(form)`, so `form`
 *     holds the request fields and nothing else;
 *   - a label is sendable only while a preview of exactly that body is on
 *     screen (`canSend`), and any change to the form withdraws it;
 *   - one physical label is one `QrPrintIntent`: the same key and body are
 *     repeated until the admin says the label was checked. The intent lives
 *     in this component, which is why the page must stay in `<KeepAlive>`
 *     and why its data is loaded in `onActivated`.
 * The printer's state and loaded roll are advice read next to that; they
 * never gate a send.
 */
import { computed, nextTick, onActivated, onBeforeUnmount, onDeactivated, reactive, ref, useId, watch } from "vue";
import Button from "primevue/button";
import Checkbox from "primevue/checkbox";
import InputText from "primevue/inputtext";
import { useToast } from "primevue/usetoast";
import { api, apiUrl, adminAuthHeader } from "@/api/client";
import { readApiError } from "@/api/errors";
import type { Printer, PrinterStatus, PrintLog } from "@/api/types";
import QrLabelPlate from "@/components/admin/qr/QrLabelPlate.vue";
import QrOutcomeBanner from "@/components/admin/qr/QrOutcomeBanner.vue";
import QrPrinterPicker from "@/components/admin/qr/QrPrinterPicker.vue";
import QrRecentLabels from "@/components/admin/qr/QrRecentLabels.vue";
import QrRollPicker from "@/components/admin/qr/QrRollPicker.vue";
import QrSteps from "@/components/admin/qr/QrSteps.vue";
import AdminPage from "@/components/admin/ui/AdminPage.vue";
import AdminPanel from "@/components/admin/ui/AdminPanel.vue";
import EmptyState from "@/components/admin/ui/EmptyState.vue";
import EntityLink from "@/components/admin/ui/EntityLink.vue";
import LoadError from "@/components/admin/ui/LoadError.vue";
import RefreshButton from "@/components/admin/ui/RefreshButton.vue";
import SkeletonRows from "@/components/admin/ui/SkeletonRows.vue";
import { useAdminTarget } from "@/composables/adminTarget";
import { printerQrDefaults, shouldApplyPrinterDefaults } from "@/data/printerSettings";
import { QrPrintIntent, type QrOutcome } from "@/data/qrPrintIntent";
import {
  QR_CHECKING_BANNER, QR_LENGTH_MAX, QR_LENGTH_MIN, QR_SCAN_MAX_BYTES,
  errorText, qrLengthValid, qrLoadedRoll, qrOutcomeBanner, qrPreselect, qrPreviewError, qrPreviewFailure,
  qrPrinterState, qrPrinters, qrProblemBanner, qrRecentRows, qrRollCheck, qrScanSize, qrSendFailure, qrSendHint,
  qrSendReply, qrSteps,
  type QrBanner, type QrFlow, type QrPrinterState, type QrRecentRow, type QrRollId,
} from "@/data/qrWorkspace";
import { readQuietly } from "@/data/quietRead";
import { useAdminNav } from "@/stores/adminNav";
import { useAuth } from "@/stores/auth";
import { usePrinters } from "@/stores/printers";

const nav = useAdminNav();
const auth = useAuth();
const toast = useToast();
/** Read only: what the shell last heard from each printer. */
const shared = usePrinters();

// ── the request ─────────────────────────────────────────────────────────────

const printers = ref<Printer[]>([]);
// Exactly the request body, in this order. Nothing that is not sent belongs here.
const form = reactive({ printer_id: 0, media: 'DK-2246', length_mm: 60, scan: '', code: '', description: '', reference: '' });
/** The admin chose a roll or a length; a printer's defaults no longer apply by themselves. */
const mediaDirty = ref(false);
const selectedPrinter = computed(() => printers.value.find(p => p.id === form.printer_id));
const configuredDefaults = computed(() => printerQrDefaults(selectedPrinter.value));
const busy = ref(false);
/** Which request `busy` stands for, so the spinner is on the button that was pressed. */
const working = ref<"" | "preview" | "send">("");
const loadError = ref('');
const loading = ref(false);
/** The printer list has answered at least once. */
const loaded = ref(false);
/** What the banner says: the server's words, or ours when it gave none. */
const message = ref('');
/** A failure with no submitted request behind it. */
const failure = ref<"" | "preview" | "send">("");
const sessionExpired = ref(false);
/** What is known about the submitted label; mirrors what the intent recorded. */
const outcome = ref<QrOutcome | null>(null);
const outcomeLogId = ref<number | null>(null);
const startError = ref('');
const checked = ref(false);
/** The sendable preview: an object URL for exactly `previewBody`. */
const image = ref('');
/** The previous preview, kept on screen dimmed after an edit. Never sendable. */
const staleImage = ref('');
const previewBody = ref('');
const activeIntent = ref(false);
const needsCheck = ref(false);
const intent = new QrPrintIntent();
let generation = 0;
let printerLoadGeneration = 0;
const currentBody = computed(() => JSON.stringify(form));
const canSend = computed(() => !!image.value && previewBody.value === currentBody.value && !busy.value);

function dropStale() {
  if (staleImage.value) URL.revokeObjectURL(staleImage.value);
  staleImage.value = '';
}
/** Withdraws the preview. `keep` leaves the picture on the plate, dimmed, until a new one replaces it. */
function clearPreview(keep = false) {
  generation++;
  if (image.value) {
    dropStale();
    if (keep) staleImage.value = image.value;
    else URL.revokeObjectURL(image.value);
  } else if (!keep) {
    dropStale();
  }
  image.value = '';
  previewBody.value = '';
}
watch(() => form.printer_id, (next, previous) => {
  if (shouldApplyPrinterDefaults(previous, next, mediaDirty.value, !!image.value || activeIntent.value || busy.value)) {
    Object.assign(form, printerQrDefaults(printers.value.find(p => p.id === next)));
  }
}, { flush: 'sync' });
watch(currentBody, () => clearPreview(true));

// ── fields ──────────────────────────────────────────────────────────────────

const formId = useId();
const fieldId = useId();
const scanSize = computed(() => qrScanSize(form.scan));
const lengthValid = computed(() => qrLengthValid(form.length_mm));
/** The length field's text. Written back the way `v-model.number` would: a number when it parses, else what was typed. */
const lengthText = computed({
  get: () => String(form.length_mm),
  set: (raw: string | null | undefined) => {
    const parsed = parseFloat(raw ?? '');
    (form as { length_mm: number | string }).length_mm = Number.isNaN(parsed) ? (raw ?? '') : parsed;
  },
});
const differsFromDefaults = computed(
  () => form.media !== configuredDefaults.value.media || form.length_mm !== configuredDefaults.value.length_mm,
);
function useDefaults() {
  if (busy.value || activeIntent.value) return;
  Object.assign(form, configuredDefaults.value);
  mediaDirty.value = false;
}
function chooseRoll(id: QrRollId) {
  if (busy.value || activeIntent.value) return;
  form.media = id;
  mediaDirty.value = true;
}

// ── printers: the list ──────────────────────────────────────────────────────

/** A printer a link asked for (`#qr-labels?printer=<id>`), until the list can answer it. */
let wantedPrinter: unknown;
const targetNote = ref('');

function applyWantedPrinter() {
  if (wantedPrinter === undefined || !loaded.value) return;
  const { id, note } = qrPreselect(wantedPrinter, printers.value.map(p => p.id), busy.value || activeIntent.value);
  wantedPrinter = undefined;
  targetNote.value = note;
  if (id === null || id === form.printer_id) return;
  // As on a fresh page: with no preview in the way, that printer's defaults apply.
  if (image.value) clearPreview(true);
  form.printer_id = id;
}

async function loadPrinters() {
  const seq = ++printerLoadGeneration;
  if (busy.value || activeIntent.value) return;
  loadError.value = '';
  loading.value = true;
  try {
    const all = await api.get<Printer[]>('/api/printers');
    if (seq !== printerLoadGeneration || busy.value || activeIntent.value) return;
    const before = form.printer_id;
    printers.value = qrPrinters(all);
    loaded.value = true;
    applyWantedPrinter();
    if (!printers.value.some(p => p.id === form.printer_id)) {
      form.printer_id = printers.value[0]?.id ?? 0;
    }
    // A changed selection is checked by its watcher; the same one is re-read here.
    if (form.printer_id === before) void checkPrinter();
  } catch (e) {
    if (seq === printerLoadGeneration && !busy.value && !activeIntent.value) loadError.value = errorText(e);
  } finally {
    if (seq === printerLoadGeneration) loading.value = false;
  }
}

useAdminTarget("qr-labels", target => {
  if (target.params?.printer === undefined) return;
  wantedPrinter = target.params.printer;
  applyWantedPrinter();
});

onBeforeUnmount(() => { printerLoadGeneration++; statusGeneration++; recentGeneration++; clearPreview(); });
onDeactivated(() => {
  printerLoadGeneration++; statusGeneration++; recentGeneration++;
  loading.value = false; statusChecking.value = false;
});
onActivated(() => {
  void loadPrinters();
  void loadRecent();
});

function refresh() {
  void loadPrinters();
  void loadRecent();
}

// ── printers: what the selected one says ────────────────────────────────────

// The printer's state and the recent labels are advisory reads: `readQuietly`
// (data/quietRead.ts) never leaves the page on a 401, which would drop a
// submitted request's key. The shell's own background reads do the same.

const status = ref<PrinterStatus | null>(null);
/** The printer `status` was read from. */
const statusFor = ref(0);
const statusAt = ref<number | null>(null);
const statusChecking = ref(false);
const statusError = ref('');
let statusGeneration = 0;

/** Reads the selected printer's state and roll. Never while a label is being sent or checked. */
async function checkPrinter() {
  const id = form.printer_id;
  const seq = ++statusGeneration;
  statusChecking.value = false;
  if (statusFor.value !== id) {
    // Another printer's reading must not stand in for this one.
    status.value = null; statusAt.value = null; statusError.value = ''; statusFor.value = id;
  }
  if (!id || busy.value || activeIntent.value) return;
  statusChecking.value = true;
  statusError.value = '';
  try {
    const next = await readQuietly<PrinterStatus>(`/api/printers/${id}/status`);
    if (seq !== statusGeneration) return;
    status.value = next;
    statusAt.value = Date.now();
  } catch (e) {
    if (seq === statusGeneration) statusError.value = errorText(e);
  } finally {
    if (seq === statusGeneration) statusChecking.value = false;
  }
}
watch(() => form.printer_id, () => { void checkPrinter(); });
function pickPrinter(id: number) {
  if (busy.value || activeIntent.value) return;
  targetNote.value = '';
  form.printer_id = id;
}
// The shell re-checks every printer each minute. When that newer answer
// disagrees with this page's reading about the printer being reachable, the
// reading is stale: drop it and show what the shell heard.
watch(() => shared.statusByPrinter[form.printer_id], ping => {
  if (ping && status.value && statusFor.value === form.printer_id && ping.ok !== status.value.online) {
    status.value = null;
    statusAt.value = null;
  }
});

const printerStates = computed<Record<number, QrPrinterState>>(() =>
  Object.fromEntries(printers.value.map(p => {
    const selected = p.id === form.printer_id;
    return [p.id, qrPrinterState({
      status: selected && statusFor.value === p.id ? status.value : null,
      ping: shared.statusByPrinter[p.id],
      checking: selected && statusChecking.value,
    })];
  })),
);
const loadedRoll = computed(() => qrLoadedRoll(statusFor.value === form.printer_id ? status.value?.device_status : null));
const rollCheck = computed(() => qrRollCheck(form.media, loadedRoll.value));
const rollCheckText = computed(() =>
  !loadedRoll.value.known && statusChecking.value ? 'Reading the roll from the printer…' : rollCheck.value.text,
);

// ── preview and send ────────────────────────────────────────────────────────

/** The preview pane: the label and, under it, the buttons that act on it. */
const side = ref<HTMLElement | null>(null);
const bannerBox = ref<InstanceType<typeof QrOutcomeBanner> | null>(null);
/** PrimeVue's InputText is the `<input>` itself. */
const scanField = ref<{ $el: HTMLInputElement } | null>(null);

const calm = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
/** Scrolls to something that just appeared, only if it is not already in view. */
function reveal(element: Element | null | undefined) {
  if (!element) return;
  const box = element.getBoundingClientRect();
  if (box.top >= 80 && box.bottom <= window.innerHeight) return;
  element.scrollIntoView({ block: 'nearest', behavior: calm() ? 'auto' : 'smooth' });
}
/** Hands focus back to the control that lost it when the form was disabled for a request. */
function restoreFocus(element: HTMLElement | null) {
  if (!element || !element.isConnected || element.matches(':disabled')) return;
  const now = document.activeElement;
  if (now && now !== document.body && now !== element) return; // the admin has moved on
  element.focus({ preventScroll: true });
}

async function preview() {
  const body = currentBody.value;
  const focused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  clearPreview(true);
  const seq = generation;
  busy.value = true; working.value = 'preview';
  message.value = ''; failure.value = ''; sessionExpired.value = false; startError.value = '';
  let shown = false;
  try {
    const response = await fetch(apiUrl('/api/qr-labels/preview'), { method: 'POST', headers: { ...adminAuthHeader(), 'Content-Type': 'application/json' }, body });
    if (!response.ok) {
      const failed = qrPreviewFailure(response.status, await readApiError(response));
      sessionExpired.value = failed.sessionExpired;
      throw new Error(failed.message);
    }
    const blob = await response.blob();
    if (seq === generation && body === currentBody.value) {
      dropStale();
      image.value = URL.createObjectURL(blob); previewBody.value = body;
      shown = true;
    }
  } catch (e) {
    if (seq === generation) { failure.value = 'preview'; message.value = qrPreviewError(e); }
  } finally { busy.value = false; working.value = ''; }
  await nextTick();
  restoreFocus(focused);
  // A preview is scrolled to once its picture has loaded and has its size (`onPreviewShown`).
  if (!shown) reveal(bannerBox.value?.element());
}
/** On a narrow screen the pane is below the form: bring the label and its buttons into view. */
function onPreviewShown() {
  reveal(side.value);
}

async function send() {
  if (!canSend.value) return;
  busy.value = true; working.value = 'send';
  message.value = ''; failure.value = ''; sessionExpired.value = false; startError.value = '';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 60000);
  try {
    const frozen = intent.begin(JSON.parse(previewBody.value));
    // Until a reply says otherwise, nothing is known: exactly what the intent holds now.
    outcome.value = 'unknown'; outcomeLogId.value = null;
    const response = await fetch(apiUrl('/api/qr-labels'), { method: 'POST', signal: controller.signal,
      headers: { ...adminAuthHeader(), 'Content-Type': 'application/json', 'Idempotency-Key': frozen.key }, body: frozen.body });
    const reply = qrSendReply(response.status, await response.text());
    intent.record(reply.code);
    outcome.value = reply.code; outcomeLogId.value = reply.logId;
    sessionExpired.value = reply.sessionExpired;
    message.value = reply.message;
  } catch (e) {
    message.value = qrSendFailure(e);
    if (!intent.active) failure.value = 'send';
  } finally {
    clearTimeout(timer); busy.value = false; working.value = '';
    activeIntent.value = intent.active; needsCheck.value = intent.requiresCheck;
  }
  void loadRecent();
  await nextTick();
  bannerBox.value?.focus();
  reveal(bannerBox.value?.element());
}

function nextLabel() {
  try {
    intent.newAttempt(checked.value);
    activeIntent.value = false; needsCheck.value = false; checked.value = false;
    outcome.value = null; outcomeLogId.value = null; sessionExpired.value = false;
    message.value = ''; failure.value = ''; startError.value = ''; clearPreview();
  } catch (e) { startError.value = errorText(e); return; }
  void checkPrinter();
  void loadRecent();
  // The button that was pressed is gone; the label to edit or send again is here.
  void nextTick(() => scanField.value?.$el.focus({ preventScroll: true }));
}

/** Drops the expired session and opens the sign-in page, which returns here. */
function signInAgain() {
  auth.logout();
  window.location.assign(`/admin/login?redirect=${encodeURIComponent('/admin#qr-labels')}`);
}

const flow = computed<QrFlow>(() => ({
  hasScan: form.scan !== '',
  hasPreview: !!image.value && previewBody.value === currentBody.value,
  stale: !image.value && !!staleImage.value,
  sending: working.value === 'send',
  activeIntent: activeIntent.value,
  needsCheck: needsCheck.value,
}));
const steps = computed(() => qrSteps(flow.value));
const sendHint = computed(() =>
  scanSize.value.over ? 'The QR contents are too long for one code. Shorten them to preview.' : qrSendHint(flow.value),
);

const banner = computed<QrBanner | null>(() => {
  if (activeIntent.value) {
    return working.value === 'send' ? QR_CHECKING_BANNER : qrOutcomeBanner(outcome.value ?? 'unknown', sessionExpired.value);
  }
  return message.value && failure.value ? qrProblemBanner(failure.value, sessionExpired.value) : null;
});
/** A server error rarely ends in a full stop, and here a link or another sentence follows it. */
const sentence = (text: string) => (!text.trim() || /[.!?…]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`);
const shownMessage = computed(() => sentence(message.value));
/** Shown while the banner reports on a submitted label, not while it is being asked about again. */
const reported = computed(() => activeIntent.value && working.value !== 'send');

// ── recent labels ───────────────────────────────────────────────────────────

/** The admin's name from the session token: QR prints are logged under it. Display and filter only. */
const operator = computed(() => {
  try {
    const payload = JSON.parse(atob((auth.token ?? '').split('.')[1]!.replace(/-/g, '+').replace(/_/g, '/')));
    return typeof payload.sub === 'string' ? payload.sub : '';
  } catch {
    return '';
  }
});
const recent = ref<QrRecentRow[] | null>(null);
const recentError = ref('');
let recentGeneration = 0;

/** History has no filter by label kind, so the admin's own latest prints are read and the QR ones kept. */
async function loadRecent() {
  const seq = ++recentGeneration;
  if (busy.value) return;
  try {
    const query = new URLSearchParams({ limit: '200' });
    if (operator.value) query.set('operator', operator.value);
    const logs = await readQuietly<PrintLog[]>(`/api/history?${query}`);
    if (seq !== recentGeneration) return;
    recent.value = qrRecentRows(logs, 6);
    recentError.value = '';
  } catch (e) {
    if (seq === recentGeneration) recentError.value = errorText(e);
  }
}
const printerIds = computed(() => new Map(printers.value.map(p => [p.name, p.id])));

/** Puts a sent label back into the form. History kept its contents, roll and reference only. */
function reuse(row: QrRecentRow) {
  if (busy.value || activeIntent.value) return;
  form.scan = row.scan; form.code = ''; form.description = ''; form.reference = row.reference;
  // The roll is the admin's choice now: the printer's defaults must not replace it below.
  if (row.media) { form.media = row.media; mediaDirty.value = true; }
  const printer = printerIds.value.get(row.printer);
  if (printer !== undefined) form.printer_id = printer;
  toast.add({
    severity: 'info',
    summary: 'Label put back into the form',
    detail: 'Print history keeps the QR contents, the roll and the reference. Add the caption and description again if the label had them.',
    life: 8000,
  });
  void nextTick(() => {
    const field = scanField.value?.$el;
    field?.focus({ preventScroll: true });
    reveal(field);
  });
}

// ── the relay note ──────────────────────────────────────────────────────────

const RELAY_NOTE_KEY = 'tds-admin-qr-relay-note';
function relayNoteDismissed(): boolean {
  try { return localStorage.getItem(RELAY_NOTE_KEY) === 'dismissed'; } catch { return false; }
}
const relayNote = ref(!relayNoteDismissed());
function dismissRelayNote() {
  relayNote.value = false;
  try { localStorage.setItem(RELAY_NOTE_KEY, 'dismissed'); } catch { /* private mode: it comes back next time */ }
}
</script>

<template>
  <AdminPage
    title="QR labels"
    description="Print one QR label at a time on a Brother QL-1110NWBc. The preview is the exact image the printer gets."
  >
    <template #actions>
      <RefreshButton
        :loading="loading"
        :disabled="busy || activeIntent"
        :title="activeIntent ? 'Finish the label that was just sent first' : undefined"
        @click="refresh"
      />
    </template>

    <LoadError
      v-if="loadError"
      :message="loaded
        ? `The printer list could not be refreshed, so it may be out of date. ${sentence(loadError)}`
        : `The printers could not be loaded. ${sentence(loadError)}`"
      @retry="loadPrinters"
    />

    <!-- The shape of what is coming: the form beside the label. -->
    <div v-if="!loaded && !loadError" class="qr-workspace">
      <div class="qr-columns">
        <AdminPanel><SkeletonRows :rows="5" /></AdminPanel>
        <AdminPanel><SkeletonRows :rows="3" /></AdminPanel>
      </div>
    </div>

    <AdminPanel v-else-if="loaded && !printers.length">
      <EmptyState
        icon="pi pi-qrcode"
        title="No QR printer yet"
        text="QR labels print on a Brother QL-1110NWBc. Add one in Printers, then come back here to preview and send a label."
      >
        <template #actions>
          <Button label="Add printer" icon="pi pi-plus" @click="nav.go({ section: 'printers', action: 'create' })" />
        </template>
      </EmptyState>
    </AdminPanel>

    <div v-else-if="printers.length" class="qr-workspace">
      <div class="qr-columns">
        <form :id="formId" class="qr-form" @submit.prevent="preview">
          <fieldset class="qr-form__fields" :disabled="busy || activeIntent">
            <AdminPanel title="Printer and roll">
              <div class="qr-stack">
                <QrPrinterPicker
                  :model-value="form.printer_id"
                  :printers="printers"
                  :states="printerStates"
                  :checked-at="statusAt"
                  :checking="statusChecking"
                  :check-error="statusError"
                  @update:model-value="pickPrinter"
                  @check="checkPrinter"
                />
                <p v-if="targetNote" class="qr-note" role="status">
                  <i class="pi pi-info-circle" aria-hidden="true" />{{ targetNote }}
                </p>

                <div class="qr-media">
                  <div class="qr-media__roll">
                    <QrRollPicker :model-value="form.media" :detected="loadedRoll.roll" @pick="chooseRoll" />
                    <p class="qr-rollcheck" :data-tone="loadedRoll.known ? rollCheck.tone : 'muted'" aria-live="polite">
                      <span class="qr-rollcheck__text">
                        <i
                          :class="rollCheck.tone === 'warn' && loadedRoll.known ? 'pi pi-exclamation-triangle' : rollCheck.tone === 'ok' ? 'pi pi-check-circle' : 'pi pi-info-circle'"
                          aria-hidden="true"
                        />
                        <span>{{ rollCheckText }}</span>
                      </span>
                      <Button
                        v-if="rollCheck.suggest"
                        class="qr-rollcheck__fix"
                        type="button"
                        :label="`Select ${rollCheck.suggest}`"
                        severity="secondary"
                        size="small"
                        text
                        @click="chooseRoll(rollCheck.suggest)"
                      />
                    </p>
                  </div>
                  <div class="qr-field qr-media__length">
                    <label class="admin-field">
                      <span class="admin-label">Label length</span>
                      <span class="qr-length">
                        <InputText
                          v-model="lengthText"
                          class="qr-length__input"
                          type="number"
                          inputmode="numeric"
                          :min="QR_LENGTH_MIN"
                          :max="QR_LENGTH_MAX"
                          step="1"
                          required
                          :invalid="!lengthValid"
                          :aria-describedby="`${fieldId}-length`"
                          @input="mediaDirty = true"
                        />
                        <span class="qr-length__unit" aria-hidden="true">mm</span>
                      </span>
                    </label>
                    <span :id="`${fieldId}-length`" :class="lengthValid ? 'admin-hint' : 'admin-error'">
                      {{ lengthValid ? `${QR_LENGTH_MIN} to ${QR_LENGTH_MAX} mm of printed label` : `Enter a length from ${QR_LENGTH_MIN} to ${QR_LENGTH_MAX} mm.` }}
                    </span>
                  </div>
                </div>

                <p class="qr-defaults">
                  <span>
                    Defaults for {{ selectedPrinter?.name ?? 'this printer' }}:
                    <b>{{ configuredDefaults.media }} · {{ configuredDefaults.length_mm }} mm</b>.
                    Confirm the loaded roll before printing.
                  </span>
                  <Button
                    v-if="differsFromDefaults"
                    type="button"
                    label="Use defaults"
                    icon="pi pi-undo"
                    severity="secondary"
                    size="small"
                    text
                    @click="useDefaults"
                  />
                </p>
              </div>

              <template v-if="relayNote" #footer>
                <div class="qr-relay">
                  <p class="qr-relay__text">
                    <i class="pi pi-info-circle" aria-hidden="true" />
                    <span>
                      Only TDS-Printer may send to this printer. Before first use, remove it from the old FloorHub print
                      relay: two senders interrupt each other's labels. Which projects route QR labels here is set in
                      <EntityLink section="integrations">Integrations</EntityLink>.
                    </span>
                  </p>
                  <Button class="qr-relay__dismiss" type="button" label="Got it" severity="secondary" size="small" text @click="dismissRelayNote" />
                </div>
              </template>
            </AdminPanel>

            <AdminPanel title="Label content">
              <div class="qr-content">
                <div class="qr-field qr-content__wide">
                  <label class="admin-field">
                    <span class="qr-field__head">
                      <span class="admin-label">QR contents · scanned exactly</span>
                      <span class="qr-count" :data-over="scanSize.over" aria-hidden="true">{{ scanSize.bytes }} / {{ QR_SCAN_MAX_BYTES }} bytes</span>
                    </span>
                    <InputText
                      ref="scanField"
                      v-model="form.scan"
                      maxlength="512"
                      required
                      placeholder="Pallet code, item barcode or asset tag"
                      autocomplete="off"
                      autocapitalize="off"
                      autocorrect="off"
                      spellcheck="false"
                      enterkeyhint="go"
                      :invalid="scanSize.over"
                      :aria-describedby="`${fieldId}-scan`"
                    />
                  </label>
                  <span :id="`${fieldId}-scan`" :class="scanSize.over ? 'admin-error' : 'admin-hint'">
                    <template v-if="scanSize.over">
                      Too long for one QR code: {{ scanSize.bytes }} of {{ QR_SCAN_MAX_BYTES }} bytes. Letters outside Latin take two or more bytes each.
                    </template>
                    <template v-else>Encoded as typed, spaces included. Up to {{ QR_SCAN_MAX_BYTES }} bytes.</template>
                  </span>
                </div>

                <div class="qr-field">
                  <label class="admin-field">
                    <span class="qr-field__head">
                      <span class="admin-label">Caption (optional)</span>
                      <span v-if="form.code" class="qr-count" aria-hidden="true">{{ form.code.length }} / 80</span>
                    </span>
                    <InputText v-model="form.code" maxlength="80" autocomplete="off" enterkeyhint="go" :aria-describedby="`${fieldId}-code`" />
                  </label>
                  <span :id="`${fieldId}-code`" class="admin-hint">Printed in bold with the code.</span>
                </div>

                <div class="qr-field">
                  <label class="admin-field">
                    <span class="qr-field__head">
                      <span class="admin-label">Description (optional)</span>
                      <span v-if="form.description" class="qr-count" aria-hidden="true">{{ form.description.length }} / 240</span>
                    </span>
                    <InputText v-model="form.description" maxlength="240" autocomplete="off" enterkeyhint="go" :aria-describedby="`${fieldId}-description`" />
                  </label>
                  <span :id="`${fieldId}-description`" class="admin-hint">Printed smaller, under the caption.</span>
                </div>

                <div class="qr-field qr-content__wide">
                  <label class="admin-field">
                    <span class="qr-field__head">
                      <span class="admin-label">Source reference (optional, history only)</span>
                      <span v-if="form.reference" class="qr-count" aria-hidden="true">{{ form.reference.length }} / 200</span>
                    </span>
                    <InputText v-model="form.reference" maxlength="200" autocomplete="off" enterkeyhint="go" :aria-describedby="`${fieldId}-reference`" />
                  </label>
                  <span :id="`${fieldId}-reference`" class="admin-hint">Not printed. Saved with the entry in print history.</span>
                </div>
              </div>
            </AdminPanel>
          </fieldset>
        </form>

        <div ref="side" class="qr-side" :data-pinned="!banner">
          <AdminPanel title="Preview">
            <template #actions><QrSteps :steps="steps" /></template>
            <div class="qr-stack">
              <QrLabelPlate
                :image="image"
                :stale-image="staleImage"
                :media="form.media"
                :length="form.length_mm"
                :busy="working === 'preview'"
                @shown="onPreviewShown"
              />

              <div v-if="!activeIntent" class="qr-actions">
                <div class="qr-actions__buttons">
                  <Button
                    type="submit"
                    :form="formId"
                    label="Preview label"
                    icon="pi pi-eye"
                    :severity="flow.hasPreview ? 'secondary' : undefined"
                    :loading="working === 'preview'"
                    :disabled="busy || !form.printer_id || !form.scan || scanSize.over"
                  />
                  <Button
                    type="button"
                    label="Send one label"
                    icon="pi pi-print"
                    :severity="flow.hasPreview || working === 'send' ? undefined : 'secondary'"
                    :disabled="!canSend"
                    :loading="working === 'send'"
                    :aria-describedby="`${fieldId}-send`"
                    @click="send"
                  />
                </div>
                <p :id="`${fieldId}-send`" class="qr-actions__hint">{{ sendHint }}</p>
              </div>

              <QrOutcomeBanner v-if="banner" ref="bannerBox" :banner="banner">
                <template v-if="shownMessage && working !== 'send'" #default>
                  {{ shownMessage }}
                  <template v-if="reported && outcomeLogId !== null">
                    <EntityLink section="history" :id="outcomeLogId">History #{{ outcomeLogId }}</EntityLink><template v-if="outcome === 'sent'">. Repeating this request returns the same result without sending another label.</template>
                  </template>
                  <template v-else-if="reported && outcome !== 'sent' && !sessionExpired">
                    <EntityLink section="history" :params="banner.historyStatus ? { status: banner.historyStatus } : undefined">Open print history</EntityLink>
                  </template>
                </template>
                <template v-if="activeIntent || sessionExpired" #actions>
                  <label v-if="activeIntent && needsCheck" class="qr-check">
                    <Checkbox v-model="checked" binary :disabled="busy" />
                    <span>I checked the physical label and want to start a new label or another copy.</span>
                  </label>
                  <p v-if="startError" class="admin-error" role="alert">{{ startError }}</p>
                  <div class="qr-actions__buttons">
                    <Button
                      v-if="activeIntent"
                      type="button"
                      label="Start new attempt"
                      :disabled="busy || (needsCheck && !checked)"
                      @click="nextLabel"
                    />
                    <Button
                      v-if="activeIntent"
                      type="button"
                      label="Check same request"
                      icon="pi pi-sync"
                      severity="secondary"
                      :disabled="!canSend"
                      :loading="working === 'send'"
                      @click="send"
                    />
                    <Button
                      v-if="sessionExpired"
                      type="button"
                      label="Sign in again"
                      icon="pi pi-sign-in"
                      severity="secondary"
                      :disabled="busy"
                      :title="activeIntent ? 'Signing in reloads this page: look at the printer first' : undefined"
                      @click="signInAgain"
                    />
                  </div>
                </template>
              </QrOutcomeBanner>
            </div>
          </AdminPanel>
        </div>
      </div>

      <QrRecentLabels
        :rows="recent"
        :error="recentError"
        :operator="operator"
        :printer-ids="printerIds"
        :can-reuse="!busy && !activeIntent"
        @retry="loadRecent"
        @reuse="reuse"
      />
    </div>
  </AdminPage>
</template>

<style scoped>
/* A size container: the two panes follow the width this page really has,
   which the rail changes by 176px in the same window. */
.qr-workspace {
  container-type: inline-size;
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
}
.qr-columns {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-items: start;
  gap: 16px;
}
@container (min-width: 860px) {
  .qr-columns {
    grid-template-columns: minmax(0, 11fr) minmax(0, 10fr);
  }
}
/* Beside the form, the label stays in view while the form scrolls: below the
   shell's top bar, and only where the window is tall enough to hold it. Not
   while a banner is up: with one the pane can be taller than the window, and
   a pinned pane would keep its own buttons below the fold. */
@media (min-height: 760px) {
  @container (min-width: 860px) {
    .qr-side[data-pinned="true"] {
      position: sticky;
      top: 90px;
    }
  }
}
.qr-side,
.qr-form {
  min-width: 0;
}
.qr-side {
  /* Clears the sticky top bar when the page scrolls the pane into view. */
  scroll-margin: 96px 0 16px;
}

/* The whole form freezes at once; the fieldset itself draws nothing. */
.qr-form__fields {
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
  margin: 0;
  padding: 0;
  border: 0;
}

.qr-stack {
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-width: 0;
}

/* Roll and length side by side; the length takes the next line when narrow. */
.qr-media {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: 14px 16px;
}
.qr-media__roll {
  flex: 3 1 24rem;
  min-width: 0;
}
.qr-media__length {
  flex: 1 1 9rem;
}
.qr-length {
  display: flex;
  align-items: center;
  gap: 8px;
}
.qr-length__input {
  width: 100%;
  min-width: 0;
  max-width: 8rem;
  font-variant-numeric: tabular-nums;
}
.qr-length__unit {
  color: var(--tds-ink-2);
}

.qr-rollcheck {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 2px 12px;
  margin: 8px 0 0;
  font-size: 13.5px;
  color: var(--tds-ink-3);
}
/* The sentence keeps a line to itself; the fix sits beside it only where
   there is room for both, otherwise under it. */
.qr-rollcheck__text {
  display: flex;
  flex: 1 1 26rem;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
}
.qr-rollcheck__fix {
  flex: none;
  margin-left: 10px;
}
.qr-rollcheck i {
  flex: none;
  font-size: 13px;
  translate: 0 1px;
}
.qr-rollcheck[data-tone="ok"] {
  color: var(--tds-ok);
}
.qr-rollcheck[data-tone="warn"] {
  color: var(--tds-warn);
  font-weight: 500;
}

.qr-defaults {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 2px 10px;
  margin: 0;
  font-size: 13.5px;
  color: var(--tds-ink-3);
}
.qr-defaults b {
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--tds-ink-2);
}

.qr-note {
  display: flex;
  align-items: baseline;
  gap: 8px;
  margin: 0;
  font-size: 13.5px;
  color: var(--tds-ink-2);
}
.qr-note i {
  flex: none;
  color: var(--tds-accent-ink);
  font-size: 13px;
  translate: 0 1px;
}

.qr-relay {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: 2px 10px;
  font-size: 13.5px;
  color: var(--tds-ink-2);
}
.qr-relay__text {
  display: flex;
  flex: 1 1 16rem;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
  margin: 0;
}
.qr-relay__text i {
  flex: none;
  color: var(--tds-accent-ink);
  font-size: 13px;
  translate: 0 1px;
}
.qr-relay__dismiss {
  margin-left: auto;
}

/* Label content: two columns, the long fields across both. */
.qr-content {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px 16px;
}
.qr-content__wide {
  grid-column: 1 / -1;
}
@container (max-width: 520px) {
  .qr-content {
    grid-template-columns: minmax(0, 1fr);
  }
}

.qr-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}
.qr-field__head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 4px 12px;
  min-width: 0;
}
.qr-count {
  flex: none;
  font-size: 12.5px;
  font-variant-numeric: tabular-nums;
  color: var(--tds-ink-3);
}
.qr-count[data-over="true"] {
  color: var(--tds-danger);
  font-weight: 600;
}

.qr-actions {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.qr-actions__buttons {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
/* A phone: the buttons share the row when both fit on one line each,
   otherwise each takes all of it. */
@media (max-width: 640px) {
  .qr-actions__buttons > * {
    flex: 1 1 auto;
    white-space: nowrap;
  }
}
.qr-actions__hint {
  margin: 0;
  font-size: 13.5px;
  color: var(--tds-ink-3);
}

.qr-check {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 44px;
  cursor: pointer;
}
</style>
