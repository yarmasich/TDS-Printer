/**
 * What a search hit offers and what happened to it, shared by the result
 * rows, the one-hit hero and the sticker sheet so the three agree: the one
 * action of the hit (data/findPane.ts `rowAction`), the note under it
 * ("Not added: …" with "Add the leg only" after a trunk refusal, or a passing
 * hint from a key), and the add itself.
 *
 * Everything goes through the print session, the only interface with the
 * batch: `session.add.add` (one request per label at a time, dedupe on the
 * server), `copy` for "+", `stepDown` for "−". Nothing here prints.
 *
 *   const actions = useHitActions({ station: () => station, disciplines: () => catalogue.disciplines });
 *   actions.actionFor(hit)   // RowAction
 *   actions.noteFor(hit)     // RowNote | null
 *   await actions.add(hit, 'with')
 */
import { computed, getCurrentScope, onScopeDispose, reactive } from 'vue';
import type { Discipline, SearchHit } from '@/api/types';
import { usePrintSessionContext, type PrintSession } from './usePrintSession';
import { disciplinePrints, rowAction, rowNote, sentBefore, unconfirmedAt, type RowAction, type RowNote } from '@/data/findPane';
import { clockTime } from '@/data/printOutcome';
import { offersTrunk, type TrunkMode } from '@/data/trunks';
import type { Station } from '@/stores/stationAuth';

/** How long a key's hint stays under a row. */
export const HINT_MS = 3500;

export interface HitActionsDeps {
  station: () => Station | null;
  disciplines: () => readonly Discipline[];
  /** Default: the session of the PrintPanel above. */
  session?: PrintSession;
}

export function useHitActions(deps: HitActionsDeps) {
  const session = deps.session ?? usePrintSessionContext();
  const lastTrunk = reactive<Record<number, TrunkMode>>({});
  const hints = reactive<Record<number, string>>({});
  const timers = new Map<number, ReturnType<typeof setTimeout>>();
  const byId = computed(() => new Map(deps.disciplines().map((d) => [d.id, d])));
  const batches = computed(() => session.recent.value.batches);

  function actionFor(hit: SearchHit): RowAction {
    const discipline = byId.value.get(hit.discipline_id);
    return rowAction({
      count: session.view.value.countByLabel[hit.label_id],
      adding: session.add.adding(hit.label_id),
      printable: disciplinePrints(deps.station(), discipline),
      locked: session.print.locked.value,
      sentBefore: sentBefore(batches.value, hit.label_id),
      trunk: offersTrunk(hit, discipline),
    });
  }

  function noteFor(hit: SearchHit): RowNote | null {
    return rowNote({ failure: session.add.failures.value[hit.label_id], trunk: lastTrunk[hit.label_id], hint: hints[hit.label_id] });
  }

  /** "Sent today 09:15" from the station's recent prints; undefined when not today. */
  function sentTodayAt(hit: SearchHit): string | undefined {
    const at = session.sentToday(hit.label_id);
    return at != null ? clockTime(at) : undefined;
  }

  /** "Unconfirmed 10:42" while the label may have printed ('' when the time is unknown); null otherwise. */
  function unconfirmed(hit: SearchHit): string | null {
    const count = session.view.value.countByLabel[hit.label_id];
    if (!count || count.uncertain === 0) return null;
    const at = unconfirmedAt(batches.value, hit.label_id);
    return at === null ? '' : clockTime(at);
  }

  function hint(labelId: number, text: string) {
    hints[labelId] = text;
    clearTimeout(timers.get(labelId));
    timers.set(labelId, setTimeout(() => {
      delete hints[labelId];
      timers.delete(labelId);
    }, HINT_MS));
  }

  async function add(hit: SearchHit, trunk: TrunkMode = 'none') {
    lastTrunk[hit.label_id] = trunk;
    delete hints[hit.label_id];
    return session.add.add(hit.label_id, trunk);
  }

  if (getCurrentScope()) onScopeDispose(() => timers.forEach((t) => clearTimeout(t)));

  return { actionFor, noteFor, sentTodayAt, unconfirmed, hint, add };
}

export type HitActions = ReturnType<typeof useHitActions>;
