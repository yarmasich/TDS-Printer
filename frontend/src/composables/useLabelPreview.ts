/**
 * The rendered sticker of one label (GET /api/labels/<id>/preview), as the
 * old result card loaded it: on request only (a row's "Sticker", the preview
 * sheet, the one-hit hero), through the shared queue of two so a long list
 * cannot flood the server that also prints, with the station token, and only
 * a PNG with both a Left and a Right area counts. A newer label, or a change
 * of the station's printers (calibration), drops the old picture; it is
 * loaded again only if one had been asked for.
 */
import { getCurrentScope, onScopeDispose, ref, shallowRef, watch } from 'vue';
import { apiUrl, stationAuthHeader } from '@/api/client';
import { readApiError } from '@/api/errors';
import { enqueuePreview, type LabelPreview } from '@/data/labelPreview';
import { useStationAuth, type Station } from '@/stores/stationAuth';

type Fetch = (url: string, init: { signal: AbortSignal; headers: Record<string, string> }) => Promise<Pick<Response, 'ok' | 'status' | 'json'>>;

export interface LabelPreviewDeps {
  fetch?: Fetch;
  header?: () => Record<string, string>;
  enqueue?: <T>(task: () => Promise<T>, signal: AbortSignal) => Promise<T>;
  station?: () => Pick<Station, 'allowed_printers' | 'default_printer_id'> | null;
  url?: (path: string) => string;
}

/** A preview the sticker can be drawn from. */
export function validPreview(data: unknown): data is LabelPreview {
  const p = data as LabelPreview | null;
  return !!p && typeof p.image === 'string' && p.image.startsWith('data:image/png;base64,')
    && Array.isArray(p.areas) && p.areas.some((a) => a.label === 'Left') && p.areas.some((a) => a.label === 'Right');
}

export function useLabelPreview(labelId: () => number | null | undefined, deps: LabelPreviewDeps = {}) {
  const doFetch: Fetch = deps.fetch ?? ((url, init) => fetch(url, init));
  const header = deps.header ?? stationAuthHeader;
  const enqueue = deps.enqueue ?? enqueuePreview;
  const station = deps.station ?? (() => useStationAuth().station);
  const url = deps.url ?? apiUrl;

  const preview = shallowRef<LabelPreview | null>(null);
  const error = ref('');
  const loading = ref(false);
  let controller: AbortController | undefined;
  let wanted = false;

  async function load(): Promise<void> {
    const id = labelId();
    controller?.abort();
    if (id == null) return;
    wanted = true;
    const request = new AbortController();
    controller = request;
    loading.value = true;
    error.value = '';
    try {
      const result = await enqueue(async () => {
        const response = await doFetch(url(`/api/labels/${id}/preview`), { signal: request.signal, headers: header() });
        if (!response.ok) throw new Error(await readApiError(response as Response));
        const data = await response.json();
        if (!validPreview(data)) throw new Error('Invalid preview');
        return data;
      }, request.signal);
      if (!request.signal.aborted) preview.value = result;
    } catch (cause) {
      if (!request.signal.aborted) {
        preview.value = null;
        error.value = cause instanceof Error ? cause.message : 'Preview could not be loaded.';
      }
    } finally {
      if (!request.signal.aborted) loading.value = false;
    }
  }

  function reset() {
    controller?.abort();
    preview.value = null;
    error.value = '';
    loading.value = false;
  }

  watch(
    () => {
      const s = station();
      return [labelId(), s?.allowed_printers?.map((p) => p.id).join(','), s?.default_printer_id];
    },
    () => {
      reset();
      if (wanted) void load();
    },
  );

  if (getCurrentScope()) onScopeDispose(() => controller?.abort());

  return { preview, error, loading, load, reset };
}
