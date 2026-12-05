<script setup lang="ts">
/**
 * Where the admin is in compose → preview → send → check. The order is the
 * at-most-once rule made visible: a label is only sendable once previewed,
 * and a sent label has to be looked at before another one can start.
 * What each step's state is comes from `qrSteps` in data/qrWorkspace.ts.
 */
import type { QrStepView } from "@/data/qrWorkspace";

defineProps<{ steps: readonly QrStepView[] }>();
</script>

<template>
  <ol class="qr-steps" aria-label="Progress">
    <li
      v-for="(step, index) in steps"
      :key="step.key"
      class="qr-steps__step"
      :data-state="step.state"
      :aria-current="step.state === 'current' ? 'step' : undefined"
    >
      <span class="qr-steps__mark" aria-hidden="true">
        <i v-if="step.state === 'done'" class="pi pi-check" />
        <template v-else>{{ index + 1 }}</template>
      </span>
      <span class="qr-steps__label">{{ step.label }}</span>
      <span v-if="step.state === 'done'" class="qr-steps__sr">, done</span>
    </li>
  </ol>
</template>

<style scoped>
.qr-steps {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 6px;
  margin: 0;
  padding: 0;
  list-style: none;
  font-size: 13.5px;
  color: var(--tds-ink-3);
}
.qr-steps__step {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
/* The rule between two steps. */
.qr-steps__step + .qr-steps__step::before {
  content: "";
  width: 12px;
  height: 1px;
  background: var(--admin-field-edge-hover);
}

.qr-steps__mark {
  display: grid;
  flex: none;
  place-items: center;
  width: 20px;
  height: 20px;
  border: 1px solid var(--admin-field-edge-hover);
  border-radius: 50%;
  font-size: 12px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  line-height: 1;
}
.qr-steps__mark i {
  font-size: 10px;
}

.qr-steps__step[data-state="done"] {
  color: var(--tds-ink-2);
}
.qr-steps__step[data-state="done"] .qr-steps__mark {
  border-color: transparent;
  background: var(--admin-press);
}
.qr-steps__step[data-state="current"] {
  color: var(--tds-ink);
  font-weight: 600;
}
.qr-steps__step[data-state="current"] .qr-steps__mark {
  border-color: transparent;
  background: var(--p-primary-color);
  color: var(--p-primary-contrast-color);
}

.qr-steps__sr {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}

/* A phone: only the current step is spelled out, the others keep their
   number (their names are still read out). */
@media (max-width: 520px) {
  .qr-steps__step:not([data-state="current"]) .qr-steps__label {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
}
</style>
