/**
 * The one "nothing matches" state of the admin's lists: what a list says when
 * it has loaded, holds things, and the search or filter on screen leaves none
 * of them. The same title, icon and button on every page; the sentence names
 * only what was applied (the search, the filter, or both), so it is never
 * "the search and the filter" with the search box empty. Shown through
 * `components/admin/ui/NoMatches.vue`.
 *
 * Not for an empty list (that is the page's own EmptyState with its create
 * action) and not for a failed load (LoadError).
 */

export interface NoMatchesInput {
  /** What the list holds: `{ one: 'printer', many: 'printers' }`. */
  things: { one: string; many: string };
  /** The search as typed; blank is no search. */
  query: string;
  /** The applied filter as the page labels it ("Needs attention", "Nscale › DH1"); blank or absent for "All". */
  filter?: string;
  /**
   * What to say instead when only the filter is applied and it is a list of
   * things that need someone: finding it empty is good news, not a miss.
   */
  filterOnly?: { title: string; text: string };
  /** A sentence added after the text ("12 older entries are not loaded."). */
  note?: string;
}

export interface NoMatchesView {
  icon: string;
  title: string;
  text: string;
  /** The button that clears the search and the filter: "Show all printers". */
  action: string;
}

export function noMatches({ things, query, filter, filterOnly, note }: NoMatchesInput): NoMatchesView {
  const asked = query.trim();
  const applied = (filter ?? '').trim();
  const action = `Show all ${things.many}`;
  const withNote = (text: string) => (note?.trim() ? `${text} ${note.trim()}` : text);
  if (!asked && applied && filterOnly) {
    return { icon: 'pi pi-check', title: filterOnly.title, text: withNote(filterOnly.text), action };
  }
  const text = asked && applied
    ? `No ${things.one} in “${applied}” matches “${asked}”.`
    : asked
      ? `No ${things.one} matches “${asked}”.`
      : `No ${things.one} is in “${applied}”.`;
  return { icon: 'pi pi-search', title: 'No matches', text: withNote(text), action };
}
