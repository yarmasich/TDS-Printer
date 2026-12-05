/**
 * The sticker preview of one label (composables/useLabelPreview.ts), as the
 * old result card loaded it: through the shared queue of two, with the station
 * token, only a PNG with both areas counts, and a newer label aborts the
 * older request.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { effectScope, ref, nextTick } from 'vue';
import { useLabelPreview, validPreview } from '../src/composables/useLabelPreview.ts';
import { createPreviewQueue } from '../src/data/labelPreview.ts';

const good = { image: 'data:image/png;base64,AAAA', width: 10, height: 10, material_sku: 'R150', material: null,
  areas: [{ label: 'Left', x: 0, y: 0, width: 5, height: 5 }, { label: 'Right', x: 5, y: 0, width: 5, height: 5 }] };

test('only a PNG data URL with a Left and a Right area is a preview', () => {
  assert.equal(validPreview(good), true);
  assert.equal(validPreview({ ...good, image: 'http://x' }), false);
  assert.equal(validPreview({ ...good, areas: [good.areas[0]] }), false);
  assert.equal(validPreview(null), false);
});

function setup(answers) {
  const urls = [];
  const fetch = async (url, init) => {
    urls.push({ url, auth: init.headers.Authorization });
    const body = answers.shift();
    if (body instanceof Error) throw body;
    return { ok: body.status ? false : true, status: body.status ?? 200, json: async () => body };
  };
  return { urls, fetch };
}

test('it loads on request, with the station token, and keeps what came back', async () => {
  const { urls, fetch } = setup([good]);
  const id = ref(7);
  const scope = effectScope();
  const p = scope.run(() => useLabelPreview(() => id.value, { fetch, header: () => ({ Authorization: 'Bearer st' }), enqueue: createPreviewQueue(2), station: () => null, url: (path) => path }));
  assert.equal(p.preview.value, null);
  await p.load();
  assert.deepEqual(urls, [{ url: '/api/labels/7/preview', auth: 'Bearer st' }]);
  assert.equal(p.preview.value.material_sku, 'R150');
  assert.equal(p.error.value, '');
  assert.equal(p.loading.value, false);
  scope.stop();
});

test('a bad answer is an error to retry; a server refusal says why', async () => {
  const { fetch } = setup([{ ...good, image: 'nope' }, { status: 404, detail: 'Label not found' }]);
  const scope = effectScope();
  const p = scope.run(() => useLabelPreview(() => 7, { fetch, header: () => ({}), enqueue: createPreviewQueue(2), station: () => null, url: (path) => path }));
  await p.load();
  assert.equal(p.error.value, 'Invalid preview');
  assert.equal(p.preview.value, null);
  await p.load();
  assert.equal(p.error.value, 'Label not found');
  scope.stop();
});

test('another label drops the old preview and loads again only if one had been asked for', async () => {
  const { urls, fetch } = setup([good, good]);
  const id = ref(7);
  const scope = effectScope();
  const p = scope.run(() => useLabelPreview(() => id.value, { fetch, header: () => ({}), enqueue: createPreviewQueue(2), station: () => null, url: (path) => path }));
  id.value = 8; await nextTick();
  assert.equal(urls.length, 0, 'nothing was asked for yet');
  await p.load();
  id.value = 9; await nextTick(); await new Promise(r => setImmediate(r));
  assert.deepEqual(urls.map(u => u.url), ['/api/labels/8/preview', '/api/labels/9/preview']);
  scope.stop();
});
