<script setup lang="ts">
/**
 * Creates a scoped key for one integration: a name and what the key may do.
 * Every opening starts from the full set of permissions, so the choice made
 * for the previous key never carries over to the next one.
 */
import { computed, ref, useId, watch } from "vue";
import Button from "primevue/button";
import Checkbox from "primevue/checkbox";
import Dialog from "primevue/dialog";
import InputText from "primevue/inputtext";
import type { IntegrationScope } from "@/data/integrationKeys";

const props = defineProps<{
  visible: boolean;
  /** The integration the key is for. */
  integrationName: string;
  /** The request is in flight. */
  busy: boolean;
  /** Why the last attempt failed; `field` puts it under the name. */
  error: { message: string; field: boolean } | null;
}>();

const emit = defineEmits<{
  "update:visible": [value: boolean];
  /** As entered; the section validates it with `keyRequest` before sending. */
  submit: [form: { name: string; scopes: IntegrationScope[] }];
  /** The form changed: the error about the old values no longer applies. */
  edit: [];
  "after-hide": [];
}>();

const scopeOptions: { value: IntegrationScope; label: string }[] = [
  { value: "policy.read", label: "Read printer assignments" },
  { value: "policy.write", label: "Manage printer assignments" },
  { value: "print", label: "Print assigned cable labels" },
];
const everyScope = (): IntegrationScope[] => scopeOptions.map(option => option.value);

const formId = useId();
const errorId = useId();
const hintId = useId();
const scopeId = useId();
const name = ref("");
const scopes = ref<IntegrationScope[]>(everyScope());

const fieldError = computed(() => (props.error?.field ? props.error.message : ""));
const formError = computed(() => (props.error && !props.error.field ? props.error.message : ""));

watch(() => props.visible, open => {
  if (!open) return;
  name.value = "";
  scopes.value = everyScope();
});
watch([name, scopes], () => {
  if (props.error) emit("edit");
});

function close() {
  if (!props.busy) emit("update:visible", false);
}

function submit() {
  // In the order the permissions are listed, whatever order they were ticked in.
  emit("submit", { name: name.value, scopes: everyScope().filter(scope => scopes.value.includes(scope)) });
}
</script>

<template>
  <Dialog
    :visible="visible"
    header="Create key"
    class="admin-dialog admin-touch"
    modal
    :draggable="false"
    :closable="!busy"
    :close-on-escape="!busy"
    :style="{ '--admin-dialog-width': '32rem' }"
    @update:visible="emit('update:visible', $event)"
    @after-hide="emit('after-hide')"
  >
    <form :id="formId" class="key-form" novalidate @submit.prevent="submit">
      <p class="key-form__lead">
        A key for <b>{{ integrationName }}</b>. It is shown once, right after it is created.
      </p>

      <label class="admin-field">
        <span class="admin-label">Key name</span>
        <!-- Read-only, not disabled, while saving: the field keeps focus, so a
             refused name can be corrected without clicking back into it. -->
        <InputText
          v-model="name"
          aria-label="Scoped key name"
          autofocus
          autocomplete="off"
          maxlength="120"
          :readonly="busy"
          :invalid="!!fieldError"
          :aria-describedby="fieldError ? errorId : hintId"
        />
        <span v-if="fieldError" :id="errorId" class="admin-error" role="alert">{{ fieldError }}</span>
        <span v-else :id="hintId" class="admin-hint">
          Shown in the list of keys, and in Print history as “api:” followed by this name.
        </span>
      </label>

      <fieldset class="key-form__scopes">
        <legend class="admin-label">Permissions</legend>
        <label v-for="(option, index) in scopeOptions" :key="option.value" class="key-form__scope">
          <Checkbox v-model="scopes" :value="option.value" :input-id="`${scopeId}-${index}`" :disabled="busy" />
          <span>{{ option.label }}</span>
        </label>
      </fieldset>

      <p v-if="formError" class="admin-error" role="alert">{{ formError }}</p>
    </form>

    <template #footer>
      <Button label="Cancel" severity="secondary" :disabled="busy" @click="close" />
      <Button type="submit" :form="formId" label="Create key" :loading="busy" />
    </template>
  </Dialog>
</template>

<style scoped>
.key-form {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.key-form p {
  margin: 0;
}
.key-form__lead {
  color: var(--tds-ink-2);
  overflow-wrap: anywhere;
}

.key-form__scopes {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  margin: 0;
  padding: 0;
  border: 0;
}
.key-form__scopes legend {
  margin-bottom: 4px;
  padding: 0;
}
.key-form__scope {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 34px;
  cursor: pointer;
}
@media (pointer: coarse) {
  .key-form__scope {
    min-height: 44px;
  }
}
</style>
