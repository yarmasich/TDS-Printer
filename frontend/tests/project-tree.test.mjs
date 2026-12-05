/**
 * The Projects page's pure logic (src/data/projectTree.ts): what a discipline
 * is missing, how that rolls up to its hall and project, what a search or the
 * "Needs attention" filter leaves on screen, which branches are open, and
 * what a delete will take with it.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  blockedDeleteAdvice, buildTree, deletionImpact, deletionQuestion, disciplineChips, disciplineIssues, filterTree,
  isHallOpen, isProjectOpen, issueTotals, locateDiscipline, needsAttention, parseExpansion, plural, pruneExpansion,
  rollUpChips, serializeExpansion, stationsLimitedTo, trunkRoles, SMALL_TREE,
} from '../src/data/projectTree.ts';

const projects = [{ id: 1, name: 'Nscale', require_rfid: false }, { id: 2, name: 'XAI', require_rfid: true }];
const halls = [
  { id: 1, project_id: 1, name: '8k&16k' },
  { id: 2, project_id: 2, name: 'DH26' },
  { id: 3, project_id: 2, name: 'DH27' },
];
const d = (id, name, hall, extra = {}) => ({
  id, name, data_hall_id: hall, data_hall_name: '', template_id: 1, template_name: 'R150x150', printer_id: 7,
  printer_ids: [7], printer_name: 'Printer Test 150', color: 'FFFFFF', label_count: 100, bundle_mode: false,
  trunk_discipline_id: null, trunk_discipline_name: null, missing_trunk_count: 0, ...extra,
});
const legs = d(7, '16K-EW-LS', 1, { trunk_discipline_id: 6, label_count: 36864, missing_trunk_count: 896 });
const trunks = d(6, '16K-EW-LS-Trunk', 1, { template_id: 3, template_name: 'S200X400VATY', printer_id: 2, printer_name: 'WS1', label_count: 1025 });
const plain = d(1, '8K-IBLFSP', 1, { label_count: 9574 });
const ast1 = d(3, 'AS-T1', 2, { template_id: 2, template_name: 'R200x150', printer_id: 1, printer_ids: [1, 5, 6], printer_name: 'XAI' });
const gpu = d(4, 'GPU-MS', 2, { label_count: 0 });
const unbound = d(9, 'New-row', 2, { template_id: null, template_name: null, printer_id: null, printer_ids: [], printer_name: null, bundle_mode: true });
const all = [legs, trunks, plain, ast1, gpu, unbound];

const names = (tree) => tree.map((p) => [p.project.name, p.halls.map((h) => [h.hall.name, h.disciplines.map((x) => x.name)])]);

test('counts are grouped and agree in number with their noun', () => {
  assert.equal(plural(1, 'hall'), '1 hall');
  assert.equal(plural(0, 'hall'), '0 halls');
  assert.equal(plural(36864, 'label'), '36,864 labels');
  assert.equal(plural(2, 'discipline'), '2 disciplines');
});

test('a discipline is flagged for exactly what stops or limits its printing', () => {
  assert.deepEqual(disciplineIssues(plain), []);
  assert.deepEqual(disciplineIssues(unbound), ['no-template']);              // no template: the printer question does not arise
  assert.deepEqual(disciplineIssues(d(1, 'x', 1, { printer_id: null, printer_ids: [] })), ['no-printer']);
  assert.deepEqual(disciplineIssues(gpu), ['no-labels']);
  assert.deepEqual(disciplineIssues(legs), ['missing-trunk']);
  assert.deepEqual(disciplineIssues(d(1, 'x', 1, { template_id: null, label_count: 0 })), ['no-template', 'no-labels']);
  assert.equal(needsAttention(plain), false);
  assert.equal(needsAttention(gpu), true);
});

test('legs and trunks are told apart by who links whom', () => {
  const roles = trunkRoles(all);
  assert.equal(roles.get(7).role, 'legs');
  assert.equal(roles.get(6).role, 'trunks');
  assert.deepEqual(roles.get(6).legs.map((x) => x.name), ['16K-EW-LS']);
  assert.equal(roles.get(1), undefined);
});

test('row chips: the role first, then facts, then problems with their tone', () => {
  assert.deepEqual(disciplineChips(plain, null), []);
  assert.deepEqual(disciplineChips(legs, 'legs').map((c) => [c.tone, c.label]),
    [['info', 'Legs'], ['warn', '896 without Trunk#']]);
  // A role is a fact about the discipline, not its state: green is kept for "works".
  assert.deepEqual(disciplineChips(trunks, 'trunks').map((c) => [c.tone, c.label]), [['info', 'Trunks']]);
  assert.deepEqual(disciplineChips(unbound, null).map((c) => [c.tone, c.label]),
    [['info', 'Bundle'], ['warn', 'No template']]);
  assert.deepEqual(disciplineChips(gpu, null).map((c) => [c.tone, c.label]), [['warn', 'No labels']]);
  assert.deepEqual(disciplineChips(d(1, 'x', 1, { printer_id: null, printer_ids: [] }), null).map((c) => c.label), ['No printer']);
  // Every chip explains itself to a pointer and a screen reader alike.
  for (const chip of [...disciplineChips(legs, 'legs'), ...disciplineChips(unbound, null), ...disciplineChips(gpu, null)]) {
    assert.ok(chip.key && chip.title, chip.label);
  }
});

test('problems roll up to the hall and the project as counts', () => {
  const totals = issueTotals(all);
  assert.deepEqual(totals, { noTemplate: 1, noPrinter: 0, noLabels: 1, missingTrunk: 1, missingTrunkLabels: 896, attention: 3 });
  assert.deepEqual(rollUpChips(totals).map((c) => [c.tone, c.label]), [
    ['warn', '1 without template'], ['warn', '1 without labels'], ['warn', '896 labels without Trunk#'],
  ]);
  assert.deepEqual(rollUpChips(issueTotals([plain, trunks])), []);
  assert.equal(rollUpChips(issueTotals([d(1, 'a', 1, { printer_id: null, printer_ids: [] })]))[0].label, '1 without printer');
});

test('the tree keeps the server order and counts what hangs under each branch', () => {
  const tree = buildTree(projects, halls, all);
  assert.deepEqual(names(tree), [
    ['Nscale', [['8k&16k', ['16K-EW-LS', '16K-EW-LS-Trunk', '8K-IBLFSP']]]],
    ['XAI', [['DH26', ['AS-T1', 'GPU-MS', 'New-row']], ['DH27', []]]],
  ]);
  const [nscale, xai] = tree;
  assert.equal(nscale.labels, 36864 + 1025 + 9574);
  assert.equal(nscale.total, 3);
  assert.equal(nscale.halls[0].total, 3);
  assert.equal(nscale.totals.missingTrunkLabels, 896);
  assert.equal(xai.total, 3);
  assert.equal(xai.hallTotal, 2);
  assert.equal(xai.halls[1].total, 0);
  assert.equal(xai.totals.attention, 2);
  // A hall of a project this session cannot see has nowhere to hang.
  assert.deepEqual(names(buildTree([projects[0]], halls, all)).map(([name]) => name), ['Nscale']);
});

test('no filter shows everything', () => {
  const tree = buildTree(projects, halls, all);
  assert.deepEqual(names(filterTree(tree, { query: '  ', attentionOnly: false })), names(tree));
});

test('a search keeps the matching disciplines and the branches above them', () => {
  const tree = buildTree(projects, halls, all);
  const found = filterTree(tree, { query: 'gpu', attentionOnly: false });
  assert.deepEqual(names(found), [['XAI', [['DH26', ['GPU-MS']]]]]);
  // The headers can still say how much is hidden.
  assert.equal(found[0].halls[0].total, 3);
  assert.equal(found[0].total, 3);
  assert.equal(found[0].hallTotal, 2);
});

test('a search never splits legs from their trunk discipline', () => {
  const tree = buildTree(projects, halls, all);
  assert.deepEqual(names(filterTree(tree, { query: 'ls-trunk', attentionOnly: false })),
    [['Nscale', [['8k&16k', ['16K-EW-LS', '16K-EW-LS-Trunk']]]]]);
  assert.deepEqual(names(filterTree(tree, { query: 's200x400', attentionOnly: false })),
    [['Nscale', [['8k&16k', ['16K-EW-LS', '16K-EW-LS-Trunk']]]]]);
});

test('a hall or project that matches is shown whole', () => {
  const tree = buildTree(projects, halls, all);
  assert.deepEqual(names(filterTree(tree, { query: 'dh27', attentionOnly: false })), [['XAI', [['DH27', []]]]]);
  assert.deepEqual(names(filterTree(tree, { query: 'NSCALE', attentionOnly: false })), [names(tree)[0]]);
});

test('several words narrow down the path; template and printer names are searched too', () => {
  const tree = buildTree(projects, halls, all);
  assert.deepEqual(names(filterTree(tree, { query: 'xai as-t', attentionOnly: false })), [['XAI', [['DH26', ['AS-T1']]]]]);
  assert.deepEqual(names(filterTree(tree, { query: 'r200x150', attentionOnly: false })), [['XAI', [['DH26', ['AS-T1']]]]]);
  assert.deepEqual(names(filterTree(tree, { query: 'ws1', attentionOnly: false })),
    [['Nscale', [['8k&16k', ['16K-EW-LS', '16K-EW-LS-Trunk']]]]]);
  assert.deepEqual(filterTree(tree, { query: 'nothing here', attentionOnly: false }), []);
});

test('"needs attention" leaves only what needs it, and combines with a search', () => {
  const tree = buildTree(projects, halls, all);
  assert.deepEqual(names(filterTree(tree, { query: '', attentionOnly: true })), [
    ['Nscale', [['8k&16k', ['16K-EW-LS', '16K-EW-LS-Trunk']]]],     // the trunk rides along with its legs
    ['XAI', [['DH26', ['GPU-MS', 'New-row']]]],                       // the empty hall DH27 is not a discipline problem
  ]);
  assert.deepEqual(names(filterTree(tree, { query: 'xai', attentionOnly: true })), [['XAI', [['DH26', ['GPU-MS', 'New-row']]]]]);
});

test('branches are open by default while the tree is small, and a choice is remembered', () => {
  const blank = parseExpansion(null);
  assert.equal(isProjectOpen(blank, 1), true);
  assert.equal(isHallOpen(blank, 1, SMALL_TREE), true);
  assert.equal(isHallOpen(blank, 1, SMALL_TREE + 1), false);        // a long tree starts as an outline
  const chosen = parseExpansion(serializeExpansion({ projects: { 1: false }, halls: { 1: true, 2: false } }));
  assert.equal(isProjectOpen(chosen, 1), false);
  assert.equal(isProjectOpen(chosen, 2), true);
  assert.equal(isHallOpen(chosen, 1, 500), true);
  assert.equal(isHallOpen(chosen, 2, 3), false);
});

test('stored expansion survives junk and forgets what no longer exists', () => {
  for (const raw of ['', 'not json', '[]', '{"projects":7}', '{"halls":{"x":"y"}}', 'null']) {
    assert.deepEqual(parseExpansion(raw), { projects: {}, halls: {} }, raw);
  }
  assert.deepEqual(parseExpansion('{"projects":{"1":false,"oops":true},"halls":{"2":true,"3":"yes"}}'),
    { projects: { 1: false }, halls: { 2: true } });
  assert.deepEqual(pruneExpansion({ projects: { 1: false, 9: false }, halls: { 2: true, 8: false } }, [1, 2], [2, 3]),
    { projects: { 1: false }, halls: { 2: true } });
});

test('a discipline is located by its hall and project', () => {
  assert.deepEqual(locateDiscipline(4, halls, all), { projectId: 2, hallId: 2 });
  assert.equal(locateDiscipline(404, halls, all), null);
  assert.equal(locateDiscipline(4, [], all), null);
});

test('a delete says what goes with it', () => {
  assert.deepEqual(deletionImpact('project', 2, halls, all), { halls: 2, disciplines: 3, labels: 200, unlinked: [] });
  assert.deepEqual(deletionImpact('hall', 1, halls, all), { halls: 1, disciplines: 3, labels: 47463, unlinked: [] });
  assert.deepEqual(deletionImpact('discipline', 6, halls, all), { halls: 0, disciplines: 1, labels: 1025, unlinked: ['16K-EW-LS'] });

  const project = deletionQuestion('project', 'XAI', deletionImpact('project', 2, halls, all));
  assert.equal(project.header, 'Delete project?');
  assert.equal(project.acceptLabel, 'Delete project');
  assert.match(project.message, /“XAI”/);
  assert.match(project.message, /· 2 halls\n· 3 disciplines\n· 200 labels and their imported files/);
  assert.match(project.message, /cannot be undone/);

  const hall = deletionQuestion('hall', '8k&16k', deletionImpact('hall', 1, halls, all));
  assert.equal(hall.header, 'Delete hall?');
  assert.equal(hall.acceptLabel, 'Delete hall');
  assert.match(hall.message, /· 3 disciplines\n· 47,463 labels and their imported files/);
  assert.ok(!hall.message.includes('1 hall'));

  const trunk = deletionQuestion('discipline', '16K-EW-LS-Trunk', deletionImpact('discipline', 6, halls, all));
  assert.equal(trunk.header, 'Delete discipline?');
  assert.equal(trunk.acceptLabel, 'Delete discipline');
  assert.match(trunk.message, /· 1,025 labels and their imported files/);
  assert.match(trunk.message, /16K-EW-LS loses its trunk labels/);
  assert.ok(!trunk.message.includes('disciplines'), 'a single discipline is not counted back to the admin');

  const empty = deletionQuestion('discipline', 'GPU-MS', deletionImpact('discipline', 4, halls, all));
  assert.match(empty.message, /has no labels/);
  const bare = deletionQuestion('project', 'Empty', { halls: 0, disciplines: 0, labels: 0, unlinked: [] });
  assert.match(bare.message, /has no halls/);
});

test('stations limited to a project are known before the delete is sent', () => {
  const stations = [
    { id: 1, display_name: 'Test', projects: [] },
    { id: 2, display_name: 'Plano1', projects: [{ id: 2, name: 'XAI' }] },
    { id: 3, display_name: 'Desk2', projects: [{ id: 1, name: 'Nscale' }, { id: 2, name: 'XAI' }] },
  ];
  assert.deepEqual(stationsLimitedTo(2, stations).map((s) => s.display_name), ['Plano1', 'Desk2']);
  assert.deepEqual(stationsLimitedTo(7, stations), []);
});

test('a hall or project held by a print job is told the way out', () => {
  const held = 'Labels belong to an active or uncertain print job (1 printing, 2 uncertain).';
  assert.match(blockedDeleteAdvice('hall', held), /1 printing, 2 uncertain/);
  assert.match(blockedDeleteAdvice('hall', held), /Delete its disciplines one at a time/);
  assert.match(blockedDeleteAdvice('project', held), /Delete its disciplines one at a time/);
  // Anything else is passed on as the server said it.
  assert.equal(blockedDeleteAdvice('project', 'Station Plano1 is limited to this project; change its projects first'),
    'Station Plano1 is limited to this project; change its projects first');
  assert.equal(blockedDeleteAdvice('discipline', held), held);
});
