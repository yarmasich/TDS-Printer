/**
 * Row actions, one way on every admin list. A row shows its frequent,
 * harmless actions inline as plain icon or text buttons (Edit, Test print,
 * Add hall); everything else is in its "More actions" menu
 * (components/admin/ui/RowMenu.vue). A destructive action is never an inline
 * red icon: it is the last item of that menu, after a separator, in danger
 * ink, and it names what it deletes ("Delete printer", "Delete hall"). Red
 * stays a colour for state, and a stray tap on a tablet opens a menu rather
 * than a question.
 */

export interface RowMenuItem {
  label: string;
  /** PrimeIcons classes. */
  icon: string;
  /** Destroys something: placed last, after a separator, in danger ink. */
  danger?: boolean;
  disabled?: boolean;
  /** A short line under the label: why a disabled item cannot be used. */
  note?: string;
  command: () => void;
}

/** What PrimeVue's Menu is given: the items in order, with the separator above a destructive one. */
export type RowMenuEntry = (RowMenuItem & { separator?: false }) | { separator: true; label?: undefined; danger?: undefined };

export function rowMenuModel(items: readonly RowMenuItem[]): RowMenuEntry[] {
  const plain = items.filter(item => !item.danger);
  const danger = items.filter(item => item.danger);
  return [
    ...plain.map(item => ({ ...item })),
    ...(plain.length && danger.length ? [{ separator: true as const }] : []),
    ...danger.map(item => ({ ...item })),
  ];
}
