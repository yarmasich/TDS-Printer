<script setup lang="ts">
/**
 * Adds a whole column of entries to one pick list: the crew at the start of a
 * project, pasted from a spreadsheet.
 *
 * The box is read as it is typed: what will be added, what is already on the
 * list and what is in the box twice, so the button can say how many requests
 * it is about to send. Entries go to the server one by one (there is no bulk
 * endpoint); each one that lands is handed to the list at once. What could
 * not be added stays in the box with the reason, ready to be sent again.
 */
import { computed, ref, useId } from "vue";
import Button from "primevue/button";
import Dialog from "primevue/dialog";
import Textarea from "primevue/textarea";
import { useToast } from "primevue/usetoast";
import { ApiError } from "@/api/client";
import StatusChip from "@/components/admin/ui/StatusChip.vue";
import { bulkOutcome, planEntries, type BulkResult, type ListCopy, type ListEntry } from "@/data/listEntries";

const props = defineProps<{
  visible: boolean;
  copy: ListCopy;
  /** The list as it stands, to tell what is already on it. */
  entries: readonly ListEntry[];
  /** Sends one entry; rejects with the server's reason. */
  create: (text: string) => Promise<ListEntry>;
}>();

const emit = defineEmits<{
  "update:visible": [value: boolean];
  /** One entry was created. */
  added: [entry: ListEntry];
}>();

/** The box. Kept by the parent, so a list typed and then closed is still there. */
const text = defineModel<string>("text", { default: "" });

const toast = useToast();
const fieldId = useId();
const hintId = useId();
const formId = useId();

const running = ref(false);
const progress = ref({ done: 0, total: 0 });
/** What the last run could not add, shown above the buttons. */
const problem = ref<{ summary: string; detail: string } | null>(null);

const plan = computed(() => planEntries(text.value, props.entries));
const count = (n: number) => n.toLocaleString("en-US");
const noun = (n: number) => (n === 1 ? props.copy.one : props.copy.many);

/** The lines that will not be sent, named, so nothing disappears unexplained. */
const skipped = computed(() => {
  const lines = plan.value.lines.filter(line => line.status !== "new");
  const named = lines.slice(0, 4).map(line => `“${line.text}”`).join(", ");
  return lines.length > 4 ? `${named} and ${count(lines.length - 4)} more` : named;
});

const submitLabel = computed(() => {
  if (running.value) return `Adding ${count(Math.min(progress.value.done + 1, progress.value.total))} of ${count(progress.value.total)}…`;
  const n = plan.value.add.length;
  return n ? `Add ${count(n)} ${noun(n)}` : `Add ${props.copy.many}`;
});

function close() {
  if (!running.value) emit("update:visible", false);
}

async function run() {
  const todo = [...plan.value.add];
  if (running.value || !todo.length) return;
  running.value = true;
  problem.value = null;
  progress.value = { done: 0, total: todo.length };
  const result: BulkResult = { added: 0, listed: 0, failed: [] };
  try {
    for (const entry of todo) {
      try {
        emit("added", await props.create(entry));
        result.added += 1;
      } catch (failure) {
        // Someone else added it in the meantime: it is on the list, which is
        // all that was asked for.
        if (failure instanceof ApiError && failure.status === 409) result.listed += 1;
        else result.failed.push({ text: entry, error: failure instanceof Error ? failure.message : String(failure) });
      }
      progress.value.done += 1;
    }
  } finally {
    running.value = false;
  }

  const outcome = bulkOutcome(props.copy, result);
  // Only what still needs sending stays in the box.
  text.value = result.failed.map(line => line.text).join("\n");
  if (result.failed.length && props.visible) {
    problem.value = { summary: outcome.summary, detail: outcome.detail };
    return;
  }
  // Done, or the page was left while the entries were on their way.
  toast.add({ severity: outcome.severity, summary: outcome.summary, detail: outcome.detail || undefined, life: 6000 });
  emit("update:visible", false);
}
</script>

<template>
  <Dialog
    :visible="visible"
    :header="copy.severalTitle"
    class="admin-dialog admin-touch"
    modal
    :closable="!running"
    :close-on-escape="!running"
    :draggable="false"
    :style="{ '--admin-dialog-width': '32rem' }"
    @update:visible="value => (value ? emit('update:visible', true) : close())"
  >
    <form :id="formId" class="several" @submit.prevent="run">
      <div class="admin-field">
        <label class="admin-label" :for="fieldId">{{ copy.severalField }}</label>
        <Textarea
          :id="fieldId"
          v-model="text"
          class="several__box"
          rows="8"
          autofocus
          :placeholder="copy.severalPlaceholder"
          :readonly="running"
          :aria-describedby="hintId"
          autocomplete="off"
          spellcheck="false"
        />
        <p :id="hintId" class="admin-hint">{{ copy.severalHint }}</p>
      </div>

      <!-- Always in the DOM, so the count is announced as the box changes. -->
      <div class="several__plan" role="status">
        <template v-if="plan.lines.length">
          <StatusChip :tone="plan.add.length ? 'accent' : 'muted'">{{ count(plan.add.length) }} to add</StatusChip>
          <StatusChip v-if="plan.listed" tone="muted">{{ count(plan.listed) }} already on the list</StatusChip>
          <StatusChip v-if="plan.repeated" tone="muted">{{ count(plan.repeated) }} in the box twice</StatusChip>
        </template>
      </div>
      <p v-if="skipped" class="admin-hint several__skipped">Not sent: {{ skipped }}.</p>

      <div v-if="problem" class="several__problem" role="alert">
        <i class="pi pi-exclamation-triangle" aria-hidden="true" />
        <p><b>{{ problem.summary }}.</b> {{ problem.detail }}</p>
      </div>
    </form>

    <template #footer>
      <Button label="Cancel" severity="secondary" :disabled="running" @click="close" />
      <Button
        type="submit"
        :form="formId"
        :label="submitLabel"
        icon="pi pi-plus"
        :loading="running"
        :disabled="!plan.add.length"
      />
    </template>
  </Dialog>
</template>

<style scoped>
.several {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
}
.several__box {
  width: 100%;
  min-height: 9rem;
  resize: vertical;
  line-height: 1.45;
}

.several__plan {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  min-height: 24px;
}
.several__skipped {
  margin: -4px 0 0;
  overflow-wrap: anywhere;
}

.several__problem {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 10px 12px;
  border: 1px solid var(--tds-danger-edge);
  border-radius: 12px;
  background: var(--tds-danger-soft);
  color: var(--tds-danger);
}
.several__problem i {
  flex: none;
  margin-top: 3px;
}
.several__problem p {
  min-width: 0;
  margin: 0;
  overflow-wrap: anywhere;
}
</style>
