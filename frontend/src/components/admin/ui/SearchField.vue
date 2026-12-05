<script setup lang="ts">
/**
 * The filter box of a list toolbar. Filtering is the caller's job (client
 * side, on every keystroke); this is the field, its clear button and its
 * focus ring. `label` names it for a screen reader, since there is no
 * visible label.
 */
import { useTemplateRef } from "vue";

const model = defineModel<string>({ default: "" });

defineProps<{
  /** Says what can be searched: "Filter by name, address or template". */
  placeholder?: string;
  /** Accessible name, e.g. "Filter printers". */
  label: string;
}>();

const input = useTemplateRef<HTMLInputElement>("input");

function clear() {
  model.value = "";
  input.value?.focus();
}

defineExpose({
  /** For a page that wants "/" or a shortcut to jump to its filter. */
  focus: () => input.value?.focus(),
});
</script>

<template>
  <!-- A <label>, so a click or tap anywhere in the box (the icon, the padding)
       lands in the field. The field's name is its `aria-label`. -->
  <label class="search-field">
    <i class="pi pi-search search-field__icon" aria-hidden="true" />
    <input
      ref="input"
      v-model="model"
      class="search-field__input"
      type="search"
      :placeholder="placeholder"
      :aria-label="label"
      autocomplete="off"
      autocapitalize="off"
      spellcheck="false"
      enterkeyhint="search"
    />
    <button v-if="model" type="button" class="search-field__clear" aria-label="Clear search" @click="clear">
      <i class="pi pi-times" aria-hidden="true" />
    </button>
  </label>
</template>

<style scoped>
.search-field {
  display: flex;
  align-items: center;
  gap: 10px;
  width: min(340px, 100%);
  height: 40px;
  padding: 0 6px 0 12px;
  border: 1px solid var(--admin-field-edge);
  border-radius: var(--admin-radius-control);
  background: var(--tds-glass-sunken);
  color: var(--tds-ink-3);
  cursor: text;
  transition: border-color 0.15s, box-shadow 0.15s;
}
.search-field:hover {
  border-color: var(--admin-field-edge-hover);
}
/* The ring is on the box, so the input inside draws none of its own. */
.search-field:focus-within {
  border-color: var(--tds-accent);
  box-shadow: var(--admin-focus-halo);
}

.search-field__icon {
  flex: none;
  font-size: 15px;
}
.search-field__input {
  flex: 1;
  min-width: 0;
  height: 100%;
  padding: 0;
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--tds-ink);
  font: inherit;
  font-size: var(--admin-control-font-size);
}
.search-field__input::placeholder {
  color: var(--tds-ink-3);
  opacity: 1;
}
/* The component draws its own clear button; hide WebKit's. */
.search-field__input::-webkit-search-cancel-button {
  display: none;
}

.search-field__clear {
  display: grid;
  flex: none;
  place-items: center;
  width: 28px;
  height: 28px;
  border-radius: 8px;
  color: var(--tds-ink-3);
  font-size: 12px;
  cursor: pointer;
}
.search-field__clear:hover {
  background: var(--admin-hover);
  color: var(--tds-ink);
}
.search-field__clear:focus-visible {
  outline: 2px solid var(--tds-accent);
  outline-offset: 1px;
}

@media (pointer: coarse) {
  .search-field {
    height: 44px;
    padding-right: 0;
  }
  .search-field__clear {
    width: 44px;
    height: 42px;
  }
}
@media (prefers-reduced-motion: reduce) {
  .search-field {
    transition: none;
  }
}
</style>
