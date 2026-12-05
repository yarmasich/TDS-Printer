<script setup lang="ts">
/**
 * The create / edit form of a station, in a dialog.
 *
 * This component owns the form: its fields, their limits (`required`,
 * `minlength`, `maxlength`, as the server has them), the message under each
 * field that Save finds missing (`stationFormProblems`; the browser's own
 * bubble is switched off with `novalidate`, as in every admin dialog), and
 * the request body. The section owns
 * everything around it: the request, the first-station question, closing.
 * It never closes itself; it asks (`close`) so the section can check for
 * unsaved changes first, and it exposes `dirty` for that check.
 */
import { computed, nextTick, reactive, ref, watch } from "vue";
import Button from "primevue/button";
import Checkbox from "primevue/checkbox";
import Dialog from "primevue/dialog";
import InputText from "primevue/inputtext";
import MultiSelect from "primevue/multiselect";
import Select from "primevue/select";
import {
  emptyStationForm, generatePassword, keepDefaultPrinter, projectOptions, signOutWarning, stationBody,
  stationForm, stationFormChanged, stationFormProblems, type StationBody, type StationForm,
} from "@/data/stationAdmin";
import type { Station } from "@/stores/stationAuth";

const props = defineProps<{
  visible: boolean;
  /** The station being edited; `null` creates one. */
  station: Station | null;
  /** Cable label printers: the only kind a station may use. */
  printers: { id: number; name: string }[];
  /** Every project, read with the admin token. */
  projects: { id: number; name: string }[];
  saving: boolean;
  /** Why the last save failed. Shown beside the buttons. */
  error: string;
}>();

const emit = defineEmits<{
  submit: [payload: { body: StationBody; passwordChanged: boolean }];
  /** Cancel, the close button or Escape: the section decides. */
  close: [];
}>();

const editing = computed(() => props.station !== null);

const form = reactive<StationForm>(emptyStationForm());
/** The form as it was opened, to tell whether anything was changed. */
const opened = ref<StationForm>(emptyStationForm());
const showPassword = ref(false);
const generated = ref(false);
/** Messages appear after the first attempt to save and then follow the fields. */
const attempted = ref(false);

function fill(station: Station | null) {
  Object.assign(form, station ? stationForm(station) : emptyStationForm());
  opened.value = station ? stationForm(station) : emptyStationForm();
  showPassword.value = false;
  generated.value = false;
  attempted.value = false;
}

// Opened, or pointed at another station while open: start from that station.
watch(
  () => [props.visible, props.station] as const,
  ([visible]) => {
    if (visible) fill(props.station);
  },
  { immediate: true },
);

/** After the dialog has faded out, so the fields do not empty in view. A typed
 *  password does not stay in memory behind a closed dialog. */
function clear() {
  if (!props.visible) fill(null);
}

const dirty = computed(() => stationFormChanged(opened.value, form));
defineExpose({ dirty });

const problems = computed(() => (attempted.value ? stationFormProblems(form, editing.value) : {}));
const projectChoices = computed(() => projectOptions(props.projects, props.station));

// ── printers and the default among them ─────────────────────────────────────

/** PrimeVue's Select shows its placeholder for `null`, so "no default" is an option of its own. */
const NO_DEFAULT = 0;
const defaultChoices = computed(() => [
  { id: NO_DEFAULT, name: "Choose when printing" },
  ...props.printers.filter(printer => form.printer_ids.includes(printer.id)),
]);
const defaultChoice = computed({
  get: () => form.default_printer_id ?? NO_DEFAULT,
  set: (id: number | null) => {
    form.default_printer_id = id || null;
  },
});

function onPrinters(ids: number[]) {
  form.default_printer_id = keepDefaultPrinter(form.default_printer_id, ids);
}

/** Chips wrap onto more lines instead of running under the arrow, so every
 *  selected printer and project can be read (and removed) in the form. */
const CHIPS_PT = { label: { class: "station-form__chips" }, chipItem: { class: "station-form__chip" } };

// ── password ────────────────────────────────────────────────────────────────

function generate() {
  const one = new Uint8Array(1);
  form.password = generatePassword(() => crypto.getRandomValues(one)[0]!);
  // Shown, because it has to be read off this screen and typed on the workstation.
  showPassword.value = true;
  generated.value = true;
}

const passwordHint = computed(() => {
  if (generated.value && form.password) return "Note it down now: after saving it cannot be shown again.";
  return editing.value
    ? "Leave blank to keep the current password. A new one needs at least 8 characters."
    : "At least 8 characters. It is typed once on the workstation to sign in.";
});

const warning = computed(() => signOutWarning(props.station, form));

// ── submit ──────────────────────────────────────────────────────────────────

const FIELD_IDS = {
  display_name: "station-name",
  username: "station-username",
  password: "station-password",
  printers: "station-printer",
} as const;

async function submit() {
  if (props.saving) return;
  attempted.value = true;
  const found = stationFormProblems(form, editing.value);
  const first = (Object.keys(FIELD_IDS) as (keyof typeof FIELD_IDS)[]).find(field => found[field]);
  if (first) {
    await nextTick();
    document.getElementById(FIELD_IDS[first])?.focus();
    return;
  }
  emit("submit", { body: stationBody(form), passwordChanged: Boolean(form.password) });
}
</script>

<template>
  <Dialog
    :visible="visible"
    :header="editing ? 'Edit station' : 'Add station'"
    class="admin-dialog admin-touch"
    modal
    :draggable="false"
    :style="{ '--admin-dialog-width': '44rem' }"
    @update:visible="value => { if (!value) emit('close'); }"
    @after-hide="clear"
  >
    <!-- novalidate: the admin's own message goes under the field, as in every admin dialog; the
         `required` and length attributes stay for assistive technology. -->
    <form id="station-form" class="station-form" novalidate @submit.prevent="submit">
      <section class="station-form__group" aria-labelledby="station-form-signin">
        <h3 id="station-form-signin" class="station-form__heading">Sign-in</h3>
        <div class="station-form__pair">
          <div class="admin-field">
            <label class="admin-label" for="station-name">Station name</label>
            <InputText
              id="station-name"
              v-model="form.display_name"
              autofocus
              required
              maxlength="200"
              placeholder="Packing desk 1"
              :disabled="saving"
              :invalid="Boolean(problems.display_name)"
              :aria-describedby="problems.display_name ? 'station-name-error' : 'station-name-hint'"
            />
            <span v-if="problems.display_name" id="station-name-error" class="admin-error">{{ problems.display_name }}</span>
            <span v-else id="station-name-hint" class="admin-hint">Shown to operators and in print history.</span>
          </div>
          <div class="admin-field">
            <label class="admin-label" for="station-username">Username</label>
            <InputText
              id="station-username"
              v-model="form.username"
              autocomplete="off"
              autocapitalize="off"
              spellcheck="false"
              required
              maxlength="100"
              :disabled="editing || saving"
              :invalid="Boolean(problems.username)"
              :aria-describedby="problems.username ? 'station-username-error' : 'station-username-hint'"
            />
            <span v-if="problems.username" id="station-username-error" class="admin-error">{{ problems.username }}</span>
            <span v-else id="station-username-hint" class="admin-hint">
              {{ editing ? "Fixed once the station is created." : "Typed on the workstation to sign in." }}
            </span>
          </div>
        </div>

        <div class="admin-field">
          <label class="admin-label" for="station-password">{{ editing ? "New password" : "Password" }}</label>
          <div class="station-form__password">
            <InputText
              id="station-password"
              v-model="form.password"
              :type="showPassword ? 'text' : 'password'"
              autocomplete="new-password"
              autocapitalize="off"
              spellcheck="false"
              minlength="8"
              maxlength="256"
              :required="!editing"
              :disabled="saving"
              :invalid="Boolean(problems.password)"
              :aria-describedby="problems.password ? 'station-password-error' : 'station-password-hint'"
              @input="generated = false"
            />
            <Button
              type="button"
              :icon="showPassword ? 'pi pi-eye-slash' : 'pi pi-eye'"
              severity="secondary"
              outlined
              :aria-label="showPassword ? 'Hide password' : 'Show password'"
              :title="showPassword ? 'Hide password' : 'Show password'"
              :aria-pressed="showPassword"
              :disabled="saving"
              @click="showPassword = !showPassword"
            />
            <Button type="button" label="Generate" aria-label="Generate a password" severity="secondary" outlined :disabled="saving" @click="generate" />
          </div>
          <span v-if="problems.password" id="station-password-error" class="admin-error">{{ problems.password }}</span>
          <span v-else id="station-password-hint" class="admin-hint" role="status">{{ passwordHint }}</span>
        </div>
      </section>

      <section class="station-form__group" aria-labelledby="station-form-access">
        <h3 id="station-form-access" class="station-form__heading">Printers and projects</h3>
        <div class="admin-field">
          <label id="station-printer-label" class="admin-label" for="station-printer">Allowed printers</label>
          <MultiSelect
            v-model="form.printer_ids"
            input-id="station-printer"
            aria-labelledby="station-printer-label"
            :options="printers"
            option-label="name"
            option-value="id"
            placeholder="Select printers"
            display="chip"
            :pt="CHIPS_PT"
            filter
            :disabled="saving"
            :invalid="Boolean(problems.printers)"
            @update:model-value="onPrinters"
          />
          <span v-if="problems.printers" id="station-printer-error" class="admin-error" role="alert">{{ problems.printers }}</span>
          <span v-else class="admin-hint">Print and Kiosk on this station use these printers. The template sets the label size.</span>
        </div>
        <div class="station-form__pair">
          <div class="admin-field">
            <label id="station-default-printer-label" class="admin-label" for="station-default-printer">Default printer</label>
            <Select
              v-model="defaultChoice"
              label-id="station-default-printer"
              aria-labelledby="station-default-printer-label station-default-printer"
              :options="defaultChoices"
              option-label="name"
              option-value="id"
              :disabled="saving"
            />
            <span class="admin-hint">Used when a template allows more than one of this station’s printers.</span>
          </div>
          <div class="admin-field">
            <label id="station-project-label" class="admin-label" for="station-projects">Projects</label>
            <MultiSelect
              v-model="form.project_ids"
              input-id="station-projects"
              aria-labelledby="station-project-label"
              :options="projectChoices"
              option-label="name"
              option-value="id"
              placeholder="All projects"
              display="chip"
              :pt="CHIPS_PT"
              filter
              :disabled="saving"
            />
            <span class="admin-hint">Leave empty to allow every project. A limited station does not see the others in Print and Kiosk.</span>
          </div>
        </div>
      </section>

      <section class="station-form__group" aria-label="Status">
        <div class="station-form__check">
          <Checkbox v-model="form.enabled" binary input-id="station-enabled" :disabled="saving" aria-describedby="station-enabled-hint" />
          <label for="station-enabled">Enabled</label>
        </div>
        <span id="station-enabled-hint" class="admin-hint">
          A disabled station cannot sign in. It still counts as a station, so Print and Kiosk keep asking for a sign-in.
        </span>
        <p v-if="editing" class="admin-hint station-form__note">
          Changes to the allowed printers and projects apply on the station’s next request.
        </p>
      </section>
    </form>

    <template #footer>
      <!-- Always in the DOM, so the warning is announced when it appears. -->
      <p class="station-form__warning" role="status">
        <template v-if="warning"><i class="pi pi-exclamation-triangle" aria-hidden="true" />{{ warning }}</template>
      </p>
      <p v-if="error" class="admin-error station-form__error" role="alert">{{ error }}</p>
      <Button type="button" label="Cancel" severity="secondary" :disabled="saving" @click="emit('close')" />
      <Button type="submit" form="station-form" :label="editing ? 'Save changes' : 'Add station'" :loading="saving" />
    </template>
  </Dialog>
</template>

<style scoped>
.station-form {
  display: flex;
  flex-direction: column;
  gap: 22px;
}
.station-form__group {
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-width: 0;
}
.station-form__heading {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
}
.station-form__pair {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(15rem, 100%), 1fr));
  gap: 14px 16px;
}

.station-form :deep(.station-form__chips) {
  flex-wrap: wrap;
  white-space: normal;
  overflow-wrap: anywhere;
}
.station-form :deep(.station-form__chip) {
  min-width: 0;
  max-width: 100%;
}

.station-form__password {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.station-form__password > :first-child {
  flex: 1 1 12rem;
  min-width: 0;
}

.station-form__check {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 28px;
}
.station-form__check label {
  font-weight: 500;
  cursor: pointer;
}
.station-form__note {
  margin: 0;
}
.station-form__group > .admin-hint {
  margin-top: -8px;
}
.station-form__group > .station-form__note {
  margin-top: -6px;
}

/* Both take a line of their own above the buttons. */
.station-form__warning,
.station-form__error {
  flex: 1 1 100%;
  margin: 0;
}
.station-form__warning {
  display: flex;
  align-items: baseline;
  gap: 8px;
  color: var(--tds-warn);
  font-size: 13.5px;
  font-weight: 500;
}
.station-form__warning:empty {
  display: none;
}
.station-form__warning i {
  flex: none;
  font-size: 12px;
}

@media (pointer: coarse) {
  .station-form__check {
    min-height: 44px;
  }
}
</style>
