<script setup lang="ts">
import { useId } from "vue";

/**
 * The product mark: a cable carrying its flag label, which is also the T of
 * TDS. One drawing for the admin rail, the operator header and the sign-in
 * pages; public/icon.svg repeats it for the browser tab, so change both
 * together.
 */
withDefaults(defineProps<{ size?: number }>(), { size: 36 });

// Each copy needs its own gradient id: two marks can be on screen at once.
const gradient = `brand-mark-${useId()}`;
</script>

<template>
  <svg
    class="brand-mark"
    :width="size"
    :height="size"
    viewBox="0 0 64 64"
    aria-hidden="true"
    focusable="false"
  >
    <defs>
      <linearGradient :id="gradient" x1="6" y1="2" x2="58" y2="62" gradientUnits="userSpaceOnUse">
        <stop offset="0" stop-color="#0ea5e9" />
        <stop offset="1" stop-color="#4338ca" />
      </linearGradient>
    </defs>
    <rect width="64" height="64" rx="15" :fill="`url(#${gradient})`" />
    <rect x="27" y="24" width="10" height="31" rx="5" fill="#ffffff" />
    <rect x="10" y="12" width="44" height="19" rx="5.5" fill="#ffffff" />
    <rect x="16" y="18" width="11" height="7" rx="2" fill="#ea580c" />
    <rect x="31" y="18" width="17" height="7" rx="3.5" fill="#0f172a" />
  </svg>
</template>

<style scoped>
.brand-mark {
  display: block;
  flex: none;
}
</style>
