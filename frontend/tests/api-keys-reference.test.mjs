import test from 'node:test';
import assert from 'node:assert/strict';
import { LEGACY_ENDPOINTS, absoluteUrl, curlExample, exampleDiscipline } from '../src/data/apiKeyReference.ts';

test('the reference lists every route a legacy key is accepted on', () => {
  assert.deepEqual(LEGACY_ENDPOINTS.map(e => `${e.method} ${e.path}`), [
    'POST /api/v1/print',
    'POST /api/v1/print-batch',
    'POST /api/v1/qr-labels',
    'GET /api/v1/printers',
    'GET /api/v1/printer-catalog',
  ]);
  for (const endpoint of LEGACY_ENDPOINTS) assert.ok(endpoint.does.length > 10, endpoint.path);
});

test('a same-origin API path becomes absolute; a configured API host is kept', () => {
  assert.equal(absoluteUrl('/api/v1/print', 'http://172.16.15.9'), 'http://172.16.15.9/api/v1/print');
  assert.equal(absoluteUrl('http://10.0.0.5:8000/api/v1/print', 'http://172.16.15.9'), 'http://10.0.0.5:8000/api/v1/print');
  assert.equal(absoluteUrl('https://tds.example/api/v1/print', 'http://172.16.15.9'), 'https://tds.example/api/v1/print');
});

const usage = (printer_name, templates, disciplines, printer_id = 1) =>
  ({ printer_id, printer_name, templates, disciplines, stations: [], integrations: [] });

test('the example uses the first discipline that prints by default on a printer', () => {
  const picked = exampleDiscipline([
    usage('Plano QR', [], []),
    // Allowed on this printer, but the template's default printer is another one.
    usage('WS1', [{ id: 4, name: 'R200x150', main: false }], [{ id: 3, name: 'AS-T1', hall: 'DH26', project: 'XAI', template: 'R200x150' }]),
    usage('Printer Test 150', [{ id: 2, name: 'R150x150', main: true }], [
      { id: 7, name: '16K-EW-LS', hall: '8k&16k', project: 'Nscale', template: 'R150x150' },
      { id: 1, name: '8K-IBLFSP', hall: '8k&16k', project: 'Nscale', template: 'R150x150' },
    ], 12),
  ]);
  assert.deepEqual(picked, { id: 7, name: '16K-EW-LS', hall: '8k&16k', project: 'Nscale', printer: 'Printer Test 150', printerId: 12 });
});

test('without a discipline that can print there is no example discipline', () => {
  assert.equal(exampleDiscipline(null), null);
  assert.equal(exampleDiscipline([]), null);
  assert.equal(exampleDiscipline([usage('WS1', [{ id: 4, name: 'R200x150', main: true }], [])]), null);
  assert.equal(exampleDiscipline([usage('WS1', [{ id: 4, name: 'R200x150', main: false }],
    [{ id: 3, name: 'AS-T1', hall: 'DH26', project: 'XAI', template: 'R200x150' }])]), null);
});

test('the request example names the discipline in full and never contains a key', () => {
  const example = curlExample('http://172.16.15.9/api/v1/print',
    { id: 7, name: '16K-EW-LS', hall: '8k&16k', project: 'Nscale', printer: 'Printer Test 150', printerId: 12 });
  assert.equal(example, [
    'curl -X POST http://172.16.15.9/api/v1/print \\',
    '  -H "X-API-Key: $TDS_API_KEY" \\',
    '  -H "Content-Type: application/json" \\',
    `  -d '{`,
    `    "cable": "1.1",`,
    `    "project": "Nscale",`,
    `    "data_hall": "8k&16k",`,
    `    "discipline": "16K-EW-LS"`,
    `  }'`,
  ].join('\n'));
  // No line is so long that a narrow panel has to cut it.
  for (const line of example.split('\n')) assert.ok(line.length <= 60, line);
  assert.doesNotMatch(example, /tdsk_/);
});

test('without a real discipline the example says what to fill in', () => {
  const example = curlExample('http://172.16.15.9/api/v1/print', null);
  assert.match(example, /"project": "PROJECT",\n\s+"discipline": "DISCIPLINE"\n/);
  assert.doesNotMatch(example, /data_hall/);
  assert.match(example, /X-API-Key: \$TDS_API_KEY/);
});

test('names with quotes survive the shell and the JSON', () => {
  const example = curlExample('http://h/api/v1/print',
    { id: 1, name: `Tom's "A" row`, hall: 'DH\\1', project: 'P', printer: 'X', printerId: 1 });
  const body = /-d '(.*)'$/s.exec(example)[1];
  // What a POSIX shell hands to curl: '\'' closes, escapes and reopens the quote.
  const sent = body.replaceAll(`'\\''`, `'`);
  assert.deepEqual(JSON.parse(sent), { cable: '1.1', project: 'P', data_hall: 'DH\\1', discipline: `Tom's "A" row` });
  assert.equal(body.replaceAll(`'\\''`, '').includes(`'`), false);
});
