<script setup lang="ts">
/**
 * A full-pane notice on the kiosk: what is wrong with the place, in one
 * sentence, and the one way on. Used for a saved site that is no longer
 * available ("This kiosk's site is no longer available" / [Choose site]):
 * never a kiosk that looks ready and finds nothing.
 *
 * It fills whatever box KioskPanel gives it (the Find pane's) on an opaque
 * card, so nothing behind it can be read or tapped.
 */
import { onMounted, useTemplateRef } from "vue";

withDefaults(
  defineProps<{
    title: string;
    text: string;
    /** The one button; none without it. */
    actionLabel?: string;
    tone?: "danger" | "warn";
    icon?: string;
  }>(),
  { actionLabel: "", tone: "danger", icon: "pi pi-ban" },
);

const emit = defineEmits<{ action: [] }>();

const button = useTemplateRef<HTMLButtonElement>("button");
/** The way on takes the focus, unless the operator is already somewhere else. */
onMounted(() => {
  const active = document.activeElement;
  if (!active || active === document.body || !!active.closest(".print-panel .find")) button.value?.focus();
});
defineExpose({ focus: () => button.value?.focus() });
</script>

<template>
  <section class="kiosk-notice" :data-tone="tone" role="alert" aria-labelledby="kiosk-notice-title">
    <div class="kiosk-notice__card">
      <i :class="icon" class="kiosk-notice__icon" aria-hidden="true" />
      <h2 id="kiosk-notice-title" class="kiosk-notice__title">{{ title }}</h2>
      <p class="kiosk-notice__text">{{ text }}</p>
      <button v-if="actionLabel" ref="button" type="button" class="kiosk-notice__btn" @click="emit('action')">
        <i class="pi pi-map-marker" aria-hidden="true" />{{ actionLabel }}
      </button>
    </div>
  </section>
</template>

<style scoped>
.kiosk-notice {
  display: flex;
  box-sizing: border-box;
  padding: 16px;
}
.kiosk-notice__card {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  min-width: 0;
  padding: 56px 28px 28px;
  border: 1px solid var(--tds-glass-edge);
  border-radius: var(--admin-radius-panel, 18px);
  /* Opaque on the kiosk (the operator block points the overlay at the card colour there). */
  background: var(--admin-overlay, var(--tds-surface));
  box-shadow: inset 0 3px 0 var(--tds-danger), var(--tds-glass-shadow);
  text-align: center;
}
.kiosk-notice[data-tone="warn"] .kiosk-notice__card {
  box-shadow: inset 0 3px 0 var(--tds-warn), var(--tds-glass-shadow);
}
.kiosk-notice__icon {
  display: grid;
  place-items: center;
  width: 64px;
  height: 64px;
  border-radius: 999px;
  background: var(--tds-danger-soft);
  color: var(--tds-danger);
  font-size: 28px;
}
.kiosk-notice[data-tone="warn"] .kiosk-notice__icon {
  background: var(--tds-warn-soft);
  color: var(--tds-warn);
}
.kiosk-notice__title {
  max-width: 30ch;
  margin: 6px 0 0;
  font: 600 26px/1.2 var(--admin-font-display);
  letter-spacing: 0.005em;
}
.kiosk-notice__text {
  max-width: 44ch;
  margin: 0;
  color: var(--tds-ink-2);
  line-height: 1.45;
}
.kiosk-notice__btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  min-width: 14rem;
  min-height: 64px;
  margin-top: 12px;
  padding: 0 28px;
  border: 0;
  border-radius: 14px;
  background: var(--p-primary-color);
  color: var(--p-primary-contrast-color);
  font: 600 20px/1 var(--admin-font-display);
  letter-spacing: 0.01em;
  cursor: pointer;
  touch-action: manipulation;
}
.kiosk-notice__btn:hover {
  background: var(--p-primary-hover-color);
}
.kiosk-notice__btn:focus-visible {
  outline: 2px solid var(--tds-accent);
  outline-offset: 3px;
}
@media (max-width: 599.98px) {
  .kiosk-notice {
    padding: 12px;
  }
  .kiosk-notice__card {
    padding: 36px 18px 20px;
  }
  .kiosk-notice__title {
    font-size: 22px;
  }
}
</style>
