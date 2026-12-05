/**
 * The batch as the batch pane shows it: one group per printer the server will
 * route to, rows folded by label (copies) and by consecutive cable numbers,
 * labels that may have printed pulled out for an answer, and the counts the
 * Print button and the in-place question need.
 *
 * Routing is the server's rule as the removed StickyCart.vue:34-46 and `stationPrinter`
 * mirrored it (server/app/station_routing.py select_printer): the printers of
 * the template that this station may use; one is the destination; several
 * resolve to the station default; otherwise the operator's choice, which must
 * be one of them; otherwise the template asks for a choice.
 */
import type { CartItem, PingResult } from '@/api/types';
import { eligiblePrinters, type Station } from '@/stores/stationAuth';
import { pillFor, stateWord as wordOf, type PillTone } from './printerPill';
import { cableNo, cableParts } from './cableNo';

export interface PrinterRef { id: number; name: string }

export interface BatchSite {
  project: string;
  /** Hall and discipline pairs that count as this site (the discipline and its
   *  linked trunk discipline). Absent: the whole project. */
  places?: { hall: string; discipline: string }[];
}

export interface BatchViewOptions {
  /** Where "another site" starts; null or absent: nothing is from another site. */
  site?: BatchSite | null;
  /** Without a station the template's own printer prints: template id to printer id. */
  templatePrinter?: Record<number, number>;
}

export interface BatchRow {
  key: string;
  /** Cart item ids of this row, in batch order. */
  ids: number[];
  labelId: number | null;
  /** Cable number, '' when the label has none the page can trust. */
  cable: string;
  /** First line of the left side (else the right side). */
  text: string;
  left: string;
  right: string;
  copies: number;
  status: CartItem['status'];
  error: string;
  discipline: string;
  otherSite: boolean;
}

export interface BatchFold { first: string; last: string; count: number; from: number; to: number }

export interface ChoiceNeeded { templateId: number; templateName: string; printers: PrinterRef[] }

export type GroupProblem = 'noTemplate' | 'notAllowed' | 'unrouted';
export type GroupFault = 'cover' | 'media' | 'error' | 'offline';

export interface GroupState {
  tone: PillTone;
  stateWord: string;
  ready: boolean;
  fault: GroupFault | null;
  /** A fault the Print button soft-holds for ("Send anyway" goes past it). */
  held: boolean;
  faultTitle: string;
  remedy: string;
}

export interface BatchGroup extends GroupState {
  key: string;
  printer: PrinterRef | null;
  needsChoice: ChoiceNeeded | null;
  problem: GroupProblem | null;
  rows: BatchRow[];
  folded: BatchFold[];
  /** Queued labels in this group. */
  count: number;
}

export interface UncertainRow {
  id: number; labelId: number | null; cable: string; text: string; left: string; right: string;
  error: string; addedAt: string; discipline: string;
}

export interface LabelCount {
  queued: number; printing: number; uncertain: number;
  /** Oldest first: the newest queued copy is the last id. */
  queuedIds: number[];
  uncertainIds: number[];
}

export interface Destination { printer: PrinterRef; count: number; held: boolean; stateWord: string; ready: boolean }

export interface BatchView {
  groups: BatchGroup[];
  uncertain: UncertainRow[];
  total: number;
  queued: number;
  printing: number;
  /** Queued labels that a press of Print sends (choices still to make included). */
  sendable: number;
  /** Queued labels waiting for a faulted printer. */
  held: number;
  /** Queued labels with no template or no printer for this station. */
  blocked: number;
  /** Something would go to a printer, and every such printer is faulted. */
  everyHeld: boolean;
  destinations: Destination[];
  choicesNeeded: ChoiceNeeded[];
  countByLabel: Record<number, LabelCount>;
  otherSite: { count: number; names: string[] };
}

const FAULTS: Record<string, { fault: GroupFault; title: (p: string) => string; remedy: string }> = {
  'cover open': { fault: 'cover', title: p => `${p}: cover open`, remedy: 'Close the printhead, then check again.' },
  'no labels': { fault: 'media', title: p => `${p} has no labels loaded`, remedy: 'Load labels, then check again.' },
  'printer error': { fault: 'error', title: p => `${p} reports a fault`, remedy: 'Check ribbon, jam or service, then check again.' },
  offline: { fault: 'offline', title: p => `${p} is not answering`, remedy: 'Check its power and network, then check again.' },
};

/** State, word and remedy of one destination from its latest ping. */
export function groupState(printer: PrinterRef, ping: PingResult | null | undefined): GroupState {
  const pill = pillFor(ping);
  const stateWord = wordOf(pill);
  const fault = FAULTS[pill.label];
  return {
    tone: pill.tone,
    stateWord,
    ready: pill.tone === 'ok' || stateWord.startsWith('Ready'),
    fault: fault?.fault ?? null,
    held: !!fault,
    faultTitle: fault ? fault.title(printer.name) : '',
    remedy: fault?.remedy ?? '',
  };
}

const NO_STATE: GroupState = { tone: 'muted', stateWord: '', ready: false, fault: null, held: false, faultTitle: '', remedy: '' };

const firstLine = (text: string | null | undefined) => (text ?? '').split('\n').find(line => line.trim()) ?? '';

type Route =
  | { kind: 'printer'; printer: PrinterRef }
  | { kind: 'choose'; choice: ChoiceNeeded }
  | { kind: 'problem'; problem: GroupProblem };

function nameOf(id: number, station: Station | null, printers: PrinterRef[]): PrinterRef {
  const known = station?.allowed_printers.find(p => p.id === id) ?? printers.find(p => p.id === id);
  return { id, name: known?.name ?? `Printer ${id}` };
}

function route(item: CartItem, station: Station | null, printers: PrinterRef[], choices: Record<number, number>,
  options: BatchViewOptions): Route {
  const templateId = item.template_id;
  if (!templateId) return { kind: 'problem', problem: 'noTemplate' };
  const candidates = item.printer_ids ?? [];
  if (!station) {
    const main = options.templatePrinter?.[templateId] ?? (candidates.length === 1 ? candidates[0] : undefined);
    return main ? { kind: 'printer', printer: nameOf(main, null, printers) } : { kind: 'problem', problem: 'unrouted' };
  }
  const eligible = eligiblePrinters(station, candidates);
  if (!eligible.length) return { kind: 'problem', problem: 'notAllowed' };
  if (eligible.length === 1) return { kind: 'printer', printer: { ...eligible[0]! } };
  const preset = eligible.find(p => p.id === station.default_printer_id);
  if (preset) return { kind: 'printer', printer: { ...preset } };
  const chosen = eligible.find(p => p.id === choices[templateId]);
  if (chosen) return { kind: 'printer', printer: { ...chosen } };
  return {
    kind: 'choose',
    choice: { templateId, templateName: item.template_name ?? 'Template', printers: eligible.map(p => ({ ...p })) },
  };
}

function isOtherSite(item: CartItem, site: BatchSite | null | undefined): boolean {
  if (!site) return false;
  if (item.project_name !== site.project) return true;
  return !!site.places && !site.places.some(p => p.hall === item.data_hall_name && p.discipline === item.discipline_name);
}

function siteName(item: CartItem, site: BatchSite): string {
  return item.project_name === site.project ? item.discipline_name : `${item.project_name} · ${item.discipline_name}`;
}

/** Consecutive cables: 7.4 after 7.3, or trunk 8 after trunk 7. */
function follows(previous: string, next: string): boolean {
  const a = cableParts(previous);
  const b = cableParts(next);
  if (!a || !b) return false;
  if (a[1] === null && b[1] === null) return b[0] === a[0] + 1;
  return a[1] !== null && b[1] !== null && a[0] === b[0] && b[1] === a[1] + 1;
}

/** Runs of more than six consecutive queued cables fold into "7.1 to 7.36 · 36 labels". */
const FOLD_OVER = 6;
function folds(rows: BatchRow[]): BatchFold[] {
  const out: BatchFold[] = [];
  let start = 0;
  const close = (end: number) => {
    if (end - start + 1 > FOLD_OVER) {
      const run = rows.slice(start, end + 1);
      out.push({ first: run[0]!.cable, last: run[run.length - 1]!.cable, count: run.reduce((n, r) => n + r.copies, 0), from: start, to: end });
    }
  };
  for (let i = 1; i <= rows.length; i++) {
    const prev = rows[i - 1]!;
    const row = rows[i];
    const continues = row && row.status === 'queued' && prev.status === 'queued' && follows(prev.cable, row.cable);
    if (!continues) {
      if (prev.status === 'queued' && prev.cable) close(i - 1);
      start = i;
    }
  }
  return out;
}

export function batchView(
  items: CartItem[],
  station: Station | null,
  printers: PrinterRef[],
  pings: Record<number, PingResult | null | undefined>,
  choices: Record<number, number>,
  options: BatchViewOptions = {},
): BatchView {
  const groups = new Map<string, BatchGroup>();
  const rowIndex = new Map<string, BatchRow>();
  const uncertain: UncertainRow[] = [];
  const countByLabel: Record<number, LabelCount> = {};
  const otherNames = new Set<string>();
  let otherCount = 0;
  let queued = 0;
  let printing = 0;

  for (const item of items) {
    const cable = cableNo(item).text;
    const text = firstLine(item.left_text) || firstLine(item.right_text);
    if (item.label_id != null) {
      const count = countByLabel[item.label_id] ??= { queued: 0, printing: 0, uncertain: 0, queuedIds: [], uncertainIds: [] };
      if (item.status === 'queued') { count.queued++; count.queuedIds.push(item.id); }
      if (item.status === 'printing') count.printing++;
      if (item.status === 'uncertain') { count.uncertain++; count.uncertainIds.push(item.id); }
    }
    if (item.status === 'uncertain') {
      uncertain.push({
        id: item.id, labelId: item.label_id, cable, text, left: item.left_text, right: item.right_text,
        error: item.error, addedAt: item.added_at, discipline: item.discipline_name,
      });
      continue;
    }
    if (item.status === 'queued') queued++;
    if (item.status === 'printing') printing++;

    const target = route(item, station, printers, choices, options);
    const key = target.kind === 'printer' ? `p:${target.printer.id}`
      : target.kind === 'choose' ? `choose:${target.choice.templateId}` : `none:${target.problem}`;
    let group = groups.get(key);
    if (!group) {
      const printer = target.kind === 'printer' ? target.printer : null;
      group = {
        key, printer, rows: [], folded: [], count: 0,
        ...(printer ? groupState(printer, pings[printer.id]) : NO_STATE),
        needsChoice: target.kind === 'choose' ? target.choice : null,
        problem: target.kind === 'problem' ? target.problem : null,
      };
      groups.set(key, group);
    }
    if (item.status === 'queued') group.count++;

    const other = isOtherSite(item, options.site);
    if (other && options.site) { otherCount++; otherNames.add(siteName(item, options.site)); }
    const rowKey = `${key}|${item.label_id ?? `item-${item.id}`}|${item.status}`;
    const existing = rowIndex.get(rowKey);
    if (existing) {
      existing.ids.push(item.id);
      existing.copies++;
      if (item.error) existing.error = item.error;
      continue;
    }
    const row: BatchRow = {
      key: rowKey, ids: [item.id], labelId: item.label_id, cable, text, left: item.left_text, right: item.right_text,
      copies: 1, status: item.status, error: item.error, discipline: item.discipline_name, otherSite: other,
    };
    rowIndex.set(rowKey, row);
    group.rows.push(row);
  }

  for (const count of Object.values(countByLabel)) {
    count.queuedIds.sort((a, b) => a - b);
    count.uncertainIds.sort((a, b) => a - b);
  }
  const list = [...groups.values()];
  for (const group of list) group.folded = folds(group.rows);

  const destinations = list.filter(g => g.printer && g.count > 0)
    .map(g => ({ printer: g.printer!, count: g.count, held: g.held, stateWord: g.stateWord, ready: g.ready }));
  const held = list.filter(g => g.printer && g.held).reduce((n, g) => n + g.count, 0);
  const blocked = list.filter(g => g.problem).reduce((n, g) => n + g.count, 0);
  const sendable = list.filter(g => (g.printer && !g.held) || g.needsChoice).reduce((n, g) => n + g.count, 0);

  return {
    groups: list,
    uncertain,
    total: items.length,
    queued,
    printing,
    sendable,
    held,
    blocked,
    everyHeld: held > 0 && sendable === 0,
    destinations,
    choicesNeeded: list.flatMap(g => (g.needsChoice && g.count > 0 ? [g.needsChoice] : [])),
    countByLabel,
    otherSite: { count: otherCount, names: [...otherNames] },
  };
}
