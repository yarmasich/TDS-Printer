/**
 * The admin navigation model: the section registry and hash grammar
 * (src/data/adminNav.ts), the store every link, tile and palette entry goes
 * through (src/stores/adminNav.ts), the composable a section uses to receive
 * its target (src/composables/adminTarget.ts) and the danger confirmation
 * sections call before a destructive request (src/composables/adminConfirm.ts).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {createPinia, setActivePinia} from 'pinia';
import {KeepAlive, createRenderer, defineComponent, h, nextTick, ref} from 'vue';
import ConfirmationEventBus from 'primevue/confirmationeventbus';
import {
  ADMIN_GROUPS, ADMIN_SECTIONS, DEFAULT_ADMIN_SECTION, adminDocumentTitle, adminSection,
  adminTargetsEqual, formatAdminHash, isAdminSectionKey, navigationAddsHistoryEntry, parseAdminHash,
} from '../src/data/adminNav.ts';
import {useAdminNav} from '../src/stores/adminNav.ts';
import {useAdminTarget} from '../src/composables/adminTarget.ts';
import {confirmAction, confirmDanger, dismissConfirm} from '../src/composables/adminConfirm.ts';

// ── registry ────────────────────────────────────────────────────────────────

test('sections follow the information architecture: order, labels and icons', () => {
  assert.deepEqual(ADMIN_SECTIONS.map(s => [s.group, s.key, s.label, s.icon]), [
    [null, 'overview', 'Overview', 'pi pi-th-large'],
    ['setup', 'printers', 'Printers', 'pi pi-print'],
    ['setup', 'templates', 'Templates', 'pi pi-tags'],
    ['setup', 'projects', 'Projects', 'pi pi-sitemap'],
    ['setup', 'stations', 'Stations', 'pi pi-desktop'],
    ['setup', 'lists', 'Operators & reasons', 'pi pi-users'],
    ['labels', 'import', 'Import', 'pi pi-upload'],
    ['labels', 'qr-labels', 'QR labels', 'pi pi-qrcode'],
    ['activity', 'history', 'Print history', 'pi pi-history'],
    ['system', 'integrations', 'Integrations', 'pi pi-share-alt'],
    ['system', 'api-keys', 'Legacy API keys', 'pi pi-key'],
  ]);
});

test('groups list their sections in rail order, Overview first and unlabelled', () => {
  assert.deepEqual(ADMIN_GROUPS.map(g => [g.key, g.label, g.sections.map(s => s.key)]), [
    [null, null, ['overview']],
    ['setup', 'Setup', ['printers', 'templates', 'projects', 'stations', 'lists']],
    ['labels', 'Labels', ['import', 'qr-labels']],
    ['activity', 'Activity', ['history']],
    ['system', 'System', ['integrations', 'api-keys']],
  ]);
  // The grouped view and the flat list are the same objects in the same order.
  assert.deepEqual(ADMIN_GROUPS.flatMap(g => g.sections), [...ADMIN_SECTIONS]);
});

test('keys are unique, and lookups reject anything that is not a key', () => {
  const keys = ADMIN_SECTIONS.map(s => s.key);
  assert.equal(new Set(keys).size, keys.length);
  assert.equal(DEFAULT_ADMIN_SECTION, 'overview');
  assert.equal(isAdminSectionKey('qr-labels'), true);
  assert.equal(isAdminSectionKey('Printers'), false);
  assert.equal(isAdminSectionKey('toString'), false, 'an Object.prototype name is not a section');
  assert.equal(isAdminSectionKey(7), false);
  assert.equal(adminSection('lists').label, 'Operators & reasons');
  assert.equal(adminDocumentTitle('history'), 'Print history — TDS Printer');
});

// ── hash grammar ────────────────────────────────────────────────────────────

test('a bare /admin opens Overview', () => {
  assert.deepEqual(parseAdminHash(''), {section: 'overview'});
  assert.deepEqual(parseAdminHash('#'), {section: 'overview'});
  assert.deepEqual(parseAdminHash(undefined), {section: 'overview'});
});

test('the ten keys that existed before the redesign still resolve as bare hashes', () => {
  for (const key of ['stations', 'printers', 'qr-labels', 'templates', 'projects', 'import', 'lists', 'integrations', 'api-keys', 'history']) {
    assert.deepEqual(parseAdminHash('#' + key), {section: key}, key);
    assert.deepEqual(parseAdminHash(key), {section: key}, key + ' without the #');
  }
});

test('an unknown key falls back to Overview and carries nothing over', () => {
  assert.deepEqual(parseAdminHash('#nope'), {section: 'overview'});
  assert.deepEqual(parseAdminHash('#nope/7?status=error'), {section: 'overview'});
  assert.deepEqual(parseAdminHash('#Printers'), {section: 'overview'}, 'keys are case sensitive');
  assert.deepEqual(parseAdminHash('#constructor'), {section: 'overview'});
  assert.deepEqual(parseAdminHash('#/printers'), {section: 'overview'});
});

test('#key/id focuses one entity; the id is a number when it is numeric', () => {
  assert.deepEqual(parseAdminHash('#printers/7'), {section: 'printers', id: 7});
  assert.deepEqual(parseAdminHash('#projects/0041'), {section: 'projects', id: 41});
  assert.deepEqual(parseAdminHash('#integrations/floorhub'), {section: 'integrations', id: 'floorhub'});
  assert.deepEqual(parseAdminHash('#integrations/a%20b%2Fc'), {section: 'integrations', id: 'a b/c'});
  assert.deepEqual(parseAdminHash('#templates/12abc'), {section: 'templates', id: '12abc'});
  assert.deepEqual(parseAdminHash('#templates/-3'), {section: 'templates', id: '-3'});
  assert.deepEqual(
    parseAdminHash('#templates/99999999999999999999'), {section: 'templates', id: '99999999999999999999'},
    'a number too large to be exact stays text',
  );
});

test('#key/new opens the create form', () => {
  assert.deepEqual(parseAdminHash('#printers/new'), {section: 'printers', action: 'create'});
  assert.deepEqual(parseAdminHash('#import/new?project=3'), {section: 'import', action: 'create', params: {project: '3'}});
});

test('section parameters come from the query part and stay text', () => {
  assert.deepEqual(parseAdminHash('#history?status=error'), {section: 'history', params: {status: 'error'}});
  assert.deepEqual(parseAdminHash('#qr-labels?printer=7'), {section: 'qr-labels', params: {printer: '7'}});
  assert.deepEqual(
    parseAdminHash('#import?project=3&discipline=41'),
    {section: 'import', params: {project: '3', discipline: '41'}},
  );
  assert.deepEqual(
    parseAdminHash('#history/12?operator=Olena%20K.&station=007'),
    {section: 'history', id: 12, params: {operator: 'Olena K.', station: '007'}},
  );
  assert.deepEqual(parseAdminHash('#history?'), {section: 'history'}, 'an empty query adds no params');
  assert.deepEqual(parseAdminHash('#history?=x&status='), {section: 'history'}, 'a nameless or empty param says nothing');
  assert.deepEqual(parseAdminHash('#history?status=ok&status=error'), {section: 'history', params: {status: 'error'}});
});

test('sloppy hashes are read leniently rather than dropped', () => {
  assert.deepEqual(parseAdminHash('#printers/'), {section: 'printers'});
  assert.deepEqual(parseAdminHash('#printers/7/'), {section: 'printers', id: 7});
  assert.deepEqual(parseAdminHash('#printers/7/extra'), {section: 'printers', id: 7});
  assert.deepEqual(parseAdminHash('#printers/%E0%A4%A'), {section: 'printers', id: '%E0%A4%A'}, 'bad escapes do not throw');
  assert.deepEqual(parseAdminHash('#history?__proto__=x'), {section: 'history', params: {['__proto__']: 'x'}});
  assert.equal(Object.getPrototypeOf(parseAdminHash('#history?__proto__=x').params), Object.prototype);
});

test('formatAdminHash writes the grammar', () => {
  assert.equal(formatAdminHash({section: 'overview'}), '#overview');
  assert.equal(formatAdminHash({section: 'printers', id: 7}), '#printers/7');
  assert.equal(formatAdminHash({section: 'printers', action: 'create'}), '#printers/new');
  assert.equal(formatAdminHash({section: 'history', params: {status: 'error'}}), '#history?status=error');
  assert.equal(formatAdminHash({section: 'qr-labels', params: {printer: 7}}), '#qr-labels?printer=7');
  assert.equal(
    formatAdminHash({section: 'import', params: {project: 3, discipline: 41}}),
    '#import?project=3&discipline=41',
  );
  assert.equal(
    formatAdminHash({section: 'integrations', id: 'a b/c', params: {q: 'x&y=z'}}),
    '#integrations/a%20b%2Fc?q=x%26y%3Dz',
  );
});

test('formatAdminHash leaves out what carries no information', () => {
  assert.equal(formatAdminHash({section: 'history', params: {}}), '#history');
  assert.equal(formatAdminHash({section: 'history', params: {status: undefined, project: null}}), '#history');
  assert.equal(formatAdminHash({section: 'history', id: ''}), '#history');
  assert.equal(formatAdminHash({section: 'history', id: undefined, action: undefined}), '#history');
  // "create" has no entity yet, so an id alongside it is dropped.
  assert.equal(formatAdminHash({section: 'printers', id: 7, action: 'create'}), '#printers/new');
  assert.equal(formatAdminHash({section: 'nope'}), '#overview', 'an unknown section formats as Overview');
});

test('every target survives format then parse', () => {
  const targets = [
    {section: 'overview'},
    {section: 'printers', id: 7},
    {section: 'printers', action: 'create'},
    {section: 'integrations', id: 'floor hub/eu'},
    {section: 'history', params: {status: 'error', operator: 'Olena K.'}},
    {section: 'import', action: 'create', params: {project: '3', discipline: '41'}},
    {section: 'projects', id: 41, params: {q: 'a&b=c#d'}},
    {section: 'qr-labels', params: {printer: '7'}},
  ];
  for (const target of targets) {
    assert.deepEqual(parseAdminHash(formatAdminHash(target)), target, formatAdminHash(target));
  }
  for (const section of ADMIN_SECTIONS) {
    assert.deepEqual(parseAdminHash(formatAdminHash({section: section.key})), {section: section.key});
  }
});

test('every hash survives parse then format', () => {
  for (const hash of ['#overview', '#printers/7', '#templates/new', '#history?status=error', '#import/new?project=3&discipline=41', '#integrations/floorhub?tab=keys']) {
    assert.equal(formatAdminHash(parseAdminHash(hash)), hash);
  }
});

test('two targets are equal when they address the same place', () => {
  assert.equal(adminTargetsEqual({section: 'printers', id: 7}, {section: 'printers', id: '7'}), true);
  assert.equal(adminTargetsEqual({section: 'history', params: {}}, {section: 'history'}), true);
  assert.equal(adminTargetsEqual({section: 'qr-labels', params: {printer: 7}}, {section: 'qr-labels', params: {printer: '7'}}), true);
  assert.equal(
    adminTargetsEqual({section: 'import', params: {project: 3, discipline: 41}}, {section: 'import', params: {discipline: 41, project: 3}}),
    true, 'param order is not part of the address',
  );
  assert.equal(adminTargetsEqual({section: 'printers', id: 7}, {section: 'printers', id: 8}), false);
  assert.equal(adminTargetsEqual({section: 'printers'}, {section: 'printers', action: 'create'}), false);
});

// ── history entries ─────────────────────────────────────────────────────────

test('a new place gets its own history entry, so Back returns from it', () => {
  assert.equal(navigationAddsHistoryEntry({section: 'overview'}, 'overview', {section: 'stations'}), true);
  assert.equal(navigationAddsHistoryEntry({section: 'stations'}, 'stations', {section: 'stations', id: 4}), true,
    'a link to one entity is a place');
  assert.equal(navigationAddsHistoryEntry({section: 'history'}, 'history', {section: 'history', params: {status: 'error'}}), true);
  assert.equal(navigationAddsHistoryEntry({section: 'overview'}, 'overview', {section: 'stations', action: 'create'}), true,
    'a create link from another section also changes the section, and Back must return to where it came from');
});

test('nothing is written when the address already says where we are going', () => {
  // Back, Forward and a typed hash have moved the address before the shell hears of it.
  assert.equal(navigationAddsHistoryEntry({section: 'printers', id: 7}, 'overview', {section: 'printers', id: 7}), false);
  assert.equal(navigationAddsHistoryEntry({section: 'stations', action: 'create'}, 'stations', {section: 'stations', action: 'create'}), false);
  // The bare /admin that Overview answers to.
  assert.equal(navigationAddsHistoryEntry(parseAdminHash(''), 'overview', {section: 'overview'}), false);
});

test('a create command for the section already on screen adds no entry', () => {
  // "Add station" from the palette on #stations: the section takes the command
  // and the address settles on #stations again, so an entry would only be a
  // copy of the one before it, and the next Back would seem to do nothing.
  assert.equal(navigationAddsHistoryEntry({section: 'stations'}, 'stations', {section: 'stations', action: 'create'}), false);
  assert.equal(navigationAddsHistoryEntry({section: 'stations', id: 4}, 'stations', {section: 'stations', action: 'create'}), false);
  assert.equal(
    navigationAddsHistoryEntry({section: 'import'}, 'import', {section: 'import', action: 'create', params: {project: '3'}}), false,
  );
});

test('the section on screen asked for again keeps the address it writes for itself, with no copy entry', () => {
  // Grouped Printers writes `?group=project` into its address. The rail's "Printers" asks for the bare
  // section; the page goes on showing the groups and writes the parameter straight back, so a new entry
  // would copy the one before it and the next Back would seem to do nothing.
  assert.equal(navigationAddsHistoryEntry({section: 'printers', params: {group: 'project'}}, 'printers', {section: 'printers'}), false);
  // From another section it is a section change, which Back must undo.
  assert.equal(navigationAddsHistoryEntry({section: 'templates'}, 'templates', {section: 'printers'}), true);
  // A parameter the section does not write back stays a place of its own, as before.
  assert.equal(
    navigationAddsHistoryEntry({section: 'printers', params: {filter: 'qr', group: 'project'}}, 'printers', {section: 'printers'}), true,
  );
  assert.equal(navigationAddsHistoryEntry({section: 'history', params: {status: 'error'}}, 'history', {section: 'history'}), true);
  // A link to one printer is a place; leaving it for the list is a step Back undoes.
  assert.equal(navigationAddsHistoryEntry({section: 'printers', id: 7, params: {group: 'project'}}, 'printers', {section: 'printers'}), true);
  // A request (an id, a create, parameters) is a navigation of its own.
  assert.equal(
    navigationAddsHistoryEntry({section: 'printers', params: {group: 'project'}}, 'printers', {section: 'printers', id: 7}), true,
  );
  assert.equal(
    navigationAddsHistoryEntry({section: 'printers', params: {group: 'project'}}, 'printers', {section: 'printers', params: {filter: 'qr'}}),
    true,
  );
});

test('leaving the kit gallery always writes the section into the address', () => {
  assert.equal(navigationAddsHistoryEntry(null, null, {section: 'overview'}), true);
  assert.equal(navigationAddsHistoryEntry(null, null, {section: 'printers', action: 'create'}), true);
});

// ── store ───────────────────────────────────────────────────────────────────

function freshNav() {
  setActivePinia(createPinia());
  return useAdminNav();
}

test('the store starts on Overview with nothing pending, and builds hrefs', () => {
  const nav = freshNav();
  assert.deepEqual(nav.current, {section: 'overview'});
  assert.equal(nav.pending, null);
  assert.equal(nav.href({section: 'printers', id: 7}), '#printers/7');
  assert.equal(nav.href({section: 'qr-labels', params: {printer: 7}}), '#qr-labels?printer=7');
});

test('go() hands a canonical target to the shell and records it once the shell accepts', async () => {
  const nav = freshNav();
  const seen = [];
  nav.register(async target => { seen.push(target); return true; });
  assert.equal(await nav.go({section: 'qr-labels', params: {printer: 7}}), true);
  assert.deepEqual(seen, [{section: 'qr-labels', params: {printer: '7'}}], 'numbers become the text the URL holds');
  assert.deepEqual(nav.current, {section: 'qr-labels', params: {printer: '7'}});
  assert.deepEqual(nav.pending, {section: 'qr-labels', params: {printer: '7'}});
});

test('a plain section change leaves nothing pending and clears an older target', async () => {
  const nav = freshNav();
  nav.register(async () => true);
  await nav.go({section: 'printers', id: 7});
  assert.deepEqual(nav.pending, {section: 'printers', id: 7});
  await nav.go({section: 'templates'});
  assert.deepEqual(nav.current, {section: 'templates'});
  assert.equal(nav.pending, null, 'printer 7 must not open the next time Printers is shown');
});

test('a refused navigation changes nothing', async () => {
  const nav = freshNav();
  let allow = true;
  nav.register(async () => allow);
  await nav.go({section: 'templates', id: 3});
  allow = false;
  assert.equal(await nav.go({section: 'printers', action: 'create'}), false);
  assert.deepEqual(nav.current, {section: 'templates', id: 3});
  assert.deepEqual(nav.pending, {section: 'templates', id: 3});
});

test('a shell handler that throws counts as a refusal', async () => {
  const nav = freshNav();
  nav.register(async () => { throw new Error('section failed to load'); });
  const logged = [];
  const original = console.error;
  console.error = (...args) => logged.push(args);
  try {
    assert.equal(await nav.go({section: 'printers', id: 7}), false);
  } finally {
    console.error = original;
  }
  assert.deepEqual(nav.current, {section: 'overview'});
  assert.equal(nav.pending, null);
  assert.equal(logged.length, 1, 'the failure is reported, not swallowed');
});

test('take() hands a pending target to its own section exactly once', async () => {
  const nav = freshNav();
  nav.register(async () => true);
  await nav.go({section: 'printers', id: 7});
  assert.equal(nav.take('templates'), null, 'another section must not consume it');
  assert.deepEqual(nav.take('printers'), {section: 'printers', id: 7});
  assert.equal(nav.take('printers'), null);
  assert.equal(nav.pending, null);
  assert.deepEqual(nav.current, {section: 'printers', id: 7}, 'taking does not move the current location');
});

test('a create link is a command, not a place: once taken, the location is the section', async () => {
  const nav = freshNav();
  const settled = [];
  nav.register(async () => true, place => settled.push(place));
  await nav.go({section: 'import', action: 'create', params: {project: 3, discipline: 41}});
  assert.deepEqual(settled, [], 'not before the section has it: the address is how a reload would deliver it');
  assert.deepEqual(nav.take('import'), {section: 'import', action: 'create', params: {project: '3', discipline: '41'}});
  // Reloading, or coming Back to, `#import/new` would open the form again.
  assert.deepEqual(settled, [{section: 'import'}]);
  assert.deepEqual(nav.current, {section: 'import'});
  assert.equal(nav.take('import'), null);
  assert.equal(settled.length, 1);
});

test('a link to one entity stays in the address after it is taken', async () => {
  const nav = freshNav();
  const settled = [];
  nav.register(async () => true, place => settled.push(place));
  await nav.go({section: 'printers', id: 7});
  nav.take('printers');
  await nav.go({section: 'history', params: {status: 'error'}});
  nav.take('history');
  assert.deepEqual(settled, []);
  assert.deepEqual(nav.current, {section: 'history', params: {status: 'error'}});
});

test('a section on screen can make the address say what it shows, in place', async () => {
  const nav = freshNav();
  const settled = [];
  const shellCalls = [];
  nav.register(async target => { shellCalls.push(target); return true; }, place => settled.push(place));
  await nav.go({section: 'printers', id: 7});
  nav.take('printers');
  nav.settle({section: 'printers', id: 7, params: {group: 'project'}});
  assert.deepEqual(settled, [{section: 'printers', id: 7, params: {group: 'project'}}]);
  assert.deepEqual(nav.current, {section: 'printers', id: 7, params: {group: 'project'}});
  assert.equal(nav.pending, null, 'nothing to act on: the page already shows it');
  assert.equal(shellCalls.length, 1, 'no navigation');
  // Only the section on screen speaks for the address.
  nav.settle({section: 'templates', params: {filter: 'used'}});
  assert.equal(settled.length, 1);
  assert.deepEqual(nav.current, {section: 'printers', id: 7, params: {group: 'project'}});
});

test('unregistering the shell drops its handler and any target it left behind', async () => {
  const nav = freshNav();
  const calls = [];
  const unregister = nav.register(async target => { calls.push(target); return true; });
  await nav.go({section: 'printers', id: 7});
  unregister();
  assert.equal(nav.pending, null);
  // A late unregister from a previous shell must not remove the next shell's handler.
  const second = [];
  nav.register(async target => { second.push(target); return true; });
  unregister();
  await nav.go({section: 'stations'});
  assert.equal(calls.length, 1);
  assert.deepEqual(second, [{section: 'stations'}]);
});

test('without a shell, go() behaves like the plain link it replaces', async () => {
  const nav = freshNav();
  const previous = globalThis.window;
  globalThis.window = {location: {hash: ''}};
  try {
    assert.equal(await nav.go({section: 'history', params: {status: 'error'}}), true);
    assert.equal(globalThis.window.location.hash, '#history?status=error');
  } finally {
    globalThis.window = previous;
  }
  assert.deepEqual(nav.current, {section: 'history', params: {status: 'error'}});
  assert.deepEqual(nav.pending, {section: 'history', params: {status: 'error'}});
});

test('without a shell and without a window, go() still records the target', async () => {
  const nav = freshNav();
  assert.equal(typeof globalThis.window, 'undefined');
  assert.equal(await nav.go({section: 'printers', id: 7}), true);
  assert.deepEqual(nav.pending, {section: 'printers', id: 7});
});

// ── useAdminTarget ──────────────────────────────────────────────────────────

/** Mounts components with Vue's real lifecycle into a tree of plain objects. */
const {createApp: createTestApp} = createRenderer({
  createElement: type => ({type, children: []}),
  createText: text => ({text}),
  createComment: text => ({comment: text}),
  setText: (node, text) => { node.text = text; },
  setElementText: (node, text) => { node.text = text; },
  insert: (child, parent, anchor) => {
    child.parent = parent;
    const at = anchor ? parent.children.indexOf(anchor) : -1;
    if (at === -1) parent.children.push(child); else parent.children.splice(at, 0, child);
  },
  remove: child => {
    const siblings = child.parent?.children;
    if (siblings) siblings.splice(siblings.indexOf(child), 1);
  },
  parentNode: node => node.parent ?? null,
  nextSibling: node => {
    const siblings = node.parent?.children ?? [];
    return siblings[siblings.indexOf(node) + 1] ?? null;
  },
  patchProp: () => {},
});

/** A two-section shell inside KeepAlive, the way pages/Admin.vue renders them. */
function mountShell() {
  const pinia = createPinia();
  setActivePinia(pinia);
  const nav = useAdminNav();
  const received = {printers: [], templates: []};
  const section = key => defineComponent({
    name: key,
    setup() {
      useAdminTarget(key, target => { received[key].push(target); });
      return () => h('div', key);
    },
  });
  const sections = {printers: section('printers'), templates: section('templates')};
  const active = ref('templates');
  const app = createTestApp(defineComponent({
    setup: () => () => h(KeepAlive, null, {default: () => h(sections[active.value], {key: active.value})}),
  }));
  app.use(pinia);
  app.mount({children: []});
  nav.register(async target => { active.value = target.section; await nextTick(); return true; });
  return {nav, received, active, unmount: () => app.unmount()};
}

test('a section receives the target that brought the user to it', async () => {
  const {nav, received, unmount} = mountShell();
  await nav.go({section: 'printers', id: 7});
  await nextTick();
  assert.deepEqual(received.printers, [{section: 'printers', id: 7}]);
  assert.deepEqual(received.templates, []);
  assert.equal(nav.pending, null, 'the target is consumed');
  unmount();
});

test('a section that is already open is targeted without leaving it', async () => {
  const {nav, received, unmount} = mountShell();
  await nav.go({section: 'templates', action: 'create'});
  await nextTick();
  await nav.go({section: 'templates', id: 3});
  await nextTick();
  assert.deepEqual(received.templates, [{section: 'templates', action: 'create'}, {section: 'templates', id: 3}]);
  unmount();
});

test('a kept-alive section gets a new target each time it is re-entered, and none when re-entered plainly', async () => {
  const {nav, received, unmount} = mountShell();
  await nav.go({section: 'printers', id: 7});
  await nextTick();
  await nav.go({section: 'templates'});
  await nextTick();
  await nav.go({section: 'printers'});
  await nextTick();
  assert.deepEqual(received.printers, [{section: 'printers', id: 7}], 'a plain return does not replay the old target');
  await nav.go({section: 'templates'});
  await nav.go({section: 'printers', params: {q: 'plano'}});
  await nextTick();
  assert.deepEqual(received.printers, [{section: 'printers', id: 7}, {section: 'printers', params: {q: 'plano'}}]);
  unmount();
});

test('a target waits for its section instead of going to whichever section is on screen', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const nav = useAdminNav();
  const received = [];
  const Printers = defineComponent({
    setup() {
      useAdminTarget('printers', target => { received.push(target); });
      return () => h('div');
    },
  });
  // No shell: the target is recorded before the section exists (a deep link).
  await nav.go({section: 'printers', id: 7});
  const app = createTestApp(Printers);
  app.use(pinia);
  app.mount({children: []});
  await nextTick();
  assert.deepEqual(received, [{section: 'printers', id: 7}]);
  app.unmount();
});

test('a section parked in KeepAlive leaves its target alone until it is shown again', async () => {
  const {nav, received, active, unmount} = mountShell();
  await nav.go({section: 'printers', id: 7});
  await nextTick();
  await nav.go({section: 'templates'});
  await nextTick();
  // A target published while Printers is off screen (here: by a shell that
  // records it before switching) must not be spent on a detached section,
  // where "scroll to it and highlight it" would silently do nothing.
  nav.register(async () => true);
  await nav.go({section: 'printers', id: 9});
  await nextTick();
  assert.deepEqual(received.printers, [{section: 'printers', id: 7}], 'not delivered while deactivated');
  assert.deepEqual(nav.pending, {section: 'printers', id: 9});
  active.value = 'printers';
  await nextTick();
  assert.deepEqual(received.printers, [{section: 'printers', id: 7}, {section: 'printers', id: 9}]);
  assert.equal(nav.pending, null);
  unmount();
});

test('a handler that fails does not break navigation', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const nav = useAdminNav();
  const app = createTestApp(defineComponent({
    setup() {
      useAdminTarget('printers', async () => { throw new Error('printer 7 is gone'); });
      return () => h('div');
    },
  }));
  app.use(pinia);
  app.mount({children: []});
  const logged = [];
  const original = console.error;
  console.error = (...args) => logged.push(args);
  try {
    assert.equal(await nav.go({section: 'printers', id: 7}), true);
    await nextTick();
    await new Promise(resolve => setTimeout(resolve, 0));
  } finally {
    console.error = original;
  }
  assert.equal(logged.length, 1);
  assert.equal(nav.pending, null);
  app.unmount();
});

// ── confirmDanger ───────────────────────────────────────────────────────────

/** Stands in for the single <ConfirmDialog> mounted in App.vue. */
function captureConfirm() {
  const shown = [];
  const listener = options => shown.push(options);
  ConfirmationEventBus.on('confirm', listener);
  return {shown, stop: () => ConfirmationEventBus.off('confirm', listener)};
}

test('confirmDanger asks on the shared dialog with a danger button and a safe default', async () => {
  const dialog = captureConfirm();
  const answer = confirmDanger({
    header: 'Delete printer?',
    message: 'DP4300H Plano QC is removed from 2 stations.',
    acceptLabel: 'Delete printer',
  });
  assert.equal(dialog.shown.length, 1);
  const options = dialog.shown[0];
  assert.equal(options.header, 'Delete printer?');
  assert.equal(options.message, 'DP4300H Plano QC is removed from 2 stations.');
  assert.equal(options.acceptProps.label, 'Delete printer');
  assert.equal(options.acceptProps.severity, 'danger');
  assert.equal(options.rejectProps.label, 'Cancel');
  assert.equal(options.defaultFocus, 'reject', 'Enter must not confirm a destructive action');
  options.accept();
  assert.equal(await answer, true);
  dialog.stop();
});

test('confirmDanger resolves false on Cancel, on Escape and on the close button', async () => {
  const dialog = captureConfirm();
  const cancelled = confirmDanger({header: 'h', message: 'm', acceptLabel: 'Delete'});
  dialog.shown[0].reject();
  assert.equal(await cancelled, false);

  const dismissed = confirmDanger({header: 'h', message: 'm', acceptLabel: 'Delete', rejectLabel: 'Keep it'});
  assert.equal(dialog.shown[1].rejectProps.label, 'Keep it');
  dialog.shown[1].onHide();
  assert.equal(await dismissed, false);
  dialog.stop();
});

test('confirmDanger answers once, whatever the dialog reports afterwards', async () => {
  const dialog = captureConfirm();
  const answer = confirmDanger({header: 'h', message: 'm', acceptLabel: 'Delete'});
  dialog.shown[0].accept();
  dialog.shown[0].onHide();
  dialog.shown[0].reject();
  assert.equal(await answer, true);
  dialog.stop();
});

test('a second question replaces the first, which is answered "no" instead of hanging', async () => {
  const dialog = captureConfirm();
  const first = confirmDanger({header: 'first', message: 'm', acceptLabel: 'Delete'});
  const second = confirmDanger({header: 'second', message: 'm', acceptLabel: 'Delete'});
  assert.equal(await first, false);
  dialog.shown[0].accept();              // the replaced dialog can no longer say yes
  dialog.shown[1].accept();
  assert.equal(await second, true);
  dialog.stop();
});

// The shell calls dismissConfirm() on every section change and when the admin
// is left, so a question cannot be answered from a page that did not ask it.

/** Counts the "close" orders the shared dialog receives. */
function captureClose() {
  const closes = [];
  const listener = () => closes.push(true);
  ConfirmationEventBus.on('close', listener);
  return {closes, stop: () => ConfirmationEventBus.off('close', listener)};
}

test('dismissConfirm withdraws the open question: it is answered "no" and the dialog is closed', async () => {
  const dialog = captureConfirm();
  const close = captureClose();
  const answer = confirmAction({header: 'Disable Desk A?', message: 'm', acceptLabel: 'Disable station'});
  dismissConfirm();
  assert.equal(await answer, false);
  assert.equal(close.closes.length, 1, 'the shared dialog is told to close');
  // The dialog may still report the button press that was on its way.
  dialog.shown[0].accept();
  assert.equal(await answer, false);
  dialog.stop();
  close.stop();
});

test('dismissConfirm with no question open does nothing, so it is safe on every navigation', async () => {
  const dialog = captureConfirm();
  const close = captureClose();
  dismissConfirm();
  assert.equal(close.closes.length, 0, 'nothing to close: a Print or Kiosk question would not be touched');
  const answered = confirmDanger({header: 'h', message: 'm', acceptLabel: 'Delete'});
  dialog.shown[0].reject();
  assert.equal(await answered, false);
  dismissConfirm();
  assert.equal(close.closes.length, 0, 'an answered question is not open any more');
  // A question asked after a withdrawal is a new one and can still be accepted.
  const next = confirmDanger({header: 'h2', message: 'm', acceptLabel: 'Delete'});
  dialog.shown[1].accept();
  assert.equal(await next, true);
  dialog.stop();
  close.stop();
});
