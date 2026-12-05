<script setup lang="ts">
/**
 * One tap cycles Auto → Light → Dark. The label names the *preference*, not
 * the resolved theme, because "Auto" on a tablet whose OS is wrong is exactly
 * the state an operator needs to see in order to override it.
 *
 * One look, the glass bars' (the admin top bar, the operator bar, the
 * sign-in pages): an icon button in the page's own ink, so it reads on a
 * light or a dark translucent bar; the preference is in its tooltip and its
 * accessible name instead of beside the icon. (The `chrome` look of the old
 * navy header bars went with them; `variant="glass"` is still accepted.)
 */
import { useTheme } from "@/stores/theme";

defineProps<{ variant?: "glass" }>();

const theme = useTheme();

const ICONS: Record<string, string> = {
  system: "pi pi-desktop",
  light: "pi pi-sun",
  dark: "pi pi-moon",
};
const LABELS: Record<string, string> = {
  system: "Auto",
  light: "Light",
  dark: "Dark",
};
</script>

<template>
  <button
    type="button"
    class="theme-toggle-glass"
    :aria-label="`Screen theme: ${LABELS[theme.preference]}. Change.`"
    :title="`Theme: ${LABELS[theme.preference]}`"
    @click="theme.cycle()"
  >
    <i :class="ICONS[theme.preference]" aria-hidden="true" />
  </button>
</template>

<style scoped>
/* The admin top bar's icon button. The tints fall back to their own mix
   outside the admin scope, where `--admin-hover` is not defined. */
.theme-toggle-glass {
  display: grid;
  flex: none;
  place-items: center;
  width: 36px;
  height: 36px;
  border-radius: 10px;
  color: var(--tds-ink-2);
  font-size: 15px;
  cursor: pointer;
  touch-action: manipulation;
}
.theme-toggle-glass:hover {
  background: var(--admin-hover, color-mix(in srgb, var(--tds-ink) 6%, transparent));
}
.theme-toggle-glass:active {
  background: var(--admin-press, color-mix(in srgb, var(--tds-ink) 10%, transparent));
}
.theme-toggle-glass:focus-visible {
  outline: 2px solid var(--tds-accent);
  outline-offset: -2px;
}
@media (pointer: coarse) {
  .theme-toggle-glass {
    width: 44px;
    height: 44px;
  }
}
</style>
