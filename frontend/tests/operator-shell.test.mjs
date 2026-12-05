/**
 * The operator shell (data/operatorShell.ts and public/boot.js): which routes
 * wear the operator skin, the classes set on <html> before first paint, the
 * layout queries shared by CSS and script, and what the bar's chips, the
 * notice row and the station menu's questions say.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import {
  routeClasses, pathClasses, MEDIA, barShown, siteChip, destinationChip, destinationFor, ledFor,
  noticeFor, signOutQuestion, LEAVE_KIOSK_QUESTION, signOutTarget, checkedLabel, sheetPlacement, otherPrinters, barPrinters, worstLed,
} from '../src/data/operatorShell.ts';
import { pillFor } from '../src/data/printerPill.ts';
import { resolveDark } from '../src/stores/theme.ts';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

// ── classes on <html> ───────────────────────────────────────────────────

test('Print, Kiosk and both sign-in pages are operator routes; only Kiosk is the kiosk', () => {
  assert.deepEqual(routeClasses('print'), { operator: true, kiosk: false });
  assert.deepEqual(routeClasses('kiosk'), { operator: true, kiosk: true });
  assert.deepEqual(routeClasses('station-login'), { operator: true, kiosk: false });
  assert.deepEqual(routeClasses('admin-login'), { operator: true, kiosk: false });
  assert.deepEqual(routeClasses('admin'), { operator: false, kiosk: false });
  assert.deepEqual(routeClasses(undefined), { operator: false, kiosk: false });
});

test('every route in the router gets the same classes from its name as boot.js gives its path', () => {
  const router = read('../src/router/index.ts');
  const pairs = [...router.matchAll(/path:\s*"([^"]+)",\s*name:\s*"([^"]+)"/g)].map(m => [m[1], m[2]]);
  assert.ok(pairs.length >= 5, 'found the routes');
  for (const [path, name] of pairs) assert.deepEqual(pathClasses(path), routeClasses(name), `${path} (${name})`);
});

test('paths are matched the way the router matches them: a trailing slash is the same page', () => {
  assert.deepEqual(pathClasses('/kiosk/'), { operator: true, kiosk: true });
  assert.deepEqual(pathClasses('/admin/login/'), { operator: true, kiosk: false });
  assert.deepEqual(pathClasses('/admin/'), { operator: false, kiosk: false });
  assert.deepEqual(pathClasses('/kiosk/x'), { operator: false, kiosk: false });
  assert.deepEqual(pathClasses('/nope'), { operator: false, kiosk: false });
});

/** Runs public/boot.js against a fake page and returns the classes it set on <html>. */
function boot({ path = '/', stored = null, osDark = false, storageThrows = false, mediaThrows = false } = {}) {
  const classes = new Set();
  const sandbox = {
    document: { documentElement: { classList: { add: (...c) => c.forEach(x => classes.add(x)), contains: (c) => classes.has(c) } } },
    location: { pathname: path },
    localStorage: { getItem: (k) => { if (storageThrows) throw new Error('blocked'); return k === 'tds-theme' ? stored : null; } },
    matchMedia: (q) => { if (mediaThrows) throw new Error('none'); return { matches: q === '(prefers-color-scheme: dark)' && osDark }; },
  };
  sandbox.window = sandbox;
  vm.runInNewContext(read('../public/boot.js'), sandbox);
  return classes;
}

test('boot.js sets the skin, operator and kiosk classes from the path, as pathClasses does', () => {
  for (const path of ['/', '/kiosk', '/kiosk/', '/login', '/admin/login', '/admin', '/admin/', '/nope', '/kiosk/x']) {
    const classes = boot({ path });
    const expected = pathClasses(path);
    assert.ok(classes.has('tds-admin'), `${path}: tds-admin`);
    assert.equal(classes.has('tds-operator'), expected.operator, `${path}: tds-operator`);
    assert.equal(classes.has('tds-kiosk'), expected.kiosk, `${path}: tds-kiosk`);
  }
});

test('boot.js resolves the theme exactly as resolveDark() does', () => {
  for (const stored of [null, 'system', 'light', 'dark', 'bogus']) {
    for (const osDark of [false, true]) {
      const preference = ['system', 'light', 'dark'].includes(stored) ? stored : 'system';
      assert.equal(boot({ stored, osDark }).has('tds-dark'), resolveDark(preference, osDark), `${stored}/${osDark}`);
    }
  }
});

test('boot.js still sets the page classes when storage or matchMedia throw (light is the safe default)', () => {
  const blocked = boot({ path: '/kiosk', storageThrows: true, osDark: true });
  assert.deepEqual([...blocked].sort(), ['tds-admin', 'tds-kiosk', 'tds-operator']);
  const noMedia = boot({ path: '/', mediaThrows: true });
  assert.deepEqual([...noMedia].sort(), ['tds-admin', 'tds-operator']);
});

test('index.html loads boot.js from the server (no inline script under script-src self) and carries the skin class', () => {
  const html = read('../index.html');
  assert.match(html, /<html lang="en" class="tds-admin">/);
  assert.match(html, /<script src="\/boot\.js"><\/script>/);
  assert.doesNotMatch(html, /<script>\s*[^<]/, 'no inline script');
  assert.match(html, /<meta name="theme-color" media="\(prefers-color-scheme: light\)"/);
  assert.match(html, /<meta name="theme-color" media="\(prefers-color-scheme: dark\)"/);
});

test('the manifest names the product one way and offers Print and Kiosk as shortcuts', () => {
  const manifest = JSON.parse(read('../public/manifest.json'));
  assert.equal(manifest.name, 'TDS Printer');
  assert.equal(manifest.short_name, 'TDS Printer');
  assert.equal(manifest.id, '/');
  assert.deepEqual(manifest.shortcuts.map(s => [s.name, s.url]), [['Print', '/'], ['Kiosk', '/kiosk']]);
  assert.doesNotMatch(read('../index.html'), /TDS Print"/, 'no "TDS Print" spelling left');
});

// ── layout queries shared by CSS and script ─────────────────────────────

const css = read('../src/style.css');
const operatorBlock = css.slice(css.indexOf('Operator pages:'));
/** The block's rules without its comments. */
const operatorRules = operatorBlock.slice(operatorBlock.indexOf('*/') + 2).replace(/\/\*[\s\S]*?\*\//g, '');

test('the operator block is the last thing in style.css and is written after the token blocks', () => {
  assert.ok(css.indexOf('Operator pages:') > css.indexOf('\n.tds-dark {'), 'after the dark tokens');
  assert.ok(css.indexOf('Operator pages:') > css.lastIndexOf('html.tds-admin body {'), 'after the skin rule');
});

test('the queries the CSS sizes by are the very strings the script uses', () => {
  for (const key of ['floating', 'touch', 'phone', 'wideBatch']) {
    assert.ok(operatorBlock.includes(`@media ${MEDIA[key]}`), `style.css uses MEDIA.${key}: ${MEDIA[key]}`);
  }
});

test('the operator block sets sizes and blur only: it re-points no --tds- token', () => {
  assert.deepEqual([...operatorRules.matchAll(/(--tds-[\w-]+)\s*:/g)].map(m => m[1]), []);
  assert.ok(!operatorBlock.includes('.tds-dark {'), 'no second dark block');
  const selectors = [...operatorRules.matchAll(/^\s*([^@\s}][^{;}]*)\{/gm)].map(m => m[1].trim())
    .filter(text => !/^(from|to|\d)/.test(text));
  assert.ok(selectors.length > 0, 'found the rules');
  for (const text of selectors) {
    for (const part of text.split(',')) assert.match(part.trim(), /^html\.tds-admin\.tds-operator/, `scoped: ${text}`);
  }
});

test('every .p- class the operator block names is in the stale-selector list', () => {
  const list = css.slice(css.indexOf('ON UPGRADE'), css.indexOf('(The first line of that list'));
  for (const [cls] of operatorRules.matchAll(/\.p-[\w-]+/g)) assert.ok(list.includes(` ${cls.slice(1)}`), cls);
});

test('the layout rules match the spec table', () => {
  // A desk window 1200px or wider is two panes and floating chrome in either
  // orientation (owner, 2026-12-05: a tall browser window on a monitor got the
  // portrait-tablet layout). Below 1200, portrait stays one column: a portrait
  // 1024 tablet is too narrow for two panes.
  assert.equal(MEDIA.twoPanes, '(min-width: 1000px) and (orientation: landscape), (min-width: 1200px)');
  assert.equal(MEDIA.floating, '(min-width: 1200px) and (pointer: fine)');
  assert.equal(MEDIA.touch, '(pointer: coarse), (max-width: 1099.98px)');
  assert.equal(MEDIA.phone, '(max-width: 599.98px)');
  assert.equal(MEDIA.narrow, '(max-width: 699.98px)');
  assert.equal(MEDIA.wideBatch, '(min-width: 1280px)');
  assert.equal(MEDIA.desk, '(min-width: 1200px) and (pointer: fine)');
});

// ── when the bar is drawn ───────────────────────────────────────────────

test('Print always has the bar; Kiosk only once its page has said what to show; sign-in pages never', () => {
  assert.equal(barShown('print', { registered: false, hidden: false }), true);
  assert.equal(barShown('print', { registered: true, hidden: true }), false);
  assert.equal(barShown('kiosk', { registered: false, hidden: false }), false);
  assert.equal(barShown('kiosk', { registered: true, hidden: false }), true);
  assert.equal(barShown('kiosk', { registered: true, hidden: true }), false);
  for (const name of ['station-login', 'admin-login', 'admin', undefined]) assert.equal(barShown(name, { registered: true, hidden: false }), false);
});

// ── the site chip ───────────────────────────────────────────────────────

test('the site chip reads Project · Hall · Discipline, and only the discipline when narrow', () => {
  assert.deepEqual(siteChip({ state: 'chosen', project: 'Nscale', hall: '8k&16k', discipline: '16K-EW-LS' }),
    { tone: 'site', lead: 'Nscale · 8k&16k ·', main: '16K-EW-LS', short: '16K-EW-LS', label: 'Site: Nscale · 8k&16k · 16K-EW-LS' });
});

test('no site, a wider scope and a gone site each have their own chip', () => {
  assert.deepEqual(siteChip({ state: 'none' }), { tone: 'action', lead: '', main: 'Choose site', short: 'Choose site', label: 'Choose site' });
  assert.deepEqual(siteChip({ state: 'wide', label: 'All of Nscale' }),
    { tone: 'warn', lead: '', main: 'All of Nscale', short: 'All of Nscale', label: 'Site: All of Nscale' });
  assert.deepEqual(siteChip({ state: 'gone' }),
    { tone: 'danger', lead: '', main: 'Site unavailable', short: 'Site unavailable', label: 'Site unavailable' });
});

// ── the destination chip ────────────────────────────────────────────────

const reachable = (state, warnings) => ({ printer_id: 1, ok: true, ms: 4, error: '', device_status: state ? { state, ...(warnings ? { warnings } : {}) } : null });

test('the destination chip carries the printer, an LED and the state in words', () => {
  assert.deepEqual(destinationChip({ kind: 'printer', printerId: 1, name: 'Printer Test 150', ping: reachable('ready') }),
    { led: 'ok', pulse: false, name: 'Printer Test 150', word: 'Ready', label: 'Printer Test 150: Ready', remedy: '' });
  const open = destinationChip({ kind: 'printer', printerId: 1, name: 'Printer Test 150', ping: reachable('cover_open') });
  assert.deepEqual([open.led, open.word, open.remedy], ['bad', 'Cover open', 'Close the printhead, then print.']);
  const low = destinationChip({ kind: 'printer', printerId: 1, name: 'WS1', ping: reachable('ready', ['ribbon_low']) });
  assert.deepEqual([low.led, low.word, low.remedy], ['warn', 'Ready · ribbon low', 'Printing works. Ribbon is running low.']);
  assert.deepEqual(destinationChip({ kind: 'printer', printerId: 1, name: 'WS1', ping: null }),
    { led: 'idle', pulse: true, name: 'WS1', word: 'Checking', label: 'WS1: Checking', remedy: '' });
  assert.equal(destinationChip({ kind: 'printer', printerId: 1, name: 'WS1', ping: undefined }).word, 'Not checked');
  // Offline: the pill's title is the technical error, so the remedy is said in words instead.
  const offline = destinationChip({ kind: 'printer', printerId: 1, name: 'WS1', ping: { printer_id: 1, ok: false, ms: null, error: 'connect to 10.0.0.5:9100 failed' } });
  assert.deepEqual([offline.led, offline.word, offline.remedy], ['bad', 'Offline', 'Check its power and network, then check again.']);
});

test('without a printer the chip says why, in the tone of the problem', () => {
  assert.deepEqual(destinationChip({ kind: 'choose' }), { led: 'warn', pulse: false, name: '', word: 'Choose printer', label: 'Choose printer', remedy: '' });
  assert.deepEqual(destinationChip({ kind: 'noPrinter' }), { led: 'bad', pulse: false, name: '', word: 'No printer for this station', label: 'No printer for this station', remedy: '' });
  assert.deepEqual(destinationChip({ kind: 'noTemplate' }), { led: 'bad', pulse: false, name: '', word: 'No template', label: 'No template', remedy: '' });
});

test('every pill tone maps to an LED, and an LED is never the only signal', () => {
  assert.deepEqual(ledFor(pillFor(reachable('ready'))), { tone: 'ok', pulse: false });
  // Printing (or busy with this server's job) is the printer doing its work: green,
  // as in the admin (owner, 2026-12-05: "yellow in two places, green in the middle"),
  // and it blinks while it prints (owner: "когда печатает, чтобы он моргал").
  assert.deepEqual(ledFor(pillFor(reachable('busy'))), { tone: 'ok', pulse: true });
  assert.deepEqual(ledFor(pillFor({ printer_id: 1, ok: false, ms: null, error: 'Printer is busy' })), { tone: 'ok', pulse: true });
  // Only low supplies turn it amber, printing or not; printing still blinks.
  assert.deepEqual(ledFor(pillFor(reachable('busy', ['ribbon_low']))), { tone: 'warn', pulse: true });
  assert.deepEqual(ledFor(pillFor(reachable('ready', ['media_low']))), { tone: 'warn', pulse: false });
  assert.deepEqual(ledFor(pillFor(reachable('error'))), { tone: 'bad', pulse: false });
  assert.deepEqual(ledFor(pillFor(undefined)), { tone: 'idle', pulse: false });
  assert.deepEqual(ledFor(pillFor(null)), { tone: 'idle', pulse: true });
});

const station = { id: 3, username: 'plano1', display_name: 'Plano1', enabled: true, default_printer_id: null,
  allowed_printers: [{ id: 1, name: 'Printer Test 150' }, { id: 2, name: 'WS1' }, { id: 3, name: 'WS2' }] };
const disc = (extra = {}) => ({ id: 100, data_hall_id: 10, data_hall_name: 'H', name: 'D', template_id: 5, template_name: 'R200X150',
  printer_id: 1, printer_ids: [1], printer_name: 'Printer Test 150', color: '', label_count: 1, bundle_mode: false, ...extra });

test('the destination follows the station rule: the one eligible printer, the default, a choice, none, or no template', () => {
  assert.deepEqual(destinationFor(station, disc(), { 1: reachable('ready') }),
    { kind: 'printer', printerId: 1, name: 'Printer Test 150', ping: reachable('ready') });
  assert.deepEqual(destinationFor(station, disc({ printer_id: 2, printer_ids: [2, 3] }), {}), { kind: 'choose' });
  assert.deepEqual(destinationFor({ ...station, default_printer_id: 3 }, disc({ printer_id: 2, printer_ids: [2, 3] }), {}),
    { kind: 'printer', printerId: 3, name: 'WS2', ping: undefined });
  assert.deepEqual(destinationFor({ ...station, allowed_printers: [] }, disc(), {}), { kind: 'noPrinter' });
  assert.deepEqual(destinationFor(station, disc({ template_id: null, printer_id: null, printer_ids: [] }), {}), { kind: 'noTemplate' });
  assert.equal(destinationFor(station, null, {}), undefined);
  // Without station sign-in, the discipline's own printer.
  assert.deepEqual(destinationFor(null, disc(), {}), { kind: 'printer', printerId: 1, name: 'Printer Test 150', ping: undefined });
});

// ── the notice row ──────────────────────────────────────────────────────

const printer = { id: 1, name: 'Printer Test 150' };

test('the notice row says one thing, by priority: connection, then a printer fault, then supplies', () => {
  assert.deepEqual(noticeFor({ connected: false, printer, ping: reachable('cover_open') }),
    { kind: 'connection', tone: 'danger', text: 'No connection to the print server. Retrying…', actionLabel: 'Try now', key: 'connection' });
  assert.deepEqual(noticeFor({ connected: true, printer, ping: reachable('cover_open') }),
    { kind: 'fault', tone: 'danger', text: 'Printer Test 150: cover open. Close the printhead, then print.', actionLabel: 'Check again', key: 'fault:1:cover open', printerId: 1 });
  assert.equal(noticeFor({ connected: true, printer, ping: reachable('no_media', ['ribbon_low']) }).text,
    'Printer Test 150: no labels. Load labels, then print.');
  assert.equal(noticeFor({ connected: true, printer, ping: reachable('error') }).text,
    'Printer Test 150: printer error. Check the ribbon, jams and the printer display.');
  assert.equal(noticeFor({ connected: true, printer, ping: { printer_id: 1, ok: false, ms: null, error: 'connect to 10.0.0.5:9100 failed' } }).text,
    'Printer Test 150: offline. Check its power and network.');
  assert.deepEqual(noticeFor({ connected: true, printer, ping: reachable('ready', ['ribbon_low']) }),
    { kind: 'supply', tone: 'warn', text: 'Printer Test 150: ribbon is running low. Printing works.', actionLabel: 'Dismiss', key: 'supply:1:ribbon_low', printerId: 1 });
});

test('a dismissed supply warning stays away for the session; a new warning comes back', () => {
  const dismissed = new Set(['supply:1:ribbon_low']);
  assert.equal(noticeFor({ connected: true, printer, ping: reachable('ready', ['ribbon_low']), dismissed }), null);
  assert.equal(noticeFor({ connected: true, printer, ping: reachable('ready', ['media_low', 'ribbon_low']), dismissed }).key, 'supply:1:media_low,ribbon_low');
  // A fault is never dismissed.
  assert.equal(noticeFor({ connected: true, printer, ping: reachable('cover_open'), dismissed: new Set(['fault:1:cover open']) }).kind, 'fault');
});

test('nothing is wrong: ready, busy, printing, unknown and checking need no notice', () => {
  for (const ping of [reachable('ready'), reachable('busy'), { printer_id: 1, ok: false, ms: null, error: 'Printer is busy' }, undefined, null]) {
    assert.equal(noticeFor({ connected: true, printer, ping }), null, JSON.stringify(ping));
  }
  assert.equal(noticeFor({ connected: true, printer: null, ping: undefined }), null);
});

// ── the station menu's questions ────────────────────────────────────────

test('signing out asks first and says the batch is kept', () => {
  assert.deepEqual(signOutQuestion(3), {
    header: 'Sign out of this station?',
    message: 'Printing stops on this device until someone signs in with the station password. The 3 labels in the batch are kept.',
    acceptLabel: 'Sign out', rejectLabel: 'Stay signed in',
  });
  assert.equal(signOutQuestion(1).message.endsWith('The 1 label in the batch is kept.'), true);
  assert.equal(signOutQuestion(0).message, 'Printing stops on this device until someone signs in with the station password.');
});

test('leaving the kiosk asks first and keeps the site and the batch', () => {
  assert.deepEqual(LEAVE_KIOSK_QUESTION, {
    header: 'Leave kiosk mode?',
    message: 'Opens the full Print page. This tablet keeps its site and the kiosk keeps its batch.',
    acceptLabel: 'Leave kiosk', rejectLabel: 'Stay',
  });
});

test('after signing out, sign-in says why and leads back to the same mode', () => {
  assert.deepEqual(signOutTarget('/'), { path: '/login', query: { redirect: '/', why: 'signed-out' } });
  assert.deepEqual(signOutTarget('/kiosk'), { path: '/login', query: { redirect: '/kiosk', why: 'signed-out' } });
  assert.deepEqual(signOutTarget('/elsewhere'), { path: '/login', query: { redirect: '/', why: 'signed-out' } });
});

test('a check time reads as a clock time', () => {
  const at = new Date(2026, 11, 5, 9, 7).getTime();
  assert.equal(checkedLabel(at), 'Checked 09:07');
  assert.equal(checkedLabel(null), 'Not checked yet');
});

// ── where a sheet opens ─────────────────────────────────────────────────

test('a menu from the bar drops from its button, except on a phone-width window', () => {
  const wide = { narrow: false, twoPanes: true };
  const tallTablet = { narrow: false, twoPanes: false };
  const phone = { narrow: true, twoPanes: false };
  assert.equal(sheetPlacement('menu', wide, true), 'menu');
  assert.equal(sheetPlacement('menu', tallTablet, true), 'menu');
  assert.equal(sheetPlacement('menu', phone, true), 'bottom', 'thumb reach on a phone');
  assert.equal(sheetPlacement('menu', wide, false), 'side', 'no button on screen: as auto');
  assert.equal(sheetPlacement('menu', tallTablet, false), 'bottom');
});

test('the other placements are unchanged', () => {
  const wide = { narrow: false, twoPanes: true };
  const one = { narrow: false, twoPanes: false };
  assert.equal(sheetPlacement('auto', wide, true), 'side');
  assert.equal(sheetPlacement('auto', one, true), 'bottom');
  assert.equal(sheetPlacement('side', one, false), 'side');
  assert.equal(sheetPlacement('bottom', wide, true), 'bottom');
});

// ── the station's other printers, in the bar on a desk ──────────────────

test('the bar lists the station printers the destination chip does not already show', () => {
  const allowed = [{ id: 7, name: 'Printer Test 150' }, { id: 2, name: 'WS1' }, { id: 1, name: 'XAI' }];
  const dest = { kind: 'printer', printerId: 7, name: 'Printer Test 150', ping: undefined };
  assert.deepEqual(otherPrinters(allowed, dest).map(p => p.id), [2, 1]);
  assert.deepEqual(otherPrinters(allowed, null).map(p => p.id), [7, 2, 1], 'no destination: all of them');
  assert.deepEqual(otherPrinters(allowed, { kind: 'choose' }).map(p => p.id), [7, 2, 1], 'a destination that is not one printer');
  assert.deepEqual(otherPrinters([], dest), []);
  assert.deepEqual(otherPrinters(undefined, dest), [], 'signed-out or no station');
});

test('the bar names up to two other printers; more become one "N printers" pill with the worst LED', () => {
  // Owner, 2026-12-05: an LED without a name in the middle of the bar said nothing,
  // and five named pills crowd out the site and the printer chip.
  const p = (id) => ({ id, name: `P${id}` });
  assert.deepEqual(barPrinters([p(1), p(2)]), { shown: [p(1), p(2)], more: [] });
  assert.deepEqual(barPrinters([p(1), p(2), p(3)]), { shown: [], more: [p(1), p(2), p(3)] });
  assert.deepEqual(barPrinters([]), { shown: [], more: [] });
  assert.equal(worstLed(['ok', 'warn', 'ok']), 'warn');
  assert.equal(worstLed(['ok', 'idle', 'bad', 'warn']), 'bad');
  assert.equal(worstLed(['ok', 'idle']), 'idle');
  assert.equal(worstLed([]), 'idle');
});
