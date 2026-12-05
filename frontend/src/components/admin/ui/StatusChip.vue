<script setup lang="ts">
/**
 * A short state word on an opaque soft tint. Opaque on purpose: a chip has to
 * read the same on a panel, in a dialog and on a hovered row.
 *
 *   ok / warn / danger   state of a thing (Ready, Low ribbon, Offline)
 *   accent               in progress or currently active (Printing, Default)
 *   info                 a fact about its kind, not its state (Bundle, FloorHub)
 *   muted                neutral or switched off (Disabled, Unused)
 */
defineProps<{
  tone: "ok" | "warn" | "danger" | "info" | "accent" | "muted";
  /** PrimeIcons classes, e.g. `pi pi-check`. */
  icon?: string;
}>();

defineSlots<{ default?(): unknown }>();
</script>

<template>
  <span class="status-chip" :data-tone="tone">
    <i v-if="icon" :class="icon" aria-hidden="true" />
    <span class="status-chip__text"><slot /></span>
  </span>
</template>

<style scoped>
.status-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  max-width: 100%;
  min-height: 24px;
  padding: 0 9px;
  border-radius: 999px;
  background: var(--chip-fill);
  /* A hairline in the chip's own colour: the palest tints (warning in light)
     would otherwise dissolve into a white panel. */
  box-shadow: inset 0 0 0 1px color-mix(in srgb, currentColor 16%, transparent);
  color: var(--chip-ink);
  font-size: 12.5px;
  font-weight: 600;
  line-height: 1.3;
  vertical-align: middle;
}
.status-chip i {
  flex: none;
  font-size: 11px;
}
.status-chip__text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.status-chip[data-tone="ok"] {
  --chip-fill: var(--tds-ok-soft);
  --chip-ink: var(--tds-ok);
}
.status-chip[data-tone="warn"] {
  --chip-fill: var(--tds-warn-soft);
  --chip-ink: var(--tds-warn);
}
.status-chip[data-tone="danger"] {
  --chip-fill: var(--tds-danger-soft);
  --chip-ink: var(--tds-danger);
}
.status-chip[data-tone="accent"] {
  --chip-fill: var(--tds-accent-soft);
  --chip-ink: var(--tds-accent-ink);
}
.status-chip[data-tone="info"] {
  --chip-fill: var(--tds-badge-soft);
  --chip-ink: var(--tds-badge);
}
.status-chip[data-tone="muted"] {
  --chip-fill: var(--tds-muted);
  --chip-ink: var(--tds-ink-2);
}
</style>
