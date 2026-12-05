/**
 * One print session per PrintPanel: the only interface between the Find pane
 * and the batch pane. It holds the query and its results, the site, the batch
 * view, the print run (useBatchPrint), adding (useBatchAdd), live progress
 * (useBatchProgress), the outcome, recent batches and the kiosk leftover flag.
 *
 * Rules it keeps:
 * - Guard 11: results belong to what is on screen. Any change of the text or
 *   the site clears them at once, and a late answer cannot repaint.
 * - Guard 12: add-all adds only the displayed hits that are not in the batch
 *   (nor waiting for an answer about a label that may have printed).
 * - Owner decision 1: Enter can find, add or move to the rows. It never
 *   prints. Printing is `print.run()` (the Print button or Ctrl+Enter).
 *
 * Dependencies are injected; the defaults are the app's stores and `api`.
 */
import {
  computed, effectScope, getCurrentScope, inject, onScopeDispose, provide, ref, shallowRef, watch,
  type InjectionKey, type Ref,
} from 'vue';
import type { Discipline, PingResult, SearchResponse } from '@/api/types';
import { api } from '@/api/client';
import { useLatestResource } from './latestResource';
import { useBatchPrint, type BatchPrintCart, type BatchPrintStation, type ChoiceMemory } from './useBatchPrint';
import { useBatchAdd, type AddManyResult, type BatchAddCart } from './useBatchAdd';
import { useBatchProgress } from './useBatchProgress';
import type { DangerConfirmation } from './adminConfirm';
import type { BatchSite, PrinterRef } from '@/data/batchView';
import { offersTrunk, type TrunkMode } from '@/data/trunks';
import { readQuery, foundSentence, missing } from '@/data/queryReadback';
import { CONFIRM_INERT_MS, REVIEW_OVER, planFor, printButton, type Plan, type SearchScope } from '@/data/printPlan';
import { clockTime, type Outcome } from '@/data/printOutcome';
import {
  createRecentBatches, goneLabels, loadRecent, printAgainIds, recentKey, sentTodayIn,
  type RecentBatch, type RecentResult, type StorageLike,
} from '@/data/recentBatches';
import { useCart } from '@/stores/cart';
import { useStationAuth } from '@/stores/stationAuth';

export interface SessionSite {
  scope: SearchScope;
  projectId: number | null;
  disciplineId: number | null;
  /** The read-back's "in …": the discipline, the project, or '' for everything. */
  name: string;
  /** Where "another site" starts for the batch. */
  batchSite: BatchSite | null;
  /** The site has a template and a printer this station may use. */
  canPrint: boolean;
}

export const NO_SITE: SessionSite = { scope: 'all', projectId: null, disciplineId: null, name: '', batchSite: null, canPrint: true };

export interface PickerMemory {
  read(): { operator?: string; reason?: string };
  write(value: { operator: string; reason: string }): void;
}

type Doc = Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'>;
type Timers = { setTimeout(fn: () => void, ms: number): unknown; clearTimeout(id: unknown): void };

export interface PrintSessionDeps {
  kiosk?: boolean;
  cart?: BatchPrintCart & BatchAddCart;
  stationAuth?: BatchPrintStation;
  get?: (path: string) => Promise<unknown>;
  post?: (path: string, body: unknown) => Promise<unknown>;
  sid?: () => string;
  identity?: () => string | null;
  clock?: { now(): number };
  doc?: Doc | null;
  timers?: Timers;
  printers?: () => PrinterRef[];
  pings?: () => Record<number, PingResult | null | undefined>;
  /** The loaded disciplines, for "Add with trunks". */
  disciplines?: () => Pick<Discipline, 'id' | 'trunk_discipline_id'>[];
  templatePrinter?: () => Record<number, number>;
  /** `tds-printer-choice.station.<id>` (operatorContext). */
  choiceMemory?: ChoiceMemory | null;
  /** `tds-op-pick.<mode>.station.<id>` in sessionStorage (operatorContext). */
  pickerMemory?: PickerMemory | null;
  recentStorage?: StorageLike | null;
  stationId?: () => number | null;
  confirm?: (question: DangerConfirmation) => Promise<boolean>;
  focusScan?: () => void;
  focusSearch?: () => void;
  /** Enter on a search that cannot be added in one go: the first row takes the focus. */
  focusRows?: () => void;
}

export interface AddQuestion { labelIds: number[]; trunk: TrunkMode; title: string; confirmLabel: string; at: number }

function joinNames(list: string[]): string {
  if (list.length <= 1) return list[0] ?? '';
  return `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
}

export function usePrintSession(deps: PrintSessionDeps = {}) {
  const mode: 'print' | 'kiosk' = deps.kiosk ? 'kiosk' : 'print';
  const cart: BatchPrintCart & BatchAddCart = deps.cart ?? useCart(mode);
  const stationAuth: BatchPrintStation = deps.stationAuth ?? useStationAuth();
  const get = deps.get ?? ((path: string) => api.get<unknown>(path));
  const clock = deps.clock ?? { now: () => Date.now() };
  const stationId = deps.stationId ?? (() => stationAuth.station?.id ?? null);

  const scope = effectScope();
  const built = scope.run(() => {
    const query = ref('');
    const site = shallowRef<SessionSite>(NO_SITE);
    const results = useLatestResource<SearchResponse>();
    const searchedText = ref('');
    const bundle = ref<string | null>(null);
    const addQuestion = shallowRef<AddQuestion | null>(null);
    const leftover = shallowRef<{ count: number; since: string } | null>(null);
    const remembered = deps.pickerMemory?.read() ?? {};
    const operator = ref(remembered.operator ?? '');
    const reason = ref(remembered.reason ?? '');
    const lastOutcome = shallowRef<Outcome | null>(null);
    let drawnAt = 0;
    let released = true;

    const localRecent = () => createRecentBatches({
      storage: deps.recentStorage, key: recentKey(mode, stationId()), now: () => clock.now(),
    });
    const recent = shallowRef<RecentResult>({ source: 'device', batches: localRecent().list() });

    function resetResults() {
      results.clear();
      searchedText.value = '';
      bundle.value = null;
      addQuestion.value = null;
    }
    // Guard 11: what is on screen belongs to the text and the site on screen.
    watch(query, resetResults, { flush: 'sync' });

    watch([operator, reason], ([op, why]) => deps.pickerMemory?.write({ operator: op, reason: why }), { flush: 'sync' });

    const print = useBatchPrint({
      cart, stationAuth, clock,
      operator: () => operator.value, reason: () => reason.value,
      choiceMemory: deps.choiceMemory, printers: deps.printers, pings: deps.pings,
      site: () => site.value.batchSite, templatePrinter: deps.templatePrinter,
      leftover: () => leftover.value, confirm: deps.confirm, focusScan: deps.focusScan,
      clearSearch: () => { clearQuery(); deps.focusSearch?.(); },
      onOutcome: (outcome) => record(outcome),
      onLost: (before) => progress.recover(before),
    });

    const add = useBatchAdd({
      cart, scope: mode, post: deps.post, sid: deps.sid, identity: deps.identity,
      locked: () => print.locked.value,
    });

    const progress = useBatchProgress({
      cart, sending: () => print.sending.value, doc: deps.doc, timers: deps.timers, clock,
      onSettled: (outcome) => {
        const current = print.result.value;
        if (current?.kind === 'outcome') {
          // The answer arrived; only the cart was unreadable. It is already recorded.
          print.result.value = { ...current, unreadable: false };
          return;
        }
        print.result.value = { kind: 'outcome', outcome, unreadable: false };
        record(outcome);
      },
    });

    function record(outcome: Outcome) {
      lastOutcome.value = outcome;
      localRecent().record(outcome, clock.now());
      void refreshRecent();
    }

    async function refreshRecent() {
      recent.value = await loadRecent(get, localRecent());
    }

    const view = print.view;
    const readback = computed(() => readQuery(query.value));
    const found = computed(() => {
      const data = results.data.value;
      if (!data) return null;
      const gone = missing(data);
      return { sentence: foundSentence(data, site.value.name), missing: gone, warn: gone.length > 0 };
    });

    function setQuery(text: string) { query.value = text; }
    function setSite(next: SessionSite) {
      site.value = next;
      resetResults();
    }
    function clearQuery() {
      query.value = '';
      resetResults();
    }

    async function search(options: { offset?: number } = {}) {
      const text = query.value.trim();
      if (!text) return;
      const kind = readQuery(text).kind;
      if (kind === 'short' || kind === 'tooMany') return; // the read-back line says why; the server would refuse
      const params = new URLSearchParams({ q: text });
      if (site.value.projectId != null) params.set('project_id', String(site.value.projectId));
      if (site.value.disciplineId != null) params.set('discipline_id', String(site.value.disciplineId));
      if (options.offset) params.set('offset', String(options.offset));
      addQuestion.value = null;
      bundle.value = null;
      searchedText.value = text;
      await results.run(() => get(`/api/labels/search?${params}`) as Promise<SearchResponse>);
      if (results.data.value) drawnAt = clock.now();
    }

    /** After a bare number: the whole trunk with its legs. */
    async function searchGroup() {
      const reading = readQuery(searchedText.value);
      if (reading.kind !== 'trunk' || !reading.first) return;
      setQuery(`${reading.first}.*`);
      await search();
    }

    async function loadBundle(name: string | null) {
      clearQuery();
      const disciplineId = site.value.disciplineId;
      if (!name || disciplineId == null) return;
      bundle.value = name;
      await results.run(() => get(`/api/labels/by-bundle?discipline_id=${disciplineId}&bundle=${encodeURIComponent(name)}`) as Promise<SearchResponse>);
      if (results.data.value) drawnAt = clock.now();
    }

    function stopSearch() { results.clear(); }

    /** Guard 12: the displayed hits that are not in the batch and not waiting for an answer. */
    function pendingIds(trunk: TrunkMode = 'none'): number[] {
      const hits = results.data.value?.hits ?? [];
      const counts = view.value.countByLabel;
      const disciplines = deps.disciplines?.() ?? [];
      return hits
        .filter(h => { const c = counts[h.label_id]; return !c || (c.queued + c.printing + c.uncertain === 0); })
        .filter(h => trunk === 'none' || offersTrunk(h, disciplines.find(d => d.id === h.discipline_id)))
        .map(h => h.label_id);
    }

    function ask(labelIds: number[], trunk: TrunkMode) {
      addQuestion.value = {
        labelIds, trunk, at: clock.now(),
        title: `Add ${labelIds.length} labels to the batch?`, confirmLabel: `Add ${labelIds.length}`,
      };
    }

    /** The bulk Add button: above REVIEW_OVER it asks first, in place. */
    async function addAll(trunk: TrunkMode = 'none'): Promise<AddManyResult | null> {
      const ids = pendingIds(trunk);
      if (!ids.length) return null;
      if (ids.length > REVIEW_OVER) { ask(ids, trunk); return null; }
      return add.addMany(ids, trunk);
    }

    async function confirmAdd(): Promise<AddManyResult | null> {
      const question = addQuestion.value;
      if (!question || clock.now() - question.at < CONFIRM_INERT_MS) return null;
      addQuestion.value = null;
      return add.addMany(question.labelIds, question.trunk);
    }
    function cancelAdd() { addQuestion.value = null; }

    function planInput(event: { repeat?: boolean }, now: number) {
      return {
        query: searchedText.value,
        textUnchanged: query.value.trim() === searchedText.value,
        scope: site.value.scope,
        response: results.data.value,
        searching: results.loading.value,
        bundle: !!bundle.value,
        view: view.value,
        canPrint: site.value.canPrint,
        locked: print.locked.value,
        adding: add.busy.value,
        drawnAt, now, released, repeat: !!event.repeat,
      };
    }

    /** Enter in the search field. Finds, adds or moves to the rows; never prints. */
    function enter(event: { repeat?: boolean } = {}): Plan | 'search' | null {
      const text = query.value.trim();
      if (!text) return null;
      const stale = text !== searchedText.value || (!results.data.value && !results.loading.value);
      if (stale) {
        if (event.repeat) return null;
        released = false;
        void search();
        return 'search';
      }
      const plan = planFor(planInput(event, clock.now()));
      if (plan.kind === 'add') {
        if (plan.review) ask(plan.labelIds, 'none');
        else void add.addMany(plan.labelIds, 'none');
      } else if (plan.kind === 'pick') deps.focusRows?.();
      return plan;
    }
    /** keyup of the Enter that ran the search. */
    function enterReleased() { released = true; }

    /** The right half of the read-back line: what Enter does next. */
    const hint = computed(() => {
      if (!query.value.trim()) return '';
      if (query.value.trim() !== searchedText.value) return 'Enter finds';
      return planFor({ ...planInput({}, Number.POSITIVE_INFINITY), released: true }).sentence;
    });

    /** Ctrl+Enter / Cmd+Enter: Print, through the guarded chain. A held key prints nothing more. */
    async function printShortcut(event: { repeat?: boolean } = {}) {
      if (event.repeat) return;
      await print.run();
    }

    const remaining = computed(() => {
      const result = print.result.value;
      return result?.kind === 'outcome' && result.outcome.notSent.length > 0 && view.value.queued > 0;
    });
    const button = computed(() => printButton(view.value, { phase: print.phase.value, leftover: leftover.value, remaining: remaining.value }));

    const lastBatch = computed<RecentBatch | null>(() => recent.value.batches[0] ?? null);
    const sentToday = (labelId: number) => sentTodayIn(recent.value.batches, labelId, clock.now());

    /** "Print again": re-adds the labels that were sent, on a tap. It never sends. */
    async function printAgain(batch: Pick<RecentBatch, 'labels'>) {
      const ids = printAgainIds(batch);
      const gone = goneLabels(batch);
      const note = gone.length
        ? `${joinNames(gone.map(l => l.cable || l.text))} ${gone.length === 1 ? 'no longer exists' : 'no longer exist'}.`
        : '';
      if (!ids.length) return { ok: false, added: 0, skipped: 0, skippedIds: [], note };
      return { ...(await add.addMany(ids, 'none')), note };
    }

    /** Kiosk, after KIOSK_IDLE_MS: the next person starts clean; the batch stays, flagged. */
    function idleReset() {
      clearQuery();
      operator.value = '';
      reason.value = '';
      print.cancel();
      // A flag nobody answered keeps its time: the batch was left then, not at this reset.
      if (cart.items.length) leftover.value = { count: cart.items.length, since: leftover.value?.since ?? clockTime(clock.now()) };
    }
    function keepLeftover() { leftover.value = null; }
    /** Clear the leftovers, behind one question (the caller's own words, or the batch's; see clearBatch). */
    async function clearLeftover(question?: DangerConfirmation) {
      const cleared = await print.clearBatch(question);
      if (cleared) leftover.value = null;
      return cleared;
    }

    return {
      mode, query, site, results, searchedText, bundle, readback, found, hint,
      setQuery, setSite, clearQuery, search, searchGroup, loadBundle, stopSearch,
      enter, enterReleased, printShortcut,
      pendingIds, addAll, addQuestion: addQuestion as Readonly<Ref<AddQuestion | null>>, confirmAdd, cancelAdd, add,
      view, print, progress, printButton: button, operator, reason,
      lastOutcome: lastOutcome as Readonly<Ref<Outcome | null>>,
      recent: recent as Readonly<Ref<RecentResult>>, refreshRecent, lastBatch, sentToday, printAgain,
      leftover: leftover as Readonly<Ref<{ count: number; since: string } | null>>, idleReset, keepLeftover, clearLeftover,
    };
  })!;

  function dispose() {
    built.progress.stop();
    scope.stop();
  }
  if (getCurrentScope()) onScopeDispose(dispose);

  return { ...built, dispose };
}

export type PrintSession = ReturnType<typeof usePrintSession>;

export const PRINT_SESSION: InjectionKey<PrintSession> = Symbol('print-session');

/** PrintPanel: make the session available to the Find and batch components. */
export function providePrintSession(session: PrintSession): PrintSession {
  provide(PRINT_SESSION, session);
  return session;
}

/** A Find or batch component: the session of the PrintPanel above it. */
export function usePrintSessionContext(): PrintSession {
  const session = inject(PRINT_SESSION, null);
  if (!session) throw new Error('usePrintSessionContext() needs a PrintPanel that provides the session.');
  return session;
}
