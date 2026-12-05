<script setup lang="ts">
/**
 * What the bar's destination chip opens: the printer this site prints on,
 * its state in words, the remedy (the pill's title, which used to be only a
 * hover title), supply warnings as chips, when it was checked and "Check now"
 * (one ping). Then every printer this station may use with its LED and, for
 * a template with several eligible printers and no station default, the
 * choice of printer (asked once, remembered per station).
 *
 * The page passes its printer watch, so the readings here are the ones the
 * bar and the batch show. Printers never read before are checked once when
 * the sheet opens.
 */
import { computed, watch as watchValue } from "vue";
import OpSheet from "@/components/operator/OpSheet.vue";
import StatusChip from "@/components/admin/ui/StatusChip.vue";
import StatusLed from "@/components/admin/ui/StatusLed.vue";
import type { PrinterWatch } from "@/composables/usePrinterWatch";
import { checkedLabel, destinationChip, ledFor, type BarDestination, type PrinterChoiceOption } from "@/data/operatorShell";
import { pillFor, stateWord, warningSuffix } from "@/data/printerPill";

const visible = defineModel<boolean>("visible", { required: true });

const props = defineProps<{
  /** Where the site prints (what the bar's chip shows). */
  destination: BarDestination | null | undefined;
  /** The page's printer watch (usePrinterWatch). */
  watch: PrinterWatch;
  /** Every printer this station may use (station.allowed_printers). */
  printers: readonly { id: number; name: string }[];
  /** Templates that need a printer chosen on this station. */
  choices?: readonly PrinterChoiceOption[];
  /** The station's name, for the sentence when none of its printers can print this site. */
  stationName?: string;
}>();

const emit = defineEmits<{ choose: [templateId: number, printerId: number]; hide: [] }>();

const printerId = computed(() => (props.destination?.kind === "printer" ? props.destination.printerId : null));
const chip = computed(() => {
  const d = props.destination;
  if (!d) return null;
  // The chip follows the watch, so "Check now" shows here at once.
  return destinationChip(d.kind === "printer" ? { ...d, ping: props.watch.pings.value[d.printerId] } : d);
});
const sitePing = computed(() => (printerId.value == null ? undefined : props.watch.pings.value[printerId.value]));
const warnings = computed(() => {
  const ping = sitePing.value;
  const list = ping?.ok ? ping.device_status?.warnings ?? [] : [];
  return list
    .map((w) => warningSuffix([w]).replace(/^ · /, ""))
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1));
});
const title = computed(() => (chip.value?.name ? chip.value.name : "Printer"));
const explanation = computed(() => {
  switch (props.destination?.kind) {
    case "choose":
      return "This site's template can print on more than one of this station's printers. Choose one below; it is remembered for this station.";
    case "noPrinter":
      return `None of the printers for this site's template is allowed on ${props.stationName || "this station"}. Ask an administrator.`;
    case "noTemplate":
      return "This discipline has no label template, so its labels cannot print yet. Ask an administrator.";
    default:
      return "";
  }
});

function rowState(id: number) {
  const pill = pillFor(props.watch.pings.value[id]);
  return { ...ledFor(pill), word: stateWord(pill) };
}

/** What the server said when the printer did not answer, under the plain sentence. */
const details = computed(() => {
  const ping = sitePing.value;
  return ping && !ping.ok && pillFor(ping).label === "offline" ? ping.error : "";
});

// Printers never read before get one check when the sheet opens.
watchValue(
  visible,
  (open) => {
    if (!open) return;
    for (const p of props.printers) if (props.watch.pings.value[p.id] === undefined) void props.watch.checkNow(p.id);
  },
  { immediate: true },
);
</script>

<template>
  <OpSheet v-model:visible="visible" placement="menu" anchor="[data-shell='printer-chip']" :title="title" width="30rem" @hide="emit('hide')">
    <div class="printer-sheet">
      <section v-if="chip" class="ps-state" :data-led="chip.led">
        <div class="ps-state__head">
          <StatusLed :tone="chip.led" :label="chip.word" :pulse="chip.pulse" />
          <b class="ps-state__word">{{ chip.word }}</b>
        </div>
        <p v-if="chip.remedy" class="ps-state__remedy">{{ chip.remedy }}</p>
        <p v-if="details" class="ps-state__details">Details: {{ details }}</p>
        <p v-if="explanation" class="ps-state__remedy">{{ explanation }}</p>
        <div v-if="warnings.length" class="ps-state__chips">
          <StatusChip v-for="w in warnings" :key="w" tone="warn" icon="pi pi-exclamation-triangle">{{ w }}</StatusChip>
        </div>
        <div v-if="printerId != null" class="ps-state__check">
          <span class="ps-state__when">{{ watch.failed[printerId] ? `Check failed: ${watch.failed[printerId]}` : checkedLabel(watch.checkedAt[printerId]) }}</span>
          <button type="button" class="ps-btn" :disabled="watch.isChecking(printerId)" @click="watch.checkNow(printerId)">
            <i class="pi pi-refresh" aria-hidden="true" />{{ watch.isChecking(printerId) ? "Checking…" : "Check now" }}
          </button>
        </div>
      </section>

      <section v-for="choice in choices ?? []" :key="choice.templateId" class="ps-section">
        <h3 class="ps-heading">Choose a printer for {{ choice.templateName }}</h3>
        <div class="ps-choice" role="group" :aria-label="`Printer for ${choice.templateName}`">
          <button
            v-for="option in choice.options"
            :key="option.id"
            type="button"
            class="ps-choice__btn"
            :aria-pressed="choice.chosen === option.id ? 'true' : 'false'"
            @click="emit('choose', choice.templateId, option.id)"
          >
            <StatusLed :tone="rowState(option.id).tone" :label="rowState(option.id).word" :pulse="rowState(option.id).pulse" />
            <b>{{ option.name }}</b>
            <span class="ps-row__word">{{ rowState(option.id).word }}</span>
            <i v-if="choice.chosen === option.id" class="pi pi-check" aria-hidden="true" />
          </button>
        </div>
      </section>

      <section class="ps-section">
        <h3 class="ps-heading">Printers this station may use</h3>
        <p v-if="!printers.length" class="ps-empty">None. Ask an administrator.</p>
        <ul v-else class="ps-list">
          <li v-for="p in printers" :key="p.id" class="ps-row">
            <StatusLed :tone="rowState(p.id).tone" :label="rowState(p.id).word" :pulse="rowState(p.id).pulse" />
            <b class="ps-row__name">{{ p.name }}</b>
            <span class="ps-row__word">{{ rowState(p.id).word }}</span>
            <StatusChip v-if="p.id === printerId" tone="accent">This site</StatusChip>
          </li>
        </ul>
      </section>
    </div>
  </OpSheet>
</template>

<!-- Unscoped (teleported with the sheet), under the skin scope. -->
<style>
html.tds-admin .printer-sheet {
  display: flex;
  flex-direction: column;
  gap: 20px;
}
html.tds-admin .ps-state {
  padding: 14px 16px;
  border: 1px solid var(--tds-glass-edge);
  border-radius: 14px;
  background: var(--tds-glass-sunken);
  box-shadow: inset 4px 0 0 var(--ps-edge, var(--tds-led-idle));
}
html.tds-admin .ps-state[data-led="ok"] { --ps-edge: var(--tds-led-ok); }
html.tds-admin .ps-state[data-led="warn"] { --ps-edge: var(--tds-led-warn); }
html.tds-admin .ps-state[data-led="bad"] { --ps-edge: var(--tds-led-bad); }
html.tds-admin .ps-state__head {
  display: flex;
  align-items: center;
  gap: 10px;
}
html.tds-admin .ps-state__word {
  font: 600 20px/1.2 var(--admin-font-display);
}
html.tds-admin .ps-state__remedy {
  margin: 8px 0 0;
  line-height: 1.4;
}
html.tds-admin .ps-state__details {
  margin: 6px 0 0;
  font-size: 13.5px;
  color: var(--tds-ink-2);
  overflow-wrap: anywhere;
}
html.tds-admin .ps-state__chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 10px;
}
html.tds-admin .ps-state__check {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 12px;
  margin-top: 12px;
}
html.tds-admin .ps-state__when {
  font-size: 14px;
  color: var(--tds-ink-2);
  font-variant-numeric: tabular-nums;
}
html.tds-admin .ps-btn {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-height: 44px;
  padding: 0 14px;
  border: 1px solid var(--admin-field-edge);
  border-radius: var(--admin-radius-control, 11px);
  background: var(--tds-surface);
  color: var(--tds-ink);
  font-weight: 600;
  cursor: pointer;
  touch-action: manipulation;
}
html.tds-admin .ps-btn:disabled {
  color: var(--tds-ink-2);
  cursor: default;
}
html.tds-admin .ps-heading {
  margin: 0 0 8px;
  font: 600 16px/1.2 var(--admin-font);
  color: var(--tds-ink-2);
}
html.tds-admin .ps-list {
  margin: 0;
  padding: 0;
  list-style: none;
}
html.tds-admin .ps-row {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: var(--op-row, 48px);
  padding: 4px 2px;
  border-top: 1px solid var(--tds-glass-edge);
}
html.tds-admin .ps-row:first-child {
  border-top: 0;
}
html.tds-admin .ps-row__name {
  font-weight: 600;
}
html.tds-admin .ps-row__word {
  color: var(--tds-ink-2);
}
html.tds-admin .ps-row .status-chip {
  margin-left: auto;
}
html.tds-admin .ps-empty {
  margin: 0;
  color: var(--tds-ink-2);
}
html.tds-admin .ps-choice {
  display: flex;
  flex-direction: column;
  gap: var(--op-gap, 8px);
}
html.tds-admin .ps-choice__btn {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: var(--op-ctl, 48px);
  padding: 0 14px;
  border: 1px solid var(--admin-field-edge);
  border-radius: var(--admin-radius-control, 11px);
  background: var(--tds-surface);
  color: var(--tds-ink);
  text-align: left;
  cursor: pointer;
  touch-action: manipulation;
}
html.tds-admin .ps-choice__btn[aria-pressed="true"] {
  border-color: var(--tds-accent);
  background: var(--tds-accent-soft);
  box-shadow: inset 0 0 0 1px var(--tds-accent);
}
html.tds-admin .ps-choice__btn .pi-check {
  margin-left: auto;
  color: var(--tds-accent-ink);
}
@media (pointer: coarse) {
  html.tds-admin .ps-btn {
    min-height: var(--op-ctl, 48px);
  }
}
</style>
