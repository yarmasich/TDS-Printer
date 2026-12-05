<script setup lang="ts">
/**
 * The admin's signature device: a printer's state as a glowing LED, used
 * wherever a printer appears. Colour is never the only signal: `label` is
 * what a screen reader announces and what a hover shows, and every place an
 * LED is used also writes the state in words beside it.
 */
defineProps<{
  tone: "ok" | "warn" | "bad" | "idle";
  /** The state in words, e.g. "Ready" or "Offline since 09:42". */
  label: string;
  /** A slow ring for "working on it" (checking, printing). Off by default. */
  pulse?: boolean;
}>();
</script>

<template>
  <span
    class="status-led"
    :class="{ 'status-led--pulse': pulse }"
    :data-tone="tone"
    role="img"
    :aria-label="label"
    :title="label"
  />
</template>

<style scoped>
.status-led {
  --led: var(--tds-led-idle);
  position: relative;
  display: inline-block;
  flex: none;
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: var(--led);
  box-shadow:
    0 0 0 3px color-mix(in srgb, var(--led) 22%, transparent),
    0 0 12px color-mix(in srgb, var(--led) 65%, transparent);
  vertical-align: middle;
}
.status-led[data-tone="ok"] {
  --led: var(--tds-led-ok);
}
.status-led[data-tone="warn"] {
  --led: var(--tds-led-warn);
}
.status-led[data-tone="bad"] {
  --led: var(--tds-led-bad);
}
/* An LED that is off does not glow: the halo stays, the light does not. */
.status-led[data-tone="idle"] {
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--led) 22%, transparent);
}

.status-led--pulse::after {
  content: "";
  position: absolute;
  inset: -3px;
  border: 2px solid var(--led);
  border-radius: 50%;
  animation: status-led-pulse 1.6s ease-out infinite;
}
@keyframes status-led-pulse {
  from {
    opacity: 0.9;
    transform: scale(0.6);
  }
  to {
    opacity: 0;
    transform: scale(1.9);
  }
}
/* A lit LED that pulses is a printer at work: the light itself blinks, as the
   one on the printer does. The ring is kept for an unlit LED (checking). */
.status-led--pulse:not([data-tone="idle"]) {
  animation: status-led-blink 1.1s ease-in-out infinite;
}
.status-led--pulse:not([data-tone="idle"])::after {
  display: none;
}
@keyframes status-led-blink {
  0%, 45% {
    opacity: 1;
  }
  55%, 100% {
    opacity: 0.25;
  }
}
@media (prefers-reduced-motion: reduce) {
  /* A still ring says "busy" without moving. */
  .status-led--pulse::after {
    opacity: 0.55;
    animation: none;
  }
  .status-led--pulse:not([data-tone="idle"]) {
    animation: none;
  }
  .status-led--pulse:not([data-tone="idle"])::after {
    display: block;
  }
}
</style>
