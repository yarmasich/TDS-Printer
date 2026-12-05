/**
 * The Find pane's decisions, kept out of the .vue files so node can test them:
 * what a result row leads with and shows, the one action it offers, what the
 * results header says, what the keys do, the right half of the read-back line,
 * the last-batch strip and the start panel, and where the site prints.
 *
 * The print rules themselves are not here: what Enter does is
 * data/printPlan.ts, the batch is data/batchView.ts, and everything that sends
 * goes through the print session (composables/usePrintSession.ts).
 */
import type { Discipline, PingResult, SearchHit, SearchResponse } from '@/api/types';
import { eligiblePrinters, needsPrinterChoice, type Station } from '@/stores/stationAuth';
import type { ChoiceNeeded, LabelCount } from './batchView';
import { cableNo, markCable, type MarkedPart } from './cableNo';
import { destinationFor, type BarDestination, type PrinterChoiceOption } from './operatorShell';
import { clockTime, rangeText } from './printOutcome';
import { foundSentence, readQuery } from './queryReadback';
import { printAgainIds, type RecentBatch } from './recentBatches';
import { trunkCaption } from './trunks';

/** Result rows are drawn this many at a time ("Show 50 more"). */
export const ROWS_STEP = 50;

const formatCount = (n: number) => n.toLocaleString('en-US');

// ── a row's label text ──────────────────────────────────────────────────

type Lines = Pick<SearchHit, 'left_text' | 'right_text'>;

/** The printed lines of one end: blank lines dropped, nothing cut. */
function linesOf(text: string | null | undefined): string[] {
  return (text ?? '').split('\n').map((line) => line.replace(/\s+$/, '')).filter((line) => line.trim());
}

/** Both ends print the same lines, perhaps in another order. */
export function sameLines(hit: Lines): boolean {
  const a = linesOf(hit.left_text).map((l) => l.trim()).sort();
  const b = linesOf(hit.right_text).map((l) => l.trim()).sort();
  return a.length === b.length && a.every((line, i) => line === b[i]);
}

export interface LabelSide {
  /** '' when one side stands for the label; otherwise which end it is. */
  caption: '' | 'Left end' | 'Right end';
  matched: boolean;
  /** Every line, split so the cable number can be tinted. */
  lines: MarkedPart[][];
}

/**
 * What a row shows of the label: every line of the matched end. When the
 * other end has the same lines in another order, nothing more (the header's
 * "Same lines on both ends" covers it); when it differs, both ends, captioned.
 * `both`: always both ends, captioned (the one-hit hero and the sticker sheet,
 * where each end stands beside its own sticker).
 */
export function labelSides(hit: SearchHit, options: { both?: boolean } = {}): { same: boolean; sides: LabelSide[] } {
  const cable = cableNo(hit).text;
  const mark = (lines: string[]) => lines.map((line) => markCable(line, cable));
  const left = linesOf(hit.left_text);
  const right = linesOf(hit.right_text);
  if (options.both) {
    return {
      same: sameLines(hit),
      sides: [
        { caption: 'Left end', matched: hit.matched_left, lines: mark(left) },
        { caption: 'Right end', matched: hit.matched_right, lines: mark(right) },
      ],
    };
  }
  if (!left.length && !right.length) return { same: true, sides: [] };
  if (!left.length || !right.length) {
    const useLeft = left.length > 0;
    return { same: false, sides: [{ caption: '', matched: useLeft ? hit.matched_left : hit.matched_right, lines: mark(useLeft ? left : right) }] };
  }
  if (sameLines(hit)) {
    const useRight = hit.matched_right && !hit.matched_left;
    return { same: true, sides: [{ caption: '', matched: useRight ? hit.matched_right : hit.matched_left, lines: mark(useRight ? right : left) }] };
  }
  return {
    same: false,
    sides: [
      { caption: 'Left end', matched: hit.matched_left, lines: mark(left) },
      { caption: 'Right end', matched: hit.matched_right, lines: mark(right) },
    ],
  };
}

/** What a row leads with: the cable number and "Trunk 7 · Leg 12", or its first line when no number can be trusted. */
export function rowLead(hit: SearchHit): { cable: string; caption: string; title: string } {
  const no = cableNo(hit);
  const caption = trunkCaption(hit);
  if (no.source !== 'none' && no.text) return { cable: no.text, caption, title: no.text };
  const first = (hit.matched_right && !hit.matched_left ? linesOf(hit.right_text)[0] : linesOf(hit.left_text)[0]) ?? linesOf(hit.right_text)[0] ?? '';
  return { cable: '', caption, title: first.trim() };
}

// ── printing a discipline on this station ───────────────────────────────

export interface Printable { ok: boolean; kind: 'ok' | 'noTemplate' | 'noPrinter'; reason: string }

/** Whether this station can print a discipline's labels, and why not. Unknown disciplines are left to the batch. */
export function disciplinePrints(station: Station | null, discipline: Discipline | null | undefined): Printable {
  if (!discipline) return { ok: true, kind: 'ok', reason: '' };
  if (discipline.template_id == null) {
    return { ok: false, kind: 'noTemplate', reason: 'No label template for this discipline. Ask an administrator.' };
  }
  if (!station) return { ok: true, kind: 'ok', reason: '' };
  const target = destinationFor(station, discipline, {});
  if (target?.kind === 'printer' || target?.kind === 'choose') return { ok: true, kind: 'ok', reason: '' };
  return {
    ok: false, kind: 'noPrinter',
    reason: `None of the printers for ${discipline.template_name || 'this template'} is allowed on ${station.display_name || 'this station'}. Ask an administrator.`,
  };
}

/** The panel the Find pane shows for a site whose labels cannot print here. */
export function sitePanel(station: Station | null, discipline: Discipline | null | undefined): { kind: 'noTemplate' | 'noPrinter'; title: string; text: string } | null {
  const printable = disciplinePrints(station, discipline);
  if (printable.ok || !discipline) return null;
  if (printable.kind === 'noTemplate') {
    return { kind: 'noTemplate', title: 'Labels for this discipline cannot print yet', text: `${discipline.name} has no label template. Ask an administrator.` };
  }
  return { kind: 'noPrinter', title: 'No printer for this station', text: printable.reason };
}

// ── the one action of a row ─────────────────────────────────────────────

export type RowActionKind = 'add' | 'adding' | 'stepper' | 'addAgain' | 'resolve' | 'cantPrint';

export interface RowActionInput {
  /** `session.view.countByLabel[labelId]`. */
  count?: LabelCount | null;
  /** `session.add.adding(labelId)`: a request for this label is running. */
  adding: boolean;
  printable: Printable;
  /** Printing or scanning: the batch takes no changes. */
  locked: boolean;
  /** Sent from this station before (Recent). */
  sentBefore?: boolean;
  /** The hit can bring its trunk ("Add with its trunk", "Trunk only"). */
  trunk?: boolean;
}

export interface RowAction {
  kind: RowActionKind;
  label: string;
  /** Copies in the batch (queued and being sent). */
  copies: number;
  canStepDown: boolean;
  canStepUp: boolean;
  /** A request for this label is running: the stepper takes no taps. */
  busy: boolean;
  /** Offer the trunk caret. */
  trunk: boolean;
  /** Why it cannot print (Can't print). */
  reason: string;
}

/** One state at a time: Resolve, then the stepper, Adding…, Can't print, Add again, Add. */
export function rowAction(input: RowActionInput): RowAction {
  const count = input.count ?? null;
  const base: RowAction = { kind: 'add', label: 'Add', copies: 0, canStepDown: false, canStepUp: false, busy: false, trunk: !!input.trunk, reason: '' };
  if (count && count.uncertain > 0) return { ...base, kind: 'resolve', label: 'Resolve', trunk: false };
  const copies = count ? count.queued + count.printing : 0;
  if (copies > 0) {
    const free = !input.locked && !input.adding;
    return { ...base, kind: 'stepper', label: 'in batch', copies, busy: input.adding, canStepDown: free && count!.queued > 0, canStepUp: free, trunk: false };
  }
  if (input.adding) return { ...base, kind: 'adding', label: 'Adding…', trunk: false };
  if (!input.printable.ok) return { ...base, kind: 'cantPrint', label: "Can't print", trunk: false, reason: input.printable.reason };
  if (input.sentBefore) return { ...base, kind: 'addAgain', label: 'Add again' };
  return base;
}

// ── the results header ──────────────────────────────────────────────────

export interface HeaderInput {
  response: SearchResponse;
  /** `session.pendingIds('none').length`: shown hits not in the batch. */
  pending: number;
  /** `session.pendingIds('with').length`. */
  pendingTrunks: number;
  /** Shown hits in the batch, waiting for an answer, sent today. */
  inBatch: number;
  toCheck: number;
  sentToday: number;
}

export interface PageView { text: string; next: string; nextOffset: number | null; first?: string }

/** Which part of a long answer is shown, and the next part; null when it is all there. */
export function pageOf(response: SearchResponse): PageView | null {
  const shown = response.hits.length;
  const offset = response.offset || 0;
  if (!response.truncated && offset === 0) return null;
  const text = offset === 0
    ? `Showing ${formatCount(shown)} of ${formatCount(response.total)}`
    : `Showing ${formatCount(offset + 1)} to ${formatCount(offset + shown)} of ${formatCount(response.total)}`;
  const left = response.total - (offset + shown);
  const page: PageView = left > 0 && shown > 0
    ? { text, next: `Show next ${formatCount(Math.min(shown, left))}`, nextOffset: offset + shown }
    : { text, next: '', nextOffset: null };
  if (offset > 0) page.first = `Show the first ${formatCount(Math.max(shown, Math.min(offset, 500)))}`;
  return page;
}

export interface ResultsHeader {
  found: string;
  chips: { tone: 'accent' | 'warn' | 'ok'; text: string }[];
  /** "Same lines on both ends", true for every hit shown. */
  same: boolean;
  /** The bulk Add; none for a single hit. */
  bulk: { label: string; disabled: boolean; count: number } | null;
  trunks: { label: string; count: number } | null;
  page: PageView | null;
}

export function resultsHeader(input: HeaderInput): ResultsHeader {
  const { response } = input;
  const hits = response.hits;
  const chips: ResultsHeader['chips'] = [];
  if (input.inBatch) chips.push({ tone: 'accent', text: `${formatCount(input.inBatch)} in batch` });
  if (input.toCheck) chips.push({ tone: 'warn', text: `${formatCount(input.toCheck)} to check` });
  if (input.sentToday) chips.push({ tone: 'ok', text: `${formatCount(input.sentToday)} sent today` });
  const page = pageOf(response);
  let bulk: ResultsHeader['bulk'] = null;
  if (hits.length > 1) {
    const n = input.pending;
    if (!n) bulk = { label: 'All in batch', disabled: true, count: 0 };
    else if (n === hits.length) bulk = { label: page ? `Add all ${formatCount(n)} shown` : `Add all ${formatCount(n)}`, disabled: false, count: n };
    else bulk = { label: `Add the ${formatCount(n)} left`, disabled: false, count: n };
  }
  return {
    found: `${formatCount(response.total)} found`,
    chips,
    same: hits.length > 0 && hits.every(sameLines),
    bulk,
    trunks: hits.length > 1 && input.pendingTrunks > 0 ? { label: 'Add with trunks', count: input.pendingTrunks } : null,
    page,
  };
}

/** One exact hit is read large, with its sticker (ResultHero). */
export function showsHero(response: SearchResponse | null | undefined): boolean {
  return !!response && response.hits.length === 1 && !response.offset && !response.truncated;
}

// ── wider searches ──────────────────────────────────────────────────────

export interface HitGroup { key: string; title: string; discipline: string; hits: SearchHit[] }

/** A search wider than one discipline, grouped by where each hit lives, in the order they arrive. */
export function groupByDiscipline(hits: SearchHit[]): HitGroup[] {
  const groups = new Map<number, HitGroup>();
  for (const hit of hits) {
    let group = groups.get(hit.discipline_id);
    if (!group) {
      group = {
        key: `d${hit.discipline_id}`,
        title: [hit.project_name, hit.data_hall_name, hit.discipline_name].filter(Boolean).join(' / '),
        discipline: hit.discipline_name,
        hits: [],
      };
      groups.set(hit.discipline_id, group);
    }
    group.hits.push(hit);
  }
  return [...groups.values()];
}

// ── the read-back line ──────────────────────────────────────────────────

/** The left half before anything is typed: where a search will look. */
export function scopeSentence(site: { scope: 'discipline' | 'project' | 'all'; name: string } | null): string {
  if (!site) return 'Choose a site to search';
  if (site.scope === 'discipline') return `Searching ${site.name}`;
  if (site.scope === 'project') return `Searching all of ${site.name}`;
  return 'Searching everything this station can see';
}

export type HintPart = { kbd: string } | { text: string };

/** "Enter adds the 9 left · Ctrl+Enter prints the batch" with the key names as key caps. */
export function hintParts(sentence: string, mac: boolean): HintPart[][] {
  if (!sentence) return [];
  return sentence.split(' · ').map((segment) => {
    const match = /^(Ctrl\+Enter|Enter)\s+(.*)$/.exec(segment);
    if (!match) return [{ text: segment }];
    const kbd = match[1] === 'Ctrl+Enter' ? (mac ? '⌘ Enter' : 'Ctrl+Enter') : 'Enter';
    return [{ kbd }, { text: match[2]! }];
  });
}

/** The hints that say why Enter will not add (data/printPlan.ts marks them `warn`): shown on a warning chip. */
export function hintWarn(sentence: string): boolean {
  return /^(Answer for .* first|Wait: the batch is being sent|These labels cannot print here)/.test(sentence);
}

// ── failed and empty searches ───────────────────────────────────────────

/** A refusal to narrow ("too broad", "too many") is not something to retry. */
export function searchFailure(message: string): { tone: 'warn' | 'danger'; text: string; retry: boolean } {
  if (/too broad|too many|too long|the limit is/i.test(message)) return { tone: 'warn', text: message, retry: false };
  return { tone: 'danger', text: `Search failed: ${message}`, retry: true };
}

export interface NothingFound {
  text: string;
  group: { label: string; query: string } | null;
  wider: { label: string } | null;
}

/** "No label 7.99 in 16K-EW-LS" with the whole trunk and the whole project as the next tries. */
export function nothingFound(
  response: SearchResponse,
  site: { scope: 'discipline' | 'project' | 'all'; name: string; projectName: string; locked: boolean },
): NothingFound {
  const reading = readQuery(response.query);
  let group: NothingFound['group'] = null;
  if (['leg', 'trunk', 'range', 'list'].includes(reading.kind)) {
    const base = (reading.first ?? '').split('.')[0] ?? '';
    if (/^\d+$/.test(base)) group = { label: `Show whole trunk ${base}.*`, query: `${base}.*` };
  }
  const wider = site.scope === 'discipline' && !site.locked && site.projectName ? { label: `Search all of ${site.projectName}` } : null;
  return { text: foundSentence(response, site.name), group, wider };
}

// ── the last batch and the start panel ──────────────────────────────────

function printerNames(batch: Pick<RecentBatch, 'printers'>): string[] {
  return [...batch.printers].sort((a, b) => b.sent - a.sent || a.name.localeCompare(b.name)).map((p) => p.name);
}

function sentPart(batch: RecentBatch, short: boolean): string {
  if (!batch.sent) return '';
  const names = printerNames(batch);
  if (!names.length) return `Sent ${formatCount(batch.sent)}`;
  if (names.length === 1) return `Sent ${formatCount(batch.sent)} to ${names[0]}`;
  if (short || names.length > 2) return `Sent ${formatCount(batch.sent)} to ${names.length} printers`;
  return `Sent ${formatCount(batch.sent)} to ${names[0]} and ${names[1]}`;
}

export interface BatchLine { tone: 'ok' | 'warn' | 'bad'; title: string; detail: string; canPrintAgain: boolean }

/** "Last batch 10:42 · 6.1 to 6.12 · Sent 12 to Printer Test 150", with the LED's tone. */
export function batchLine(batch: RecentBatch): BatchLine {
  const parts = [rangeText(batch.labels)].filter(Boolean);
  parts.push(sentPart(batch, false) || 'Nothing sent');
  if (batch.uncertain) parts.push(`${formatCount(batch.uncertain)} unconfirmed`);
  if (batch.notSent) parts.push(`${formatCount(batch.notSent)} not sent`);
  const tone = batch.uncertain ? 'warn' : !batch.sent ? 'bad' : batch.notSent ? 'warn' : 'ok';
  return { tone, title: `Last batch ${clockTime(batch.at)}`, detail: parts.join(' · '), canPrintAgain: printAgainIds(batch).length > 0 };
}

/** The grammar as four examples, each with what it means (the start panel's hint). */
export function grammar(trunked: boolean): { text: string; note: string }[] {
  return [
    { text: '7.12', note: trunked ? 'one leg' : 'one cable' },
    { text: '7.1-12', note: 'a range' },
    { text: '7.1,3,5', note: 'a list' },
    { text: '7.*', note: trunked ? 'whole trunk' : 'whole group' },
  ];
}

/** The label was sent from this station before (it offers "Add again"). */
export function sentBefore(batches: Pick<RecentBatch, 'labels'>[], labelId: number): boolean {
  return batches.some((b) => b.labels.some((l) => l.labelId === labelId && l.status === 'sent'));
}

/** When a label was last left "may have printed", for its "Unconfirmed 10:42" chip. */
export function unconfirmedAt(batches: Pick<RecentBatch, 'at' | 'labels'>[], labelId: number): number | null {
  let latest: number | null = null;
  for (const b of batches) {
    if (b.labels.some((l) => l.labelId === labelId && l.status === 'uncertain') && (latest === null || b.at > latest)) latest = b.at;
  }
  return latest;
}

// ── where the site prints ───────────────────────────────────────────────

/**
 * The destination chip of the site: its printer on this station; for a
 * template with several eligible printers, the choice remembered for it while
 * it is still eligible; otherwise "Choose printer" (or why it cannot print).
 */
export function siteDestination(
  station: Station | null,
  discipline: Discipline | null | undefined,
  remembered: Record<number, number>,
  pings: Record<number, PingResult | null | undefined>,
): BarDestination | undefined {
  const base = destinationFor(station, discipline, pings);
  if (base?.kind !== 'choose' || !station || !discipline || discipline.template_id == null) return base;
  const id = remembered[discipline.template_id];
  const printer = eligiblePrinters(station, discipline.printer_ids ?? []).find((p) => p.id === id);
  return printer ? { kind: 'printer', printerId: printer.id, name: printer.name, ping: pings[printer.id] } : base;
}

/** The printer sheet's choices: every template of the batch that needs one, then the site's, once each. */
export function printerChoices({
  station, discipline, needed, remembered, current,
}: {
  station: Station | null;
  discipline: Discipline | null | undefined;
  needed: readonly ChoiceNeeded[];
  remembered: Record<number, number>;
  current: Record<number, number>;
}): PrinterChoiceOption[] {
  if (!station) return [];
  const pick = (templateId: number, options: readonly { id: number }[]) => {
    const now = current[templateId];
    if (now !== undefined && options.some((o) => o.id === now)) return now;
    const kept = remembered[templateId];
    return kept !== undefined && options.some((o) => o.id === kept) ? kept : null;
  };
  const list: PrinterChoiceOption[] = needed.map((t) => ({ templateId: t.templateId, templateName: t.templateName, options: t.printers, chosen: pick(t.templateId, t.printers) }));
  if (discipline && discipline.template_id != null && needsPrinterChoice(station, discipline) && !list.some((c) => c.templateId === discipline.template_id)) {
    const options = eligiblePrinters(station, discipline.printer_ids ?? []);
    list.push({ templateId: discipline.template_id, templateName: discipline.template_name || 'this template', options, chosen: pick(discipline.template_id, options) });
  }
  return list;
}

// ── keys ────────────────────────────────────────────────────────────────

export interface KeyLike { key: string; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean; shiftKey?: boolean; repeat?: boolean; defaultPrevented?: boolean }
export interface TargetLike { tagName?: string; isContentEditable?: boolean; closest?: (selector: string) => unknown }

const EDITABLE = new Set(['INPUT', 'TEXTAREA', 'SELECT']);

/** Type-anywhere: a printable key while nothing editable (and no dialog, sheet, menu or list) has the focus goes to the search field. */
export function typeAnywhere(event: KeyLike, target: TargetLike | null | undefined): boolean {
  if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return false;
  if (event.key.length !== 1 || event.key === ' ') return false;
  if (!target) return true;
  if (EDITABLE.has(String(target.tagName ?? '').toUpperCase()) || target.isContentEditable) return false;
  return !target.closest?.('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]');
}

export type RowKey = 'next' | 'prev' | 'first' | 'last' | 'add' | 'copy' | 'remove' | 'sticker' | 'field';

/** Keys on a result row. Enter or Space adds; never with Ctrl or Cmd (that prints), never on a held key. */
export function rowKey(event: KeyLike): RowKey | null {
  if (event.altKey) return null;
  const modified = event.ctrlKey || event.metaKey;
  switch (event.key) {
    case 'ArrowDown': return modified ? null : 'next';
    case 'ArrowUp': return modified ? null : 'prev';
    case 'Home': return 'first';
    case 'End': return 'last';
    case 'Enter':
    case ' ': return modified || event.repeat ? null : 'add';
    case '+': return modified || event.repeat ? null : 'copy';
    case '-':
    case 'Delete': return modified || event.repeat ? null : 'remove';
    case 'ArrowRight': return modified ? null : 'sticker';
    case 'Escape': return 'field';
    default: return null;
  }
}

/** What a key does to a result (a row, or the one-hit hero). */
export type KeyAct =
  | { do: 'add' } | { do: 'copy' } | { do: 'stepDown' } | { do: 'resolve' }
  | { do: 'hint'; text: string } | { do: 'field' } | { do: 'sticker' }
  | { do: 'move'; to: 'next' | 'prev' | 'first' | 'last' }
  | null;

/**
 * A key on a result, by the result's one action. Enter or Space adds a label
 * that is not in the batch; on one that is, it only says so (a hint, never a
 * copy or a removal). "+" is the deliberate copy, "-" or Delete removes the
 * newest queued copy. A label that may have printed goes to its answer.
 */
export function keyAct(key: RowKey, action: RowAction): KeyAct {
  switch (key) {
    case 'next': case 'prev': case 'first': case 'last': return { do: 'move', to: key };
    case 'field': return { do: 'field' };
    case 'sticker': return { do: 'sticker' };
    case 'add':
      if (action.kind === 'add' || action.kind === 'addAgain') return { do: 'add' };
      if (action.kind === 'stepper') return { do: 'hint', text: 'Already in the batch. Press + for another copy.' };
      if (action.kind === 'resolve') return { do: 'resolve' };
      if (action.kind === 'cantPrint') return { do: 'hint', text: action.reason };
      return null;
    case 'copy':
      if (action.kind === 'stepper') return action.canStepUp ? { do: 'copy' } : null;
      if (action.kind === 'add' || action.kind === 'addAgain') return { do: 'add' };
      return null;
    case 'remove':
      return action.kind === 'stepper' && action.canStepDown ? { do: 'stepDown' } : null;
    default:
      return null;
  }
}

export type FieldKey = 'enter' | 'clear' | 'rows' | 'recall';

/** Keys in the search field. Ctrl/Cmd+Enter is the page's (it prints, through the batch). */
export function fieldKey(event: KeyLike, text: string): FieldKey | null {
  switch (event.key) {
    case 'Enter': return event.ctrlKey || event.metaKey || event.altKey ? null : 'enter';
    case 'Escape': return text ? 'clear' : null;
    case 'ArrowDown': return 'rows';
    case 'ArrowUp': return text ? null : 'recall';
    default: return null;
  }
}

// ── connection ──────────────────────────────────────────────────────────

/** A request that got no answer from the print server (as opposed to a refusal). */
export function looksOffline(message: string | null | undefined): boolean {
  if (!message) return false;
  return /failed to fetch|networkerror|network request failed|load failed|request failed \(50[234]\)|timed? ?out/i.test(message);
}

// ── the read-back line, left half ───────────────────────────────────────

export interface ReadbackLeft { main: string; rest: string; tone: 'plain' | 'muted' | 'warn' }

/**
 * How the text is read (data/queryReadback.ts, no request), and after the
 * search what the server found: "Legs 7.1 to 7.12 · 12 cables in 16K-EW-LS",
 * then "Legs 7.1 to 7.12 · 12 of 12 found in 16K-EW-LS" (on a warning chip
 * when some are missing).
 */
export function readbackLeft({
  reading, text, found, site, bundle,
}: {
  reading: { kind: string; sentence: string };
  text: string;
  found: { sentence: string; warn: boolean } | null;
  site: { scope: 'discipline' | 'project' | 'all'; name: string } | null;
  bundle: string | null;
}): ReadbackLeft {
  if (bundle && found) return { main: `Bundle #${bundle}`, rest: found.sentence, tone: found.warn ? 'warn' : 'plain' };
  if (!text.trim()) return { main: '', rest: scopeSentence(site), tone: 'muted' };
  if (reading.kind === 'short') return { main: '', rest: reading.sentence, tone: 'muted' };
  if (reading.kind === 'notRange' || reading.kind === 'tooMany') return { main: '', rest: reading.sentence, tone: 'warn' };
  const [main = '', ...more] = reading.sentence.split(' · ');
  if (found) return { main, rest: found.sentence, tone: found.warn ? 'warn' : 'plain' };
  const counted = more.join(' · ');
  const rest = counted && site?.scope === 'discipline' && site.name ? `${counted} in ${site.name}` : counted;
  return { main, rest, tone: 'plain' };
}

// ── what the Find pane shows ────────────────────────────────────────────

/**
 * The one body under the search row and the read-back line, by priority:
 * the site (being loaded, failed to load, none chosen, gone), then a failed
 * search, a search running, what it found (one exact hit is the hero), and
 * otherwise the start panel. Print asks for a site first: without one nothing
 * is searched, so no result can be on screen.
 */
export type FindBody =
  | 'loading' | 'catalogueFailed' | 'choose' | 'gone'
  | 'failed' | 'searching' | 'nothing' | 'hero' | 'list' | 'start';

export interface FindBodyInput {
  site: 'loading' | 'failed' | 'none' | 'gone' | 'ready';
  searching: boolean;
  /** The search's error; '' when it did not fail. */
  error: string;
  response: SearchResponse | null | undefined;
}

export function findBody(input: FindBodyInput): FindBody {
  if (input.site === 'loading') return 'loading';
  if (input.site === 'failed') return 'catalogueFailed';
  if (input.site === 'none') return 'choose';
  if (input.site === 'gone') return 'gone';
  if (input.error) return 'failed';
  if (input.searching) return 'searching';
  const response = input.response;
  if (response) {
    if (!response.hits.length) return 'nothing';
    return showsHero(response) ? 'hero' : 'list';
  }
  return 'start';
}

/**
 * Where the cable keypad stands (touch only): in the start panel's left
 * column; under the "nothing found" or "search failed" panel; over the
 * results only when the operator raised it (the field or its "123" button);
 * in one column always docked at the bottom of the pane, above the batch bar.
 * Never where no search can run (no site, site gone, still loading).
 */
export type KeypadPlace = 'none' | 'start' | 'below' | 'over' | 'dock';

export function keypadPlace({
  touch, twoPanes, body, raised,
}: { touch: boolean; twoPanes: boolean; body: FindBody; raised: boolean }): KeypadPlace {
  if (!touch) return 'none';
  if (body === 'loading' || body === 'catalogueFailed' || body === 'choose' || body === 'gone') return 'none';
  const results = body === 'list' || body === 'hero' || body === 'searching';
  if (!twoPanes) return results && !raised ? 'none' : 'dock';
  if (body === 'start') return 'start';
  if (body === 'nothing' || body === 'failed') return 'below';
  return raised && body !== 'searching' ? 'over' : 'none';
}

/** The last-batch strip: under what a search showed, on Print (the kiosk and a phone keep the height for rows). */
export function stripShown({ kiosk, phone, body, hasLast }: { kiosk: boolean; phone: boolean; body: FindBody; hasLast: boolean }): boolean {
  if (kiosk || phone || !hasLast) return false;
  return body === 'list' || body === 'hero' || body === 'nothing' || body === 'failed' || body === 'searching';
}

/** No connection to the print server: any of these requests got no answer. */
export function offline(messages: readonly (string | null | undefined)[]): boolean {
  return messages.some((m) => looksOffline(m));
}

export interface RowNote { tone: 'danger' | 'info'; text: string; legOnly: boolean }

/** What a row (or the hero) says under itself: why its last add failed, else a passing hint from a key. */
export function rowNote({ failure, trunk, hint }: { failure: string | null | undefined; trunk: string | null | undefined; hint: string | null | undefined }): RowNote | null {
  if (failure) return { tone: 'danger', text: `Not added: ${failure}`, legOnly: !!trunk && trunk !== 'none' };
  if (hint) return { tone: 'info', text: hint, legOnly: false };
  return null;
}

/**
 * The read-back line's right half: on a desk what the keys do next (the
 * session's hint, Enter never prints); on touch only "Find to search" while
 * the text on screen has not been searched. Nothing while there is no site.
 */
export function readbackHint({
  desk, siteReady, hasText, stale, hint,
}: { desk: boolean; siteReady: boolean; hasText: boolean; stale: boolean; hint: string }): string {
  if (!siteReady) return '';
  if (desk) return hint;
  return hasText && stale ? 'Find to search' : '';
}

// ── where Print was, for the sign-in page ───────────────────────────────

/**
 * The site as the sign-in page's line names it ("After sign-in: Print ·
 * Nscale · 16K-EW-LS."), saved in `tds-op-return`: project and discipline,
 * "All of Nscale" for a whole project, nothing when no site is set.
 */
export function returnSite(check: { state: string; projectName: string; disciplineName: string }): string {
  if (check.state === "chosen") return [check.projectName, check.disciplineName].filter(Boolean).join(" · ");
  if (check.state === "wide") return check.projectName ? `All of ${check.projectName}` : "Everything this station can see";
  return "";
}
