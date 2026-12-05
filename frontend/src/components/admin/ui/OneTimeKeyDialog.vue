<script setup lang="ts">
/**
 * Shows a freshly created key the one time it can be shown.
 *
 * The server keeps only a hash, so closing this dialog is irreversible. That
 * is why it has no close button, ignores Escape and a click outside, and why
 * "Done" asks once more if the key was never copied.
 *
 * The page going away loses the key just the same, so while it is on screen
 * and not yet copied the browser asks before a reload or tab close, and a
 * route change out of the admin is held with the same warning "Done" gives.
 * (Navigation inside the admin is the section's `canLeave`.)
 */
import { computed, onBeforeUnmount, ref, useTemplateRef, watch } from "vue";
import { onBeforeRouteLeave } from "vue-router";
import Button from "primevue/button";
import Dialog from "primevue/dialog";

const props = defineProps<{
  visible: boolean;
  /** Says what was created: "Key for FloorHub created". */
  title: string;
  /** The key itself. */
  secret: string;
  /** Replaces the standard "copy it now" sentence. */
  description?: string;
}>();

const emit = defineEmits<{ "update:visible": [value: boolean] }>();

const field = useTemplateRef<HTMLTextAreaElement>("field");
const copyState = ref<"idle" | "copied" | "failed">("idle");
/** True once a copy has succeeded for this key; a later failed retry does not undo it. */
const copiedOnce = ref(false);
const askingToClose = ref(false);

watch(
  () => [props.visible, props.secret] as const,
  () => {
    copyState.value = "idle";
    copiedOnce.value = false;
    askingToClose.value = false;
  },
);

async function writeToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Permission denied or the document lost focus: try the selection below.
  }
  // The async clipboard API exists only in a secure context, and this app is
  // often served over plain http on a LAN.
  const element = field.value;
  if (!element) return false;
  const focused = document.activeElement;
  try {
    element.focus();
    element.select();
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    // Selecting moved focus into the key; give it back to the button that
    // was pressed so a keyboard user stays where they were.
    if (focused instanceof HTMLElement) focused.focus();
  }
}

async function copy() {
  const copied = await writeToClipboard(props.secret);
  copyState.value = copied ? "copied" : "failed";
  if (copied) {
    copiedOnce.value = true;
    askingToClose.value = false;
  }
}

function close() {
  emit("update:visible", false);
}

function done() {
  if (copiedOnce.value) close();
  else askingToClose.value = true;
}

/** The key is on screen and nothing has copied it: losing the page loses it. */
const atRisk = computed(() => props.visible && !copiedOnce.value);

function holdUnload(event: BeforeUnloadEvent) {
  event.preventDefault();
  event.returnValue = ""; // what older Safari and Chromium look at
}
watch(
  atRisk,
  risk => (risk ? window.addEventListener("beforeunload", holdUnload) : window.removeEventListener("beforeunload", holdUnload)),
  { immediate: true },
);
onBeforeUnmount(() => window.removeEventListener("beforeunload", holdUnload));

// Back past the admin's first entry, a link to Print or Kiosk, a sign-in
// redirect. Refused while the key is at risk; the footer then says why and
// offers "Close without copying", after which the same step goes through.
onBeforeRouteLeave(() => {
  if (!atRisk.value) return true;
  askingToClose.value = true;
  return false;
});
</script>

<template>
  <Dialog
    :visible="visible"
    :header="title"
    class="admin-dialog admin-touch"
    modal
    :closable="false"
    :close-on-escape="false"
    :draggable="false"
    :style="{ '--admin-dialog-width': '33rem' }"
  >
    <div class="one-time-key">
      <p class="one-time-key__description">
        {{ description ?? "Copy this key now and keep it somewhere safe. It is shown only this once." }}
      </p>
      <div class="one-time-key__box">
        <textarea
          ref="field"
          class="one-time-key__value"
          readonly
          rows="2"
          spellcheck="false"
          aria-label="The new key"
          :value="secret"
          @focus="field?.select()"
        />
        <Button
          class="one-time-key__copy"
          :label="copyState === 'copied' ? 'Copied' : 'Copy key'"
          :icon="copyState === 'copied' ? 'pi pi-check' : 'pi pi-copy'"
          autofocus
          @click="copy"
        />
      </div>
      <!-- Always in the DOM so the result is announced when it appears. -->
      <p class="one-time-key__result" role="status" :data-state="copyState">
        <template v-if="copyState === 'copied'">
          <i class="pi pi-check-circle" aria-hidden="true" />
          Copied to the clipboard.
        </template>
        <template v-else-if="copyState === 'failed'">
          <i class="pi pi-exclamation-triangle" aria-hidden="true" />
          Could not copy. Select the key above and copy it yourself.
        </template>
      </p>
    </div>

    <template #footer>
      <template v-if="askingToClose">
        <p class="one-time-key__warning" role="alert">
          You have not copied this key. Once this closes it cannot be shown again.
        </p>
        <Button label="Close without copying" severity="danger" text @click="close" />
        <Button label="Copy key" icon="pi pi-copy" @click="copy" />
      </template>
      <Button v-else label="Done" :severity="copiedOnce ? undefined : 'secondary'" @click="done" />
    </template>
  </Dialog>
</template>

<style scoped>
.one-time-key {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.one-time-key__description {
  margin: 0;
  color: var(--tds-ink-2);
}

.one-time-key__box {
  display: flex;
  flex-wrap: wrap;
  align-items: stretch;
  gap: 8px;
}
/* A literal key: the one place the admin uses a monospace face. */
.one-time-key__value {
  flex: 1 1 16rem;
  min-width: 0;
  padding: 10px 12px;
  border: 1px solid var(--admin-field-edge);
  border-radius: var(--admin-radius-control);
  background: var(--tds-glass-sunken);
  color: var(--tds-ink);
  font: 500 14px/1.5 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  word-break: break-all;
  resize: none;
}
.one-time-key__value:focus-visible {
  border-color: var(--tds-accent);
  outline: 0;
  box-shadow: var(--admin-focus-halo);
}
.one-time-key__copy {
  flex: none;
  align-self: flex-start;
}

.one-time-key__result {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 1.45em;
  margin: 0;
  font-size: 13.5px;
  font-weight: 500;
}
.one-time-key__result[data-state="copied"] {
  color: var(--tds-ok);
}
.one-time-key__result[data-state="failed"] {
  color: var(--tds-danger);
}

.one-time-key__warning {
  flex: 1 1 100%;
  margin: 0 0 4px;
  color: var(--tds-warn);
  font-weight: 500;
}
</style>
