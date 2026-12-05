/**
 * The command palette's index and search, with no Vue and no DOM in it.
 *
 * The index is a flat list: four actions, the eleven sections, then whatever
 * entities have loaded (printers, templates, stations, disciplines). A query
 * is split into words; every word has to match the item, in any order, as a
 * whole word, the start of a word, the start of the name with its separators
 * skipped ("16kew" finds "16K-EW-LS"), its initials ("ph" finds "Print
 * history") or, for two characters and more, text inside the name. The name
 * counts for more than the hidden search words (address, model, project,
 * template, synonyms). Results are ranked, capped and then kept together by
 * kind, so the list reads as short groups with the best hit on top.
 */
import type { DataHall, Discipline, Printer, Project, Template } from '@/api/types';
import { ADMIN_GROUPS, adminSection, type AdminSectionKey, type AdminTarget } from './adminNav';
import { brandForModel } from './printerModels';

export type PaletteKind = 'action' | 'section' | 'printer' | 'template' | 'station' | 'discipline';

export interface PaletteItem {
  /** Unique in the index: `section:printers`, `action:printers`, `printer:7`. */
  key: string;
  kind: PaletteKind;
  title: string;
  /** One line that tells two similar names apart. Shown, not searched. */
  context: string;
  /** PrimeIcons classes. */
  icon: string;
  target: AdminTarget;
  /** Searched, not shown: the facts in the context line plus synonyms. */
  keywords: string;
}

/** A station as `GET /api/stations` lists it; only what the palette reads. */
export interface PaletteStation {
  id: number;
  display_name: string;
  username: string;
  enabled?: boolean;
}

/** Every list is optional: the palette opens before its data has arrived. */
export interface PaletteSources {
  printers?: readonly (Pick<Printer, 'id' | 'name'> & Partial<Pick<Printer, 'ip' | 'port' | 'model'>>)[];
  templates?: readonly (Pick<Template, 'id' | 'name'> & Partial<Pick<Template, 'printer_id' | 'printer_ids' | 'material_sku'>>)[];
  stations?: readonly PaletteStation[];
  disciplines?: readonly (Pick<Discipline, 'id' | 'name'> & Partial<Pick<Discipline, 'data_hall_id' | 'data_hall_name' | 'template_name'>>)[];
  halls?: readonly DataHall[];
  projects?: readonly Pick<Project, 'id' | 'name'>[];
}

export interface PaletteGroup {
  kind: PaletteKind;
  label: string;
  items: PaletteItem[];
}

/** How many results a typed query shows. */
export const PALETTE_LIMIT = 12;

/** Also the tie-break between equal matches, and the order of the index. */
const KIND_ORDER: readonly PaletteKind[] = ['action', 'section', 'printer', 'template', 'station', 'discipline'];
const KIND_LABELS: Record<PaletteKind, string> = {
  action: 'Actions',
  section: 'Go to',
  printer: 'Printers',
  template: 'Templates',
  station: 'Stations',
  discipline: 'Disciplines',
};

const ACTIONS: readonly { section: AdminSectionKey; title: string; keywords: string }[] = [
  { section: 'printers', title: 'Add printer', keywords: 'new create' },
  { section: 'templates', title: 'New template', keywords: 'add create label layout' },
  { section: 'stations', title: 'Add station', keywords: 'new create account' },
  { section: 'import', title: 'Import labels', keywords: 'upload add new excel xlsx file workbook' },
];

/** The words people use for a section that its label does not contain. */
const SECTION_KEYWORDS: Record<AdminSectionKey, string> = {
  overview: 'home dashboard status summary',
  printers: 'devices',
  templates: 'label layout design material',
  projects: 'halls disciplines data hall rfid trunks legs',
  stations: 'accounts tablets logins sign in',
  lists: 'names reprint',
  import: 'upload excel xlsx files workbook',
  'qr-labels': 'code pallet',
  history: 'log prints activity reprints',
  integrations: 'floorhub policies scoped keys api',
  'api-keys': 'tokens',
};

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const joined = (parts: readonly (string | null | undefined)[], separator: string) => parts.filter(Boolean).join(separator);

/** The fixed part of the index: actions first, then the sections in rail order. */
export function paletteCommands(): PaletteItem[] {
  const actions = ACTIONS.map((action): PaletteItem => ({
    key: `action:${action.section}`,
    kind: 'action',
    title: action.title,
    context: adminSection(action.section).label,
    icon: 'pi pi-plus',
    target: { section: action.section, action: 'create' },
    keywords: action.keywords,
  }));
  const sections = ADMIN_GROUPS.flatMap(group => group.sections.map((section): PaletteItem => ({
    key: `section:${section.key}`,
    kind: 'section',
    title: section.label,
    context: group.label ?? 'Admin',
    icon: section.icon,
    target: { section: section.key },
    keywords: SECTION_KEYWORDS[section.key],
  })));
  return [...actions, ...sections];
}

const BRANDS = { panduit: 'Panduit', brother: 'Brother' } as const;
const RAW_PRINT_PORT = 9100;

function printerModel(model: Printer['model'] | undefined): string {
  if (!model) return '';
  const brand = brandForModel(model);
  return brand === 'custom' ? 'Custom printer' : `${BRANDS[brand]} ${model}`;
}

/** Commands plus every entity that has loaded, in a fixed order. */
export function buildPaletteIndex(sources: PaletteSources = {}): PaletteItem[] {
  const projectNames = new Map((sources.projects ?? []).map(project => [project.id, project.name]));
  const hallProjects = new Map((sources.halls ?? []).map(hall => [hall.id, projectNames.get(hall.project_id) ?? '']));

  const printers = (sources.printers ?? []).map((printer): PaletteItem => {
    // The port only when it is not the one every label printer listens on.
    const address = printer.ip && printer.port && printer.port !== RAW_PRINT_PORT ? `${printer.ip}:${printer.port}` : printer.ip;
    const facts = joined([printerModel(printer.model), address], ' · ');
    return {
      key: `printer:${printer.id}`, kind: 'printer', title: printer.name, context: facts || 'Printer',
      icon: 'pi pi-print', target: { section: 'printers', id: printer.id }, keywords: facts,
    };
  });
  const templates = (sources.templates ?? []).map((template): PaletteItem => {
    const reach = template.printer_ids?.length ? template.printer_ids.length : template.printer_id !== undefined ? 1 : 0;
    return {
      key: `template:${template.id}`, kind: 'template', title: template.name,
      context: joined([template.material_sku, reach ? plural(reach, 'printer') : ''], ' · ') || 'Template',
      icon: 'pi pi-tags', target: { section: 'templates', id: template.id }, keywords: template.material_sku ?? '',
    };
  });
  const stations = (sources.stations ?? []).map((station): PaletteItem => ({
    key: `station:${station.id}`, kind: 'station', title: station.display_name,
    context: joined([`Signs in as ${station.username}`, station.enabled === false ? 'disabled' : ''], ' · '),
    icon: 'pi pi-desktop', target: { section: 'stations', id: station.id }, keywords: station.username,
  }));
  const disciplines = (sources.disciplines ?? []).map((discipline): PaletteItem => {
    const project = discipline.data_hall_id === undefined ? '' : hallProjects.get(discipline.data_hall_id) ?? '';
    const place = joined([project, discipline.data_hall_name], ' › ');
    return {
      key: `discipline:${discipline.id}`, kind: 'discipline', title: discipline.name,
      context: joined([place, discipline.template_name ?? 'no template'], ' · '),
      icon: 'pi pi-sitemap', target: { section: 'projects', id: discipline.id },
      keywords: joined([place, discipline.template_name], ' '),
    };
  });
  return [...paletteCommands(), ...printers, ...templates, ...stations, ...disciplines];
}

// ── search ──────────────────────────────────────────────────────────────────

/** Lower case, accents folded, split wherever a letter or digit run ends. */
function words(text: string): string[] {
  return text.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').split(/[^a-z0-9]+/).filter(Boolean);
}

const MAX_TOKENS = 8;

const SCORE = {
  nameWord: 100,
  namePrefix: 80,
  nameCompact: 70, // the start of the name with separators skipped
  nameInitials: 60,
  nameInside: 40,
  keyword: 30,
  keywordPrefix: 25,
  keywordInside: 10,
  wholeName: 200, // the query is the name
  nameStart: 60, // the name starts with the query
  firstWord: 10,
  command: 80, // an action or section matched by its name
} as const;

interface Searchable {
  name: string[];
  compact: string;
  initials: string;
  keywords: string[];
}

function searchable(item: PaletteItem): Searchable {
  const name = words(item.title);
  return {
    name,
    compact: name.join(''),
    initials: name.length > 1 ? name.map(word => word[0]).join('') : '',
    keywords: words(item.keywords),
  };
}

/** Best score of one typed word against the name; 0 when the name does not have it. */
function nameScore(token: string, text: Searchable): number {
  if (text.name.includes(token)) return SCORE.nameWord;
  if (text.name.some(word => word.startsWith(token))) return SCORE.namePrefix;
  if (text.compact.startsWith(token)) return SCORE.nameCompact;
  if (token.length >= 2 && text.initials.startsWith(token)) return SCORE.nameInitials;
  // One character inside a word says nothing: "2" would match every address.
  if (token.length >= 2 && (text.name.some(word => word.includes(token)) || text.compact.includes(token))) return SCORE.nameInside;
  return 0;
}

function keywordScore(token: string, text: Searchable): number {
  if (text.keywords.includes(token)) return SCORE.keyword;
  if (text.keywords.some(word => word.startsWith(token))) return SCORE.keywordPrefix;
  if (token.length >= 3 && text.keywords.some(word => word.includes(token))) return SCORE.keywordInside;
  return 0;
}

/** 0 when any typed word is missing from the item. */
function score(item: PaletteItem, tokens: readonly string[]): number {
  const text = searchable(item);
  let total = 0;
  let inName = false;
  for (const token of tokens) {
    const name = nameScore(token, text);
    const best = name || keywordScore(token, text);
    if (!best) return 0;
    inName ||= name > 0;
    total += best;
  }
  const query = tokens.join(' ');
  const title = text.name.join(' ');
  if (title === query) total += SCORE.wholeName;
  if (title.startsWith(query)) total += SCORE.nameStart;
  if (text.name[0]?.startsWith(tokens[0]!)) total += SCORE.firstWord;
  if (inName && (item.kind === 'action' || item.kind === 'section')) total += SCORE.command;
  return total;
}

/**
 * The items to show for a query, in display order.
 *
 * Nothing typed (or nothing searchable typed): the actions and the sections,
 * uncut. Otherwise the best `limit` matches; equal matches keep the order of
 * the index, so the list never reshuffles between keystrokes that change
 * nothing. Items of one kind are then kept together, kinds in the order of
 * their best hit, which leaves the overall best match first.
 */
export function searchPalette(index: readonly PaletteItem[], query: string, limit: number = PALETTE_LIMIT): PaletteItem[] {
  const tokens = [...new Set(words(query))].slice(0, MAX_TOKENS);
  if (!tokens.length) return index.filter(item => item.kind === 'action' || item.kind === 'section');

  const ranked = index
    .map((item, position) => ({ item, position, score: score(item, tokens) }))
    .filter(entry => entry.score > 0)
    .sort((a, b) =>
      b.score - a.score
      || KIND_ORDER.indexOf(a.item.kind) - KIND_ORDER.indexOf(b.item.kind)
      || a.position - b.position)
    .slice(0, Math.max(0, limit))
    .map(entry => entry.item);

  const kinds = [...new Set(ranked.map(item => item.kind))];
  return kinds.flatMap(kind => ranked.filter(item => item.kind === kind));
}

/** Splits a result list into its runs of one kind, each with a heading. Never reorders. */
export function groupPaletteResults(items: readonly PaletteItem[]): PaletteGroup[] {
  const groups: PaletteGroup[] = [];
  for (const item of items) {
    const last = groups[groups.length - 1];
    if (last && last.kind === item.kind) last.items.push(item);
    else groups.push({ kind: item.kind, label: KIND_LABELS[item.kind], items: [item] });
  }
  return groups;
}
