<script setup lang="ts">
/**
 * A link to something elsewhere in the admin: a printer from a station, a
 * template from a discipline, a filtered history from a tile.
 *
 * It is a real `<a href="#section/id">`, so it can be opened in a new tab,
 * copied and read by a screen reader as a link. A plain click goes through
 * the nav store instead, which is what lets the shell ask the current section
 * about unsaved changes first.
 */
import { computed } from "vue";
import type { AdminSectionKey, AdminTarget } from "@/data/adminNav";
import { useAdminNav } from "@/stores/adminNav";

const props = defineProps<{
  section: AdminSectionKey;
  /** The entity to open or highlight there. */
  id?: number | string;
  /** `create` opens the section's create form. */
  action?: "create";
  /** Section filters, e.g. `{ status: 'error' }`. */
  params?: AdminTarget["params"];
}>();

defineSlots<{ default?(): unknown }>();

const nav = useAdminNav();

const target = computed<AdminTarget>(() => ({
  section: props.section,
  ...(props.id !== undefined ? { id: props.id } : {}),
  ...(props.action ? { action: props.action } : {}),
  ...(props.params ? { params: props.params } : {}),
}));

const href = computed(() => nav.href(target.value));

function follow(event: MouseEvent) {
  // New tab, new window, download: those belong to the browser.
  if (event.defaultPrevented || event.button !== 0) return;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  void nav.go(target.value);
}
</script>

<template>
  <a class="entity-link" :href="href" @click="follow"><slot /></a>
</template>

<style scoped>
.entity-link {
  border-radius: 4px;
  color: var(--tds-accent-ink);
  font-weight: 500;
  text-decoration: none;
  /* `break-word`, not `anywhere`: a name too long for its box still breaks,
     but it does not tell a table that the column may shrink to one letter
     (which is how "FloorHub" came to be set as "FloorHu" over "b"). */
  overflow-wrap: break-word;
}
.entity-link:hover {
  text-decoration: underline;
  text-underline-offset: 3px;
}
.entity-link:focus-visible {
  outline: 2px solid var(--tds-accent);
  outline-offset: 2px;
}

/* The text of a link is about 18px tall, and a short name ("WS1") is not
   44px wide either. On a touch screen the link keeps its place in the line
   but answers taps over at least 44 by 44px, centred on the text, whatever
   the font size (and over all of it when it wraps onto more lines). */
@media (pointer: coarse) {
  .entity-link {
    position: relative;
  }
  .entity-link::after {
    content: "";
    position: absolute;
    top: 50%;
    right: min(-6px, (100% - 44px) / 2);
    left: min(-6px, (100% - 44px) / 2);
    height: max(100%, 44px);
    transform: translateY(-50%);
  }
}
</style>
