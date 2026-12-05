<script setup lang="ts">
/**
 * The scoped keys of one integration: which exist, which work, what each may
 * do and when it was last used. Creating, enabling, disabling and revoking
 * are requested from the section, which owns the requests; this panel only
 * shows the rows and says which one is being worked on.
 */
import { useTemplateRef } from "vue";
import Button from "primevue/button";
import { useToast } from "primevue/usetoast";
import AdminPanel from "@/components/admin/ui/AdminPanel.vue";
import EmptyState from "@/components/admin/ui/EmptyState.vue";
import EntityLink from "@/components/admin/ui/EntityLink.vue";
import RowMenu from "@/components/admin/ui/RowMenu.vue";
import StatusChip from "@/components/admin/ui/StatusChip.vue";
import { flashAdminTarget } from "@/composables/adminTarget";
import { formatExact } from "@/data/adminTime";
import { createdLabel, lastUsedLabel, scopeSummary } from "@/data/integrationKeys";
import type { Integration, IntegrationKey } from "@/data/integrationView";

const props = defineProps<{
  integration: Integration;
  /** A change is being saved: nothing else can be started. */
  busy: boolean;
  /** The key being enabled or disabled, for the spinner on its button. */
  togglingKey: number | null;
  /** The key being revoked. */
  revokingKey: number | null;
}>();

const emit = defineEmits<{
  create: [];
  enable: [key: IntegrationKey];
  disable: [key: IntegrationKey];
  revoke: [key: IntegrationKey];
}>();

const toast = useToast();
const panel = useTemplateRef<InstanceType<typeof AdminPanel>>("panel");
const idText = useTemplateRef<HTMLElement>("idText");

const panelElement = () => panel.value?.$el as HTMLElement | undefined;

/** Moves focus to the "Create key" button: the next step for a new integration, and where focus lands after a revoke. */
function focusCreate() {
  panelElement()?.querySelector<HTMLElement>("[data-keys-create]")?.focus();
}

/** Brings a key's row into view, flashes it and moves focus to it. False when the row is not there. */
function focusKey(id: number): boolean {
  const row = panelElement()?.querySelector<HTMLElement>(`[data-key="${id}"]`);
  if (!row) return false;
  flashAdminTarget(row);
  row.focus({ preventScroll: true });
  return true;
}

defineExpose({ focusCreate, focusKey });

async function writeToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Permission denied, or not a secure context: try the selection below.
  }
  // The async clipboard API needs https or localhost; this app is often
  // served over plain http on a LAN.
  const element = idText.value;
  const selection = window.getSelection();
  if (!element || !selection) return false;
  try {
    const range = document.createRange();
    range.selectNodeContents(element);
    selection.removeAllRanges();
    selection.addRange(range);
    return document.execCommand("copy");
  } catch {
    return false;
  }
}

async function copyId() {
  if (await writeToClipboard(props.integration.id)) {
    toast.add({ severity: "success", summary: "Integration ID copied", life: 3000 });
  } else {
    toast.add({
      severity: "warn",
      summary: "Could not copy",
      detail: "The ID is selected: copy it with the keyboard.",
      life: 6000,
    });
  }
}
</script>

<template>
  <AdminPanel ref="panel" title="Keys" :description="integration.name" flush>
    <template v-if="integration.keys.length" #actions>
      <Button
        label="Create key"
        icon="pi pi-plus"
        severity="secondary"
        data-keys-create
        :disabled="busy"
        @click="emit('create')"
      />
    </template>

    <p v-if="integration.keys.length" class="keys-note">
      {{ integration.name }} sends one of these keys with every request. To rotate, create a new key, switch
      {{ integration.name }} to it, then revoke the old one; project assignments stay in place.
    </p>

    <EmptyState
      v-if="!integration.keys.length"
      icon="pi pi-key"
      title="No keys yet"
      :text="`${integration.name} can’t connect until it has a key.`"
    >
      <template #actions>
        <Button label="Create key" icon="pi pi-plus" data-keys-create :disabled="busy" @click="emit('create')" />
      </template>
    </EmptyState>

    <div v-else class="keys-box">
      <ul class="keys" role="list">
        <li v-for="key in integration.keys" :key="key.id" class="keys__row" :data-key="key.id" tabindex="-1">
          <div class="keys__main">
            <p class="keys__name">
              <span class="keys__name-text">{{ key.name }}</span>
              <StatusChip :tone="key.enabled ? 'ok' : 'muted'">{{ key.enabled ? "Enabled" : "Disabled" }}</StatusChip>
            </p>
            <p class="keys__meta">
              <code class="keys__prefix">{{ key.prefix }}••••••</code>
              <span class="keys__sep" aria-hidden="true"> · </span>
              <span>{{ scopeSummary(key.scopes) }}</span>
            </p>
          </div>
          <div class="keys__when">
            <p class="keys__dates">
              {{ createdLabel(key.created_at) }}<span class="keys__sep" aria-hidden="true"> · </span>
              <span :title="key.last_used_at ? formatExact(key.last_used_at) : undefined">{{ lastUsedLabel(key.last_used_at) }}</span>
            </p>
            <p class="keys__history">
              <EntityLink
                section="history"
                :params="{ operator: `api:${key.name}`, period: 'all' }"
                :aria-label="`Print history of ${key.name}`"
              >
                Print history
              </EntityLink>
            </p>
          </div>
          <div class="keys__actions">
            <Button
              :label="key.enabled ? 'Disable' : 'Enable'"
              severity="secondary"
              text
              :aria-label="`${key.enabled ? 'Disable' : 'Enable'} ${key.name}`"
              :loading="togglingKey === key.id"
              :disabled="busy"
              @click="key.enabled ? emit('disable', key) : emit('enable', key)"
            />
            <RowMenu
              :label="`key ${key.name}`"
              :loading="revokingKey === key.id"
              :disabled="busy"
              :items="[{ label: 'Revoke key', icon: 'pi pi-trash', danger: true, command: () => emit('revoke', key) }]"
            />
          </div>
        </li>
      </ul>
    </div>

    <template #footer>
      <div class="keys-foot">
        <p class="keys-foot__id">
          <span>Integration ID</span>
          <span class="keys-foot__copyable">
            <code ref="idText" class="keys-foot__value">{{ integration.id }}</code>
            <Button
              class="keys-foot__copy"
              icon="pi pi-copy"
              severity="secondary"
              text
              aria-label="Copy integration ID"
              @click="copyId"
            />
          </span>
        </p>
        <p class="keys-foot__legacy">
          Keys that belong to no integration are under
          <EntityLink section="api-keys">Legacy API keys</EntityLink>
          and keep their own access. An integration key cannot call the legacy routes listed there.
        </p>
      </div>
    </template>
  </AdminPanel>
</template>

<style scoped>
.keys-note {
  max-width: 78ch;
  margin: 0;
  padding: 0 18px 10px;
  font-size: 13.5px;
  color: var(--tds-ink-3);
}

/* The rows answer to the panel's own width. */
.keys-box {
  container-type: inline-size;
}
.keys {
  margin: 0;
  padding: 0;
  list-style: none;
}

/* Narrow: name and state, what it may do, when it was used, then the actions. */
.keys__row {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 6px 20px;
  padding: 12px 18px;
  border-top: 1px solid var(--tds-glass-edge);
}
.keys__row:hover {
  background-color: var(--admin-row-hover);
}
/* Focused by script after a key is created; the flash is the signal. */
.keys__row:focus {
  outline: none;
}

.keys__main,
.keys__when {
  min-width: 0;
}
.keys__name {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 10px;
  margin: 0;
}
.keys__name-text {
  min-width: 0;
  font-weight: 600;
  overflow-wrap: anywhere;
}
.keys__meta,
.keys__dates,
.keys__history {
  margin: 0;
  font-size: 13.5px;
  color: var(--tds-ink-3);
  overflow-wrap: anywhere;
}
.keys__meta {
  margin-top: 2px;
}
.keys__dates {
  font-variant-numeric: tabular-nums;
}
/* A literal key prefix: one of the two places this page uses a monospace face. */
.keys__prefix,
.keys-foot__value {
  font: 500 12.5px/1.4 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  color: var(--tds-ink-2);
}
.keys__sep {
  color: var(--tds-ink-4);
}

.keys__actions {
  display: flex;
  align-items: center;
  gap: 2px;
  /* Lines the button's label up with the text above it. */
  margin-left: -10px;
}

/* Wide: one line per key, on one grid for the whole list so the dates and
   the buttons line up from key to key ("Disable" and "Enable" differ in width). */
@container (min-width: 640px) {
  .keys {
    display: grid;
    grid-template-columns: minmax(0, 1fr) max-content max-content;
  }
  .keys__row {
    grid-column: 1 / -1;
    grid-template-columns: subgrid;
    align-items: center;
    padding-block: 11px;
  }
  .keys__when {
    text-align: right;
  }
  .keys__actions {
    justify-content: flex-end;
    margin-left: 0;
    margin-right: -8px;
  }
}
/* Without subgrid each row lays out its own columns. */
@supports not (grid-template-columns: subgrid) {
  @container (min-width: 640px) {
    .keys__row {
      grid-template-columns: minmax(0, 1fr) max-content max-content;
    }
  }
}

/* On a touch screen the history link keeps a 44px line of its own, clear of
   the buttons below it and the text above. */
@media (pointer: coarse) {
  .keys__history {
    display: flex;
    align-items: center;
    min-height: 44px;
  }
  @container (min-width: 640px) {
    .keys__history {
      justify-content: flex-end;
    }
  }
}

.keys-foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 4px 24px;
  font-size: 13.5px;
  color: var(--tds-ink-3);
}
.keys-foot__id,
.keys-foot__legacy {
  min-width: 0;
  margin: 0;
}
.keys-foot__id {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 2px 8px;
}
/* The ID and its button stay on one line; the ID breaks inside it if it must. */
.keys-foot__copyable {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
}
.keys-foot__value {
  min-width: 0;
  overflow-wrap: anywhere;
  user-select: all;
}
.keys-foot__copy {
  flex: none;
  margin-block: -6px;
}
@media (pointer: coarse) {
  /* The legacy link's tap area needs the room the copy button already has. */
  .keys-foot__legacy {
    padding-block: 13px;
  }
}
</style>
