/**
 * What the Integrations page derives from GET /api/integrations
 * (src/data/integrationView.ts): the health of an integration, the rows of its
 * project assignments with the problems that make scoped printing fail, and
 * the small list edits applied after a create, enable, disable or revoke.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assignmentCounts, assignmentRows, filterAssignments, integrationFacts, integrationHealth, integrationLastUsed,
  pickSelection, printersByPurpose, unlinkedNote, withIntegration, withKey, withKeyEnabled, withoutKey,
} from '../src/data/integrationView.ts';

const NOW = Date.parse('2026-12-05T12:00:00Z');

const key = (over = {}) => ({
  id: 1, name: 'FloorHub scoped', prefix: 'tdsk_306a6fda', enabled: true,
  scopes: ['policy.read', 'policy.write', 'print'], created_at: '2026-11-04T22:31:32Z', last_used_at: null, ...over,
});
const rule = (printer_ids = [], default_printer_id = null) => ({ printer_ids, default_printer_id });
const policy = (over = {}) => ({
  external_project_id: '199d5565-cb50-44e7-a452-7d1353dfce6d', external_project_name: null, revision: 1,
  tds_project_id: 1, cable_labels: rule(), qr_labels: rule(), ...over,
});
const PRINTERS = [
  { id: 3, name: 'Plano QR', purposes: ['qr_labels'] },
  { id: 4, name: 'Plano QR Pallets', purposes: ['qr_labels'] },
  { id: 7, name: 'Printer Test 150', purposes: ['cable_labels'] },
  { id: 2, name: 'WS1', purposes: ['cable_labels'] },
  { id: 9, name: 'Old Zebra', purposes: [] },
];
const integration = (over = {}) => ({ id: 'a-1', name: 'FloorHub', keys: [], policies: [], printers: PRINTERS, ...over });
const PROJECTS = [{ id: 1, name: 'Nscale' }, { id: 2, name: 'XAI' }];

// ── health ───────────────────────────────────────────────────────────────────

test('the last use of an integration is the newest use of any of its keys', () => {
  assert.equal(integrationLastUsed(integration()), null);
  assert.equal(integrationLastUsed(integration({ keys: [key()] })), null);
  assert.equal(integrationLastUsed(integration({ keys: [
    key({ id: 1, last_used_at: '2026-11-22T16:29:32.992129+00:00' }),
    key({ id: 2, last_used_at: '2026-12-01T08:00:00' }),
    key({ id: 3, last_used_at: null }),
  ] })), '2026-12-01T08:00:00');
  assert.equal(integrationLastUsed(integration({ keys: [key({ last_used_at: 'garbage' })] })), null, 'an unreadable time is no time');
});

test('an integration that cannot authenticate is a warning that says what is missing', () => {
  assert.deepEqual(integrationHealth(integration(), NOW), {
    state: 'no_key', tone: 'warn', label: 'No key yet', detail: 'It can’t connect until a key is created.',
  });
  assert.deepEqual(integrationHealth(integration({ keys: [key({ enabled: false, last_used_at: '2026-12-01T08:00:00Z' })] }), NOW), {
    state: 'no_enabled_key', tone: 'warn', label: 'No enabled key', detail: 'It can’t connect until a key is enabled.',
  });
});

test('an integration with an enabled key is active, idle after 30 days, or never used', () => {
  assert.deepEqual(integrationHealth(integration({ keys: [key()] }), NOW), {
    state: 'never_used', tone: 'muted', label: 'Never used', detail: 'A key is enabled, but no request has arrived yet.',
  });
  assert.deepEqual(integrationHealth(integration({ keys: [key({ last_used_at: '2026-12-05T09:00:00Z' })] }), NOW), {
    state: 'active', tone: 'ok', label: 'Active', detail: 'Last used 3 hours ago',
  });
  assert.deepEqual(integrationHealth(integration({ keys: [key({ last_used_at: '2026-11-05T12:00:00Z' })] }), NOW), {
    state: 'active', tone: 'ok', label: 'Active', detail: 'Last used 1 month ago',
  }, 'exactly 30 days is not idle yet');
  assert.deepEqual(integrationHealth(integration({ keys: [key({ last_used_at: '2026-10-01T12:00:00Z' })] }), NOW), {
    state: 'idle', tone: 'muted', label: 'Idle', detail: 'Last used 2 months ago',
  });
});

test('a disabled key that was used still tells when the integration was last heard from', () => {
  const health = integrationHealth(integration({ keys: [
    key({ id: 1, enabled: true, last_used_at: null }),
    key({ id: 2, enabled: false, last_used_at: '2026-12-04T12:00:00Z' }),
  ] }), NOW);
  assert.equal(health.state, 'active');
  assert.equal(health.detail, 'Last used 1 day ago');
});

test('the facts line counts keys and projects in words', () => {
  assert.equal(integrationFacts(integration()), 'No keys · No projects');
  assert.equal(integrationFacts(integration({ keys: [key()], policies: [policy()] })), '1 key · 1 project');
  assert.equal(integrationFacts(integration({
    keys: [key({ id: 1 }), key({ id: 2, enabled: false }), key({ id: 3, enabled: false })],
    policies: [policy({ external_project_id: 'a' }), policy({ external_project_id: 'b' })],
  })), '3 keys, 1 enabled · 2 projects');
  assert.equal(integrationFacts(integration({ keys: [key({ enabled: false })] })), '1 key, none enabled · No projects');
});

test('the card names how many projects are not linked, and nothing when all are', () => {
  assert.equal(unlinkedNote(integration({ policies: [policy()] })), '');
  assert.equal(unlinkedNote(integration({ policies: [policy({ tds_project_id: null })] })), '1 project not linked');
  assert.equal(unlinkedNote(integration({ policies: [
    policy({ external_project_id: 'a', tds_project_id: null }), policy({ external_project_id: 'b', tds_project_id: null }),
  ] })), '2 projects not linked');
});

// ── project assignments ──────────────────────────────────────────────────────

test('an assignment row resolves the TDS project and the printers by name', () => {
  const [row] = assignmentRows(integration({ policies: [policy({
    external_project_name: 'Nscale Loughton', revision: 4, tds_project_id: 1,
    cable_labels: rule([2, 7], 7), qr_labels: rule([3, 4], null),
  })] }), PROJECTS);
  assert.deepEqual(row, {
    id: '199d5565-cb50-44e7-a452-7d1353dfce6d',
    title: 'Nscale Loughton',
    heading: 'Nscale Loughton',
    externalId: '199d5565-cb50-44e7-a452-7d1353dfce6d',
    revision: 4,
    project: { id: 1, name: 'Nscale', known: true },
    cable: [
      { id: 7, name: 'Printer Test 150', known: true, isDefault: true },
      { id: 2, name: 'WS1', known: true, isDefault: false },
    ],
    qr: [
      { id: 3, name: 'Plano QR', known: true, isDefault: false },
      { id: 4, name: 'Plano QR Pallets', known: true, isDefault: false },
    ],
    unbound: false,
    noCableDefault: false,
  });
});

test('a project FloorHub sent no name for keeps the tested fallback title', () => {
  const [row] = assignmentRows(integration({ policies: [policy()] }), PROJECTS);
  assert.equal(row.title, 'FloorHub project 199d5565-cb50-44e7-a452-7d1353dfce6d');
  assert.equal(row.externalId, null, 'the id is already in the title');
  // The row prints the id on its own line, so the heading is the title without it.
  assert.equal(row.heading, 'FloorHub project');
});

test('a project or printer the lists do not know is still shown, by number', () => {
  const [row] = assignmentRows(integration({ policies: [policy({ tds_project_id: 77, cable_labels: rule([2, 55], 55) })] }), PROJECTS);
  assert.deepEqual(row.project, { id: 77, name: 'Project #77', known: false });
  assert.deepEqual(row.cable, [
    { id: 55, name: 'Printer #55', known: false, isDefault: true },
    { id: 2, name: 'WS1', known: true, isDefault: false },
  ]);
});

test('the two problems that make scoped cable printing fail are flagged, as the overview flags them', () => {
  const rows = assignmentRows(integration({ policies: [
    policy({ external_project_id: 'a', tds_project_id: null, cable_labels: rule([2], 2) }),
    policy({ external_project_id: 'b', tds_project_id: 1, cable_labels: rule([2, 7], null) }),
    // QR only: there is no cable printer to default to, so nothing is missing.
    policy({ external_project_id: 'c', tds_project_id: 1, cable_labels: rule([], null), qr_labels: rule([3], null) }),
    policy({ external_project_id: 'd', tds_project_id: null, cable_labels: rule([7], null) }),
  ] }), PROJECTS);
  const flags = Object.fromEntries(rows.map(row => [row.id, [row.unbound, row.noCableDefault]]));
  assert.deepEqual(flags, { a: [true, false], b: [false, true], c: [false, false], d: [true, true] });
  assert.equal(rows.find(row => row.id === 'a').project, null);
  assert.deepEqual(assignmentCounts(rows), { all: 4, unbound: 2, no_default: 2 });
});

test('assignments are sorted by name, named projects first, whatever order the server sends', () => {
  const rows = assignmentRows(integration({ policies: [
    policy({ external_project_id: 'ffff', external_project_name: null }),
    policy({ external_project_id: 'cccc', external_project_name: 'nscale Loughton 10' }),
    policy({ external_project_id: 'aaaa', external_project_name: null }),
    policy({ external_project_id: 'bbbb', external_project_name: 'Nscale Loughton 2' }),
    policy({ external_project_id: 'dddd', external_project_name: 'Barstow' }),
  ] }), PROJECTS);
  assert.deepEqual(rows.map(row => row.id), ['dddd', 'bbbb', 'cccc', 'aaaa', 'ffff']);
});

test('the filter matches every word against the project, its id, the TDS project and the printers', () => {
  const rows = assignmentRows(integration({ policies: [
    policy({ external_project_id: 'aaaa-1111', external_project_name: 'Nscale Loughton', tds_project_id: 1, cable_labels: rule([2], null) }),
    policy({ external_project_id: 'bbbb-2222', external_project_name: 'Starbase', tds_project_id: 2, cable_labels: rule([7], 7), qr_labels: rule([4], 4) }),
    policy({ external_project_id: 'cccc-3333', external_project_name: null, tds_project_id: null }),
  ] }), PROJECTS);
  const ids = (query, filter = 'all') => filterAssignments(rows, query, filter).map(row => row.id);
  assert.deepEqual(ids(''), ['aaaa-1111', 'bbbb-2222', 'cccc-3333']);
  assert.deepEqual(ids('  LOUGH  '), ['aaaa-1111']);
  assert.deepEqual(ids('xai'), ['bbbb-2222'], 'the linked TDS project');
  assert.deepEqual(ids('pallets'), ['bbbb-2222'], 'a printer');
  assert.deepEqual(ids('3333'), ['cccc-3333'], 'the external id');
  assert.deepEqual(ids('nscale ws1'), ['aaaa-1111'], 'every word has to match');
  assert.deepEqual(ids('nscale pallets'), []);
  assert.deepEqual(ids('', 'unbound'), ['cccc-3333']);
  assert.deepEqual(ids('', 'no_default'), ['aaaa-1111']);
  assert.deepEqual(ids('star', 'no_default'), []);
});

// ── printers ─────────────────────────────────────────────────────────────────

test('printers are grouped by what an integration can print on them', () => {
  assert.deepEqual(printersByPurpose(PRINTERS), [
    { purpose: 'cable_labels', label: 'Cable labels', printers: [PRINTERS[2], PRINTERS[3]] },
    { purpose: 'qr_labels', label: 'QR labels', printers: [PRINTERS[0], PRINTERS[1]] },
    { purpose: 'none', label: 'No supported print type', printers: [PRINTERS[4]] },
  ]);
  assert.deepEqual(printersByPurpose([PRINTERS[0]]), [{ purpose: 'qr_labels', label: 'QR labels', printers: [PRINTERS[0]] }]);
  assert.deepEqual(printersByPurpose([]), []);
});

// ── the list after a change ──────────────────────────────────────────────────

test('a reload keeps the selected integration while it exists, otherwise the first one', () => {
  const list = [{ id: 'a' }, { id: 'b' }];
  assert.equal(pickSelection(list, 'b'), 'b');
  assert.equal(pickSelection(list, 'gone'), 'a');
  assert.equal(pickSelection(list, ''), 'a');
  assert.equal(pickSelection([], 'b'), '');
});

test('a created integration joins the list in name order, with the shared printer list', () => {
  const before = [integration({ id: 'a', name: 'FloorHub' }), integration({ id: 'c', name: 'Zeta' })];
  const after = withIntegration(before, { id: 'b', name: 'Mid' });
  assert.deepEqual(after.map(item => item.id), ['a', 'b', 'c']);
  assert.deepEqual(after[1], { id: 'b', name: 'Mid', keys: [], policies: [], printers: PRINTERS });
  assert.equal(before.length, 2, 'the list in hand is not changed');
  assert.deepEqual(withIntegration([], { id: 'b', name: 'First' }), [{ id: 'b', name: 'First', keys: [], policies: [], printers: [] }]);
  assert.deepEqual(withIntegration(before, { id: 'a', name: 'FloorHub' }).map(item => item.id), ['a', 'c'], 'never twice');
});

test('a created key goes first in its integration; other integrations are untouched', () => {
  const before = [integration({ id: 'a', keys: [key({ id: 1 })] }), integration({ id: 'b', keys: [] })];
  const after = withKey(before, 'a', key({ id: 2, name: 'Rotated' }));
  assert.deepEqual(after[0].keys.map(item => item.id), [2, 1]);
  assert.equal(after[1], before[1]);
  assert.deepEqual(before[0].keys.map(item => item.id), [1]);
  assert.deepEqual(withKey(after, 'a', key({ id: 2, name: 'Rotated' }))[0].keys.map(item => item.id), [2, 1], 'never twice');
});

test('enabling, disabling and revoking a key edit only that key', () => {
  const before = [integration({ id: 'a', keys: [key({ id: 1 }), key({ id: 2 })] }), integration({ id: 'b', keys: [key({ id: 3 })] })];
  const disabled = withKeyEnabled(before, 2, false);
  assert.deepEqual(disabled[0].keys.map(item => item.enabled), [true, false]);
  assert.equal(disabled[1], before[1]);
  assert.equal(before[0].keys[1].enabled, true);
  const revoked = withoutKey(before, 3);
  assert.deepEqual(revoked.map(item => item.keys.map(k => k.id)), [[1, 2], []]);
  assert.equal(revoked[0], before[0]);
});
