<script setup lang="ts">
/**
 * The disciplines that print with a template, grouped under "Project › Hall",
 * each a link to the discipline in Projects.
 */
import { computed } from "vue";
import EntityLink from "@/components/admin/ui/EntityLink.vue";
import type { TemplateUse } from "@/data/templateList";

const props = defineProps<{ uses: readonly TemplateUse[] }>();

const groups = computed(() => {
  const out: { place: string; uses: TemplateUse[] }[] = [];
  for (const use of props.uses) {
    const group = out.find(g => g.place === use.place);
    if (group) group.uses.push(use);
    else out.push({ place: use.place, uses: [use] });
  }
  return out;
});
</script>

<template>
  <ul class="used-by">
    <li v-for="group in groups" :key="group.place" class="used-by__group">
      <span class="used-by__place">{{ group.place }}</span>
      <span class="used-by__names">
        <EntityLink v-for="use in group.uses" :key="use.id" section="projects" :id="use.id">{{ use.name }}</EntityLink>
      </span>
    </li>
  </ul>
</template>

<style scoped>
.used-by {
  display: grid;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.used-by__group {
  display: grid;
  gap: 2px;
  min-width: 0;
}
.used-by__place {
  font-size: 12.5px;
  color: var(--tds-ink-3);
}
.used-by__names {
  display: flex;
  flex-wrap: wrap;
  gap: 2px 14px;
  min-width: 0;
}
@media (pointer: coarse) {
  .used-by__names {
    gap: 10px 18px;
    padding-block: 6px;
  }
}
</style>
