import { computed, toValue, type ComputedRef, type MaybeRefOrGetter } from "vue";
import { idsByName } from "@/data/adminOverview";
import type { HistoryLookups } from "@/data/history";
import { usePrinters } from "@/stores/printers";

/** A project, station or template as far as a history link needs to know it. */
export interface NamedId {
  id: number;
  name: string;
}

/**
 * What exists now, for deciding which names in a log row can be links. The
 * section loads projects, stations and templates; printers come from the
 * store the shell already keeps filled.
 */
export function useHistoryLookups(sources: {
  projects: MaybeRefOrGetter<readonly NamedId[] | null>;
  stations: MaybeRefOrGetter<readonly NamedId[] | null>;
  templates: MaybeRefOrGetter<readonly NamedId[]>;
}): ComputedRef<HistoryLookups> {
  const printers = usePrinters();
  const ids = (items: readonly NamedId[] | null) => (items ? new Set(items.map(item => item.id)) : null);
  return computed(() => ({
    projects: ids(toValue(sources.projects)),
    stations: ids(toValue(sources.stations)),
    printers: idsByName(printers.printers),
    templates: idsByName(toValue(sources.templates)),
  }));
}
