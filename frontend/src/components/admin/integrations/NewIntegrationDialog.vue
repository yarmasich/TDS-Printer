<script setup lang="ts">
/**
 * Creates an integration: one name. The section sends the request and passes
 * back what went wrong, which is shown here, beside the field it is about.
 */
import { computed, ref, useId, watch } from "vue";
import Button from "primevue/button";
import Dialog from "primevue/dialog";
import InputText from "primevue/inputtext";

const props = defineProps<{
  visible: boolean;
  /** The request is in flight. */
  busy: boolean;
  /** Why the last attempt failed; `field` puts it under the name. */
  error: { message: string; field: boolean } | null;
}>();

const emit = defineEmits<{
  "update:visible": [value: boolean];
  /** The name as typed; the section trims and checks it. */
  submit: [name: string];
  /** The name changed: the error about the old one no longer applies. */
  edit: [];
  "after-hide": [];
}>();

const formId = useId();
const errorId = useId();
const hintId = useId();
const name = ref("");

const fieldError = computed(() => (props.error?.field ? props.error.message : ""));
const formError = computed(() => (props.error && !props.error.field ? props.error.message : ""));

// Every opening starts empty: the last name was either created or abandoned.
watch(() => props.visible, open => {
  if (open) name.value = "";
});
watch(name, () => {
  if (props.error) emit("edit");
});

function close() {
  if (!props.busy) emit("update:visible", false);
}
</script>

<template>
  <Dialog
    :visible="visible"
    header="New integration"
    class="admin-dialog admin-touch"
    modal
    :draggable="false"
    :closable="!busy"
    :close-on-escape="!busy"
    :style="{ '--admin-dialog-width': '30rem' }"
    @update:visible="emit('update:visible', $event)"
    @after-hide="emit('after-hide')"
  >
    <form :id="formId" class="integration-form" novalidate @submit.prevent="emit('submit', name)">
      <label class="admin-field">
        <span class="admin-label">Integration name</span>
        <!-- Read-only, not disabled, while saving: the field keeps focus, so a
             refused name can be corrected without clicking back into it. -->
        <InputText
          v-model="name"
          aria-label="New integration name"
          autofocus
          autocomplete="off"
          maxlength="120"
          :readonly="busy"
          :invalid="!!fieldError"
          :aria-describedby="fieldError ? errorId : hintId"
        />
        <span v-if="fieldError" :id="errorId" class="admin-error" role="alert">{{ fieldError }}</span>
        <span v-else :id="hintId" class="admin-hint">
          One per connected system, for example one FloorHub installation. Its keys can be replaced later without
          creating a new integration.
        </span>
      </label>
      <p v-if="formError" class="admin-error" role="alert">{{ formError }}</p>
    </form>

    <template #footer>
      <Button label="Cancel" severity="secondary" :disabled="busy" @click="close" />
      <Button type="submit" :form="formId" label="Create integration" :loading="busy" />
    </template>
  </Dialog>
</template>

<style scoped>
.integration-form {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.integration-form p {
  margin: 0;
}
</style>
