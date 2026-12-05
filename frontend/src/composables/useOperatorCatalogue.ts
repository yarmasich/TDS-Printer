/**
 * The operator catalogue: projects, halls and disciplines as this station sees
 * them (GET /api/projects, /api/halls, /api/disciplines). Print and the kiosk
 * load it once and share it: the site check, the site switcher, the
 * destination chip, trunk offers and the kiosk setup all read these three
 * lists.
 *
 *   const catalogue = useOperatorCatalogue();
 *   await catalogue.load();              // reuses a catalogue under 30 s old
 *   catalogue.state.disciplines          // every discipline this station sees
 *   catalogue.load({ force: true })      // Retry
 *
 * Two callers at once share one load. The lists belong to the station that
 * loaded them: after a station change `state.ready` is false until the next
 * load, and an answer that arrives for the previous station is dropped. A
 * failure keeps what was there and says so in `state.error`
 * ("Could not load projects: …").
 */
import { reactive, readonly } from 'vue';
import type { DataHall, Discipline, Project } from '@/api/types';
import { api, STATION_TOKEN_KEY } from '@/api/client';

export interface CatalogueState {
  projects: Project[];
  halls: DataHall[];
  disciplines: Discipline[];
  loading: boolean;
  error: string;
  /** The lists are loaded, for the station signed in now. */
  readonly ready: boolean;
}

export interface CatalogueDeps {
  get: (path: string) => Promise<unknown>;
  /** Who the lists are for (the station token); a change means a reload. */
  identity: () => string | null;
  now?: () => number;
  maxAgeMs?: number;
}

export function createCatalogue(deps: CatalogueDeps) {
  const now = deps.now ?? (() => Date.now());
  const maxAge = deps.maxAgeMs ?? 30_000;
  const who = () => deps.identity() ?? '';
  let loadedFor: string | null = null;
  let loadedAt = 0;
  let inflight: { key: string; promise: Promise<void> } | null = null;

  const state = reactive({
    projects: [] as Project[],
    halls: [] as DataHall[],
    disciplines: [] as Discipline[],
    loading: false,
    error: '',
    stamp: 0,
    get ready(): boolean {
      void this.stamp;
      return loadedFor !== null && loadedFor === who();
    },
  });

  function load({ force = false }: { force?: boolean } = {}): Promise<void> {
    const key = who();
    if (!force && loadedFor === key && !state.error && now() - loadedAt < maxAge) return Promise.resolve();
    if (inflight && inflight.key === key) return inflight.promise;
    state.loading = true;
    const ticket: { key: string; promise: Promise<void> } = { key, promise: Promise.resolve() };
    ticket.promise = (async () => {
      try {
        const [projects, halls, disciplines] = await Promise.all([
          deps.get('/api/projects'), deps.get('/api/halls'), deps.get('/api/disciplines'),
        ]);
        if (key !== who()) return;
        state.projects = projects as Project[];
        state.halls = halls as DataHall[];
        state.disciplines = disciplines as Discipline[];
        state.error = '';
        loadedFor = key;
        loadedAt = now();
      } catch (failure) {
        if (key !== who()) return;
        state.error = `Could not load projects: ${failure instanceof Error ? failure.message : String(failure)}`;
      } finally {
        if (inflight === ticket) inflight = null;
        state.loading = inflight !== null;
        state.stamp++;
      }
    })();
    inflight = ticket;
    return ticket.promise;
  }

  // Read-only at run time; typed as plain lists so the page can hand them to code that takes arrays.
  return { state: readonly(state) as unknown as Readonly<CatalogueState>, load };
}

export type OperatorCatalogue = ReturnType<typeof createCatalogue>;

let shared: OperatorCatalogue | null = null;

function stationToken(): string | null {
  try {
    return sessionStorage.getItem(STATION_TOKEN_KEY);
  } catch {
    return null;
  }
}

/** The one catalogue of the app (station token routing as every operator request). */
export function useOperatorCatalogue(): OperatorCatalogue {
  shared ??= createCatalogue({ get: (path) => api.get<unknown>(path), identity: stationToken });
  return shared;
}
