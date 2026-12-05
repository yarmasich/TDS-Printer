<script setup lang="ts">
/**
 * Says why an action on a printer cannot go ahead yet, and lists what stands
 * in the way as links to where each thing is managed: the templates,
 * stations and integration projects that block a delete, or the templates a
 * printer would need to be the default of before it has a test label.
 *
 * Shown instead of sending a request the server is known to refuse.
 */
import Button from "primevue/button";
import Dialog from "primevue/dialog";
import EntityLink from "@/components/admin/ui/EntityLink.vue";
import type { NoticeGroup } from "./notice";

defineProps<{
  visible: boolean;
  header: string;
  /** One or two sentences: what cannot happen, and why. */
  text: string;
  groups: NoticeGroup[];
}>();

const emit = defineEmits<{ "update:visible": [value: boolean] }>();
</script>

<template>
  <Dialog
    :visible="visible"
    :header="header"
    modal
    class="admin-dialog admin-touch"
    :draggable="false"
    :style="{ '--admin-dialog-width': '32rem' }"
    @update:visible="emit('update:visible', $event)"
  >
    <div class="notice">
      <p class="notice__text">{{ text }}</p>
      <section v-for="group in groups" :key="group.title" class="notice__group">
        <h3 class="notice__title">{{ group.title }}</h3>
        <ul class="notice__list" role="list">
          <li v-for="item in group.items" :key="`${item.section ?? ''}:${item.id ?? item.text}`">
            <EntityLink v-if="item.section" :section="item.section" :id="item.id" :action="item.action" :params="item.params">{{ item.text }}</EntityLink>
            <span v-else>{{ item.text }}</span>
            <span v-if="item.note" class="notice__note">{{ item.note }}</span>
          </li>
        </ul>
      </section>
    </div>
    <template #footer>
      <Button label="Close" severity="secondary" autofocus @click="emit('update:visible', false)" />
    </template>
  </Dialog>
</template>

<style scoped>
.notice {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.notice__text {
  margin: 0;
  color: var(--tds-ink-2);
}
.notice__group {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.notice__title {
  margin: 0;
  font-size: 13.5px;
  font-weight: 600;
  color: var(--tds-ink-2);
}
.notice__list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.notice__list li {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 2px 8px;
  overflow-wrap: anywhere;
}
.notice__note {
  font-size: 13px;
  color: var(--tds-ink-3);
}
@media (pointer: coarse) {
  .notice__list {
    gap: 14px;
  }
}
</style>
