<script setup lang="ts">
/**
 * What the content area shows while a section's code is still on its way:
 * the outline of a page, so the shell does not jump when the section lands.
 * Sections arrive in well under a second on a LAN; the shell only shows this
 * after a short delay, so a fast load never flashes it.
 */
import AdminPanel from "@/components/admin/ui/AdminPanel.vue";
import SkeletonRows from "@/components/admin/ui/SkeletonRows.vue";
</script>

<template>
  <div class="section-loading">
    <div class="section-loading__head" aria-hidden="true">
      <span class="section-loading__bone section-loading__bone--title" />
      <span class="section-loading__bone section-loading__bone--line" />
    </div>
    <AdminPanel flush>
      <SkeletonRows :rows="6" />
    </AdminPanel>
  </div>
</template>

<style scoped>
.section-loading {
  display: flex;
  flex-direction: column;
  gap: 16px;
  max-width: var(--admin-page-max, 1840px);
  padding: 4px 4px 32px;
}
.section-loading__head {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 10px 4px 2px;
}
.section-loading__bone {
  display: block;
  border-radius: 8px;
  background: var(--admin-press);
}
.section-loading__bone--title {
  width: min(13rem, 60%);
  height: 28px;
}
.section-loading__bone--line {
  width: min(26rem, 85%);
  height: 12px;
  opacity: 0.7;
}
</style>
