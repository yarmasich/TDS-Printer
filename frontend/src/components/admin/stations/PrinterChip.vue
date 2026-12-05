<script setup lang="ts">
/**
 * One of a station's printers: its status LED, its name and, when it is the
 * station's default, a mark that says so. The chip is a link to the printer.
 */
import { computed } from "vue";
import type { PingResult } from "@/api/types";
import EntityLink from "@/components/admin/ui/EntityLink.vue";
import StatusLed from "@/components/admin/ui/StatusLed.vue";
import { printerLed } from "@/data/stationAdmin";

const props = defineProps<{
  id: number;
  name: string;
  /** The station sends to this printer when a template allows several of its printers. */
  isDefault?: boolean;
  /** The printer's last ping: `null` while it is being checked, absent before the first check. */
  ping?: PingResult | null;
}>();

const led = computed(() => printerLed(props.ping));
</script>

<template>
  <EntityLink class="printer-chip" section="printers" :id="id" :title="`${name}: ${led.label}${isDefault ? ' · default printer' : ''}`">
    <StatusLed :tone="led.tone" :label="led.label" :pulse="led.pulse" />
    <span class="printer-chip__name">{{ name }}</span>
    <!-- The comma is for a screen reader, which would otherwise run the two words together. -->
    <span v-if="isDefault" class="printer-chip__default"><span class="printer-chip__comma">, </span>Default</span>
  </EntityLink>
</template>

<style scoped>
/* `a.` outranks the inline-link look EntityLink gives its own root, whichever
   stylesheet happens to load last. */
a.printer-chip {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  max-width: 100%;
  min-height: 30px;
  padding: 3px 11px 3px 10px;
  border: 1px solid var(--tds-glass-edge);
  border-radius: 999px;
  background: var(--tds-glass-sunken);
  color: var(--tds-ink);
  font-size: 14px;
  font-weight: 500;
  line-height: 1.25;
  overflow-wrap: normal;
  transition: border-color 0.15s;
}
a.printer-chip:hover {
  border-color: var(--admin-field-edge-hover);
  background-image: linear-gradient(var(--admin-hover) 0 0);
  text-decoration: none;
}
a.printer-chip:active {
  background-image: linear-gradient(var(--admin-press) 0 0);
}

.printer-chip__name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
/* A second fact about the same chip, so it is set apart by a hairline rather
   than drawn as a chip inside a chip. */
.printer-chip__default {
  flex: none;
  padding-left: 8px;
  border-left: 1px solid var(--tds-glass-edge);
  color: var(--tds-accent-ink);
  font-size: 12.5px;
  font-weight: 600;
}

.printer-chip__comma {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: pre;
}

@media (pointer: coarse) {
  /* The chip itself is the 44px target; EntityLink's wider invisible tap area
     would reach into the chips beside it. */
  a.printer-chip {
    min-height: 44px;
    padding-inline: 14px 15px;
  }
  a.printer-chip::after {
    content: none;
  }
}
@media (prefers-reduced-motion: reduce) {
  a.printer-chip {
    transition: none;
  }
}
</style>
