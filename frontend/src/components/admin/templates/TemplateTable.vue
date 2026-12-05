<script setup lang="ts">
/**
 * The Templates list: one row per template with what an admin tells them
 * apart by (name and font, material and page size, printers with the default
 * marked, the disciplines that print with it) and the row actions.
 *
 * A real table while there is room; below about 900px of panel width each
 * row becomes a card, so nothing forces the page to scroll sideways.
 */
import { ref, useTemplateRef } from "vue";
import Button from "primevue/button";
import type { Template } from "@/api/types";
import EntityLink from "@/components/admin/ui/EntityLink.vue";
import RowMenu from "@/components/admin/ui/RowMenu.vue";
import StatusChip from "@/components/admin/ui/StatusChip.vue";
import TemplateGlyph from "./TemplateGlyph.vue";
import { usesSummary, type TemplateRow } from "@/data/templateList";

defineProps<{
  rows: readonly TemplateRow[];
  /** "Used by" is still being read: unknown usage is shown as loading, not as unknown. */
  usesPending?: boolean;
}>();

const emit = defineEmits<{
  edit: [template: Template];
  preview: [template: Template];
  duplicate: [template: Template];
  remove: [row: TemplateRow];
}>();

/** How many discipline links a row shows before "+N more". */
const USES_SHOWN = 3;
const expanded = ref(new Set<number>());
function toggleUses(id: number) {
  const next = new Set(expanded.value);
  if (!next.delete(id)) next.add(id);
  expanded.value = next;
}
const shownUses = (row: TemplateRow) =>
  expanded.value.has(row.template.id) ? row.uses ?? [] : (row.uses ?? []).slice(0, USES_SHOWN);

// The row's "More actions" menu: the kit's RowMenu, as on every admin list.
const menuItems = (row: TemplateRow) => [
  { label: "Duplicate", icon: "pi pi-copy", command: () => emit("duplicate", row.template) },
  { label: "Delete template", icon: "pi pi-trash", danger: true, command: () => emit("remove", row) },
];
const menus = useTemplateRef<InstanceType<typeof RowMenu>[]>("menus");
defineExpose({
  /** The section closes it when it is left: the popup is teleported out of the page. */
  closeMenu: () => menus.value?.forEach(menu => menu.hide()),
});
</script>

<template>
  <div class="tpl-list">
    <table class="tpl-table" role="table">
      <thead role="rowgroup">
        <tr role="row">
          <th role="columnheader" scope="col">Template</th>
          <th role="columnheader" scope="col">Material</th>
          <th role="columnheader" scope="col">Printers</th>
          <th role="columnheader" scope="col">Used by</th>
          <th role="columnheader" scope="col"><span class="tpl-sr">Actions</span></th>
        </tr>
      </thead>
      <tbody role="rowgroup">
        <tr v-for="row in rows" :key="row.template.id" role="row" data-template-row :data-template-id="row.template.id">
          <td role="cell" class="tpl-cell-name">
            <div class="tpl-id">
              <span class="tpl-id__glyph"><TemplateGlyph :template="row.template" /></span>
              <div class="tpl-id__text">
                <button
                  type="button"
                  class="tpl-name"
                  :data-template-name="row.template.name"
                  :title="`Edit ${row.template.name}`"
                  @click="emit('edit', row.template)"
                >{{ row.template.name }}</button>
                <span class="tpl-sub">{{ row.font }}</span>
              </div>
            </div>
            <span v-if="row.issues.length" class="tpl-issues">
              <StatusChip v-for="issue in row.issues" :key="issue" tone="warn" icon="pi pi-exclamation-triangle">{{ issue }}</StatusChip>
            </span>
          </td>
          <td role="cell" class="tpl-cell-material" data-label="Material">
            <span v-if="row.template.material_sku" class="tpl-sku">{{ row.template.material_sku }}</span>
            <span v-else class="tpl-plain">Custom layout</span>
            <span class="tpl-sub">{{ row.size }} page</span>
          </td>
          <td role="cell" class="tpl-cell-printers" data-label="Printers">
            <ul class="tpl-printers">
              <li v-for="printer in row.printers" :key="printer.id">
                <EntityLink v-if="!printer.missing" section="printers" :id="printer.id">{{ printer.name }}</EntityLink>
                <span v-else class="tpl-gone">{{ printer.name }}</span>
                <StatusChip v-if="printer.isDefault && row.printers.length > 1" tone="accent">Default</StatusChip>
              </li>
            </ul>
          </td>
          <td role="cell" data-label="Used by">
            <span v-if="row.uses === null && usesPending" class="tpl-wait" role="status" aria-label="Loading the disciplines" />
            <span v-else-if="row.uses === null" class="tpl-plain" title="The disciplines could not be loaded">Unknown</span>
            <StatusChip v-else-if="!row.uses.length" tone="muted">Unused</StatusChip>
            <template v-else>
              <span class="tpl-count">{{ usesSummary(row.uses) }}</span>
              <span class="tpl-uses">
                <EntityLink v-for="use in shownUses(row)" :key="use.id" section="projects" :id="use.id" :title="use.place">{{ use.name }}</EntityLink>
                <button
                  v-if="row.uses.length > USES_SHOWN"
                  type="button"
                  class="tpl-more"
                  :aria-expanded="expanded.has(row.template.id)"
                  :aria-label="expanded.has(row.template.id) ? `Show fewer disciplines of ${row.template.name}` : `Show all ${row.uses.length} disciplines of ${row.template.name}`"
                  @click="toggleUses(row.template.id)"
                >{{ expanded.has(row.template.id) ? 'Show fewer' : `+${row.uses.length - USES_SHOWN} more` }}</button>
              </span>
            </template>
          </td>
          <td role="cell" class="tpl-cell-acts">
            <div class="tpl-acts">
              <Button icon="pi pi-eye" severity="secondary" text :aria-label="`Preview ${row.template.name}`" title="Preview" @click="emit('preview', row.template)" />
              <Button icon="pi pi-pencil" severity="secondary" text :aria-label="`Edit ${row.template.name}`" title="Edit" @click="emit('edit', row.template)" />
              <RowMenu ref="menus" :label="row.template.name" :items="menuItems(row)" />
            </div>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>

<style scoped>
.tpl-list {
  container: tpl-list / inline-size;
  position: relative;
  min-width: 0;
}
.tpl-sr {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}

.tpl-table {
  width: 100%;
  border-collapse: collapse;
}
.tpl-table th {
  padding: 10px 18px;
  font-size: 13.5px;
  font-weight: 500;
  color: var(--tds-ink-3);
  text-align: left;
  white-space: nowrap;
}
.tpl-table td {
  padding: 12px 18px;
  border-top: 1px solid var(--tds-glass-edge);
  vertical-align: middle;
}
.tpl-table tbody tr:hover {
  background-color: var(--admin-row-hover);
}
.tpl-cell-name {
  width: 27%;
  min-width: 14rem;
}
.tpl-cell-printers {
  min-width: 11.5rem;
}
/* The size line is one fact: it wraps as a whole or not at all. */
.tpl-cell-material .tpl-sub {
  white-space: nowrap;
}
.tpl-cell-acts {
  width: 1%;
  white-space: nowrap;
}

/* The shape tile is a fixed 44px slot, so names line up whatever the label's proportions. */
.tpl-id {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}
.tpl-id__glyph {
  display: grid;
  flex: none;
  place-items: center;
  width: 44px;
  height: 44px;
}
.tpl-id__text {
  min-width: 0;
}

/* The name opens the editor: the biggest target in the row. */
.tpl-name {
  display: block;
  max-width: 100%;
  border-radius: 4px;
  color: var(--tds-ink);
  font-size: 15px;
  font-weight: 600;
  text-align: left;
  overflow-wrap: anywhere;
  cursor: pointer;
}
.tpl-name:hover {
  color: var(--tds-accent-ink);
  text-decoration: underline;
  text-underline-offset: 3px;
}
.tpl-name:focus-visible,
.tpl-more:focus-visible {
  outline: 2px solid var(--tds-accent);
  outline-offset: 2px;
}
.tpl-sub {
  display: block;
  font-size: 13px;
  color: var(--tds-ink-3);
  font-variant-numeric: tabular-nums;
}
.tpl-issues {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 6px;
}
.tpl-sku {
  display: block;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}
.tpl-plain {
  display: block;
  color: var(--tds-ink-2);
}
.tpl-gone {
  color: var(--tds-danger);
}
/* A bone in the shape of the line that is coming, as SkeletonRows draws them. */
.tpl-wait {
  display: block;
  width: 6.5rem;
  height: 12px;
  border-radius: 6px;
  background: var(--admin-press);
}

.tpl-printers {
  display: grid;
  gap: 4px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.tpl-printers li {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
  min-width: 0;
}

.tpl-count {
  display: block;
  font-weight: 500;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.tpl-uses {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 2px 12px;
  min-width: 0;
  font-size: 13.5px;
}
.tpl-more {
  border-radius: 4px;
  color: var(--tds-ink-2);
  font-size: 13.5px;
  font-weight: 500;
  text-decoration: underline;
  text-decoration-color: var(--admin-field-edge-hover);
  text-underline-offset: 3px;
  white-space: nowrap;
  cursor: pointer;
}
.tpl-more:hover {
  color: var(--tds-ink);
}

.tpl-acts {
  display: flex;
  justify-content: flex-end;
  gap: 2px;
}


@media (pointer: coarse) {
  /* As EntityLink does: the name keeps its place in the row and answers
     taps over at least 44 by 44px around it. */
  .tpl-name {
    position: relative;
  }
  .tpl-name::after {
    content: "";
    position: absolute;
    top: 50%;
    left: 0;
    width: max(100%, 44px);
    height: max(100%, 44px);
    transform: translateY(-50%);
  }
  .tpl-uses {
    gap: 12px 18px;
    padding-block: 8px;
  }
  .tpl-more {
    min-height: 44px;
    padding-inline: 4px;
  }
}

@container tpl-list (min-width: 900.02px) and (max-width: 1040px) {
  .tpl-table th,
  .tpl-table td {
    padding-inline: 12px;
  }
  .tpl-table th:first-child,
  .tpl-table td:first-child {
    padding-left: 18px;
  }
  .tpl-table th:last-child,
  .tpl-table td:last-child {
    padding-right: 12px;
  }
}

/* Cards: the header row goes (each cell names itself instead) and a row is a
   block with the name beside its actions and the rest stacked under it. */
@container tpl-list (max-width: 900px) {
  .tpl-table,
  .tpl-table tbody {
    display: block;
  }
  .tpl-table thead {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }
  .tpl-table tbody tr {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 10px 12px;
    padding: 14px 18px;
    border-top: 1px solid var(--tds-glass-edge);
  }
  .tpl-table tbody tr:first-child {
    border-top: 0;
  }
  .tpl-table td {
    display: block;
    width: auto;
    min-width: 0;
    padding: 0;
    border: 0;
  }
  .tpl-cell-name {
    grid-column: 1;
    grid-row: 1;
    align-self: center;
  }
  .tpl-cell-acts {
    grid-column: 2;
    grid-row: 1;
    margin: -6px -8px -6px 0;
  }
  .tpl-table td[data-label] {
    grid-column: 1 / -1;
  }
  .tpl-table td[data-label]::before {
    content: attr(data-label);
    display: block;
    margin-bottom: 2px;
    font-size: 12.5px;
    color: var(--tds-ink-3);
  }
}
</style>
