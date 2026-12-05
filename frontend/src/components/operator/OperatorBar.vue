<script setup lang="ts">
/**
 * The operator bar, one row that never wraps, and the notice row under it.
 * App.vue draws it above Print and Kiosk; what it shows of the page (site,
 * destination, Recent, the notice) comes from the parts the page registers
 * with provideOperatorBar() (composables/useOperatorBar.ts). Left to right:
 *
 *   brand          BrandMark, "TDS Printer" and the area (Print or Kiosk);
 *                  only the mark under 700px
 *   site chip      label tape with the orange edge: Project · Hall · Discipline,
 *                  a button on Print (also Ctrl/Cmd+K), text with a lock on
 *                  Kiosk; "Choose site", a wider scope or "Site unavailable"
 *   destination    label tape with the LED edge: printer, LED, state in words;
 *                  opens the printer sheet
 *   other printers desk Print only: a small status pill for each printer the
 *                  station may use that the destination chip does not show
 *   Recent         with an orange count while something needs checking
 *   station        desk Print (1200px and a fine pointer): the station menu's
 *                  contents laid out in the bar (StationMenu inline): Print or
 *                  Kiosk, Admin, theme, full screen, the station and Sign out.
 *                  Everywhere else, and always on Kiosk, the StationMenu button.
 *
 * Floating (16px around, radius 16, glass with blur) on a desk two-pane
 * layout; docked (full-bleed, hairline under it, the overlay fill, no blur)
 * everywhere else and always on the kiosk. Pads for the safe areas.
 */
import { computed, onBeforeUnmount, onMounted } from "vue";
import BrandMark from "@/components/BrandMark.vue";
import StatusLed from "@/components/admin/ui/StatusLed.vue";
import StationMenu from "@/components/operator/StationMenu.vue";
import { useOperatorBar } from "@/composables/useOperatorBar";
import { useOperatorLayout } from "@/composables/useOperatorLayout";
import { usePrinterWatch } from "@/composables/usePrinterWatch";
import { barPrinters, destinationChip, ledFor, otherPrinters, siteChip, worstLed } from "@/data/operatorShell";
import { pillFor, stateWord } from "@/data/printerPill";
import { useStationAuth } from "@/stores/stationAuth";

const props = defineProps<{ kiosk?: boolean }>();

const bar = useOperatorBar();
const layout = useOperatorLayout();
const stationAuth = useStationAuth();

const floating = computed(() => layout.floating && !props.kiosk);
const site = computed(() => (bar.value.site ? siteChip(bar.value.site) : null));
const siteButton = computed(() => !!site.value && !bar.value.siteLocked && !!bar.value.openSite);
const dest = computed(() => (bar.value.destination ? destinationChip(bar.value.destination) : null));
const attention = computed(() => bar.value.recent?.attention ?? 0);

/** Desk Print: everything the station menu holds sits in the bar itself. */
const inline = computed(() => !props.kiosk && layout.desk);
const others = computed(() => (inline.value ? otherPrinters(stationAuth.station?.allowed_printers, bar.value.destination) : []));
const othersWatch = usePrinterWatch({ ids: () => others.value.map((p) => p.id) });
/** Up to two named pills; more become one "N printers" pill with the worst LED. */
const pills = computed(() => barPrinters(others.value));
const moreTitle = computed(() => pills.value.more.map((p) => `${p.name}: ${otherState(p.id).word}`).join("\n"));
const moreLed = computed(() => worstLed(pills.value.more.map((p) => otherState(p.id).tone)));
function otherState(id: number) {
  const pill = pillFor(othersWatch.pings.value[id]);
  return { ...ledFor(pill), word: stateWord(pill) };
}
const shortcut = /Mac|iPhone|iPad|iPod/i.test(typeof navigator === "undefined" ? "" : navigator.platform || navigator.userAgent) ? "⌘K" : "Ctrl+K";

/** Ctrl/Cmd+K opens the site switcher on Print, wherever the focus is. */
function onKeydown(event: KeyboardEvent) {
  if (props.kiosk || event.repeat || event.altKey || event.shiftKey) return;
  if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "k") return;
  const open = bar.value.openSite;
  if (!open || bar.value.siteLocked) return;
  event.preventDefault();
  open();
}
onMounted(() => document.addEventListener("keydown", onKeydown));
onBeforeUnmount(() => document.removeEventListener("keydown", onKeydown));
</script>

<template>
  <div class="op-top" :data-chrome="floating ? 'floating' : 'docked'">
    <header class="op-bar" :class="{ 'admin-glass admin-glass--strong admin-glass--blur': floating, 'op-bar--inline': inline, 'op-bar--kiosk': kiosk }">
      <div class="op-brand">
        <BrandMark :size="32" />
        <span class="op-brand__text">
          <span class="op-brand__name">TDS Printer</span>
          <span class="op-brand__area">{{ kiosk ? "Kiosk" : "Print" }}</span>
        </span>
      </div>

      <button
        v-if="site && siteButton"
        type="button"
        class="op-tape op-tape--site"
        :data-tone="site.tone"
        data-shell="site-chip"
        aria-haspopup="dialog"
        aria-keyshortcuts="Control+K Meta+K"
        :aria-label="`${site.label}. Change site`"
        :title="`${site.label} (${shortcut})`"
        @click="bar.openSite?.()"
      >
        <span v-if="site.lead" class="op-tape__lead">{{ site.lead }}</span>
        <b class="op-tape__main">{{ layout.narrow ? site.short : site.main }}</b>
        <i class="pi pi-chevron-down op-tape__chev" aria-hidden="true" />
      </button>
      <span v-else-if="site" class="op-tape op-tape--site" :data-tone="site.tone" :title="site.label">
        <i v-if="bar.siteLocked" class="pi pi-lock op-tape__lock" aria-label="Locked site" />
        <span v-if="site.lead" class="op-tape__lead">{{ site.lead }}</span>
        <b class="op-tape__main">{{ layout.narrow ? site.short : site.main }}</b>
      </span>

      <component
        :is="bar.openPrinter ? 'button' : 'span'"
        v-if="dest"
        :type="bar.openPrinter ? 'button' : undefined"
        class="op-tape op-tape--dest"
        :data-led="dest.led"
        :data-shell="bar.openPrinter ? 'printer-chip' : undefined"
        :aria-haspopup="bar.openPrinter ? 'dialog' : undefined"
        :aria-label="bar.openPrinter ? `${dest.label}. Printer details` : undefined"
        :title="dest.remedy ? `${dest.label}. ${dest.remedy}` : dest.label"
        @click="bar.openPrinter?.()"
      >
        <StatusLed :tone="dest.led" :label="dest.word" :pulse="dest.pulse" />
        <b v-if="dest.name" class="op-tape__main op-tape__printer">{{ dest.name }}</b>
        <span class="op-tape__word" :class="{ 'op-tape__word--alone': !dest.name }">{{ dest.word }}</span>
        <i v-if="bar.openPrinter" class="pi pi-chevron-down op-tape__chev" aria-hidden="true" />
      </component>

      <component
        :is="bar.openPrinter ? 'button' : 'span'"
        v-for="p in pills.shown"
        :key="p.id"
        :type="bar.openPrinter ? 'button' : undefined"
        class="op-mini"
        :data-led="otherState(p.id).tone"
        :title="`${p.name}: ${otherState(p.id).word}`"
        :aria-label="`${p.name}: ${otherState(p.id).word}${bar.openPrinter ? '. Printer details' : ''}`"
        @click="bar.openPrinter?.()"
      >
        <StatusLed :tone="otherState(p.id).tone" :label="otherState(p.id).word" :pulse="otherState(p.id).pulse" />
        <span class="op-mini__name" aria-hidden="true">{{ p.name }}</span>
      </component>
      <component
        :is="bar.openPrinter ? 'button' : 'span'"
        v-if="pills.more.length"
        :type="bar.openPrinter ? 'button' : undefined"
        class="op-mini op-mini--more"
        :data-led="moreLed"
        :title="moreTitle"
        :aria-label="`${pills.more.length} other printers: ${moreTitle.replace(/\n/g, ', ')}${bar.openPrinter ? '. Printer details' : ''}`"
        @click="bar.openPrinter?.()"
      >
        <StatusLed :tone="moreLed" :label="moreLed === 'ok' ? 'All ready' : 'One needs a look'" />
        <span class="op-mini__name" aria-hidden="true">{{ pills.more.length }} printers</span>
      </component>

      <span class="op-bar__spacer" />

      <button v-if="bar.recent && !layout.narrow" type="button" class="op-bar-link" @click="bar.recent.open()">
        <i class="pi pi-clock" aria-hidden="true" />Recent
        <span v-if="attention" class="op-flag" :aria-label="`${attention} to check`">{{ attention }}</span>
      </button>
      <StationMenu :kiosk="kiosk" :inline="inline" :narrow="layout.narrow" :recent="bar.recent" :change-site="bar.changeSite" />
    </header>

    <div v-if="bar.notice" class="op-notice" :data-tone="bar.notice.tone" role="status">
      <i :class="bar.notice.tone === 'danger' ? 'pi pi-exclamation-circle' : 'pi pi-info-circle'" aria-hidden="true" />
      <span class="op-notice__text">{{ bar.notice.text }}</span>
      <button v-if="bar.notice.actionLabel && bar.notice.onAction" type="button" class="op-notice__btn" @click="bar.notice.onAction()">
        {{ bar.notice.actionLabel }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.op-top {
  display: flex;
  flex: none;
  flex-direction: column;
  gap: var(--op-gutter, 0px);
  min-width: 0;
}

/* ── the bar ── */
.op-bar {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  height: calc(var(--op-bar, 56px) + env(safe-area-inset-top));
  padding: env(safe-area-inset-top) max(8px, env(safe-area-inset-right)) 0 max(12px, env(safe-area-inset-left));
  color: var(--tds-ink);
}
/* Docked: full-bleed, a hairline under it, the overlay fill, no blur. */
[data-chrome="docked"] .op-bar {
  border-bottom: 1px solid var(--tds-glass-edge);
  background: var(--admin-overlay);
}
/* Floating: the admin top bar's glass (fill, edge, shine, shadow and blur
   come from the admin-glass classes; nothing here may set them) at radius 16. */
[data-chrome="floating"] .op-bar {
  border-radius: var(--op-bar-radius, 16px);
}

.op-brand {
  display: flex;
  flex: none;
  align-items: center;
  gap: 10px;
  margin-right: 6px;
}
.op-brand__text {
  display: flex;
  flex-direction: column;
  white-space: nowrap;
}
.op-brand__name {
  font: 600 18px/1 var(--admin-font-display);
  letter-spacing: 0.01em;
}
.op-brand__area {
  margin-top: 4px;
  font-size: 12px;
  line-height: 1;
  color: var(--tds-ink-3);
}

/* ── label tape: the site and the destination ── */
.op-tape {
  --edge: var(--tds-led-idle);
  position: relative;
  display: inline-flex;
  flex: 0 1 auto;
  align-items: center;
  gap: 9px;
  min-width: 0;
  height: 40px;
  padding: 0 10px 0 15px;
  border: 1px solid var(--tds-glass-edge);
  border-radius: 6px 12px 12px 6px;
  background: var(--tds-glass-sunken);
  color: var(--tds-ink);
  font-weight: 500;
  white-space: nowrap;
  touch-action: manipulation;
}
.op-tape::before {
  content: "";
  position: absolute;
  top: -1px;
  bottom: -1px;
  left: -1px;
  width: 4px;
  border-radius: 6px 0 0 6px;
  background: var(--edge);
}
button.op-tape {
  cursor: pointer;
}
button.op-tape:hover {
  background: color-mix(in srgb, var(--tds-glass-sunken) 70%, var(--tds-ink) 6%);
}
button.op-tape:focus-visible {
  outline: 2px solid var(--tds-accent);
  outline-offset: 2px;
}
.op-tape__lead {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  color: var(--tds-ink-2);
  font-weight: 400;
}
.op-tape__main {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  font-weight: 600;
}
.op-tape__word {
  flex: none;
  color: var(--tds-ink-2);
  font-weight: 400;
  font-size: 15px;
}
.op-tape__word--alone {
  color: var(--tds-ink);
  font-weight: 500;
}
.op-tape__chev {
  flex: none;
  font-size: 12px;
  color: var(--tds-ink-2);
}
.op-tape__lock {
  flex: none;
  font-size: 13px;
  color: var(--tds-ink-3);
}

/* The site truncates its project and hall first, the printer name after it. */
.op-tape--site {
  --edge: var(--tds-selected);
  flex-shrink: 1;
}
.op-tape--dest {
  flex-shrink: 2;
}
/* Desk Print, with the station's actions in the bar: the site and the
   printer keep their room; the site's lead (Project · Hall) gives way first. */
.op-bar--inline .op-tape--dest {
  flex-shrink: 0;
  max-width: 18rem;
}
.op-bar--inline .op-tape--site {
  min-width: 11rem;
}
.op-tape--dest[data-led="ok"] { --edge: var(--tds-led-ok); }
.op-tape--dest[data-led="warn"] { --edge: var(--tds-led-warn); }
.op-tape--dest[data-led="bad"] { --edge: var(--tds-led-bad); }

/* No site yet: a filled "Choose site", the action. */
.op-tape--site[data-tone="action"] {
  border-color: transparent;
  border-radius: 10px;
  padding-left: 14px;
  background: var(--p-primary-color);
  color: var(--p-primary-contrast-color);
}
.op-tape--site[data-tone="action"]::before {
  display: none;
}
.op-tape--site[data-tone="action"] .op-tape__chev {
  color: inherit;
}
.op-tape--site[data-tone="action"]:hover {
  background: var(--p-primary-hover-color);
}
/* A wider scope on a warning chip, a gone site on a danger chip. */
.op-tape--site[data-tone="warn"] {
  border-color: var(--tds-warn-edge);
  background: var(--tds-warn-soft);
  color: var(--tds-warn);
}
.op-tape--site[data-tone="danger"] {
  --edge: var(--tds-led-bad);
  border-color: var(--tds-danger-edge);
  background: var(--tds-danger-soft);
  color: var(--tds-danger);
}
.op-tape--site[data-tone="warn"] .op-tape__chev,
.op-tape--site[data-tone="danger"] .op-tape__chev {
  color: inherit;
}

.op-bar__spacer {
  flex: 1 1 0;
  min-width: 0;
}

/* ── quiet links: Recent, Admin, the theme button ── */
.op-bar :deep(.op-bar-link) {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 8px;
  height: 40px;
  padding: 0 12px;
  border-radius: 10px;
  color: var(--tds-ink-2);
  font-weight: 500;
  text-decoration: none;
  white-space: nowrap;
  cursor: pointer;
  touch-action: manipulation;
}
.op-bar :deep(.op-bar-link:hover) {
  background: var(--admin-hover);
  color: var(--tds-ink);
}
.op-bar :deep(.op-bar-link:focus-visible) {
  outline: 2px solid var(--tds-accent);
  outline-offset: -2px;
}
.op-bar :deep(.op-bar-link > i) {
  font-size: 15px;
}
.op-bar :deep(.theme-toggle-glass) {
  width: 40px;
  height: 40px;
}
/* The station's other printers: an LED and the name (an LED alone said
   nothing, owner 2026-12-05), the state in the tooltip and in words for a
   screen reader; at most three, the rest are "+N". The name gives way first
   when the bar is short of room. */
.op-mini {
  display: inline-flex;
  flex: 0 1 auto;
  align-items: center;
  gap: 7px;
  min-width: 46px;
  height: 32px;
  padding: 0 11px 0 9px;
  border: 1px solid var(--tds-glass-edge);
  border-radius: 999px;
  background: var(--tds-glass-sunken);
  color: var(--tds-ink);
  font-size: 14px;
  font-weight: 500;
  white-space: nowrap;
  touch-action: manipulation;
}
button.op-mini {
  cursor: pointer;
}
button.op-mini:hover {
  background: color-mix(in srgb, var(--tds-glass-sunken) 70%, var(--tds-ink) 6%);
}
button.op-mini:focus-visible {
  outline: 2px solid var(--tds-accent);
  outline-offset: 2px;
}
.op-mini__name {
  min-width: 0;
  max-width: 8rem;
  overflow: hidden;
  text-overflow: ellipsis;
}
.op-mini--more {
  font-variant-numeric: tabular-nums;
}
@media (max-width: 1439.98px) {
  .op-mini__name {
    max-width: 5.5rem;
  }
}
.op-flag {
  min-width: 20px;
  padding: 0 6px;
  border-radius: 999px;
  background: var(--tds-selected);
  color: var(--tds-selected-ink);
  font-size: 12px;
  font-weight: 600;
  line-height: 20px;
  text-align: center;
  font-variant-numeric: tabular-nums;
}

/* ── the notice row ── */
.op-notice {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 48px;
  padding: 6px max(8px, env(safe-area-inset-right)) 6px max(16px, env(safe-area-inset-left));
  border-bottom: 1px solid var(--notice-edge);
  background: var(--notice-fill);
  color: var(--tds-ink);
}
[data-chrome="floating"] .op-notice {
  border: 1px solid var(--notice-edge);
  border-radius: 14px;
}
.op-notice[data-tone="danger"] {
  --notice-fill: var(--tds-danger-soft);
  --notice-edge: var(--tds-danger-edge);
  --notice-ink: var(--tds-danger);
}
.op-notice[data-tone="warn"] {
  --notice-fill: var(--tds-warn-soft);
  --notice-edge: var(--tds-warn-edge);
  --notice-ink: var(--tds-warn);
}
.op-notice > i {
  flex: none;
  color: var(--notice-ink);
}
.op-notice__text {
  flex: 1 1 auto;
  min-width: 0;
  line-height: 1.35;
}
.op-notice__btn {
  flex: none;
  min-height: 40px;
  padding: 0 14px;
  border: 1px solid var(--notice-edge);
  border-radius: var(--admin-radius-control, 11px);
  background: var(--tds-surface);
  color: var(--tds-ink);
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
  touch-action: manipulation;
}
.op-notice__btn:focus-visible {
  outline: 2px solid var(--tds-accent);
  outline-offset: 2px;
}

/* ── a finger: 44px in the 56px bar ── */
@media (pointer: coarse) {
  .op-tape,
  .op-bar :deep(.op-bar-link) {
    height: 44px;
  }
  .op-notice__btn {
    min-height: var(--op-ctl, 48px);
  }
}
/* The kiosk is always touch, even on a wall panel that reports a fine pointer. */
.op-bar--kiosk .op-tape,
.op-bar--kiosk :deep(.op-bar-link),
.op-bar--kiosk :deep(.op-station) {
  height: 44px;
}


/* ── under 700px: the mark, the discipline, the LED and its word, "…" ── */
@media (max-width: 699.98px) {
  .op-bar {
    gap: 8px;
  }
  .op-brand {
    margin-right: 0;
  }
  .op-brand__text,
  .op-tape__lead {
    display: none;
  }
  .op-tape--site {
    flex: 1 1 auto;
  }
  .op-tape--dest .op-tape__printer,
  .op-tape--dest .op-tape__chev {
    display: none;
  }
  .op-tape--dest .op-tape__word {
    color: var(--tds-ink);
    font-weight: 500;
  }
  .op-bar__spacer {
    display: none;
  }
}
</style>
