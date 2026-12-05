/**
 * What the Overview and the rail make of the numbers: attention rows, the
 * badge, the printer wall and compact figures. Pure functions over the
 * server's overview (`GET /api/admin/overview`, database only) and the
 * client's ping results, so the shell, the Overview page and the tests read
 * a printer's state the same way. Printer state comes from `pillFor`, the
 * same reading Print and Kiosk show their operators.
 */
import type {
  AdminAttention, AdminAttentionItem, AdminOverview, AdminPrintRow, PingResult, Printer, PrinterUsage,
} from '@/api/types';
import { adminSection, isAdminSectionKey, type AdminTarget } from './adminNav';
import { resultOf, type ResultTone } from './adminResults';
import { refusalReason } from './historyReasons';
import { groupPrinters } from './printerGroups';
import { pillFor, warningSuffix, type Pill } from './printerPill';
import { printFailure, printerState } from './printerStatus';
import { usageSummary } from './printerUsage';

/** `danger` stops printing now, `warn` will or already limits it, `info` is a note. */
export type AttentionTone = 'danger' | 'warn' | 'info';

export interface AttentionRow {
  /** Stable across refreshes: `printer:<id>` or the server's attention kind. */
  key: string;
  tone: AttentionTone;
  /** PrimeIcons classes. */
  icon: string;
  /** What is wrong, with the name or the count in it. */
  title: string;
  /** Why it matters, or which things are meant. */
  detail: string;
  /** Where it gets fixed. */
  target: AdminTarget;
  /** Names that destination: "Open printer", "See in history". */
  actionLabel: string;
}

type Pings = Readonly<Record<number, PingResult | null | undefined>>;
type PrinterLike = Pick<Printer, 'id' | 'name'>;

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
const capitalise = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const byName = (a: { name: string }, b: { name: string }) =>
  a.name.localeCompare(b.name, 'en', { numeric: true, sensitivity: 'base' });

/**
 * "A", "A and B", "A, B and C", then "A, B, C and 28 more" against the true
 * total. `limit` is how many names are written out before the rest are counted.
 */
function nameList(names: readonly string[], total: number = names.length, limit = 3): string {
  if (total <= limit && names.length === total) {
    return names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  }
  const shown = names.slice(0, limit);
  return `${shown.join(', ')} and ${(total - shown.length).toLocaleString('en-US')} more`;
}

/**
 * Like `nameList`, but a name that several listed things carry is written
 * once with how many: "Nscale (2) and XAI". Two FloorHub projects can link to
 * one TDS project, and two halls can each have a discipline of the same name;
 * "Nscale, Nscale and XAI" reads as a mistake. The rest are still counted as
 * things, not names: "A (2), B, C and 3 more".
 */
function distinctNameList(names: readonly string[], total: number = names.length, limit = 3): string {
  const counts = new Map<string, number>();
  for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
  const entries = [...counts].map(([name, n]) => ({ label: n > 1 ? `${name} (${n.toLocaleString('en-US')})` : name, n }));
  if (entries.length <= limit && names.length === total) return nameList(entries.map(entry => entry.label));
  const shown = entries.slice(0, limit);
  const rest = total - shown.reduce((sum, entry) => sum + entry.n, 0);
  return rest > 0
    ? `${shown.map(entry => entry.label).join(', ')} and ${rest.toLocaleString('en-US')} more`
    : nameList(shown.map(entry => entry.label));
}

/** The one value every listed item shares, or '' when they differ or there is none. */
function shared(values: readonly (string | number | null)[]): string {
  const first = values[0];
  return first !== null && first !== undefined && first !== '' && values.every(value => value === first)
    ? String(first)
    : '';
}

/** "Project › Hall · sentence", or just the sentence when the place is unknown. */
const placed = (place: string, sentence: string) => (place ? `${place} · ${sentence}` : capitalise(sentence));

// ── printers, from the ping results ─────────────────────────────────────────

const isFault = (pill: Pill) => pill.tone === 'danger' && pill.label !== 'offline';

/** The key of the one row that stands for every offline printer; see `printerRows`. */
export const OFFLINE_PRINTERS_KEY = 'printers:offline';
/** Above this many, offline printers share one row: a dead switch should not bury everything else. */
const OFFLINE_ROWS_MAX = 3;
/** How many offline printers that one row names before it counts the rest. */
const OFFLINE_NAMES_MAX = 8;

/**
 * Offline printers, then printers reporting a fault, each by name. Why a
 * printer did not answer is the server's socket error ("[Errno 61] Connection
 * refused"); the admin is told what it means, not what the socket said.
 */
function printerRows(printers: readonly PrinterLike[], pings: Pings): AttentionRow[] {
  const offline: PrinterLike[] = [];
  const rows: AttentionRow[] = [];
  for (const printer of [...printers].sort(byName)) {
    const pill = pillFor(pings[printer.id]);
    if (pill.tone !== 'danger') continue;
    const target: AdminTarget = { section: 'printers', id: printer.id };
    if (isFault(pill)) {
      rows.push({
        key: `printer:${printer.id}`, tone: 'danger', icon: 'pi pi-exclamation-circle',
        title: `${printer.name}: ${pill.label}`, detail: pill.title ?? '', target, actionLabel: 'Open printer',
      });
    } else {
      offline.push(printer);
      rows.push({
        key: `printer:${printer.id}`, tone: 'danger', icon: 'pi pi-power-off',
        title: `${printer.name} is offline`, detail: 'It did not answer on the network',
        target, actionLabel: 'Open printer',
      });
    }
  }
  if (offline.length <= OFFLINE_ROWS_MAX) return rows;
  const grouped = new Set(offline.map(printer => `printer:${printer.id}`));
  return [
    {
      key: OFFLINE_PRINTERS_KEY, tone: 'danger', icon: 'pi pi-power-off',
      title: `${plural(offline.length, 'printer')} are offline`,
      detail: nameList(offline.map(printer => printer.name), offline.length, OFFLINE_NAMES_MAX),
      target: { section: 'printers', params: { filter: 'attention' } }, actionLabel: 'Open printers',
    },
    ...rows.filter(row => !grouped.has(row.key)),
  ];
}

// ── what the server found ───────────────────────────────────────────────────

type RowText = Pick<AttentionRow, 'title' | 'detail' | 'target' | 'actionLabel'>;

interface KindCopy {
  icon: string;
  /** Overrides the server's severity. */
  tone?: AttentionTone;
  /** Exactly one thing is affected and it is listed. */
  one(item: AdminAttentionItem, entry: AdminAttention, overview: AdminOverview): RowText;
  many(entry: AdminAttention, overview: AdminOverview): RowText;
}

const names = (entry: AdminAttention) => distinctNameList(entry.items.map(item => item.name), entry.count);
const namesWithCounts = (entry: AdminAttention, unnamed = 'unnamed') =>
  nameList(entry.items.map(item => `${item.name || unnamed}${item.count === null ? '' : ` (${item.count.toLocaleString('en-US')})`}`));
/** "A and B in Place" when every listed item is in one place. */
function namesInPlace(entry: AdminAttention): string {
  const place = shared(entry.items.map(item => item.context));
  return place ? `${names(entry)} in ${place}` : names(entry);
}
const entityId = (item: AdminAttentionItem) => (item.id === null ? undefined : item.id);

/** Opens the integration every listed policy belongs to, or the section when they differ. */
function integrationTarget(entry: AdminAttention): Pick<RowText, 'target' | 'actionLabel'> {
  const id = shared(entry.items.map(item => item.id));
  return id
    ? { target: { section: 'integrations', id }, actionLabel: 'Open integration' }
    : { target: { section: 'integrations' }, actionLabel: 'Open integrations' };
}

function failedPrints(entry: AdminAttention, overview: AdminOverview): RowText {
  const { errors, uncertain } = overview.prints.last_24h;
  const n = entry.count;
  const count = plural(n, 'print');
  // The result words of every admin page (adminResults.ts), in lower case.
  const title = errors > 0 && uncertain > 0
    ? `${count} not sent or unconfirmed in the last 24 hours`
    : uncertain > 0 && errors === 0
      ? `${count} unconfirmed in the last 24 hours`
      : `${count} not sent in the last 24 hours`;
  const [only] = entry.items;
  const detail = entry.items.length === 1 && only
    ? [only.name ? `All on ${only.name}` : 'The printer was not recorded', only.context].filter(Boolean).join(' · ')
    : namesWithCounts(entry, 'printer not recorded');
  return {
    title, detail,
    // Open the ones not sent when there are any; otherwise the unconfirmed ones.
    target: { section: 'history', params: { status: errors > 0 || uncertain === 0 ? 'error' : 'uncertain' } },
    actionLabel: 'See in history',
  };
}

function unconfirmedLabels(entry: AdminAttention): RowText {
  const stations = [...new Set(entry.items.map(item => item.context).filter(Boolean))];
  const where = stations.length ? `on ${nameList(stations)}` : 'that sent them';
  return {
    title: `${plural(entry.count, 'label')} ${entry.count === 1 ? 'was' : 'were'} sent but never confirmed`,
    detail: `Check the printer, then mark the result in the cart ${where}. Imports for their discipline wait until then.`,
    // No period: a label waits in its cart until someone resolves it, however long ago it was sent.
    target: { section: 'history', params: { status: 'uncertain', period: 'all' } },
    actionLabel: 'See in history',
  };
}

// A row about several things opens its section on the filter that lists them.
const PRINTERS_NEEDING_ATTENTION: AdminTarget = { section: 'printers', params: { filter: 'attention' } };
const DISCIPLINES_NEEDING_ATTENTION: AdminTarget = { section: 'projects', params: { filter: 'attention' } };

const NO_STATIONS: RowText = {
  title: 'No stations yet',
  detail: 'Print and Kiosk are open to anyone who can reach the server. Add a station to require a sign-in.',
  target: { section: 'stations', action: 'create' },
  actionLabel: 'Add station',
};

const COPY: Record<string, KindCopy> = {
  print_failures_24h: { icon: 'pi pi-times-circle', tone: 'danger', one: (_item, entry, overview) => failedPrints(entry, overview), many: failedPrints },
  cart_uncertain: { icon: 'pi pi-question-circle', one: (_item, entry) => unconfirmedLabels(entry), many: unconfirmedLabels },
  cable_printer_without_template: {
    icon: 'pi pi-tags',
    one: item => ({
      title: `${item.name} has no template`, detail: 'Print and Kiosk can’t send cable labels to it',
      target: { section: 'printers', id: entityId(item) }, actionLabel: 'Open printer',
    }),
    many: entry => ({
      title: `${plural(entry.count, 'cable printer')} have no template`, detail: names(entry),
      target: PRINTERS_NEEDING_ATTENTION, actionLabel: 'Open printers',
    }),
  },
  cable_printer_without_station: {
    icon: 'pi pi-desktop',
    one: item => ({
      title: `${item.name} is not on any station`, detail: 'No station can choose it in Print or Kiosk',
      target: { section: 'printers', id: entityId(item) }, actionLabel: 'Open printer',
    }),
    many: entry => ({
      title: `${plural(entry.count, 'cable printer')} are not on any station`, detail: names(entry),
      target: PRINTERS_NEEDING_ATTENTION, actionLabel: 'Open printers',
    }),
  },
  discipline_without_template: {
    icon: 'pi pi-sitemap',
    one: item => ({
      title: `${item.name} has no template`,
      detail: placed(item.context, 'its labels can’t print until a template is assigned'),
      target: { section: 'projects', id: entityId(item) }, actionLabel: 'Open discipline',
    }),
    many: entry => ({
      title: `${plural(entry.count, 'discipline')} have no template`, detail: namesInPlace(entry),
      target: DISCIPLINES_NEEDING_ATTENTION, actionLabel: 'Assign templates',
    }),
  },
  legs_missing_trunk_no: {
    icon: 'pi pi-link',
    one: item => ({
      title: `${item.name}: ${plural(item.count ?? 0, 'leg')} ${item.count === 1 ? 'has' : 'have'} no trunk number`,
      detail: placed(item.context, 'their trunk labels can’t print with them'),
      target: { section: 'projects', id: entityId(item) }, actionLabel: 'Open discipline',
    }),
    many: entry => ({
      title: `${plural(entry.count, 'discipline')} have legs with no trunk number`, detail: namesWithCounts(entry),
      target: DISCIPLINES_NEEDING_ATTENTION, actionLabel: 'Open projects',
    }),
  },
  trunk_discipline_without_template: {
    icon: 'pi pi-sitemap',
    one: item => ({
      title: `Trunk discipline ${item.name} has no template`,
      detail: placed(item.context, item.count
        ? `${plural(item.count, 'leg discipline')} can’t print trunk labels until it has one`
        : 'trunk labels can’t print until it has one'),
      target: { section: 'projects', id: entityId(item) }, actionLabel: 'Open discipline',
    }),
    many: entry => ({
      title: `${plural(entry.count, 'trunk discipline')} have no template`, detail: namesInPlace(entry),
      target: DISCIPLINES_NEEDING_ATTENTION, actionLabel: 'Open projects',
    }),
  },
  rfid_not_configured: {
    icon: 'pi pi-id-card',
    // The id is a project, and `#projects/<id>` means a discipline: the project goes in as a parameter.
    one: item => ({
      title: `${item.name} requires a badge, but badge lookup is not set up`,
      detail: 'Operators can’t print for it until RFID lookup is configured on the server',
      ...(item.id === null
        ? { target: { section: 'projects' }, actionLabel: 'Open projects' }
        : { target: { section: 'projects', params: { project: item.id } }, actionLabel: 'Open project' }),
    }),
    many: entry => ({
      title: `${plural(entry.count, 'project')} require a badge, but badge lookup is not set up`, detail: names(entry),
      target: { section: 'projects' }, actionLabel: 'Open projects',
    }),
  },
  policy_unbound: {
    icon: 'pi pi-share-alt',
    one: (item, entry) => ({
      title: `${item.context || 'Integration'}: project ${item.name} is not linked to a TDS project`,
      detail: 'Cable label requests for it are refused',
      ...integrationTarget(entry),
    }),
    many: entry => ({
      title: `${plural(entry.count, 'integration project')} are not linked to a TDS project`, detail: namesInPlace(entry),
      ...integrationTarget(entry),
    }),
  },
  integration_without_enabled_key: {
    icon: 'pi pi-key',
    one: (item, entry) => ({
      title: `${item.name} has no enabled key`, detail: 'It can’t authenticate until a key is created or enabled',
      ...integrationTarget(entry),
    }),
    many: entry => ({
      title: `${plural(entry.count, 'integration')} have no enabled key`, detail: names(entry),
      target: { section: 'integrations' }, actionLabel: 'Open integrations',
    }),
  },
  template_unused: {
    icon: 'pi pi-tags',
    one: item => ({
      title: `Template ${item.name} is not used by any discipline`, detail: 'Assign it to a discipline in Projects, or delete it',
      target: { section: 'templates', id: entityId(item) }, actionLabel: 'Open template',
    }),
    many: entry => ({
      title: `${plural(entry.count, 'template')} are not used by any discipline`, detail: names(entry),
      target: { section: 'templates', params: { filter: 'unused' } }, actionLabel: 'Open templates',
    }),
  },
  no_stations: {
    icon: 'pi pi-desktop',
    one: () => NO_STATIONS,
    many: () => NO_STATIONS,
  },
  station_disabled: {
    icon: 'pi pi-ban',
    one: item => ({
      title: `Station ${item.name} is disabled`, detail: 'It can’t sign in to Print or Kiosk',
      target: { section: 'stations', id: entityId(item) }, actionLabel: 'Open station',
    }),
    many: entry => ({
      title: `${plural(entry.count, 'station')} are disabled`, detail: names(entry),
      target: { section: 'stations', params: { status: 'disabled' } }, actionLabel: 'Open stations',
    }),
  },
  policy_without_cable_default: {
    icon: 'pi pi-print',
    one: (item, entry) => ({
      title: `${item.context || 'Integration'}: ${item.name} has no default cable printer`,
      detail: 'A request that names no printer is refused',
      ...integrationTarget(entry),
    }),
    many: entry => ({
      title: `${plural(entry.count, 'integration project')} have no default cable printer`, detail: namesInPlace(entry),
      ...integrationTarget(entry),
    }),
  },
};

/** A kind a newer server knows and this build does not: still shown, still leads somewhere. */
function unknownKind(entry: AdminAttention): RowText {
  const count = `${plural(entry.count, 'thing')} ${entry.count === 1 ? 'needs' : 'need'} attention`;
  if (!isAdminSectionKey(entry.section)) {
    return { title: count, detail: names(entry), target: { section: 'overview' }, actionLabel: 'Open Overview' };
  }
  const label = adminSection(entry.section).label;
  return { title: `${count} in ${label}`, detail: names(entry), target: { section: entry.section }, actionLabel: `Open ${label}` };
}

function serverRows(overview: AdminOverview): AttentionRow[] {
  return (overview.attention ?? []).map((entry): AttentionRow => {
    const copy = Object.prototype.hasOwnProperty.call(COPY, entry.kind) ? COPY[entry.kind] : undefined;
    const [only] = entry.items;
    const text = !copy
      ? unknownKind(entry)
      : entry.count === 1 && entry.items.length === 1 && only
        ? copy.one(only, entry, overview)
        : copy.many(entry, overview);
    return {
      key: entry.kind,
      tone: copy?.tone ?? (entry.severity === 'warn' ? 'warn' : 'info'),
      icon: copy?.icon ?? 'pi pi-info-circle',
      ...text,
    };
  });
}

const URGENCY: Record<AttentionTone, number> = { danger: 0, warn: 1, info: 2 };

/**
 * Everything that needs someone, most urgent first: printers that are offline
 * or report a fault (from the ping results), then what the server found in
 * the database. Works with any part missing, so the rail can show a badge
 * from pings alone while the overview is still loading or has failed.
 */
export function attentionRows(
  overview: AdminOverview | null | undefined,
  printers: readonly PrinterLike[] | null | undefined,
  pings: Pings | null | undefined,
): AttentionRow[] {
  const rows = [...printerRows(printers ?? [], pings ?? {}), ...(overview ? serverRows(overview) : [])];
  // Array.prototype.sort is stable: within a tone the order found is kept.
  return rows.sort((a, b) => URGENCY[a.tone] - URGENCY[b.tone]);
}

/** The number on the rail: rows that need someone. Notes are listed, not counted. */
export function attentionBadge(rows: readonly Pick<AttentionRow, 'tone'>[]): number {
  return rows.filter(row => row.tone !== 'info').length;
}

export interface AttentionSummary {
  /** Rows that need someone: the number on the tile and on the rail. */
  urgent: number;
  /** Rows that are only worth knowing. */
  notes: number;
  /** Of the urgent ones: printers that are down, failed prints, unconfirmed labels. */
  fromPrinting: number;
  /** Of the urgent ones: something in the setup is missing or not connected. */
  setupGaps: number;
}

const PRINTING_KEYS: ReadonlySet<string> = new Set(['print_failures_24h', 'cart_uncertain']);

/** The Needs attention tile in numbers: how much is urgent, and where it comes from. */
export function attentionSummary(rows: readonly Pick<AttentionRow, 'key' | 'tone'>[]): AttentionSummary {
  const urgentRows = rows.filter(row => row.tone !== 'info');
  const fromPrinting = urgentRows.filter(row =>
    row.key.startsWith('printer:') || row.key === OFFLINE_PRINTERS_KEY || PRINTING_KEYS.has(row.key)).length;
  return {
    urgent: urgentRows.length,
    notes: rows.length - urgentRows.length,
    fromPrinting,
    setupGaps: urgentRows.length - fromPrinting,
  };
}

// ── printer health and the wall ─────────────────────────────────────────────

export interface PrinterHealth {
  total: number;
  /** Reachable and able to print, low supplies included. */
  online: number;
  offline: number;
  /** Reachable but stopped: cover open, no labels, printer error. */
  faults: number;
  /** Online printers reporting low labels, low ribbon or maintenance due. */
  warnings: number;
  checking: number;
  /** Never checked in this session. */
  unknown: number;
}

export function printerHealth(printers: readonly PrinterLike[], pings: Pings): PrinterHealth {
  const health: PrinterHealth = { total: printers.length, online: 0, offline: 0, faults: 0, warnings: 0, checking: 0, unknown: 0 };
  for (const printer of printers) {
    const ping = pings[printer.id];
    const pill = pillFor(ping);
    if (pill.tone === 'muted') health.unknown++;
    else if (pill.tone === 'checking') health.checking++;
    else if (pill.tone === 'danger') health[isFault(pill) ? 'faults' : 'offline']++;
    else {
      health.online++;
      if (warningSuffix(ping?.device_status?.warnings)) health.warnings++;
    }
  }
  return health;
}

export type WallLed = 'ok' | 'warn' | 'bad' | 'idle';

export interface WallPrinter {
  id: number;
  name: string;
  led: WallLed;
  /** Working on something right now: checking, printing or busy. */
  pulse: boolean;
  /** "Ready", "Printing", "Ready · ribbon low", "Offline", "Cover open", "Checking…", "Not checked". */
  state: string;
  /** From usage: "11 disciplines", "no template yet", "FloorHub". Empty until usage has loaded. */
  detail: string;
  /** A cable printer nothing can be sent to yet (no template): `detail` says so, drawn as a warning. */
  gap: boolean;
  /** The longer advice or error for a hover, when there is one. */
  title: string;
  target: AdminTarget;
}

export interface WallGroup {
  key: 'cable' | 'qr' | 'other';
  title: string;
  printers: WallPrinter[];
}

/**
 * A printer's state on the wall: the reading the Printers page shows
 * (`printerState`), so a chip and the row it opens cannot disagree, and the
 * hover says why in the admin's words instead of the server's socket error.
 */
function wallState(ping: PingResult | null | undefined): Pick<WallPrinter, 'led' | 'pulse' | 'state' | 'title'> {
  const state = printerState(ping);
  return { led: state.led, pulse: state.pulse, state: state.label, title: state.advice };
}

/** What prints on it, and whether a cable printer is missing the template it needs. */
function wallUsage(usage: PrinterUsage | undefined, qr: boolean): { detail: string; gap: boolean } {
  if (!usage) return { detail: '', gap: false };
  if (qr) {
    const integrations = [...new Set(usage.integrations.map(entry => entry.integration))];
    return { detail: integrations.length ? nameList(integrations) : 'no integration yet', gap: false };
  }
  if (!usage.templates.length) return { detail: 'no template yet', gap: true };
  return { detail: usage.disciplines.length ? plural(usage.disciplines.length, 'discipline') : 'no disciplines yet', gap: false };
}

/**
 * Every printer as a chip for the Overview wall, grouped Cable labels / QR
 * labels, by name. The LED is the printer's state, as on every admin page; a
 * cable printer that has no template says so in its usage line (`gap`),
 * since nothing can be sent to it from Print or Kiosk yet.
 */
export function printerWall(
  printers: readonly Printer[],
  pings: Pings | null | undefined,
  usage: readonly PrinterUsage[] | null | undefined,
): WallGroup[] {
  const usageByPrinter = new Map((usage ?? []).map(entry => [entry.printer_id, entry]));
  return groupPrinters([...printers].sort(byName))
    .filter(group => group.printers.length > 0)
    .map((group): WallGroup => ({
      key: group.key,
      title: group.title,
      printers: group.printers.map((printer): WallPrinter => {
        const state = wallState(pings?.[printer.id]);
        const used = usageByPrinter.get(printer.id);
        const { detail, gap } = wallUsage(used, group.key === 'qr');
        return {
          id: printer.id,
          name: printer.name,
          led: state.led,
          gap,
          pulse: state.pulse,
          state: state.state,
          detail,
          // What the printer reports comes first; a working printer nobody can
          // print to says why, in the words the Printers page uses for it.
          title: state.title || (gap ? usageSummary(used, printer.protocol).warning : ''),
          target: { section: 'printers', id: printer.id },
        };
      }),
    }));
}

// ── latest prints ───────────────────────────────────────────────────────────

/** Matches `StatusChip`: sent, unconfirmed, not sent, or refused before it reached a printer. */
export type PrintTone = ResultTone;

export interface PrintLine {
  /** The label's first line; "QR label" or "Cable label" when no text was recorded. */
  title: string;
  /** Every line of the label, both ends when they differ, for a hover. Empty when there is none. */
  text: string;
  /** "Sent", "Not sent", "Unconfirmed", "Refused" (src/data/adminResults.ts): the buckets Print history counts. */
  status: string;
  tone: PrintTone;
  /** Why it did not go through; empty for a print that was sent. */
  problem: string;
  /** Who asked for it when no station did: "API" for an integration or a legacy key. */
  origin: string;
  /** The operator's name, or the key's name for an API print; empty when not recorded. */
  operator: string;
}

const API_OPERATOR = /^api:/i;
/** A reason code such as `binding_not_found`, as opposed to a sentence. */
const REASON_CODE = /^[a-z0-9]+(?:_[a-z0-9]+)+$/;

/**
 * Why a print did not go through, as every admin page that lists prints says
 * it (Latest prints, Print history, Recent QR labels). A refusal the server
 * logged as a code says what to fix and where; any other code is tidied into
 * words; a failed send (cable or QR) is the server's socket error, worded as
 * Printers words it (`printFailure`). Empty for a print that was sent.
 */
export function printProblem(row: Pick<AdminPrintRow, 'status' | 'error'>): string {
  if (resultOf(row.status)?.tone === 'ok') return '';
  const reason = row.error.trim();
  return refusalReason(reason) ?? capitalise(REASON_CODE.test(reason) ? reason.replace(/_/g, ' ') : printFailure(reason));
}

/** One row of Latest prints: what was printed, by whom, and how it went. */
export function printLine(row: AdminPrintRow): PrintLine {
  const left = row.left_text.trim();
  const right = row.right_text.trim();
  const text = left && right && left !== right ? `${left}\n\n${right}` : left || right;
  const firstLine = text.split('\n').map(line => line.trim()).find(Boolean);

  const known = resultOf(row.status);
  const result = known
    ? { status: known.word, tone: known.tone }
    : { status: capitalise(row.status.trim()) || 'Unknown', tone: 'muted' as const };

  const operator = row.operator.trim();
  return {
    title: firstLine ?? (row.label_kind === 'qr' ? 'QR label' : 'Cable label'),
    text,
    ...result,
    problem: printProblem(row),
    origin: !row.station_name.trim() && API_OPERATOR.test(operator) ? 'API' : '',
    operator: operator.replace(API_OPERATOR, '').trim(),
  };
}

/**
 * Name → id, for linking a name that was stored without its id (a print row
 * keeps the printer's and the template's name as they were). Only a name that
 * exactly one thing carries is kept: a link that might open the wrong printer
 * is worse than no link.
 */
export function idsByName<Id extends number | string>(items: readonly { id: Id; name: string }[]): Map<string, Id> {
  const ids = new Map<string, Id>();
  const shared = new Set<string>();
  for (const { id, name } of items) {
    if (!name || shared.has(name)) continue;
    const known = ids.get(name);
    if (known === undefined) ids.set(name, id);
    else if (known !== id) {
      ids.delete(name);
      shared.add(name);
    }
  }
  return ids;
}

// ── numbers ─────────────────────────────────────────────────────────────────

export interface CompactNumber {
  /** "57,001", "1.94", "—". */
  value: string;
  /** "", "million", "billion": set small after the value. */
  unit: string;
}

const SCALES: [number, string][] = [[1e9, 'billion'], [1e6, 'million']];

/**
 * A count for a headline tile. Under a million it is written out ("57,001");
 * above, three figures and the scale ("1.94 million"), cut rather than
 * rounded so the tile never claims more than there is.
 */
export function compactNumber(n: number | null | undefined): CompactNumber {
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) return { value: '—', unit: '' };
  for (const [size, unit] of SCALES) {
    if (n < size) continue;
    const scaled = n / size;
    const decimals = scaled >= 100 ? 0 : scaled >= 10 ? 1 : 2;
    const cut = Math.floor(scaled * 10 ** decimals + 1e-9) / 10 ** decimals;
    return { value: cut.toLocaleString('en-US', { maximumFractionDigits: decimals }), unit };
  }
  return { value: Math.floor(n).toLocaleString('en-US'), unit: '' };
}
