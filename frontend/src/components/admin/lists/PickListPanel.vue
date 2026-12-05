<script setup lang="ts">
/**
 * One pick list (Operators or Reasons) as a panel: a quick-add field that
 * keeps the cursor, the entries as rows that can be renamed in place or
 * deleted, and the list's own loading, empty and error states.
 *
 * The panel talks to the server through `store` and keeps `list` in step from
 * the answers, so an add or a rename never reads the whole list again and
 * never locks the other panel. Whether an entry is already there is decided
 * before the request (capitals and spacing do not make a new entry); the
 * server's 409 remains the answer when someone else was faster.
 */
import { computed, nextTick, ref, useId, useTemplateRef, watch, type ComponentPublicInstance } from "vue";
import Button from "primevue/button";
import InputText from "primevue/inputtext";
import { useToast } from "primevue/usetoast";
import { ApiError } from "@/api/client";
import AddSeveralDialog from "@/components/admin/lists/AddSeveralDialog.vue";
import AdminPanel from "@/components/admin/ui/AdminPanel.vue";
import EmptyState from "@/components/admin/ui/EmptyState.vue";
import NoMatches from "@/components/admin/ui/NoMatches.vue";
import RowMenu from "@/components/admin/ui/RowMenu.vue";
import EntityLink from "@/components/admin/ui/EntityLink.vue";
import LoadError from "@/components/admin/ui/LoadError.vue";
import SkeletonRows from "@/components/admin/ui/SkeletonRows.vue";
import { confirmDanger, dismissConfirm } from "@/composables/adminConfirm";
import { useAdminRequests } from "@/composables/adminRequests";
import { flashAdminTarget } from "@/composables/adminTarget";
import { formatExact, relativeTime, serverTimeIso } from "@/data/adminTime";
import {
  addVerdict, countLabel, filterEntries, findEntry, isSeveralLines, renameVerdict, usageLabel,
  type ListCopy, type ListEntry, type OperatorUsage,
} from "@/data/listEntries";
import type { ListResource } from "@/data/listResource";

/** The three requests a list has. Each rejects with the server's reason. */
export interface ListStore {
  create(text: string): Promise<ListEntry>;
  rename(id: number, text: string): Promise<ListEntry>;
  remove(id: number): Promise<unknown>;
}

const props = defineProps<{
  copy: ListCopy;
  list: ListResource<ListEntry>;
  store: ListStore;
  /** The page's filter. */
  query: string;
  /** Prints per entry, for the line under a name. `undefined`: this list has none. `null`: not known yet. */
  usage?: ReadonlyMap<string, OperatorUsage> | null;
  /** The period `usage` covers. */
  usageDays?: number;
}>();

const emit = defineEmits<{
  /** An entry the admin was sent to is hidden by the page's filter. */
  "clear-filter": [];
}>();

defineSlots<{
  /** What this list is connected to: links to the sections around it. */
  footer?(): unknown;
}>();

const toast = useToast();
/** Single flight per action: a second tap while one is on its way does nothing. */
const requests = useAdminRequests();
const rows = useTemplateRef<HTMLElement>("rows");
/** PrimeVue's InputText renders the <input> as its root element. */
const addField = useTemplateRef<ComponentPublicInstance>("addField");
const noteId = useId();

const message = (failure: unknown) => (failure instanceof Error ? failure.message : String(failure));
const sentence = (text: string) => (/[.!?…]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`);
const quoted = (text: string) => `“${text}”`;
/** Print history's period for the count a row links to: the same days, or History would open on its own 7. */
const historyPeriod = computed(() => ((props.usageDays ?? 30) <= 7 ? "7d" : (props.usageDays ?? 30) <= 30 ? "30d" : "all"));

// ── the list ────────────────────────────────────────────────────────────────

const shown = computed(() => filterEntries(props.list.items, props.query));
/** Each row with what is known about its use. */
const shownRows = computed(() => shown.value.map(entry => ({ entry, use: props.usage?.get(entry.text) })));
const filtered = computed(() => props.query.trim() !== "");
const description = computed(() =>
  props.list.loaded ? countLabel(props.copy, shown.value.length, props.list.items.length, filtered.value) || undefined : undefined,
);
const loadError = computed(() => {
  if (!props.list.error || props.list.loading) return "";
  return props.list.loaded
    ? `${props.copy.title} could not be refreshed, so the list below may be out of date. ${sentence(props.list.error)}`
    : `${props.copy.loadFailed} ${sentence(props.list.error)}`;
});

const rowElement = (id: number) => rows.value?.querySelector<HTMLElement>(`[data-entry-id="${id}"]`) ?? null;
const rowButton = (id: number, action: "rename" | "delete") =>
  rowElement(id)?.querySelector<HTMLElement>(`[data-action="${action}"]`) ?? null;

/** Flashes a row; first clears the page filter if that is what hides it. */
async function showRow(entry: ListEntry, scroll: boolean) {
  if (!shown.value.some(row => row.id === entry.id)) emit("clear-filter");
  await nextTick();
  flashAdminTarget(rowElement(entry.id), { scroll });
}

/** Said to a screen reader after a change that moved nothing it would notice. */
const announcement = ref("");

// ── add ─────────────────────────────────────────────────────────────────────

const draft = ref("");
const addError = ref("");
const verdict = computed(() => addVerdict(draft.value, props.list.items));
// An error is about the text that was sent: once the text changes it says nothing true.
watch(draft, () => {
  addError.value = "";
});

function focusAdd() {
  void nextTick(() => (addField.value?.$el as HTMLInputElement | undefined)?.focus());
}

/**
 * Enter in the add field. Handled here rather than left to the form: a form
 * whose submit button is disabled ignores Enter, and Enter on an entry that
 * is already there should show where it is.
 */
function onAddEnter(event: KeyboardEvent) {
  if (event.isComposing) return; // Enter that confirms an input-method candidate
  event.preventDefault();
  void submitAdd();
}

async function submitAdd() {
  const checked = verdict.value;
  // Nothing typed: nothing happens, and an error still on screen stays there.
  if (checked.state === "blank" || requests.busy("add")) return;
  if (checked.state === "listed") {
    addError.value = "";
    void showRow(checked.match, true);
    return;
  }
  const sent = draft.value;
  await requests.run("add", async () => {
    addError.value = "";
    try {
      const created = await props.store.create(checked.text);
      props.list.insert(created);
      // Typing that went on while the request was away is the next entry.
      if (draft.value === sent) draft.value = "";
      announcement.value = `${created.text} added.`;
      void showRow(created, false);
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 409) {
        // Added from somewhere else since this list was read: show it.
        addError.value = `${quoted(checked.text)} is already on the list.`;
        await props.list.load();
        const match = findEntry(props.list.items, checked.text);
        if (match) void showRow(match, true);
      } else {
        addError.value = `${quoted(checked.text)} could not be added. ${sentence(message(failure))}`;
      }
    }
  });
  focusAdd();
}

// ── add several ─────────────────────────────────────────────────────────────

const several = ref({ visible: false, text: "" });

function openSeveral(text?: string) {
  if (text !== undefined) several.value.text = text;
  several.value.visible = true;
}

/** A pasted column does not fit a one-line field: it opens "add several" instead. */
function onPaste(event: ClipboardEvent) {
  const pasted = event.clipboardData?.getData("text") ?? "";
  if (!isSeveralLines(pasted)) return;
  event.preventDefault();
  openSeveral(pasted);
}

function onSeveralVisible(visible: boolean) {
  several.value.visible = visible;
  if (!visible) focusAdd();
}

// ── rename ──────────────────────────────────────────────────────────────────

const editing = ref<{ id: number; draft: string; error: string } | null>(null);
const renameField = useTemplateRef<ComponentPublicInstance[]>("renameField");
const editVerdict = computed(() => {
  const edit = editing.value;
  const entry = edit && props.list.items.find(row => row.id === edit.id);
  return entry ? renameVerdict(edit.draft, entry, props.list.items) : null;
});

watch(
  () => editing.value?.draft,
  () => {
    if (editing.value) editing.value.error = "";
  },
);
// The row being renamed went away under a refresh: there is nothing left to rename.
watch(
  () => props.list.items,
  items => {
    const edit = editing.value;
    if (edit && !items.some(row => row.id === edit.id)) editing.value = null;
  },
);

function startRename(entry: ListEntry) {
  editing.value = { id: entry.id, draft: entry.text, error: "" };
  void nextTick(() => {
    const input = renameField.value?.[0]?.$el as HTMLInputElement | undefined;
    input?.focus();
    input?.select();
  });
}

function stopRename(id: number) {
  editing.value = null;
  void nextTick(() => rowButton(id, "rename")?.focus());
}

async function saveRename(entry: ListEntry) {
  const edit = editing.value;
  const checked = editVerdict.value;
  if (!edit || edit.id !== entry.id || !checked || requests.busy("rename")) return;
  if (checked.state === "same") return stopRename(entry.id);
  if (checked.state !== "ok") return;
  await requests.run("rename", async () => {
    edit.error = "";
    try {
      const renamed = await props.store.rename(entry.id, checked.text);
      props.list.replace(renamed);
      announcement.value = `${entry.text} renamed to ${renamed.text}.`;
      stopRename(entry.id);
      void showRow(renamed, false);
    } catch (failure) {
      const status = failure instanceof ApiError ? failure.status : 0;
      if (status === 409) {
        edit.error = `${quoted(checked.text)} is already on the list.`;
        void props.list.load();
      } else if (status === 404) {
        // Deleted from somewhere else while it was being renamed.
        editing.value = null;
        toast.add({ severity: "warn", summary: `${quoted(entry.text)} is no longer on the list`, detail: "It was deleted while you were renaming it.", life: 6000 });
        void props.list.load();
      } else {
        edit.error = `Could not rename. ${sentence(message(failure))}`;
      }
    }
  });
}

// ── delete ──────────────────────────────────────────────────────────────────

const deleteKey = (id: number) => `delete:${id}`;
/** This panel's "Delete …?" question while it is on screen. */
let openQuestion: symbol | null = null;

async function remove(entry: ListEntry) {
  if (requests.busy(deleteKey(entry.id))) return;
  const question = Symbol();
  openQuestion = question;
  const confirmed = await confirmDanger({
    header: `Delete ${props.copy.one}?`,
    message: `${quoted(entry.text)} ${props.copy.deleteImpact}`,
    acceptLabel: `Delete ${props.copy.one}`,
  });
  if (openQuestion === question) openQuestion = null;
  if (!confirmed) return;
  await requests.run(deleteKey(entry.id), async () => {
    // Where the cursor goes once the row is gone: the next row, else the one before, else the add field.
    const at = shown.value.findIndex(row => row.id === entry.id);
    const neighbour = shown.value[at + 1] ?? shown.value[at - 1] ?? null;
    try {
      await props.store.remove(entry.id);
    } catch (failure) {
      if (!(failure instanceof ApiError && failure.status === 404)) {
        toast.add({ severity: "error", summary: `${quoted(entry.text)} was not deleted`, detail: sentence(message(failure)), life: 8000 });
        return;
      }
      // Already gone: someone else deleted it. The outcome is what was asked for.
    }
    if (editing.value?.id === entry.id) editing.value = null;
    props.list.remove(entry.id);
    toast.add({ severity: "success", summary: `${props.copy.one[0]!.toUpperCase()}${props.copy.one.slice(1)} deleted`, detail: `${quoted(entry.text)} is off the list.`, life: 4000 });
    await nextTick();
    const next = neighbour && rowButton(neighbour.id, "delete");
    if (next) next.focus();
    else focusAdd();
  });
}

// ── for the page ────────────────────────────────────────────────────────────

defineExpose({
  /** Puts the cursor in the add field. */
  focusAdd,
  /** Shows the entry with this text; when there is none, offers the text in the add field instead. */
  reveal(text: string) {
    const match = findEntry(props.list.items, text);
    if (match) {
      void showRow(match, true);
    } else {
      draft.value = text;
      addError.value = "";
      focusAdd();
    }
  },
  /** True while the admin is in the middle of something a reload would disturb. */
  busy: () => editing.value !== null || several.value.visible || requests.pending.value.size > 0,
  /**
   * Dialogs live outside the page, so leaving the page does not hide them:
   * "add several" is hidden (its box is kept), and a "Delete …?" question
   * still open is withdrawn, so nothing is deleted from another page.
   */
  closeDialogs() {
    several.value.visible = false;
    if (openQuestion) {
      openQuestion = null;
      dismissConfirm();
    }
  },
});
</script>

<template>
  <AdminPanel :title="copy.title" :description="description" flush>
    <template v-if="list.loaded" #actions>
      <Button
        :label="copy.addSeveralLabel"
        icon="pi pi-list"
        severity="secondary"
        text
        size="small"
        :aria-label="`${copy.addSeveralLabel} ${copy.many}`"
        @click="openSeveral()"
      />
    </template>

    <LoadError v-if="loadError" :message="loadError" @retry="list.load()" />

    <SkeletonRows v-if="!list.loaded && (list.loading || !list.error)" :rows="4" />

    <template v-else-if="list.loaded">
      <form class="pick-add" novalidate @submit.prevent="submitAdd">
        <InputText
          ref="addField"
          v-model="draft"
          class="pick-add__field"
          :aria-label="copy.fieldLabel"
          :placeholder="copy.fieldLabel"
          :invalid="!!addError || verdict.state === 'listed'"
          :aria-describedby="noteId"
          autocomplete="off"
          enterkeyhint="done"
          @keydown.enter="onAddEnter"
          @paste="onPaste"
        />
        <Button
          type="submit"
          class="pick-add__submit"
          :label="copy.addLabel"
          icon="pi pi-plus"
          :loading="requests.busy('add')"
          :disabled="verdict.state !== 'ok'"
        />
        <p :id="noteId" class="pick-add__note" :class="{ 'pick-add__note--problem': addError || verdict.state === 'listed' }">
          <span v-if="addError" role="alert">{{ addError }}</span>
          <template v-else-if="verdict.state === 'listed'">
            {{ quoted(verdict.match.text) }} is already on the list.
          </template>
          <template v-else>{{ copy.addHint }}</template>
        </p>
      </form>

      <EmptyState v-if="!list.items.length" :icon="copy.icon" :title="copy.emptyTitle" :text="copy.emptyText">
        <template #actions>
          <Button :label="copy.emptyAction" icon="pi pi-list" severity="secondary" @click="openSeveral()" />
        </template>
      </EmptyState>

      <NoMatches
        v-else-if="!shown.length"
        :things="{ one: copy.one, many: copy.many }"
        :query="query"
        @clear="emit('clear-filter')"
      />

      <ul v-else ref="rows" class="pick-rows" role="list">
        <li v-for="{ entry, use } in shownRows" :key="entry.id" class="pick-row" :data-entry-id="entry.id">
          <form
            v-if="editing?.id === entry.id"
            class="pick-edit"
            novalidate
            @submit.prevent="saveRename(entry)"
            @keydown.esc.stop.prevent="stopRename(entry.id)"
          >
            <InputText
              ref="renameField"
              v-model="editing.draft"
              class="pick-edit__field"
              :aria-label="`New text for ${copy.one} ${entry.text}`"
              :invalid="!!editing.error || editVerdict?.state === 'listed'"
              :aria-describedby="`${noteId}-edit`"
              autocomplete="off"
              enterkeyhint="done"
            />
            <Button
              type="submit"
              label="Rename"
              :loading="requests.busy('rename')"
              :disabled="!editVerdict || editVerdict.state === 'blank' || editVerdict.state === 'listed'"
            />
            <Button type="button" label="Cancel" severity="secondary" text @click="stopRename(entry.id)" />
            <p
              :id="`${noteId}-edit`"
              class="pick-edit__note"
              :class="{ 'pick-edit__note--problem': editing.error || editVerdict?.state === 'listed' }"
            >
              <span v-if="editing.error" role="alert">{{ editing.error }}</span>
              <template v-else-if="editVerdict?.state === 'listed'">
                {{ quoted(editVerdict.match.text) }} is already on the list.
              </template>
              <template v-else>{{ copy.renameNote }}</template>
            </p>
          </form>

          <template v-else>
            <div class="pick-row__text">
              <p class="pick-row__name">{{ entry.text }}</p>
              <p v-if="usage" class="pick-row__usage">
                <template v-if="use?.prints">
                  <EntityLink section="history" :params="{ operator: entry.text, period: historyPeriod }">{{ usageLabel(use, usageDays ?? 30) }}</EntityLink><template v-if="use.lastAt">, latest
                    <time :datetime="serverTimeIso(use.lastAt)" :title="formatExact(use.lastAt)">{{ relativeTime(use.lastAt) }}</time>
                  </template>
                </template>
                <template v-else>{{ usageLabel(undefined, usageDays ?? 30) }}</template>
              </p>
            </div>
            <div class="pick-row__actions">
              <Button
                icon="pi pi-pencil"
                severity="secondary"
                text
                data-action="rename"
                title="Rename"
                :aria-label="`Rename ${copy.one} ${entry.text}`"
                :disabled="requests.busy(deleteKey(entry.id))"
                @click="startRename(entry)"
              />
              <RowMenu
                :label="`${copy.one} ${entry.text}`"
                :loading="requests.busy(deleteKey(entry.id))"
                :items="[{ label: `Delete ${copy.one}`, icon: 'pi pi-trash', danger: true, command: () => remove(entry) }]"
              />
            </div>
          </template>
        </li>
      </ul>
    </template>

    <p class="pick__announcer" role="status">{{ announcement }}</p>

    <template v-if="$slots.footer" #footer>
      <slot name="footer" />
    </template>

    <AddSeveralDialog
      v-model:text="several.text"
      :visible="several.visible"
      :copy="copy"
      :entries="list.items"
      :create="store.create"
      @update:visible="onSeveralVisible"
      @added="entry => list.insert(entry)"
    />
  </AdminPanel>
</template>

<style scoped>
/* ── quick add ── */
.pick-add {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding: 8px 18px 12px;
}
.pick-add__field {
  flex: 1 1 11rem;
  min-width: 0;
}
/* The same width in both panels, so the two add rows wrap at the same point. */
.pick-add__submit {
  flex: none;
  min-width: 9.5rem;
}
.pick-add__note,
.pick-edit__note {
  flex: 1 0 100%;
  min-width: 0;
  margin: 0;
  font-size: 13.5px;
  color: var(--tds-ink-3);
  overflow-wrap: anywhere;
}
.pick-add__note--problem,
.pick-edit__note--problem {
  color: var(--tds-danger);
}

/* ── rows ── */
.pick-rows {
  margin: 0;
  padding: 0;
  list-style: none;
  border-top: 1px solid var(--tds-glass-edge);
}
.pick-row {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 52px;
  padding: 6px 10px 6px 18px;
  border-top: 1px solid var(--tds-glass-edge);
}
.pick-row:first-child {
  border-top: 0;
}
.pick-row:hover {
  background: var(--admin-row-hover);
}

.pick-row__text {
  flex: 1;
  min-width: 0;
}
.pick-row__name {
  margin: 0;
  font-weight: 500;
  overflow-wrap: anywhere;
}
.pick-row__usage {
  margin: 1px 0 0;
  font-size: 13.5px;
  font-variant-numeric: tabular-nums;
  color: var(--tds-ink-3);
  overflow-wrap: anywhere;
}
.pick-row__actions {
  display: flex;
  flex: none;
  gap: 2px;
}

/* ── rename in place ── */
.pick-edit {
  display: flex;
  flex: 1;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  min-width: 0;
  padding: 6px 8px 6px 0;
}
.pick-edit__field {
  flex: 1 1 11rem;
  min-width: 0;
}

/* Heard, not seen. Inside the panel, so it can add nothing to the page's width. */
.pick__announcer {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: 0;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}

/* Touch: rows further apart, so a tap meant for one delete button cannot land on the next. */
@media (pointer: coarse) {
  .pick-row {
    min-height: 60px;
    padding-block: 8px;
  }
  .pick-row__actions {
    gap: 6px;
  }
}
</style>
