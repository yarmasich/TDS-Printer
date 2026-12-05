<script setup lang="ts">
/**
 * A dialog with one name field: New project, New hall, Rename discipline.
 * The page owns the name, the checks on it and the request; this is the
 * field, its notes and the two buttons. As in every admin dialog, the button
 * stays available: pressed (or Enter) with no name, it says so under the
 * field and puts focus there; a name that is taken is said there as it is
 * typed. The dialog cannot be closed while its request is in flight, so the
 * answer (an error above all) has somewhere to land.
 */
import { computed, nextTick, ref, useId, watch } from "vue";
import Button from "primevue/button";
import Dialog from "primevue/dialog";
import InputText from "primevue/inputtext";

const visible = defineModel<boolean>("visible", { required: true });
const name = defineModel<string>("name", { required: true });

const props = defineProps<{
  header: string;
  /** The visible label of the field. */
  label: string;
  placeholder?: string;
  /** Said under the field while the name can be used. */
  hint?: string;
  /** Why this name cannot be used ("… already exists"); empty while it can. */
  taken?: string;
  /** Said under the field when the button is pressed with no name: "Enter a project name." */
  missing?: string;
  /** What the server answered to the last attempt. */
  error?: string;
  /** Names the action, in the words of the button that opened the dialog: "Add project". */
  submitLabel: string;
  /** The name can be sent. Filled in, free and still not ready means there is nothing to send (an unchanged rename). */
  ready: boolean;
  /** This dialog's own request is in flight. */
  busy: boolean;
  /** A change is being saved somewhere on the page. */
  locked: boolean;
  /** The field's id; one is made up when the page does not need to know it. */
  inputId?: string;
  /** Dialog width, 26rem unless given. */
  width?: string;
}>();

const emit = defineEmits<{ submit: [] }>();

defineSlots<{
  /** Notes between the field and the server's answer. */
  default?(): unknown;
}>();

const ownId = useId();
const noteId = useId();
const fieldId = computed(() => props.inputId ?? ownId);

/** The button was pressed with no name: from then on the field says so until one is typed. */
const attempted = ref(false);
watch(visible, open => {
  if (open) attempted.value = false;
});
const problem = computed(() => (attempted.value && !name.value.trim() ? props.missing ?? "Enter a name." : props.taken ?? ""));
/** Nothing to send, and nothing wrong either: the button waits for a change. */
const unchanged = computed(() => !!name.value.trim() && !props.taken && !props.ready);

async function send() {
  if (props.locked || unchanged.value) return;
  if (!name.value.trim() || props.taken) {
    attempted.value = true;
    await nextTick();
    document.getElementById(fieldId.value)?.focus();
    return;
  }
  if (props.ready) emit("submit");
}
</script>

<template>
  <Dialog
    v-model:visible="visible"
    modal
    :header="header"
    class="admin-dialog admin-touch"
    :style="{ '--admin-dialog-width': width ?? '26rem' }"
    :closable="!locked"
    :close-on-escape="!locked"
  >
    <div class="name-form">
      <div class="admin-field">
        <label :for="fieldId" class="admin-label">{{ label }}</label>
        <InputText
          :id="fieldId"
          v-model="name"
          autofocus
          :placeholder="placeholder"
          :invalid="!!problem"
          :aria-describedby="problem || hint ? noteId : undefined"
          @keydown.enter="!$event.isComposing && send()"
        />
        <span v-if="problem" :id="noteId" class="admin-error" role="alert">{{ problem }}</span>
        <span v-else-if="hint" :id="noteId" class="admin-hint">{{ hint }}</span>
      </div>
      <slot />
      <p v-if="error" role="alert" class="admin-error">{{ error }}</p>
    </div>
    <template #footer>
      <Button :disabled="locked" label="Cancel" severity="secondary" @click="visible = false" />
      <Button :disabled="locked || unchanged" :loading="busy" :label="submitLabel" @click="send" />
    </template>
  </Dialog>
</template>

<style scoped>
.name-form {
  display: grid;
  gap: 14px;
  min-width: 0;
}
.name-form p {
  margin: 0;
}
</style>
