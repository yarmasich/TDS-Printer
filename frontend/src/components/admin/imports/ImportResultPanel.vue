<script setup lang="ts">
/**
 * What the last upload did, kept on the page until the admin dismisses it:
 * every count the server reported, and the consequences worth acting on
 * (duplicate legs, trunk labels left out). A toast would be gone in seconds
 * and these counts are stored nowhere else.
 */
import { computed } from "vue";
import Button from "primevue/button";
import AdminPanel from "@/components/admin/ui/AdminPanel.vue";
import EntityLink from "@/components/admin/ui/EntityLink.vue";
import StatusChip from "@/components/admin/ui/StatusChip.vue";
import { formatExact, formatWhen } from "@/data/adminTime";
import { importResultToast, type ImportStats } from "@/data/importResult";
import { resultFacts } from "@/data/importUpload";

export interface UploadResult {
  stats: ImportStats & { skipped?: number };
  filename: string;
  /** "Project › Hall", before the discipline. */
  place: string;
  disciplineId: number;
  disciplineName: string;
  /** When the server answered, epoch ms. */
  at: number;
}

const props = defineProps<{
  result: UploadResult;
  /** An upload or a delete is on its way: "Upload another file" waits. */
  locked?: boolean;
}>();

const emit = defineEmits<{ dismiss: []; again: [] }>();

const facts = computed(() => resultFacts(props.result.stats));
/** The consequences, in the words the upload toast has always used. */
const detail = computed(() => importResultToast(props.result.stats).detail);
const attention = computed(() => facts.value.some(fact => fact.tone === "warn"));
const at = computed(() => new Date(props.result.at).toISOString());
</script>

<template>
  <AdminPanel
    class="import-result"
    :tone="attention ? 'warn' : 'default'"
    :title="attention ? 'Upload finished, with warnings' : 'Upload finished'"
    role="status"
    data-import="result"
  >
    <template #actions>
      <Button label="Upload another file" icon="pi pi-upload" severity="secondary" size="small" :disabled="locked" @click="emit('again')" />
      <Button label="Dismiss" severity="secondary" text size="small" @click="emit('dismiss')" />
    </template>

    <p class="import-result__what">
      <i :class="attention ? 'pi pi-exclamation-triangle' : 'pi pi-check-circle'" :data-tone="attention ? 'warn' : 'ok'" aria-hidden="true" />
      <span>
        <b class="import-result__file">{{ result.filename }}</b> is now in
        <template v-if="result.place">{{ result.place }} › </template>
        <EntityLink section="projects" :id="result.disciplineId">{{ result.disciplineName }}</EntityLink>
        <span class="import-result__when">
          · <time :datetime="at" :title="formatExact(at)">{{ formatWhen(at) }}</time>
        </span>
      </span>
    </p>

    <ul class="import-result__facts" role="list">
      <li v-for="fact in facts" :key="fact.text">
        <StatusChip :tone="fact.tone" :title="fact.title">{{ fact.text }}</StatusChip>
      </li>
    </ul>

    <p v-if="detail" class="import-result__detail">{{ detail }}</p>
  </AdminPanel>
</template>

<style scoped>
.import-result__what {
  display: flex;
  align-items: baseline;
  gap: 10px;
  margin: 0;
  overflow-wrap: anywhere;
}
.import-result__what > i {
  flex: none;
  /* Sits on the text's baseline box, not above it. */
  transform: translateY(2px);
}
.import-result__what > i[data-tone="ok"] {
  color: var(--tds-ok);
}
.import-result__what > i[data-tone="warn"] {
  color: var(--tds-warn);
}
.import-result__file {
  font-weight: 600;
}
.import-result__when {
  font-variant-numeric: tabular-nums;
  color: var(--tds-ink-3);
  white-space: nowrap;
}

.import-result__facts {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 8px;
  margin: 12px 0 0;
  padding: 0;
  list-style: none;
}
.import-result__facts li {
  max-width: 100%;
}

.import-result__detail {
  max-width: 78ch;
  margin: 12px 0 0;
  color: var(--tds-ink-2);
}
</style>
