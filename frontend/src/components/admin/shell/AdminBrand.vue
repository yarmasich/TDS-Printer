<script setup lang="ts">
import BrandMark from "@/components/BrandMark.vue";

/**
 * The product mark with the name beside it. `markOnly` is the collapsed
 * rail, where the name is still there for a screen reader.
 */
defineProps<{ markOnly?: boolean }>();
</script>

<template>
  <div class="admin-brand" :class="{ 'admin-brand--mark-only': markOnly }">
    <BrandMark :size="36" />
    <span class="admin-brand__text">
      <span class="admin-brand__name">TDS Printer</span>
      <span class="admin-brand__area">Admin</span>
    </span>
  </div>
</template>

<style scoped>
.admin-brand {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.admin-brand__text {
  display: flex;
  flex-direction: column;
  min-width: 0;
  white-space: nowrap;
}
.admin-brand__name {
  font: 600 19px/22px var(--admin-font-display);
  letter-spacing: 0.01em;
  color: var(--tds-ink);
}
.admin-brand__area {
  margin-top: 3px;
  font-size: 12px;
  line-height: 1.45;
  color: var(--tds-ink-3);
}

/* Still read out, no longer shown. */
.admin-brand--mark-only .admin-brand__text {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
}
</style>
