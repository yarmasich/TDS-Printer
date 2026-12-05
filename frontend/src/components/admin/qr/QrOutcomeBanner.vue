<script setup lang="ts">
/**
 * The one place the page reports what happened: a preview that failed, a
 * label that was sent, one that was not, and one nobody can vouch for. The
 * tone, the word in the chip and the next step come from data/qrWorkspace.ts
 * (`qrOutcomeBanner`), so every outcome reads differently at a glance.
 *
 * The message is the live region (`status` for a send that worked, `alert`
 * for everything else); the controls under it are outside it, so they are
 * not read out as part of the announcement. The box itself can take focus:
 * the page moves there after a send, because the button that was pressed is
 * gone by then.
 */
import { ref } from "vue";
import StatusChip from "@/components/admin/ui/StatusChip.vue";
import type { QrBanner } from "@/data/qrWorkspace";

defineProps<{ banner: QrBanner }>();

defineSlots<{
  /** The message: plain text, with a history link where there is an entry. */
  default?(): unknown;
  /** What can be done next: the physical-check box and the buttons. */
  actions?(): unknown;
}>();

const CHIP = { ok: "ok", danger: "danger", warn: "warn", info: "accent" } as const;

const root = ref<HTMLElement | null>(null);
defineExpose({
  focus: () => root.value?.focus({ preventScroll: true }),
  element: () => root.value,
});
</script>

<template>
  <div ref="root" class="qr-banner" :data-tone="banner.tone" tabindex="-1">
    <div class="qr-banner__message" :role="banner.live">
      <p class="qr-banner__head">
        <StatusChip :tone="CHIP[banner.tone]" :icon="banner.icon">{{ banner.chip }}</StatusChip>
        <span class="qr-banner__title">{{ banner.title }}</span>
      </p>
      <p v-if="$slots.default" class="qr-banner__text"><slot /></p>
    </div>
    <div v-if="$slots.actions" class="qr-banner__actions">
      <slot name="actions" />
    </div>
  </div>
</template>

<style scoped>
/* A well ringed in its state colour with a trace of the tint, like a problem
   panel: it stays glass, so the text contrast is the panel's own. */
.qr-banner {
  --ring: var(--tds-glass-edge);
  --tint: transparent;
  min-width: 0;
  padding: 14px;
  border: 1px solid var(--ring);
  border-radius: 14px;
  background: var(--tds-glass-sunken) linear-gradient(var(--tint) 0 0);
  color: var(--tds-ink);
  /* Clears the sticky top bar when the page scrolls the banner into view. */
  scroll-margin: 96px 0 24px;
}
.qr-banner:focus {
  outline: none;
}
.qr-banner:focus-visible {
  outline: 2px solid var(--tds-accent);
  outline-offset: 2px;
}
.qr-banner[data-tone="ok"] {
  --ring: color-mix(in srgb, var(--tds-ok-solid) 60%, transparent);
  --tint: color-mix(in srgb, var(--tds-ok-soft) 26%, transparent);
}
.qr-banner[data-tone="warn"] {
  --ring: color-mix(in srgb, var(--tds-warn-edge) 90%, transparent);
  --tint: color-mix(in srgb, var(--tds-warn-soft) 34%, transparent);
}
.qr-banner[data-tone="danger"] {
  --ring: color-mix(in srgb, var(--tds-danger-edge) 90%, transparent);
  --tint: color-mix(in srgb, var(--tds-danger-soft) 30%, transparent);
}
.qr-banner[data-tone="info"] {
  --ring: color-mix(in srgb, var(--tds-accent-edge) 80%, transparent);
  --tint: var(--admin-accent-tint);
}

.qr-banner__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 10px;
  margin: 0;
}
.qr-banner__title {
  min-width: 0;
  font-weight: 600;
}
.qr-banner__text {
  margin: 8px 0 0;
  color: var(--tds-ink-2);
  overflow-wrap: anywhere;
}

.qr-banner__actions {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px solid var(--tds-glass-edge);
}
</style>
