<script setup lang="ts">
/**
 * "This batch": the only place that sends. Everything it shows comes from the
 * print session (usePrintSessionContext), and every print goes through
 * session.print.run(), the ported guard chain of useBatchPrint: the Print
 * button, Ctrl/Cmd+Enter from anywhere, "Send anyway" and the in-place
 * question all call it, and it refuses a second run while one is active.
 *
 * Two panes (useOperatorLayout().twoPanes): a pane at the right, header,
 * pinned attention blocks, one group per destination printer, and a fixed
 * footer with the Operator and Reason pickers and the Print button. While a
 * badge is needed the badge step takes the place of the pane.
 * One column: a bar at the bottom (summary and a short Print) that opens the
 * same content in a sheet; the sheet opens by itself for anything new except
 * "all sent", and the badge step is a full-height sheet.
 *
 * It also owns Recent (the drawer and the bar's Recent count) and listens for
 * showBatch() from the Find pane ("Resolve", the strip's "Details").
 *
 *   <BatchPane />                 the session's PrintPanel above provides the rest
 *   <BatchPane :watch="watch" />  optional: "Check again" goes through the page's printer watch
 */
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from "vue";
import type { AuthName, PingResult, Reason } from "@/api/types";
import type { BatchRow as Row } from "@/data/batchView";
import { api } from "@/api/client";
import OpSheet from "@/components/operator/OpSheet.vue";
import BadgeStep from "@/components/print/BadgeStep.vue";
import BatchAttention from "@/components/print/BatchAttention.vue";
import BatchBar from "@/components/print/BatchBar.vue";
import BatchGroup from "@/components/print/BatchGroup.vue";
import BatchSheet from "@/components/print/BatchSheet.vue";
import PrintButton from "@/components/print/PrintButton.vue";
import QuickPickChip from "@/components/print/QuickPickChip.vue";
import RecentDrawer from "@/components/print/RecentDrawer.vue";
import { usePrintSessionContext } from "@/composables/usePrintSession";
import { useOperatorLayout } from "@/composables/useOperatorLayout";
import { provideOperatorBar, useOperatorBar } from "@/composables/useOperatorBar";
import { useOperatorCatalogue } from "@/composables/useOperatorCatalogue";
import type { PrinterWatch } from "@/composables/usePrinterWatch";
import { choiceMemory } from "@/data/operatorContext";
import {
  BATCH_HIDE_EVENT, BATCH_SHOW_EVENT, FAILURE_KEY, SENT_FOLD_KIOSK_MS, attentionBlocks, badgeAtPrint, barButton, barSummary, barTone, choicePrefill,
  countLine, emptyView, footerView, isPrintShortcut, newAttention, printShortcutAllowed, reasonHighlight, recentAttention,
  removalOrder, reprintIds, sentToFold,
  type AttentionBlock, type AttentionNote, type BatchFocus, type BlockAction, type ShortcutPlace,
} from "@/data/batchPane";
import { useCart } from "@/stores/cart";
import { usePrinterPings } from "@/stores/printerPings";
import { useStationAuth } from "@/stores/stationAuth";

const props = defineProps<{
  /** The page's printer watch: "Check again" then shares its single flight and "Checked" time. */
  watch?: PrinterWatch | null;
  /** No answer from the print server (the page's notice row says so): Print is off with that reason. */
  offline?: boolean;
  /**
   * The printer whose fault the page's notice row states, with its "Check
   * again". A fault is said once (owner decision 7): that printer's group and
   * the hold show its LED, its state word and one short line only.
   */
  noticed?: number | null;
}>();

const session = usePrintSessionContext();
const layout = useOperatorLayout();
const bar = useOperatorBar();
const catalogue = useOperatorCatalogue();
const cart = useCart(session.mode);
const stationAuth = useStationAuth();
const printers = usePrinterPings();

const kiosk = session.mode === "kiosk";
const print = session.print;
const view = session.view;
const phase = print.phase;
const locked = print.locked;
const station = computed(() => stationAuth.station);
const floating = computed(() => layout.floating && !kiosk);
const twoPanes = computed(() => layout.twoPanes);

// ── printers: readings and "Check again" ────────────────────────────────

const pings = computed<Record<number, PingResult | null | undefined>>(() => props.watch?.pings.value ?? printers.pingByPrinter);
const checkingHere = reactive<Record<number, boolean>>({});
const isChecking = (id: number) => (props.watch ? props.watch.isChecking(id) : !!checkingHere[id]);

/** One fresh ping. It never prints: Print comes back by itself if the printer is fine. */
async function checkNow(id: number) {
  if (props.watch) {
    await props.watch.checkNow(id);
    return;
  }
  if (checkingHere[id]) return;
  checkingHere[id] = true;
  try {
    await printers.pingOne(id);
  } catch {
    /* the last reading stays; the group keeps its remedy */
  } finally {
    delete checkingHere[id];
  }
}

// ── pickers ─────────────────────────────────────────────────────────────

const operators = ref<AuthName[]>([]);
const reasons = ref<Reason[]>([]);
const badge = computed(() => badgeAtPrint(cart.items, catalogue.state.projects));
const reprints = computed(() => reprintIds(view.value, session.sentToday));
const highlightReason = computed(() =>
  reasonHighlight({ reprints: reprints.value.size, reasons: reasons.value.length, reason: session.reason.value }),
);
const showOperator = computed(() => badge.value || operators.value.length > 0);
const showReason = computed(() => reasons.value.length > 0);

onMounted(() => {
  // A picker is hidden while its list is empty, so a failed read only hides it.
  api.get<AuthName[]>("/api/auth-names").then((list) => (operators.value = list)).catch(() => {});
  api.get<Reason[]>("/api/reasons").then((list) => (reasons.value = list)).catch(() => {});
  void catalogue.load();
});

// ── printer choice: a remembered, still eligible choice shows at once ──

watch(
  () => view.value.choicesNeeded.map((c) => `${c.templateId}:${c.printers.map((p) => p.id).join(",")}`).join("|"),
  () => {
    if (phase.value !== "idle" || !station.value) return;
    const remembered = choiceMemory(station.value.id).read();
    for (const [templateId, printerId] of choicePrefill(view.value.choicesNeeded, remembered)) print.choose(templateId, printerId);
  },
  { immediate: true },
);

// ── rows: one flash for a row added while the pane is open ─────────────

const known = ref<ReadonlySet<number> | undefined>(undefined);
const seen = new Set<number>();
watch(
  () => [cart.items.map((i) => i.id).join(","), cart.loading] as const,
  ([, loading]) => {
    // The first full read after mounting is what was already there.
    if (!known.value && !loading && cart.revision > 0) {
      for (const item of cart.items) seen.add(item.id);
      known.value = new Set(seen);
      return;
    }
    // Rows drawn now flash once (BatchRow keeps its flag); afterwards they are known.
    void nextTick(() => {
      for (const item of cart.items) seen.add(item.id);
      if (known.value) known.value = new Set(seen);
    });
  },
  { immediate: true },
);

const groups = computed(() => view.value.groups);
const empty = computed(() => (view.value.total === 0 ? emptyView(bar.value.destination) : null));
const count = computed(() => countLine(view.value));
const canClear = computed(() => cart.items.length > 0);

// ── attention blocks ────────────────────────────────────────────────────

const resultAt = ref<number | null>(null);
watch(
  print.result,
  (next, previous) => {
    if (!next) resultAt.value = null;
    else if (!(previous && next.kind === "outcome" && previous.kind === "outcome" && next.outcome === previous.outcome)) resultAt.value = Date.now();
  },
  { immediate: true },
);

const dismissed = ref<ReadonlySet<string>>(new Set());
const note = shallowRef<AttentionNote | null>(null);
let noteSeq = 0;

function dismiss(keys: string[]) {
  if (!keys.length) return;
  dismissed.value = new Set([...dismissed.value, ...keys]);
}

const blocks = computed(() =>
  attentionBlocks({
    view: view.value,
    result: print.result.value,
    resultAt: resultAt.value,
    error: print.error.value,
    leftover: session.leftover.value,
    recent: session.recent.value.batches,
    printers: station.value?.allowed_printers ?? [],
    dismissed: dismissed.value,
    note: note.value,
  }),
);
const tone = computed(() => barTone(blocks.value));

// "All sent" folds into the last-batch strip at the next search, and on the kiosk after 90 s.
watch(session.searchedText, (text) => {
  if (text) dismiss(sentToFold(blocks.value));
});
let foldTimer: ReturnType<typeof setTimeout> | null = null;
watch(
  () => sentToFold(blocks.value).join("|"),
  (keys) => {
    if (!kiosk) return;
    if (foldTimer) clearTimeout(foldTimer);
    foldTimer = keys ? setTimeout(() => dismiss(keys.split("|")), SENT_FOLD_KIOSK_MS) : null;
  },
);

async function onAction(block: AttentionBlock, action: BlockAction) {
  switch (action.id) {
    case "printed":
    case "notPrinted":
      if (action.itemId != null) await print.resolve(action.itemId, action.id);
      break;
    case "printAgain":
      await printAgain(block);
      break;
    case "done":
      dismiss([block.key]);
      focusSearch();
      break;
    case "checkAgain":
      if (action.printerId != null) await checkNow(action.printerId);
      break;
    case "keep":
      session.keepLeftover();
      break;
    case "clearLeftover":
      await session.clearLeftover();
      break;
    case "dismiss":
      if (block.key === FAILURE_KEY) print.error.value = "";
      else if (block.kind === "error" && print.result.value?.kind === "error") print.result.value = null;
      else if (block.kind === "note") note.value = null;
      else dismiss([block.key]);
      break;
  }
}

/** "Print again" on the sent block: re-adds by label id, on this tap. It never sends. */
async function printAgain(block: AttentionBlock) {
  const result = await session.printAgain({ labels: block.again ?? [] });
  dismiss([block.key]);
  const key = `note:${++noteSeq}`;
  if (!result.ok) {
    const message = "message" in result && result.message ? result.message : "";
    note.value = { key, tone: "danger", title: "Not added", body: message || result.note || "Nothing was added." };
  } else if (result.note) {
    note.value = { key, tone: "info", title: `Added ${result.added} to the batch`, body: result.note };
  } else if (!result.added && result.skipped) {
    note.value = { key, tone: "info", title: "Already in the batch", body: "" };
  } else {
    note.value = null;
  }
}

// ── footer ──────────────────────────────────────────────────────────────

const footer = computed(() =>
  footerView({
    view: view.value,
    phase: phase.value,
    button: session.printButton.value,
    question: print.question.value,
    progress: session.progress.progress.value,
    stalled: session.progress.stalled.value,
    sending: print.sending.value,
    alreadySending: print.result.value?.kind === "alreadySending",
    offline: props.offline,
  }),
);
const summary = computed(() => barSummary(view.value));
const short = computed(() => barButton(footer.value, view.value));

function runPrint(options: { anyway?: boolean } = {}) {
  if (props.offline) return;
  void print.run(options);
}

async function checkHeld(ids: number[]) {
  await Promise.all(ids.map((id) => checkNow(id)));
}

// ── rows and the batch ──────────────────────────────────────────────────

async function removeRow(row: Row) {
  for (const id of removalOrder(row)) {
    if (!(await print.removeRow(id))) break;
  }
  focusSearch();
}

async function clearBatch() {
  if (await print.clearBatch()) {
    dismiss(blocks.value.filter((b) => b.kind === "sent" || b.kind === "notSent").map((b) => b.key));
    focusSearch();
  }
}

function choose(templateId: number, printerId: number) {
  print.choose(templateId, printerId);
}

// ── focus ───────────────────────────────────────────────────────────────

const root = ref<HTMLElement | null>(null);

/**
 * The search field takes the focus back after an act in the batch (the class
 * hook is the Find pane's): on a desk, and on touch while the field types
 * through the cable keypad (`inputmode="none"`), so no system keyboard opens.
 * In the field's text mode ("abc") a touch device keeps its focus where it is.
 */
function focusSearch() {
  // Never while the badge step waits: the scan field keeps the focus.
  if (print.rfid.open.value) return;
  void nextTick(() => {
    const field = document.querySelector<HTMLInputElement>("input.search-input");
    if (!field || (!layout.desk && field.inputMode !== "none")) return;
    field.focus({ preventScroll: true });
  });
}

function blockElement(focus: BatchFocus | undefined): HTMLElement | null {
  const scope: ParentNode = (twoPanes.value ? root.value : document.querySelector(".op-sheet [data-batch-sheet]")?.closest(".op-sheet")) ?? document;
  if (focus === "unconfirmed" || focus === "leftover") return scope.querySelector<HTMLElement>(`[data-block-kind="${focus}"]`);
  if (focus === "result") return scope.querySelector<HTMLElement>('[data-block-kind]:not([data-block-kind="unconfirmed"]):not([data-block-kind="leftover"])');
  return scope.querySelector<HTMLElement>("[data-block-kind]");
}

let pendingFocus: BatchFocus | undefined | null = null;

function focusBlock(focus: BatchFocus | undefined) {
  const el = blockElement(focus);
  if (!el) return;
  el.focus({ preventScroll: true });
  el.scrollIntoView({ block: "nearest", behavior: "smooth" });
}

/** showBatch(focus) from the Find pane: in one column the sheet opens; the named block takes the focus. */
function show(focus: BatchFocus | undefined) {
  if (focus === "recent") {
    recentOpen.value = true;
    return;
  }
  if (twoPanes.value) {
    void nextTick(() => focusBlock(focus));
    return;
  }
  if (sheetOpen.value) void nextTick(() => focusBlock(focus));
  else {
    pendingFocus = focus;
    sheetOpen.value = true;
  }
}

function onShowEvent(event: Event) {
  show((event as CustomEvent<{ focus?: BatchFocus }>).detail?.focus);
}

/** hideBatch(): the kiosk's idle reset closes the sheets (the badge step is closed by the session). */
function hideSheets() {
  sheetOpen.value = false;
  recentOpen.value = false;
}

// ── one column: the sheet ───────────────────────────────────────────────

const sheetOpen = ref(false);
const badgeOpen = computed(() => print.rfid.open.value);
const badgeSheet = computed({
  get: () => badgeOpen.value && !twoPanes.value,
  set: () => {
    /* the step closes only through Cancel or a finished send */
  },
});

let shownKeys = new Set<string>(blocks.value.map((b) => b.key));
watch(
  () => blocks.value.map((b) => b.key).join("|"),
  () => {
    if (!twoPanes.value && !badgeOpen.value && newAttention(shownKeys, blocks.value)) sheetOpen.value = true;
    shownKeys = new Set(blocks.value.map((b) => b.key));
  },
);
watch(phase, (now) => {
  if (twoPanes.value) return;
  if (now === "asking" || now === "choosing") sheetOpen.value = true;
});
watch(badgeOpen, (open) => {
  if (open) sheetOpen.value = false;
});
// A leftover flag is set by the kiosk's idle reset: the next person starts with the sheets closed.
watch(
  () => session.leftover.value,
  (now, before) => {
    if (now && !before) hideSheets();
  },
);

function onSheetShow() {
  const focus = pendingFocus;
  pendingFocus = null;
  if (focus !== null) void nextTick(() => focusBlock(focus));
}

// ── Recent ──────────────────────────────────────────────────────────────

const recentOpen = ref(false);
provideOperatorBar(() => ({
  recent: { attention: recentAttention(view.value), open: () => (recentOpen.value = true) },
}));

// ── Ctrl/Cmd+Enter: Print, from anywhere ────────────────────────────────

function placeOf(target: EventTarget | null): ShortcutPlace {
  if (document.querySelector(".tds-confirm-dialog")) return "confirm";
  const el = target instanceof Element ? target : null;
  const dialog = el?.closest('[role="dialog"], [role="alertdialog"]');
  if (!dialog) return "page";
  if (dialog.getAttribute("role") === "alertdialog") return "confirm";
  return dialog.querySelector("[data-batch-sheet]") ? "batchSheet" : "dialog";
}

function onKeydown(event: KeyboardEvent) {
  if (!isPrintShortcut(event)) return;
  if (!printShortcutAllowed(event, placeOf(event.target))) {
    // A held key must not activate a focused button either.
    if (event.repeat) event.preventDefault();
    return;
  }
  event.preventDefault();
  if (props.offline) return;
  void session.printShortcut(event);
}

onMounted(() => {
  document.addEventListener("keydown", onKeydown);
  document.addEventListener(BATCH_SHOW_EVENT, onShowEvent);
  document.addEventListener(BATCH_HIDE_EVENT, hideSheets);
});
onBeforeUnmount(() => {
  document.removeEventListener("keydown", onKeydown);
  document.removeEventListener(BATCH_SHOW_EVENT, onShowEvent);
  document.removeEventListener(BATCH_HIDE_EVENT, hideSheets);
  if (foldTimer) clearTimeout(foldTimer);
});
</script>

<template>
  <aside
    ref="root"
    class="batch-pane"
    :class="{
      'batch-pane--pane': twoPanes,
      'batch-pane--bar': !twoPanes,
      'batch-pane--floating': twoPanes && floating,
      'batch-pane--docked': twoPanes && !floating,
      'batch-pane--kiosk': kiosk,
      'admin-glass admin-glass--strong admin-glass--blur': twoPanes && floating,
    }"
    aria-label="This batch"
    data-batch-pane
  >
    <template v-if="twoPanes">
      <BadgeStep v-if="badgeOpen" />
      <template v-else>
        <header class="bp__head">
          <h2 class="bp__title">This batch</h2>
          <span class="bp__count">{{ count }}</span>
          <button v-if="canClear" type="button" class="bp__clear" :disabled="locked" @click="clearBatch">Clear</button>
        </header>
        <div class="bp__body">
          <BatchAttention :blocks="blocks" :locked="locked" :checking="isChecking" @action="onAction" />
          <BatchGroup
            v-for="group in groups"
            :key="group.key"
            :group="group"
            :station-name="station?.display_name"
            :items="cart.items"
            :pings="pings"
            :chosen="group.needsChoice ? (print.choices.value[group.needsChoice.templateId] ?? null) : null"
            :reprints="reprints"
            :known="known"
            :locked="locked"
            :can-choose="!locked || phase === 'choosing'"
            :checking="group.printer ? isChecking(group.printer.id) : false"
            :kiosk="kiosk"
            :noticed="noticed"
            @remove="removeRow"
            @choose="choose"
            @check-again="checkNow"
          />
          <template v-if="empty">
            <BatchGroup
              v-if="empty.group"
              :group="empty.group"
              :pings="pings"
              :checking="isChecking(empty.group.printer!.id)"
              :kiosk="kiosk"
              :noticed="noticed"
              @check-again="checkNow"
            />
            <p class="bp__empty"><b>{{ empty.title }}</b>{{ empty.body }}</p>
          </template>
        </div>
        <footer class="bp__foot">
          <div v-if="showOperator || showReason" class="bp__picks">
            <QuickPickChip
              v-if="showOperator"
              v-model="session.operator.value"
              label="Operator"
              :options="operators"
              option-label="name"
              option-value="name"
              :fixed="badge ? 'Badge at print' : undefined"
              :fixed-icon="badge ? 'pi pi-id-card' : undefined"
              :disabled="locked"
            />
            <QuickPickChip
              v-if="showReason"
              v-model="session.reason.value"
              label="Reason"
              :options="reasons"
              option-label="text"
              option-value="text"
              :highlight="highlightReason"
              :disabled="locked"
            />
          </div>
          <PrintButton
            :footer="footer"
            :desk="layout.desk"
            :checking="isChecking"
            :noticed="noticed"
            @print="runPrint()"
            @confirm="print.confirm()"
            @cancel="print.cancel()"
            @check-again="checkHeld"
            @send-anyway="runPrint({ anyway: true })"
            @review="show('leftover')"
          />
        </footer>
      </template>
    </template>

    <template v-else>
      <BatchBar :summary="summary" :button="short" :tone="tone" :expanded="sheetOpen" @open="sheetOpen = true" @print="runPrint()" />
      <BatchSheet
        v-model:visible="sheetOpen"
        :count="count"
        :can-clear="canClear"
        :locked="locked"
        @show="onSheetShow"
        @hide="focusSearch"
        @clear="clearBatch"
      >
        <BatchAttention :blocks="blocks" :locked="locked" :checking="isChecking" @action="onAction" />
        <BatchGroup
          v-for="group in groups"
          :key="group.key"
          :group="group"
          :station-name="station?.display_name"
          :items="cart.items"
          :pings="pings"
          :chosen="group.needsChoice ? (print.choices.value[group.needsChoice.templateId] ?? null) : null"
          :reprints="reprints"
          :known="known"
          :locked="locked"
          :can-choose="!locked || phase === 'choosing'"
          :checking="group.printer ? isChecking(group.printer.id) : false"
          :kiosk="kiosk"
          :noticed="noticed"
          @remove="removeRow"
          @choose="choose"
          @check-again="checkNow"
        />
        <template v-if="empty">
          <BatchGroup
            v-if="empty.group"
            :group="empty.group"
            :pings="pings"
            :checking="isChecking(empty.group.printer!.id)"
            :kiosk="kiosk"
            :noticed="noticed"
            @check-again="checkNow"
          />
          <p class="bp__empty"><b>{{ empty.title }}</b>{{ empty.body }}</p>
        </template>
        <template #footer>
          <div v-if="showOperator || showReason" class="bp__picks">
            <QuickPickChip
              v-if="showOperator"
              v-model="session.operator.value"
              label="Operator"
              :options="operators"
              option-label="name"
              option-value="name"
              :fixed="badge ? 'Badge at print' : undefined"
              :fixed-icon="badge ? 'pi pi-id-card' : undefined"
              :disabled="locked"
            />
            <QuickPickChip
              v-if="showReason"
              v-model="session.reason.value"
              label="Reason"
              :options="reasons"
              option-label="text"
              option-value="text"
              :highlight="highlightReason"
              :disabled="locked"
            />
          </div>
          <PrintButton
            :footer="footer"
            :desk="false"
            :checking="isChecking"
            :noticed="noticed"
            @print="runPrint()"
            @confirm="print.confirm()"
            @cancel="print.cancel()"
            @check-again="checkHeld"
            @send-anyway="runPrint({ anyway: true })"
            @review="show('leftover')"
          />
        </template>
      </BatchSheet>
      <OpSheet
        v-model:visible="badgeSheet"
        title="Scan your badge"
        placement="bottom"
        :dismissable="false"
        :return-focus="false"
        class="bp-badge-sheet"
        @hide="focusSearch"
      >
        <BadgeStep sheet />
      </OpSheet>
    </template>

    <RecentDrawer v-model:visible="recentOpen" @hide="focusSearch" />
  </aside>
</template>

<style scoped>
.batch-pane {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  color: var(--tds-ink);
}
/* Two panes: the right-hand column, as tall as the body row. */
.batch-pane--pane {
  flex: none;
  align-self: stretch;
  width: var(--op-batch-width, 360px);
  overflow: hidden;
  border-radius: var(--op-pane-radius, 22px);
}
/* Docked (touch, kiosk, under 1200px): full height, a hairline on its left,
   the opaque overlay fill, no blur. */
.batch-pane--docked {
  border-radius: 0;
  border-left: 1px solid var(--tds-glass-edge);
  background: var(--admin-overlay);
}
/* One column: only the bar stands in the page; the content opens in a sheet. */
.batch-pane--bar {
  flex: none;
}

.bp__head {
  display: flex;
  flex: none;
  align-items: baseline;
  gap: 10px;
  padding: 16px 12px 10px 18px;
}
.bp__title {
  margin: 0;
  font: 600 21px/1 var(--admin-font-display);
  letter-spacing: 0.005em;
}
.bp__count {
  color: var(--tds-ink-2);
  font-size: 0.94em;
  font-variant-numeric: tabular-nums;
}
.bp__clear {
  align-self: center;
  min-height: 40px;
  margin: -6px 0 -6px auto;
  padding: 0 10px;
  border: 0;
  border-radius: 9px;
  background: none;
  color: var(--tds-ink);
  font: inherit;
  font-size: 0.94em;
  font-weight: 600;
  cursor: pointer;
  touch-action: manipulation;
}
.bp__clear:hover:not(:disabled) {
  background: var(--admin-hover);
}
.bp__clear:focus-visible {
  outline: 2px solid var(--tds-accent);
  outline-offset: -2px;
}
.bp__clear:disabled {
  cursor: default;
  opacity: 0.5;
}
/* A finger (or a window under 1100px, or the kiosk): the table's control height. */
.batch-pane--kiosk .bp__clear {
  min-height: 48px;
}
@media (pointer: coarse) {
  .bp__clear {
    min-height: var(--op-ctl, 48px);
  }
}
@media (pointer: coarse), (max-width: 1099.98px) {
  .bp__clear {
    min-height: 48px;
  }
}

/* The rows scroll inside the pane; the head and the footer stay. */
.bp__body {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 12px;
  min-height: 0;
  padding: 0 12px 8px;
  overflow-y: auto;
  overscroll-behavior: contain;
}
.bp__empty {
  /* At the top, under the printer groups: never in the middle of a tall empty pane (owner decision 7). */
  margin: 4px 0 0;
  padding: 0 8px;
  color: var(--tds-ink-2);
  font-size: 0.94em;
  line-height: 1.45;
}
.bp__empty b {
  display: block;
  margin-bottom: 4px;
  color: var(--tds-ink);
  font: 600 1.15em/1.3 var(--admin-font);
}
.bp__foot {
  display: flex;
  flex: none;
  flex-direction: column;
  gap: 10px;
  padding: 12px;
  padding-bottom: calc(12px + env(safe-area-inset-bottom));
  border-top: 1px solid var(--tds-glass-edge);
}
.bp__picks {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(0, 1fr));
  gap: var(--op-gap, 8px);
}
</style>

<!-- The badge step in one column fills the screen: the sheet is teleported
     to <body>, outside this component's scope attribute; the class is this
     component's own. -->
<style>
html.tds-admin .op-sheet--bottom.bp-badge-sheet {
  height: 100dvh;
  max-height: 100dvh;
  border-radius: 0;
}
html.tds-admin .bp-badge-sheet .op-sheet__content {
  display: flex;
  flex-direction: column;
  padding: 0;
}
/* The step carries its own large title, as in the pane; the sheet keeps it as its name (aria-labelledby). */
html.tds-admin .bp-badge-sheet .op-sheet__header {
  display: none;
}
</style>
