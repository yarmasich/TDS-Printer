<script setup lang="ts">
/**
 * The search row of the Find pane: one field (`.search-input`) with its clear
 * button, and Find (`.find-btn`) beside it. Find is the filled button while
 * the text has not been searched and a quiet one once results are shown, so
 * the eye moves on to Add and Print.
 *
 * The text is the print session's query (`session.setQuery`). Keys go to the
 * page as decisions (data/findPane.ts `fieldKey`): Enter finds or adds (never
 * prints), Escape clears, Down goes to the rows, Up in an empty field recalls
 * an earlier search. keyup of Enter is the session's `enterReleased()`.
 * Ctrl/Cmd+Enter is left to the page (it prints, through the batch).
 *
 * On touch the field keeps the focus with `inputmode="none"`: the cable
 * keypad writes into it (`applyKey`), and a hardware keyboard or a wedge
 * scanner still types. "abc" on the keypad switches to the system keyboard,
 * the "123" button here switches back (or raises the keypad over results).
 *
 * A bundle-mode discipline gets a "Bundle" button at the start of the row
 * (`id="kiosk-bundle"` on the kiosk) that lists its bundles.
 */
import { computed, nextTick, ref, useTemplateRef } from "vue";
import type { Bundle } from "@/api/types";
import OpSheet from "@/components/operator/OpSheet.vue";
import LoadError from "@/components/admin/ui/LoadError.vue";
import { usePrintSessionContext } from "@/composables/usePrintSession";
import { applyKey as nextText, type KeypadKey } from "@/data/cableKeypad";
import { fieldKey, type FieldKey } from "@/data/findPane";

const props = defineProps<{
  kiosk?: boolean;
  /** undefined on a desk; 'none' while the keypad is the input; 'text' for the system keyboard. */
  inputmode?: "none" | "text";
  /** Show the "123" button (touch, keypad not on screen). */
  keypadButton?: boolean;
  /** The text on screen has been searched: Find goes quiet. */
  searched?: boolean;
  searching?: boolean;
  /** Why Find cannot run now (no connection); empty when it can. */
  disabledReason?: string;
  /** The site's bundles; null when the discipline is not in bundle mode. */
  bundles?: Bundle[] | null;
  bundlesLoading?: boolean;
  bundlesError?: string;
}>();

const emit = defineEmits<{
  find: [];
  key: [key: FieldKey, event: KeyboardEvent];
  clear: [];
  keypad: [];
  /** A tap or click in the field (touch: raises the keypad over results). */
  tap: [];
  bundle: [name: string];
  retryBundles: [];
}>();

const session = usePrintSessionContext();
const input = useTemplateRef<HTMLInputElement>("input");
const bundleSheet = ref(false);
const query = computed(() => session.query.value);
const placeholder = computed(() => (props.kiosk ? "Cable number" : "Cable number or text"));
const findDisabled = computed(() => !!props.disabledReason);

function onInput(event: Event) {
  session.setQuery((event.target as HTMLInputElement).value);
}

function onKeydown(event: KeyboardEvent) {
  const key = fieldKey(event, query.value);
  if (!key) return;
  if (key === "enter" || key === "rows" || key === "recall" || key === "clear") event.preventDefault();
  emit("key", key, event);
}

function onKeyup(event: KeyboardEvent) {
  if (event.key === "Enter") session.enterReleased();
}

function focus(options: { select?: boolean } = {}) {
  const el = input.value;
  if (!el) return;
  el.focus({ preventScroll: true });
  if (options.select) el.select();
}

/** A keypad key, written at the caret. The field keeps the focus. */
function applyKey(key: KeypadKey) {
  const el = input.value;
  const value = query.value;
  const start = el && document.activeElement === el ? el.selectionStart ?? value.length : value.length;
  const end = el && document.activeElement === el ? el.selectionEnd ?? start : start;
  const next = nextText(value, start, end, key);
  if (next.value !== value) session.setQuery(next.value);
  void nextTick(() => {
    if (!el) return;
    el.focus({ preventScroll: true });
    try {
      el.setSelectionRange(next.caret, next.caret);
    } catch {
      /* some input types refuse a selection */
    }
  });
}

/** Type-anywhere: a character typed while nothing editable had the focus. */
function typeChar(char: string) {
  session.setQuery(query.value + char);
  void nextTick(() => {
    const el = input.value;
    if (!el) return;
    el.focus({ preventScroll: true });
    const end = el.value.length;
    try {
      el.setSelectionRange(end, end);
    } catch {
      /* ignore */
    }
  });
}

/** inputmode changed by the page ("abc" / "123"): blur and refocus, so the device shows or hides its keyboard. */
function refocus() {
  const el = input.value;
  if (!el) return;
  el.blur();
  void nextTick(() => el.focus({ preventScroll: true }));
}

function clear() {
  emit("clear");
  void nextTick(() => focus());
}

function chooseBundle(name: string) {
  bundleSheet.value = false;
  emit("bundle", name);
}

defineExpose({ focus, applyKey, typeChar, refocus, element: input });
</script>

<template>
  <div class="search" :class="{ 'search--bundle': bundles !== null && bundles !== undefined }">
    <button
      v-if="bundles !== null && bundles !== undefined"
      :id="kiosk ? 'kiosk-bundle' : undefined"
      type="button"
      class="search__bundle"
      aria-haspopup="dialog"
      @click="bundleSheet = true"
    >
      <i class="pi pi-box" aria-hidden="true" />Bundle
    </button>
    <label class="search__field" :class="{ 'search__field--disabled': findDisabled }">
      <i class="pi pi-search search__icon" aria-hidden="true" />
      <input
        ref="input"
        class="search-input"
        type="text"
        :value="query"
        :placeholder="placeholder"
        aria-label="Search cable labels"
        aria-describedby="search-help"
        autocomplete="off"
        autocapitalize="off"
        autocorrect="off"
        :spellcheck="false"
        enterkeyhint="search"
        :inputmode="inputmode"
        @input="onInput"
        @keydown="onKeydown"
        @keyup="onKeyup"
        @click="emit('tap')"
      />
      <span v-if="searching" class="search__busy" role="status" aria-label="Searching">
        <i class="pi pi-spin pi-spinner" aria-hidden="true" />
      </span>
      <button v-if="keypadButton" type="button" class="search__icon-btn search__num" aria-label="Show the cable keypad" @click="emit('keypad')">123</button>
      <button v-if="query" type="button" class="search__icon-btn" aria-label="Clear search" title="Clear (Esc)" @click="clear">
        <i class="pi pi-times" aria-hidden="true" />
      </button>
    </label>
    <button
      type="button"
      class="find-btn"
      :class="searched ? 'find-btn--quiet' : 'find-btn--primary'"
      :disabled="findDisabled"
      :title="disabledReason || undefined"
      @click="emit('find')"
    >
      Find
    </button>

    <OpSheet v-if="bundles !== null && bundles !== undefined" v-model:visible="bundleSheet" title="Choose a bundle" description="Every label of the bundle, in sheet order." width="26rem">
      <LoadError v-if="bundlesError" :message="`Could not load bundles: ${bundlesError}`" @retry="emit('retryBundles')" />
      <p v-else-if="bundlesLoading" class="search__note" role="status">Loading bundles…</p>
      <p v-else-if="!bundles.length" class="search__note">This discipline has no bundles.</p>
      <ul v-else class="search__bundles">
        <li v-for="b in bundles" :key="b.bundle">
          <button type="button" class="search__bundle-row" @click="chooseBundle(b.bundle)">
            <b>#{{ b.bundle }}</b><span>· {{ b.count === 1 ? "1 label" : `${b.count.toLocaleString("en-US")} labels` }}</span>
          </button>
        </li>
      </ul>
    </OpSheet>
  </div>
</template>

<style scoped>
.search {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 10px;
  flex: none;
}
.search--bundle {
  grid-template-columns: auto minmax(0, 1fr) auto;
}
.search__field {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
  height: var(--op-search, 64px);
  padding: 0 8px 0 18px;
  border: 1.5px solid var(--admin-field-edge);
  border-radius: 16px;
  background: var(--tds-glass-strong);
  box-shadow: inset 0 1px 0 var(--tds-glass-shine);
  cursor: text;
}
.search__field:focus-within {
  border-color: var(--tds-accent);
  box-shadow: var(--admin-focus-halo);
}
.search__icon {
  flex: none;
  color: var(--tds-ink-3);
  font-size: 20px;
}
.search-input {
  flex: 1 1 auto;
  width: 0;
  min-width: 0;
  height: 100%;
  padding: 0;
  border: 0;
  outline: none;
  background: transparent;
  color: var(--tds-ink);
  font: 600 var(--op-search-text, 26px) / 1 var(--admin-font-display);
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.01em;
}
.search-input::placeholder {
  color: var(--tds-ink-3);
  font-weight: 500;
  opacity: 1;
}
.search__busy {
  display: grid;
  flex: none;
  place-items: center;
  width: 32px;
  color: var(--tds-ink-3);
}
.search__icon-btn {
  display: grid;
  flex: none;
  place-items: center;
  width: 44px;
  height: 44px;
  border-radius: 10px;
  color: var(--tds-ink-2);
  font-size: 16px;
  cursor: pointer;
  touch-action: manipulation;
}
.search__num {
  width: auto;
  padding: 0 10px;
  font: 600 16px/1 var(--admin-font);
  border: 1px solid var(--tds-glass-edge);
  background: var(--tds-glass-sunken);
}
.search__icon-btn:hover {
  background: var(--admin-hover);
}
.search__icon-btn:focus-visible,
.find-btn:focus-visible,
.search__bundle:focus-visible,
.search__bundle-row:focus-visible {
  outline: 2px solid var(--tds-accent);
  outline-offset: 2px;
}
.find-btn {
  min-width: 116px;
  height: var(--op-search, 64px);
  padding: 0 20px;
  border-radius: 16px;
  font: 600 1.12em/1 var(--admin-font);
  cursor: pointer;
  touch-action: manipulation;
}
.find-btn--primary {
  background: var(--p-primary-color);
  color: var(--p-primary-contrast-color);
}
.find-btn--primary:hover:not(:disabled) {
  background: var(--p-primary-hover-color);
}
.find-btn--quiet {
  border: 1px solid var(--admin-field-edge);
  background: var(--tds-glass);
  color: var(--tds-ink);
}
.find-btn--quiet:hover:not(:disabled) {
  background: var(--tds-glass-strong);
}
.find-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
.search__bundle {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  height: var(--op-search, 64px);
  padding: 0 16px;
  border: 1px solid var(--admin-field-edge);
  border-radius: 16px;
  background: var(--tds-glass);
  color: var(--tds-ink);
  font-weight: 600;
  cursor: pointer;
}
.search__note {
  margin: 8px 0;
  color: var(--tds-ink-2);
}
.search__bundles {
  margin: 0;
  padding: 0;
  list-style: none;
}
.search__bundle-row {
  display: flex;
  align-items: baseline;
  gap: 12px;
  width: 100%;
  min-height: var(--op-row, 48px);
  padding: 8px 10px;
  border-bottom: 1px solid var(--tds-glass-edge);
  border-radius: 10px;
  text-align: left;
  cursor: pointer;
}
.search__bundle-row b {
  font: 600 20px/1 var(--admin-font-display);
  font-variant-numeric: tabular-nums;
}
.search__bundle-row span {
  color: var(--tds-ink-2);
}
.search__bundle-row:hover {
  background: var(--admin-hover);
}
@media (pointer: coarse) {
  .search__icon-btn {
    width: 48px;
    height: 48px;
  }
}
@media (max-width: 599.98px) {
  .search__field {
    padding-left: 14px;
    border-radius: 14px;
  }
  .find-btn {
    min-width: 84px;
    padding: 0 14px;
    border-radius: 14px;
  }
  .search__bundle {
    padding: 0 12px;
    border-radius: 14px;
  }
}
</style>
