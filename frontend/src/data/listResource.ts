/**
 * One pick list as the Operators & reasons page holds it: the rows, whether
 * they have ever been read, whether a read is on its way and why the last
 * one failed. Each list has its own, so one that cannot be read does not
 * blank the other.
 *
 * The page changes a list from the answers to its own requests (an add
 * returns the new row), without reading the whole list again. A read that was
 * already on its way when such a change happened may be a picture of the list
 * from before it, so its answer is not shown: the list is read again instead.
 *
 * No component and no DOM in here: it is driven by the page and by the tests.
 */
import { shallowReactive } from 'vue';

export interface ListResource<T extends { id: number }> {
  /** In the list's own order. Replaced, never mutated in place. */
  readonly items: readonly T[];
  /** True once a read has succeeded: only then can the list be called empty. */
  readonly loaded: boolean;
  readonly loading: boolean;
  /** Why the last read failed; empty after a good one. The rows are kept. */
  readonly error: string;
  /** Reads the list. A call made while one is on its way joins it. Resolves `false` on failure. */
  load(): Promise<boolean>;
  /** Adds a row, or replaces the row with the same id. */
  insert(item: T): void;
  /** Replaces a row that is still there; a row that is gone stays gone. */
  replace(item: T): void;
  remove(id: number): void;
}

/** After this many reads were each overtaken by a change, what the admin did stands. */
const MAX_READS = 3;

export function createListResource<T extends { id: number }>(
  fetch: () => Promise<T[]>,
  compare: (a: T, b: T) => number,
): ListResource<T> {
  const state = shallowReactive({
    items: [] as readonly T[],
    loaded: false,
    loading: false,
    error: '',
  });
  /** Counts local changes; a read is only shown if it did not move meanwhile. */
  let revision = 0;
  let reading: Promise<boolean> | null = null;

  const ordered = (rows: readonly T[]) => [...rows].sort(compare);
  function change(rows: readonly T[]) {
    revision += 1;
    state.items = ordered(rows);
  }

  function load(): Promise<boolean> {
    if (reading) return reading;
    state.loading = true;
    reading = (async () => {
      try {
        for (let read = 1; read <= MAX_READS; read += 1) {
          const startedAt = revision;
          const rows = await fetch();
          if (revision === startedAt) {
            state.items = ordered(rows);
            break;
          }
        }
        state.loaded = true;
        state.error = '';
        return true;
      } catch (failure) {
        state.error = failure instanceof Error ? failure.message : String(failure);
        return false;
      } finally {
        state.loading = false;
        reading = null;
      }
    })();
    return reading;
  }

  return Object.assign(state, {
    load,
    insert: (item: T) => change([...state.items.filter(row => row.id !== item.id), item]),
    replace: (item: T) => {
      if (state.items.some(row => row.id === item.id)) change(state.items.map(row => (row.id === item.id ? item : row)));
    },
    remove: (id: number) => {
      if (state.items.some(row => row.id === id)) change(state.items.filter(row => row.id !== id));
    },
  });
}
