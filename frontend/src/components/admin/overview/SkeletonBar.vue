<script setup lang="ts">
/**
 * One grey bar of a skeleton, for the places `SkeletonRows` does not fit: a
 * tile's hint line and the printer wall's chips. Same bone colour and sweep
 * as `SkeletonRows`, so a loading Overview reads as one thing.
 */
withDefaults(
  defineProps<{
    /** Any CSS length or percentage. */
    width?: string;
    height?: string;
    /** A dot instead of a bar (the LED of a chip that has not loaded). */
    round?: boolean;
  }>(),
  { width: "60%", height: "11px" },
);
</script>

<template>
  <span class="bone" :class="{ 'bone--round': round }" :style="{ width, height }" aria-hidden="true" />
</template>

<style scoped>
.bone {
  display: block;
  flex: none;
  max-width: 100%;
  border-radius: 6px;
  background: linear-gradient(90deg, var(--admin-press) 25%, var(--admin-hover) 37%, var(--admin-press) 63%) 0 0 / 400% 100%;
  animation: bone-sweep 1.4s ease infinite;
}
.bone--round {
  border-radius: 50%;
}

@keyframes bone-sweep {
  from {
    background-position: 100% 0;
  }
  to {
    background-position: 0 0;
  }
}
@media (prefers-reduced-motion: reduce) {
  .bone {
    animation: none;
  }
}
</style>
