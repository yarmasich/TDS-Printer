<script setup lang="ts">
/**
 * The create form: one field, the name of the app that will hold the key.
 *
 * What is wrong with the name is said under the field, before the request
 * where the page can know it (empty, or a name another key already has) and
 * after it where only the server can (a key created elsewhere a moment ago).
 * Key names are unique across legacy and integration keys, so `known` holds
 * both kinds and a clash with an integration key links to that integration.
 */
import { computed, ref, useId, useTemplateRef, watch } from "vue";
import Button from "primevue/button";
import Dialog from "primevue/dialog";
import InputText from "primevue/inputtext";
import type { ApiKey } from "@/api/types";
import EntityLink from "@/components/admin/ui/EntityLink.vue";
import { historyOperator, keyNameProblem } from "@/data/apiKeys";

export interface CreateFailure {
  /** The name the request was sent with. */
  name: string;
  /** The server refused the name (409); anything else is a failed request. */
  conflict: boolean;
  message: string;
}

const props = defineProps<{
  visible: boolean;
  /** Every key whose name is taken: the legacy keys and the integration keys. */
  known: ApiKey[];
  /** The request is on its way. */
  creating: boolean;
  /** How the last attempt failed; `null` before one and after a success. */
  failure: CreateFailure | null;
}>();

const emit = defineEmits<{
  "update:visible": [value: boolean];
  /** The trimmed name, already checked against `known`. */
  create: [name: string];
}>();

const name = ref("");
/** "Enter a name" is said only once Create has been pressed on an empty field. */
const attempted = ref(false);

watch(
  () => props.visible,
  open => {
    if (!open) return;
    name.value = "";
    attempted.value = false;
  },
);

const wanted = computed(() => name.value.trim());
const problem = computed(() => keyNameProblem(name.value, props.known));
/** The integration that holds the name, when that is what is wrong. */
const clashingIntegration = computed(() => (problem.value?.kind === "scoped" ? problem.value.integrationId : null));

/** A server message as a sentence of its own: capital first, full stop last. */
function sentence(text: string): string {
  const trimmed = text.trim();
  const capital = trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
  return /[.!?…]$/.test(capital) ? capital : `${capital}.`;
}

const fieldError = computed(() => {
  const found = problem.value;
  if (found?.kind === "empty") return attempted.value ? found.message : "";
  if (found) return found.message;
  // The server refused exactly this name and the page's own list does not
  // explain why yet: say what the server said until the name is changed.
  const failure = props.failure;
  return failure?.conflict && failure.name === wanted.value ? sentence(failure.message) : "";
});
const formError = computed(() => {
  const failure = props.failure;
  return failure && !failure.conflict ? `The key was not created. ${sentence(failure.message)}` : "";
});

const hint = computed(() =>
  wanted.value
    ? `Cable labels printed with this key appear in print history under “${historyOperator(wanted.value)}”.`
    : "Name the app that will hold the key. Its prints appear in print history under this name.",
);

const formId = useId();
const inputId = useId();
const noteId = useId();
const field = useTemplateRef<{ $el: HTMLInputElement }>("field");

function submit() {
  attempted.value = true;
  if (props.creating) return;
  if (problem.value) {
    field.value?.$el.focus();
    return;
  }
  emit("create", wanted.value);
}
</script>

<template>
  <Dialog
    :visible="visible"
    header="Create a legacy API key"
    class="admin-dialog admin-touch"
    modal
    :draggable="false"
    :style="{ '--admin-dialog-width': '32rem' }"
    @update:visible="emit('update:visible', $event)"
  >
    <form :id="formId" class="create-key" novalidate @submit.prevent="submit">
      <div class="admin-field">
        <label class="admin-label" :for="inputId">App name</label>
        <InputText
          :id="inputId"
          ref="field"
          v-model="name"
          autofocus
          autocomplete="off"
          spellcheck="false"
          placeholder="e.g. Warehouse app"
          :invalid="!!fieldError"
          :aria-describedby="noteId"
        />
        <!-- One element for the hint and the error, so the field is described by whichever is showing. -->
        <p v-if="fieldError" :id="noteId" class="admin-error" role="alert">
          {{ fieldError }}
          <EntityLink v-if="clashingIntegration" section="integrations" :id="clashingIntegration">Open that integration</EntityLink>
        </p>
        <p v-else :id="noteId" class="admin-hint create-key__hint">{{ hint }}</p>
      </div>

      <section class="create-key__grants">
        <h3 class="create-key__title">What this key allows</h3>
        <ul class="create-key__list">
          <li>Print any cable label on any printer, with no FloorHub project check.</li>
          <li>Print QR labels on the Brother printers.</li>
          <li>Read the printer list, including addresses and ports.</li>
        </ul>
        <p class="create-key__aside">
          For a key limited to the projects assigned to it, create one under
          <EntityLink section="integrations">Integrations</EntityLink> instead.
        </p>
      </section>

      <p v-if="formError" class="admin-error create-key__failure" role="alert">
        <i class="pi pi-exclamation-triangle" aria-hidden="true" />
        <span>{{ formError }}</span>
      </p>
    </form>

    <template #footer>
      <Button label="Cancel" severity="secondary" @click="emit('update:visible', false)" />
      <Button type="submit" :form="formId" label="Create key" icon="pi pi-key" :loading="creating" />
    </template>
  </Dialog>
</template>

<style scoped>
.create-key {
  display: flex;
  flex-direction: column;
  gap: 18px;
}
.create-key :is(.admin-error, .admin-hint) {
  margin: 0;
}
.create-key__hint {
  overflow-wrap: anywhere;
}

.create-key__grants {
  padding: 12px 14px;
  border: 1px solid var(--tds-glass-edge);
  border-radius: 14px;
  background: var(--tds-glass-sunken);
}
.create-key__title {
  margin: 0 0 6px;
  font-size: 15px;
  font-weight: 600;
}
.create-key__list {
  display: grid;
  gap: 4px;
  margin: 0;
  padding: 0 0 0 1.15em;
  list-style: disc;
  color: var(--tds-ink-2);
}
.create-key__list li::marker {
  color: var(--tds-ink-3);
}
.create-key__aside {
  margin: 10px 0 0;
  font-size: 13.5px;
  color: var(--tds-ink-3);
}

.create-key__failure {
  display: flex;
  gap: 8px;
  align-items: baseline;
  font-weight: 500;
}
</style>
