<script setup lang="ts">
/**
 * Export CSV: what the list shows, as a file. Entries are the loaded ones
 * that match the search (every page of them); operator totals are the whole
 * table. Made in the browser, so the file can only hold what was loaded, and
 * the toast says so when there is more.
 */
import { computed } from "vue";
import Button from "primevue/button";
import { useToast } from "primevue/usetoast";
import { loadedWindow, operatorRows, searchEntries, type HistoryEntry, type OperatorSummary } from "@/data/history";
import { historyEntriesCsv, historyExportName, historyOperatorsCsv } from "@/data/historyCsv";

const props = defineProps<{
  view: "entries" | "operators";
  entries: HistoryEntry[];
  search: string;
  people: OperatorSummary[];
  /** Attempts that match the filters in all; `null` until known. */
  total: number | null;
  limit: number;
}>();

const toast = useToast();

const empty = computed(() => (props.view === "entries" ? !props.entries.length : !props.people.length));

const count = (n: number, one: string, many: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

function save(name: string, text: string) {
  // The byte order mark is what makes Excel read the file as UTF-8.
  const url = URL.createObjectURL(new Blob(["﻿", text], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.hidden = true;
  document.body.append(link);
  link.click();
  link.remove();
  // Not at once: the browser reads the blob after the click returns.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function exportCsv() {
  try {
    if (props.view === "operators") {
      const rows = operatorRows(props.people);
      const name = historyExportName("operators");
      save(name, historyOperatorsCsv(rows));
      toast.add({ severity: "success", summary: `Exported ${count(rows.length, "operator", "operators")}`, detail: name, life: 5000 });
      return;
    }
    const rows = searchEntries(props.entries, props.search);
    if (!rows.length) {
      toast.add({ severity: "info", summary: "Nothing to export", detail: "No loaded entry matches the search.", life: 5000 });
      return;
    }
    const name = historyExportName("entries");
    save(name, historyEntriesCsv(rows));
    const { hidden, total } = loadedWindow(props.entries.length, props.total ?? props.entries.length, props.limit);
    toast.add({
      severity: "success",
      summary: `Exported ${count(rows.length, "entry", "entries")}`,
      detail: hidden
        ? `Only the ${props.entries.length.toLocaleString("en-US")} newest of ${total.toLocaleString("en-US")} are loaded. Load more to export the rest.`
        : name,
      life: hidden ? 9000 : 5000,
    });
  } catch (error) {
    toast.add({
      severity: "error",
      summary: "Could not export",
      detail: error instanceof Error ? error.message : String(error),
      life: 9000,
    });
  }
}
</script>

<template>
  <Button label="Export CSV" icon="pi pi-download" severity="secondary" :disabled="empty" @click="exportCsv" />
</template>
