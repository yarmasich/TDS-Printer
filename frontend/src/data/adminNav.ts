/**
 * The admin's information architecture and its URL grammar, with no Vue and
 * no DOM in it so the shell, the command palette, the sections and the tests
 * all read the same table.
 *
 * Keys are stable identifiers: they are what `/admin#<key>` links, the rail,
 * `EntityLink` and the stores are written against. Grouping, order, labels and
 * icons are presentation and may change; a key may not.
 *
 * Hash grammar (everything after `/admin`):
 *
 *   #<key>                  open a section
 *   #<key>/<id>             open it on one entity (reveal, highlight or edit)
 *   #<key>/new              open its create form
 *   …?name=value&name=value section parameters after any of the above
 *
 * An unknown key resolves to Overview and carries nothing with it, so a stale
 * or mistyped link lands somewhere sensible instead of on a blank page.
 */

export type AdminSectionKey =
  | 'overview'
  | 'printers'
  | 'templates'
  | 'projects'
  | 'stations'
  | 'lists'
  | 'import'
  | 'qr-labels'
  | 'history'
  | 'integrations'
  | 'api-keys';

export type AdminGroupKey = 'setup' | 'labels' | 'activity' | 'system';

export interface AdminSection {
  key: AdminSectionKey;
  label: string;
  /** PrimeIcons class list, e.g. `pi pi-print`. */
  icon: string;
  /** `null` for Overview, which stands above the groups. */
  group: AdminGroupKey | null;
}

export interface AdminGroup {
  /** `null` for the unlabelled group that holds Overview. */
  key: AdminGroupKey | null;
  label: string | null;
  sections: readonly AdminSection[];
}

/**
 * Where to go inside the admin. `id` focuses one entity, `action: 'create'`
 * opens the section's create form, `params` are section filters.
 *
 * Numbers are accepted in `id` and `params` when building a target; what
 * `parseAdminHash` returns (and so what a section receives) always has
 * numeric ids as numbers and every param as text, because that is all a URL
 * can hold.
 */
export interface AdminTarget {
  section: AdminSectionKey;
  id?: number | string;
  action?: 'create';
  params?: Record<string, string | number | null | undefined>;
}

/** Bare `/admin` and every unknown key land here. */
export const DEFAULT_ADMIN_SECTION: AdminSectionKey = 'overview';

const GROUP_LABELS: Record<AdminGroupKey, string> = {
  setup: 'Setup',
  labels: 'Labels',
  activity: 'Activity',
  system: 'System',
};

/**
 * Rail order. Setup follows the dependency order of the system: a printer
 * first, then the template that prints on it, then the project tree that uses
 * the template, then the station that may print it.
 */
export const ADMIN_SECTIONS: readonly AdminSection[] = [
  { key: 'overview', label: 'Overview', icon: 'pi pi-th-large', group: null },
  { key: 'printers', label: 'Printers', icon: 'pi pi-print', group: 'setup' },
  { key: 'templates', label: 'Templates', icon: 'pi pi-tags', group: 'setup' },
  { key: 'projects', label: 'Projects', icon: 'pi pi-sitemap', group: 'setup' },
  { key: 'stations', label: 'Stations', icon: 'pi pi-desktop', group: 'setup' },
  { key: 'lists', label: 'Operators & reasons', icon: 'pi pi-users', group: 'setup' },
  { key: 'import', label: 'Import', icon: 'pi pi-upload', group: 'labels' },
  { key: 'qr-labels', label: 'QR labels', icon: 'pi pi-qrcode', group: 'labels' },
  { key: 'history', label: 'Print history', icon: 'pi pi-history', group: 'activity' },
  { key: 'integrations', label: 'Integrations', icon: 'pi pi-share-alt', group: 'system' },
  { key: 'api-keys', label: 'Legacy API keys', icon: 'pi pi-key', group: 'system' },
];

/** The same sections, grouped for the rail; consecutive sections share a group. */
export const ADMIN_GROUPS: readonly AdminGroup[] = ADMIN_SECTIONS.reduce<AdminGroup[]>((groups, section) => {
  const last = groups[groups.length - 1];
  if (last && last.key === section.group) {
    (last.sections as AdminSection[]).push(section);
  } else {
    groups.push({
      key: section.group,
      label: section.group ? GROUP_LABELS[section.group] : null,
      sections: [section],
    });
  }
  return groups;
}, []);

const BY_KEY: ReadonlyMap<string, AdminSection> = new Map(ADMIN_SECTIONS.map(section => [section.key, section]));

export function isAdminSectionKey(value: unknown): value is AdminSectionKey {
  return typeof value === 'string' && BY_KEY.has(value);
}

export function adminSection(key: AdminSectionKey): AdminSection {
  return BY_KEY.get(key) ?? BY_KEY.get(DEFAULT_ADMIN_SECTION)!;
}

/** Same shape the router gives the other pages: `<page> — TDS Printer`. */
export function adminDocumentTitle(key: AdminSectionKey): string {
  return `${adminSection(key).label} — TDS Printer`;
}

const CREATE_SEGMENT = 'new';

function decode(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return part; // a hand-edited URL with a broken escape is still a usable id
  }
}

/** Reads `window.location.hash` (with or without the `#`) into a target. */
export function parseAdminHash(hash: string | null | undefined): AdminTarget {
  const raw = (hash ?? '').replace(/^#/, '');
  const queryAt = raw.indexOf('?');
  const path = queryAt === -1 ? raw : raw.slice(0, queryAt);
  const query = queryAt === -1 ? '' : raw.slice(queryAt + 1);

  const [keyPart = '', entityPart = ''] = path.split('/');
  const key = decode(keyPart);
  if (!isAdminSectionKey(key)) return { section: DEFAULT_ADMIN_SECTION };

  const target: AdminTarget = { section: key };
  if (entityPart === CREATE_SEGMENT) {
    target.action = 'create';
  } else if (entityPart) {
    // Only an exact integer becomes a number: "0041" is 41, "12abc" stays text.
    const numeric = /^\d+$/.test(entityPart) ? Number(entityPart) : NaN;
    target.id = Number.isSafeInteger(numeric) ? numeric : decode(entityPart);
  }

  const params = new Map<string, string>();
  for (const [name, value] of new URLSearchParams(query)) {
    if (name && value !== '') params.set(name, value); // a repeated name: the last one wins
  }
  if (params.size) target.params = Object.fromEntries(params);
  return target;
}

function paramEntries(target: AdminTarget): [string, string][] {
  return Object.entries(target.params ?? {}).flatMap(([name, value]): [string, string][] =>
    name && value !== undefined && value !== null && String(value) !== '' ? [[name, String(value)]] : [],
  );
}

function write(target: AdminTarget, entries: [string, string][]): string {
  if (!isAdminSectionKey(target.section)) return `#${DEFAULT_ADMIN_SECTION}`;
  let hash = `#${target.section}`;
  if (target.action === 'create') {
    hash += `/${CREATE_SEGMENT}`; // there is no entity yet, so an id next to it means nothing
  } else if (target.id !== undefined && target.id !== null && String(target.id) !== '') {
    hash += `/${encodeURIComponent(String(target.id))}`;
  }
  if (entries.length) {
    hash += '?' + entries.map(([name, value]) => `${encodeURIComponent(name)}=${encodeURIComponent(value)}`).join('&');
  }
  return hash;
}

/** The hash for a target, `#` included: usable as an `href` and for `location.hash`. */
export function formatAdminHash(target: AdminTarget): string {
  return write(target, paramEntries(target));
}

/** True when two targets address the same place, whatever order their params are in. */
export function adminTargetsEqual(a: AdminTarget, b: AdminTarget): boolean {
  const canonical = (target: AdminTarget) =>
    write(target, paramEntries(target).sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0)));
  return canonical(a) === canonical(b);
}

/**
 * Whether showing `next` writes a new entry into the browser's history, so
 * that Back returns from it.
 *
 * `address` is what the address bar says now, `null` when it holds no admin
 * location (the development-only kit gallery); `shown` is the section on
 * screen, `null` when none is (the kit again).
 */
export function navigationAddsHistoryEntry(
  address: AdminTarget | null,
  shown: AdminSectionKey | null,
  next: AdminTarget,
): boolean {
  if (address === null) return true;
  // The address already says it: Back, a typed hash, or the bare /admin that Overview answers to.
  if (adminTargetsEqual(address, next)) return false;
  // A create link is a command, not a place. Run on its own section, the
  // section takes it and the address settles back on the section, so a new
  // entry would only copy the one before it and the next Back would seem to
  // do nothing. (From another section the entry is for the section change.)
  if (next.action === 'create' && next.section === shown) return false;
  // The section on screen asked for again with nothing for it to do (the
  // rail, the palette) while its address only says how the section shows
  // itself (`#printers?group=project`): the section goes on showing that and
  // writes it straight back, so a new entry would copy the one before it and
  // the next Back would seem to do nothing.
  if (next.section === shown && isBareTarget(next) && addressKeptBySection(address, shown)) return false;
  return true;
}

/**
 * Parameters a section writes into its own address to say how it shows
 * itself, so a reload or a copied link shows the same (`#printers?group=project`).
 */
const SELF_WRITTEN_PARAMS: Partial<Record<AdminSectionKey, readonly string[]>> = {
  printers: ['group'],
};

function isBareTarget(target: AdminTarget): boolean {
  return target.id === undefined && target.action === undefined && paramEntries(target).length === 0;
}

/** The address is `section` with nothing in it but what the section writes there itself. */
function addressKeptBySection(address: AdminTarget, section: AdminSectionKey): boolean {
  const own = SELF_WRITTEN_PARAMS[section] ?? [];
  return address.section === section && address.id === undefined && address.action === undefined
    && paramEntries(address).every(([name]) => own.includes(name));
}
