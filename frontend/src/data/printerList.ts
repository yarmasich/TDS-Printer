/**
 * The Printers list as data: one row per printer with everything the page
 * draws for it, the filter chips and the search. Pure, so the page, its
 * detail block and the tests agree on what "needs attention" means and on
 * what a row says.
 *
 * The state comes from `printerState` (printerStatus.ts); what prints on a
 * printer and who may send to it come from `GET /api/printers/usage`.
 */
import type { PingResult, Printer, PrinterProtocol, PrinterUsage } from '@/api/types';
import type { NoMatchesInput } from './adminNoMatches';
import { groupPrinters } from './printerGroups';
import { brandForModel } from './printerModels';
import { warningSuffix } from './printerPill';
import { printerMediaMismatch } from './printerSettings';
import { printerState, type PrinterStateView, type StateLed } from './printerStatus';

export type PrinterGroupKey = 'cable' | 'qr' | 'other';

type UsageTemplate = PrinterUsage['templates'][number];
type UsageStation = PrinterUsage['stations'][number];

/** The Prints column. */
export type PrintsCell =
  /** Usage has not loaded (or does not list this printer yet). */
  | { kind: 'unknown' }
  | { kind: 'qr'; title: string; detail: string }
  /** A cable printer no template reaches. */
  | { kind: 'none'; title: string; detail: string }
  /** `named`: few enough to list by name; otherwise the cell counts them. */
  | { kind: 'templates'; named: boolean; templates: UsageTemplate[]; detail: string };

/** The Used by column. */
export interface UsedByCell {
  /** False until the usage has loaded. */
  known: boolean;
  /** Few enough stations to list by name. */
  named: boolean;
  stations: UsageStation[];
  /** Integration names, each once. */
  integrations: string[];
}

export interface AttentionReason {
  key: 'offline' | 'fault' | 'supplies' | 'no_template' | 'no_station' | 'media_mismatch';
  /** `danger` stops printing now; `warn` limits it or will. */
  tone: 'danger' | 'warn';
  text: string;
}

export interface PrinterRow {
  printer: Printer;
  group: PrinterGroupKey;
  /** "Panduit DP4600H · 600 dpi": the model, never the raw protocol code. */
  modelLine: string;
  state: PrinterStateView;
  /** The row's LED: the state's, raised to amber when a working printer has something missing. */
  led: StateLed;
  usage: PrinterUsage | undefined;
  prints: PrintsCell;
  usedBy: UsedByCell;
  attention: AttentionReason[];
}

export interface PrinterListOptions {
  /** Once any station exists, a cable printer on none of them cannot be chosen in Print or Kiosk. */
  stationsExist: boolean;
}

type Pings = Readonly<Record<number, PingResult | null | undefined>>;
type UsageByPrinter = Readonly<Record<number, PrinterUsage | undefined>>;

/** How many names a cell spells out before it counts instead (the rule `usageSummary` uses). */
const NAMED_LIMIT = 2;

const plural = (n: number, word: string) => `${n.toLocaleString('en-US')} ${word}${n === 1 ? '' : 's'}`;
const capitalise = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const byName = (a: { name: string }, b: { name: string }) =>
  a.name.localeCompare(b.name, 'en', { numeric: true, sensitivity: 'base' });

const PROTOCOL_LABELS: Record<PrinterProtocol, string> = {
  epl2: 'Legacy EZPL',
  ezpl: 'EZPL',
  jscript: 'JScript',
  brother_ql: 'Brother QL',
};
const protocolLabel = (protocol: string) =>
  Object.prototype.hasOwnProperty.call(PROTOCOL_LABELS, protocol) ? PROTOCOL_LABELS[protocol as PrinterProtocol] : protocol;

/** Width of the continuous roll each DK media id is. */
const QR_ROLL_WIDTH_MM: Record<string, number> = { 'DK-2205': 62, 'DK-2246': 103 };

/** The line under a printer's name: brand and model, then resolution (or the loaded roll for a QR printer). */
export function printerModelLine(printer: Pick<Printer, 'model' | 'protocol' | 'dpi' | 'qr_media_id'>): string {
  const model = printer.model ?? 'custom';
  const dpi = `${printer.dpi ?? 300} dpi`;
  const brand = brandForModel(model);
  if (brand === 'brother') return `Brother ${model} · ${printer.qr_media_id ?? 'DK-2246'}`;
  if (brand === 'panduit') return `Panduit ${model} · ${dpi}`;
  // Manual configuration, or a model a newer server knows and this build does not.
  const parts = [model === 'custom' ? 'Manual configuration' : model, protocolLabel(printer.protocol)];
  if (printer.protocol !== 'epl2') parts.push(dpi); // legacy EZPL framing has no resolution setting
  return parts.join(' · ');
}

/** The address in two parts, so the port can be set quieter than the IP. */
export function printerAddress(printer: Pick<Printer, 'ip' | 'port'>): { ip: string; port: string } {
  return { ip: printer.ip, port: `:${printer.port}` };
}

function printsCell(printer: Printer, group: PrinterGroupKey, usage: PrinterUsage | undefined): PrintsCell {
  if (group === 'qr') {
    const width = QR_ROLL_WIDTH_MM[printer.qr_media_id ?? 'DK-2246'] ?? 103;
    return { kind: 'qr', title: 'QR labels', detail: `${width} mm × ${printer.qr_label_length_mm ?? 60} mm` };
  }
  if (!usage) return { kind: 'unknown' };
  if (!usage.templates.length) return { kind: 'none', title: 'No template yet', detail: 'Print and Kiosk can’t use it' };
  const projects = [...new Set(usage.disciplines.map(discipline => discipline.project))];
  const where = projects.length <= NAMED_LIMIT ? projects.join(', ') : plural(projects.length, 'project');
  return {
    kind: 'templates',
    named: usage.templates.length <= NAMED_LIMIT,
    templates: usage.templates,
    detail: usage.disciplines.length ? `${plural(usage.disciplines.length, 'discipline')} · ${where}` : 'No disciplines yet',
  };
}

function usedByCell(usage: PrinterUsage | undefined): UsedByCell {
  if (!usage) return { known: false, named: true, stations: [], integrations: [] };
  return {
    known: true,
    named: usage.stations.length <= NAMED_LIMIT,
    stations: usage.stations,
    integrations: [...new Set(usage.integrations.map(entry => entry.integration))],
  };
}

function attentionFor(
  printer: Printer, group: PrinterGroupKey, state: PrinterStateView, ping: PingResult | null | undefined,
  usage: PrinterUsage | undefined, options: PrinterListOptions,
): AttentionReason[] {
  const reasons: AttentionReason[] = [];
  if (state.kind === 'offline') reasons.push({ key: 'offline', tone: 'danger', text: 'Offline' });
  if (state.kind === 'fault') reasons.push({ key: 'fault', tone: 'danger', text: state.label });
  if (state.kind === 'warning') {
    const low = warningSuffix(ping?.device_status?.warnings).replace(/^ · /, '');
    reasons.push({ key: 'supplies', tone: 'warn', text: capitalise(low) });
  }
  if (group === 'qr') {
    const device = ping?.device_status;
    if (ping?.ok && printerMediaMismatch(printer.qr_media_id, device?.media_width_mm, device?.media_type)) {
      reasons.push({ key: 'media_mismatch', tone: 'warn', text: 'Loaded roll differs from the default' });
    }
    return reasons;
  }
  if (!usage) return reasons;
  if (!usage.templates.length) reasons.push({ key: 'no_template', tone: 'warn', text: 'No template' });
  if (options.stationsExist && !usage.stations.length) reasons.push({ key: 'no_station', tone: 'warn', text: 'Not on any station' });
  return reasons;
}

/**
 * Every printer as a row, grouped cable, QR, other and by name inside a
 * group. `usage` is `null` until `GET /api/printers/usage` has answered.
 */
export function printerRows(
  printers: readonly Printer[], pings: Pings, usage: UsageByPrinter | null, options: PrinterListOptions,
): PrinterRow[] {
  return groupPrinters([...printers].sort(byName)).flatMap(group =>
    group.printers.map((printer): PrinterRow => {
      const ping = pings[printer.id];
      const state = printerState(ping);
      const used = usage?.[printer.id];
      const attention = attentionFor(printer, group.key, state, ping, used, options);
      return {
        printer,
        group: group.key,
        modelLine: printerModelLine(printer),
        state,
        // The printer's state only, as on every admin page; a setup gap is in `attention` and the Prints cell.
        led: state.led,
        usage: used,
        prints: printsCell(printer, group.key, used),
        usedBy: usedByCell(used),
        attention,
      };
    }),
  );
}

// ── filter chips and search ─────────────────────────────────────────────────

export type PrinterFilter = 'all' | PrinterGroupKey | 'attention';

const FILTERS: readonly PrinterFilter[] = ['all', 'cable', 'qr', 'other', 'attention'];

/** The chip a link asks for (`#printers?filter=attention`); `null` for anything that is not a chip. */
export function filterFromParam(value: unknown): PrinterFilter | null {
  return typeof value === 'string' && (FILTERS as readonly string[]).includes(value) ? (value as PrinterFilter) : null;
}

const matchesFilter = (row: PrinterRow, filter: PrinterFilter) =>
  filter === 'all' || (filter === 'attention' ? row.attention.length > 0 : row.group === filter);

/** The chips above the list, each with the number of printers it would show. */
const FILTER_LABELS: Record<PrinterFilter, string> = {
  all: 'All', cable: 'Cable', qr: 'QR', other: 'Other', attention: 'Needs attention',
};

export function filterOptions(rows: readonly PrinterRow[]): { value: PrinterFilter; label: string; count: number }[] {
  const count = (filter: PrinterFilter) => rows.filter(row => matchesFilter(row, filter)).length;
  const options: { value: PrinterFilter; label: string; count: number }[] = [
    { value: 'all', label: FILTER_LABELS.all, count: rows.length },
    { value: 'cable', label: FILTER_LABELS.cable, count: count('cable') },
    { value: 'qr', label: FILTER_LABELS.qr, count: count('qr') },
  ];
  const other = count('other');
  if (other) options.push({ value: 'other', label: FILTER_LABELS.other, count: other });
  options.push({ value: 'attention', label: FILTER_LABELS.attention, count: count('attention') });
  return options;
}

function haystack(row: PrinterRow): string {
  const { printer, usage } = row;
  return [
    printer.name, printer.notes, printer.ip, `${printer.ip}:${printer.port}`, row.modelLine,
    ...(usage?.templates.map(template => template.name) ?? []),
    ...(usage?.stations.map(station => station.name) ?? []),
    ...row.usedBy.integrations,
  ].join('\n').toLowerCase();
}

/** The rows a chip and a search leave. Every word of the query must appear somewhere in the row. */
export function filterRows(rows: readonly PrinterRow[], filter: PrinterFilter, query: string): PrinterRow[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter(row => {
    if (!matchesFilter(row, filter)) return false;
    if (!words.length) return true;
    const text = haystack(row);
    return words.every(word => text.includes(word));
  });
}

/**
 * What the list says when the search or the chip leaves no printer: the
 * admin's one "nothing matches" state (adminNoMatches.ts, NoMatches.vue).
 * An empty "Needs attention" chip is good news and says so.
 */
export function printerNoMatches(filter: PrinterFilter, query: string): NoMatchesInput {
  return {
    things: { one: 'printer', many: 'printers' },
    query,
    filter: filter === 'all' ? '' : FILTER_LABELS[filter],
    filterOnly: filter === 'attention' ? { title: 'Nothing needs attention', text: 'Every printer answers and is set up.' } : undefined,
  };
}

/** One sentence for a live region when a check of every printer has finished. */
export function checkSummary(rows: readonly PrinterRow[]): string {
  if (!rows.length) return 'No printers to check.';
  const count = (...kinds: PrinterStateView['kind'][]) => rows.filter(row => kinds.includes(row.state.kind)).length;
  const parts = [`${count('ready', 'online', 'busy', 'warning')} online`, `${count('offline')} offline`];
  const faults = count('fault');
  if (faults) parts.push(`${faults} with a fault`);
  const silent = count('unknown', 'checking');
  if (silent) parts.push(`${silent} not answered`);
  return `${plural(rows.length, 'printer')} checked: ${parts.join(', ')}.`;
}

// ── a printer's details ─────────────────────────────────────────────────────

/** Models whose state the server reads over SNMP (server/app/printer_device_status.py). */
const SNMP_MODELS: ReadonlySet<string> = new Set(['DP4300M', 'DP4300H', 'DP4600H', 'QL-1110NWBc']);

/** How the device state is read for this printer, or why it is not. */
export function snmpLine(
  printer: Pick<Printer, 'model' | 'snmp_enabled' | 'snmp_port' | 'snmp_version' | 'snmp_source'>,
): string {
  if (!SNMP_MODELS.has(printer.model)) return 'This model reports no device state; only the connection is checked.';
  if (printer.snmp_enabled === false) return 'SNMP status is switched off, so only the connection is checked.';
  const community = printer.snmp_source === 'custom' ? 'this printer’s own community' : 'the server default community';
  return `Device state is read over SNMP v${printer.snmp_version ?? '1'} on port ${printer.snmp_port ?? 161} with ${community}.`;
}

const signed = (mm: number) => (mm > 0 ? `+${mm}` : mm < 0 ? `−${Math.abs(mm)}` : '0');

/** The saved print calibrations, one per material: "X +0.5 mm, Y −0.3 mm". */
export function calibrationLines(printer: Pick<Printer, 'material_calibrations'>): { sku: string; text: string }[] {
  return Object.entries(printer.material_calibrations ?? {})
    .sort(([a], [b]) => a.localeCompare(b, 'en', { numeric: true }))
    .map(([sku, value]) => ({ sku, text: `X ${signed(value.x_mm)} mm, Y ${signed(value.y_mm)} mm` }));
}
