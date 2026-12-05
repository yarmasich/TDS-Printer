<script setup lang="ts">
/**
 * New discipline: its name, whether it holds leg or trunk labels, the
 * discipline on the other end of that link, a template and a colour.
 * The page owns the form, what it may link to and the request; "Add and
 * start another" keeps the dialog open for the next name. As in every admin
 * dialog, the buttons stay available: pressed with a field missing, they say
 * so under that field and put focus on it.
 */
import { computed, nextTick, ref, watch } from "vue";
import Button from "primevue/button";
import ColorPicker from "primevue/colorpicker";
import Dialog from "primevue/dialog";
import InputText from "primevue/inputtext";
import Select from "primevue/select";
import type { NewDisciplineForm, TrunkRole } from "@/data/projectTree";

const visible = defineModel<boolean>("visible", { required: true });
const form = defineModel<NewDisciplineForm>("form", { required: true });

const props = defineProps<{
  /** "Project › Hall": where the discipline goes. */
  place: string;
  templates: { id: number; name: string }[];
  /** What the discipline may link to in its current role. */
  linkOptions: { id: number; name: string }[];
  /** The hall already has a discipline of this name. */
  taken: boolean;
  ready: boolean;
  /** The discipline "Add and start another" has just made. */
  added: string;
  /** What the server answered to the last attempt. */
  error: string;
  busy: boolean;
  locked: boolean;
}>();

const emit = defineEmits<{
  /** The role changes what the link field means, so the page resets the link. */
  role: [role: TrunkRole];
  create: [another: boolean];
}>();

const ROLES = [
  { value: "legs", title: "Leg labels", hint: "One label per leg" },
  { value: "trunks", title: "Trunk labels", hint: "One label per trunk" },
] as const;

function set<K extends keyof NewDisciplineForm>(field: K, value: NewDisciplineForm[K]) {
  form.value = { ...form.value, [field]: value };
}

/** A button was pressed with something missing: from then on each field says what it lacks until it is filled. */
const attempted = ref(false);
watch(visible, open => {
  if (open) attempted.value = false;
});
const nameProblem = computed(() =>
  props.taken
    ? `This hall already has a discipline named “${form.value.name.trim()}”.`
    : attempted.value && !form.value.name.trim() ? "Enter a discipline name." : "");
const linkProblem = computed(() =>
  attempted.value && form.value.role === "trunks" && form.value.linkId == null ? "Choose the leg discipline whose trunk labels these are." : "");

async function create(another: boolean) {
  if (props.locked) return;
  const missingName = !form.value.name.trim() || props.taken;
  const missingLink = form.value.role === "trunks" && form.value.linkId == null;
  if (missingName || missingLink) {
    attempted.value = true;
    await nextTick();
    document.getElementById(missingName ? "projectstree-field-1" : "projectstree-field-link")?.focus();
    return;
  }
  // "Add and start another" empties the name: a new attempt starts quiet again.
  attempted.value = false;
  if (props.ready) emit("create", another);
}
</script>

<template>
  <Dialog
    v-model:visible="visible"
    modal
    :header="place ? `New discipline in ${place}` : 'New discipline'"
    class="admin-dialog admin-touch"
    style="--admin-dialog-width: 32rem"
    :closable="!locked"
    :close-on-escape="!locked"
  >
    <div class="disc-form">
      <p v-if="added" role="status" class="disc-added">
        <i class="pi pi-check" aria-hidden="true" /> {{ added }} added. The template and color are kept for the next one.
      </p>
      <div class="admin-field">
        <label for="projectstree-field-1" class="admin-label">Name</label>
        <InputText
          id="projectstree-field-1"
          :model-value="form.name"
          autofocus
          placeholder="e.g. GPU-MS"
          :invalid="!!nameProblem"
          :aria-describedby="nameProblem ? 'projectstree-disc-note' : undefined"
          @update:model-value="set('name', $event ?? '')"
          @keydown.enter="!$event.isComposing && create(false)"
        />
        <span v-if="nameProblem" id="projectstree-disc-note" class="admin-error" role="alert">{{ nameProblem }}</span>
      </div>
      <fieldset class="role-set">
        <legend class="admin-label">Labels</legend>
        <div class="role-cards">
          <label v-for="option in ROLES" :key="option.value" class="role-card" :class="{ 'role-card--on': form.role === option.value }">
            <input
              type="radio"
              name="new-discipline-role"
              class="role-card__input"
              :value="option.value"
              :checked="form.role === option.value"
              @change="emit('role', option.value)"
            />
            <span>
              <span class="role-card__title">{{ option.title }}</span>
              <span class="role-card__hint">{{ option.hint }}</span>
            </span>
          </label>
        </div>
      </fieldset>
      <div class="admin-field">
        <label for="projectstree-field-link" class="admin-label">
          {{ form.role === 'trunks' ? 'Trunk labels for' : 'Trunk labels' }}
          <span v-if="form.role === 'legs'" class="disc-optional">(optional)</span>
        </label>
        <Select
          :model-value="form.linkId"
          input-id="projectstree-field-link"
          :aria-label="form.role === 'trunks' ? 'Trunk labels for' : 'Trunk labels'"
          :options="linkOptions"
          option-label="name"
          option-value="id"
          show-clear
          :placeholder="form.role === 'trunks' ? 'Choose the leg discipline' : 'Link later'"
          :invalid="!!linkProblem"
          :aria-describedby="linkProblem ? 'projectstree-link-error' : undefined"
          @update:model-value="set('linkId', $event ?? null)"
        />
        <span v-if="linkProblem" id="projectstree-link-error" class="admin-error" role="alert">{{ linkProblem }}</span>
        <span v-else-if="form.role === 'trunks' && !linkOptions.length" class="admin-hint disc-warn">
          No leg discipline in this project is free to link. Unlink one first.
        </span>
        <span v-else class="admin-hint">
          {{ form.role === 'trunks'
            ? 'The leg discipline whose trunk labels these are.'
            : 'The discipline that holds the trunk labels of these legs.' }}
        </span>
      </div>
      <div class="admin-field">
        <label for="projectstree-field-2" class="admin-label">Template</label>
        <Select
          :model-value="form.template_id"
          input-id="projectstree-field-2"
          aria-label="Template"
          :options="templates"
          option-label="name"
          option-value="id"
          show-clear
          placeholder="Assign later"
          @update:model-value="set('template_id', $event ?? null)"
        />
        <span v-if="form.template_id == null" class="admin-hint">Operators cannot print the discipline until it has one.</span>
      </div>
      <div class="admin-field">
        <label for="projectstree-field-color" class="admin-label">Color</label>
        <div class="disc-color">
          <ColorPicker
            :model-value="form.color"
            input-id="projectstree-field-color"
            format="hex"
            :pt="{ preview: { class: 'disc-swatch' } }"
            @update:model-value="set('color', String($event))"
          />
          <code>#{{ form.color }}</code>
        </div>
      </div>
      <p v-if="error" role="alert" class="admin-error">{{ error }}</p>
    </div>
    <template #footer>
      <Button :disabled="locked" label="Cancel" severity="secondary" @click="visible = false" />
      <Button :disabled="locked" label="Add and start another" severity="secondary" @click="create(true)" />
      <Button :disabled="locked" :loading="busy" label="Add discipline" @click="create(false)" />
    </template>
  </Dialog>
</template>

<style scoped>
.disc-form {
  display: grid;
  gap: 14px;
  min-width: 0;
}
.disc-form p {
  margin: 0;
}
.disc-added {
  padding: 8px 12px;
  border-radius: 12px;
  background: var(--tds-ok-soft);
  color: var(--tds-ok);
  font-size: 14px;
  font-weight: 500;
}
.disc-optional {
  font-weight: 400;
  color: var(--tds-ink-3);
}
.disc-warn {
  color: var(--tds-warn);
}

.role-set {
  min-width: 0;
  margin: 0;
  padding: 0;
  border: 0;
}
.role-set legend {
  margin-bottom: 6px;
  padding: 0;
}
.role-cards {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}
.role-card {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  min-height: 44px;
  padding: 9px 12px;
  border: 1px solid var(--admin-field-edge);
  border-radius: var(--admin-radius-control);
  cursor: pointer;
}
.role-card:hover {
  border-color: var(--admin-field-edge-hover);
}
/* Sky, not orange: this is a choice being made, not "you are here". */
.role-card--on,
.role-card--on:hover {
  border-color: var(--tds-accent);
  background: var(--admin-accent-tint);
}
.role-card:focus-within {
  box-shadow: var(--admin-focus-halo);
}
.role-card__input {
  flex: none;
  width: 16px;
  height: 16px;
  margin-top: 3px;
  accent-color: var(--tds-accent);
}
.role-card__title {
  display: block;
  font-weight: 600;
}
.role-card__hint {
  display: block;
  font-size: 12.5px;
  color: var(--tds-ink-3);
}

.disc-color {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 13.5px;
  color: var(--tds-ink-3);
}
.disc-color :deep(.disc-swatch) {
  width: 28px;
  height: 28px;
  border: 1px solid var(--admin-field-edge-hover);
  border-radius: 8px;
}
@media (pointer: coarse) {
  .disc-color :deep(.disc-swatch) {
    width: 44px;
    height: 44px;
  }
}
</style>
