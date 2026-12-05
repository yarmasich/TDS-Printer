/**
 * The sign-in pages' decisions (src/data/signIn.ts): why the page opened,
 * where it leads, what a refusal says, the 429 countdown, the connection
 * gate's retry loop, and the small memories the pages keep on this device.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  readWhy, reasonText, whyFor, destination, modeOf, targetLine, countdown, retryAfterSeconds,
  signInError, loginStep, createRetry, gateLine, RETRY_SECONDS,
  LAST_MODE_KEY, readLastMode, writeLastMode, LAST_USER_KEY, readLastUser, writeLastUser,
  OP_RETURN_KEY, saveReturn, readReturn, elsewhereTarget,
} from '../src/data/signIn.ts';

function memory() {
  const map = new Map();
  return { map, getItem: k => map.get(k) ?? null, setItem: (k, v) => map.set(k, String(v)), removeItem: k => map.delete(k) };
}
const throwing = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); }, removeItem() { throw new Error('blocked'); } };

// ── why the page opened ─────────────────────────────────────────────────

test('the notice says why the page opened, in the spec words, and nothing for anything else', () => {
  assert.equal(reasonText('expired'), "This station's session ended. Sign in again.");
  assert.equal(reasonText('revoked'), 'This station was signed out by an administrator, or its password changed. Ask an administrator.');
  assert.equal(reasonText('signed-out'), 'You signed out of this station on this device.');
  for (const none of [null, undefined, '', 'other', [], 1]) assert.equal(reasonText(none), '');
  // A repeated ?why= reads its first value, as readWhy does.
  assert.equal(reasonText(['signed-out', 'expired']), 'You signed out of this station on this device.');
});

test('the reason is read from the address only when it is one of the three', () => {
  assert.equal(readWhy('expired'), 'expired');
  assert.equal(readWhy('revoked'), 'revoked');
  assert.equal(readWhy('signed-out'), 'signed-out');
  assert.equal(readWhy(['revoked', 'expired']), 'revoked');
  for (const none of [null, undefined, '', 'EXPIRED', 'x', 4]) assert.equal(readWhy(none), null);
});

test("a 401's own sentence decides between ended and revoked", () => {
  assert.equal(whyFor('Station session revoked; log in again'), 'revoked');
  assert.equal(whyFor('Invalid or expired session'), 'expired');
  assert.equal(whyFor('Station login required'), 'expired');
  assert.equal(whyFor(''), 'expired');
  assert.equal(whyFor(undefined), 'expired');
});

test('a tab signed out by another tab returns to its own mode, with the reason that tab left', () => {
  assert.deepEqual(elsewhereTarget('/kiosk', 'revoked'), { path: '/login', query: { redirect: '/kiosk', why: 'revoked' } });
  assert.deepEqual(elsewhereTarget('/', 'expired'), { path: '/login', query: { redirect: '/', why: 'expired' } });
  assert.deepEqual(elsewhereTarget('/', 'signed-out'), { path: '/login', query: { redirect: '/', why: 'signed-out' } });
  // No reason, or one that is not ours, reads as a sign-out; any other path leads to Print.
  for (const none of [null, undefined, '', 'x']) assert.equal(elsewhereTarget('/kiosk', none).query.why, 'signed-out');
  assert.equal(elsewhereTarget('/admin', 'expired').query.redirect, '/');
});

// ── where it leads ──────────────────────────────────────────────────────

test('after sign-in: the redirect when it is Print or Kiosk, otherwise the mode last used here', () => {
  assert.equal(destination('/', 'kiosk'), '/');
  assert.equal(destination('/kiosk', 'print'), '/kiosk');
  assert.equal(destination(['/kiosk'], null), '/kiosk');
  // Anything else is never followed: another page, another origin, a query.
  for (const other of ['/admin', '//example.com/x', 'https://example.com', '/kiosk?x=1', '/kiosk/', '', null, undefined, 3]) {
    assert.equal(destination(other, null), '/', String(other));
    assert.equal(destination(other, 'kiosk'), '/kiosk', String(other));
    assert.equal(destination(other, 'print'), '/', String(other));
  }
  assert.equal(destination(undefined, 'nonsense'), '/');
  assert.equal(modeOf('/'), 'print');
  assert.equal(modeOf('/kiosk'), 'kiosk');
});

test('the target line names the mode, then the site and the kept batch when known', () => {
  assert.equal(targetLine('/'), 'After sign-in: Print.');
  assert.equal(targetLine('/kiosk', 'Nscale · 16K-EW-LS', 3), 'After sign-in: Kiosk · Nscale · 16K-EW-LS. The 3 labels in the batch are kept.');
  assert.equal(targetLine('/', 'Nscale · 16K-EW-LS', 1), 'After sign-in: Print · Nscale · 16K-EW-LS. The 1 label in the batch is kept.');
  assert.equal(targetLine('/', '', 2), 'After sign-in: Print. The 2 labels in the batch are kept.');
  assert.equal(targetLine('/kiosk', '  ', 0), 'After sign-in: Kiosk.');
  assert.equal(targetLine('/kiosk', null, -4), 'After sign-in: Kiosk.');
  assert.equal(targetLine('/kiosk', undefined, Number.NaN), 'After sign-in: Kiosk.');
});

// ── refusals ────────────────────────────────────────────────────────────

test('a countdown reads m:ss and never goes below zero', () => {
  assert.equal(countdown(42), '0:42');
  assert.equal(countdown(5), '0:05');
  assert.equal(countdown(60), '1:00');
  assert.equal(countdown(125), '2:05');
  assert.equal(countdown(41.2), '0:42');
  assert.equal(countdown(0), '0:00');
  assert.equal(countdown(-3), '0:00');
  assert.equal(countdown(Number.NaN), '0:00');
});

test('Retry-After is read as seconds or as a date, and nonsense is no answer', () => {
  const now = Date.parse('2026-12-05T10:00:00Z');
  assert.equal(retryAfterSeconds('42', now), 42);
  assert.equal(retryAfterSeconds(' 7 ', now), 7);
  assert.equal(retryAfterSeconds('0', now), 0);
  assert.equal(retryAfterSeconds('Sat, 05 Dec 2026 10:00:30 GMT', now), 30);
  assert.equal(retryAfterSeconds('Sat, 05 Dec 2026 09:59:00 GMT', now), 0);
  for (const none of [null, undefined, '', 'soon', '-5', '1.5', '12abc']) assert.equal(retryAfterSeconds(none, now), null, String(none));
});

test('each sign-in refusal says what happened in plain words', () => {
  assert.deepEqual(signInError({ status: 401, message: 'Invalid username or password' }),
    { kind: 'wrong', text: 'Wrong username or password. Usernames are case-sensitive.', wait: 0 });
  assert.deepEqual(signInError({ status: 429, message: 'Too many login attempts. Try again later.', retryAfter: 42 }),
    { kind: 'wait', text: 'Too many attempts. Try again in 0:42.', wait: 42 });
  // No usable header: a minute, the server's window.
  assert.equal(signInError({ status: 429, message: '', retryAfter: null }).wait, 60);
  assert.equal(signInError({ status: 429, message: '', retryAfter: 0 }).wait, 60);
  assert.deepEqual(signInError({ status: 503, message: 'Station authentication is not configured' }),
    { kind: 'server', text: 'Station authentication is not configured', wait: 0 });
  assert.equal(signInError({ status: 422, message: 'username: String should have at most 100 characters' }).text,
    'username: String should have at most 100 characters');
  for (const offline of [new TypeError('Failed to fetch'), { status: 502, message: 'Request failed (502).' }, { status: 504, message: '' }, 'boom']) {
    assert.deepEqual(signInError(offline), { kind: 'offline', text: "Can't reach the print server. Check the connection, then try again.", wait: 0 });
  }
  assert.equal(signInError({ status: 500, message: '' }).text, 'The print server could not sign in this station. Try again.');
});

// ── what the page shows ────────────────────────────────────────────────

test('the form appears only after a real answer that asks for it; no answer is the connection screen', () => {
  const base = { checked: true, reachable: true, required: true, signedIn: false };
  assert.equal(loginStep(base), 'form');
  assert.equal(loginStep({ ...base, reachable: false }), 'offline');
  // Not checked yet on a hard load: nothing is decided, so no form flashes.
  assert.equal(loginStep({ ...base, checked: false, reachable: null }), 'checking');
  assert.equal(loginStep({ ...base, checked: false, reachable: false }), 'offline');
  // Known from the guard on an in-app visit: the form shows at once.
  assert.equal(loginStep({ ...base, checked: false }), 'form');
  assert.equal(loginStep({ ...base, checked: false, signedIn: true }), 'checking');
  // Signed in: leave, even when the server is down (the session is in memory).
  assert.equal(loginStep({ ...base, signedIn: true }), 'go');
  assert.equal(loginStep({ ...base, signedIn: true, reachable: false }), 'go');
  // No stations on this server.
  assert.equal(loginStep({ ...base, required: false }), 'not-used');
  // Back from the connection screen on a server without stations: carry on by itself.
  assert.equal(loginStep({ ...base, required: false, recovered: true }), 'go');
  assert.equal(loginStep({ ...base, recovered: true }), 'form');
});

// ── the connection gate ─────────────────────────────────────────────────

test('the gate counts down, tries, and lifts by itself once the server answers', async () => {
  const answers = [false, true];
  let attempts = 0;
  const seen = [];
  const retry = createRetry(async () => { attempts++; return answers.shift(); }, { onChange: s => seen.push({ ...s }) });
  assert.deepEqual(retry.state, { seconds: RETRY_SECONDS, trying: false, done: false });
  assert.equal(gateLine(retry.state), 'Trying again in 5 s.');
  for (let i = 0; i < 4; i++) retry.tick();
  assert.equal(retry.state.seconds, 1);
  assert.equal(gateLine(retry.state), 'Trying again in 1 s.');
  assert.equal(attempts, 0);
  retry.tick();
  assert.equal(attempts, 1);
  assert.equal(retry.state.trying, true);
  assert.equal(gateLine(retry.state), 'Trying again…');
  await Promise.resolve(); await Promise.resolve();
  assert.deepEqual(retry.state, { seconds: 5, trying: false, done: false });
  assert.equal(await retry.tryNow(), true);
  assert.equal(attempts, 2);
  assert.equal(retry.state.done, true);
  for (let i = 0; i < 20; i++) retry.tick();
  assert.equal(await retry.tryNow(), true);
  assert.equal(attempts, 2, 'nothing more once it has lifted');
  assert.ok(seen.some(s => s.trying) && seen.at(-1).done);
});

test('Try now while a try runs is the same try; a failing try is no answer; hidden tabs do not count down', async () => {
  let release;
  let attempts = 0;
  const retry = createRetry(() => { attempts++; return new Promise(r => (release = r)); });
  const first = retry.tryNow();
  const second = retry.tryNow();
  retry.tick();
  assert.equal(attempts, 1);
  release(false);
  assert.equal(await first, false);
  assert.equal(await second, false);

  const failing = createRetry(async () => { throw new Error('Failed to fetch'); });
  assert.equal(await failing.tryNow(), false);
  assert.deepEqual(failing.state, { seconds: 5, trying: false, done: false });

  let hidden = true;
  let tries = 0;
  const paused = createRetry(async () => { tries++; return false; }, { every: 2, hidden: () => hidden });
  for (let i = 0; i < 5; i++) paused.tick();
  assert.equal(tries, 0);
  assert.equal(paused.state.seconds, 2);
  hidden = false;
  paused.tick(); paused.tick();
  assert.equal(tries, 1);

  const stopped = createRetry(async () => { tries++; return true; }, { every: 1 });
  stopped.stop();
  stopped.tick();
  assert.equal(await stopped.tryNow(), false);
  assert.equal(tries, 1);
});

// ── memories on this device ─────────────────────────────────────────────

test('the last mode is remembered from the route and read back only as print or kiosk', () => {
  const s = memory();
  assert.equal(readLastMode(s), null);
  writeLastMode(s, 'kiosk');
  assert.equal(s.map.get(LAST_MODE_KEY), 'kiosk');
  assert.equal(readLastMode(s), 'kiosk');
  writeLastMode(s, 'print');
  assert.equal(readLastMode(s), 'print');
  // Other routes leave it alone.
  for (const other of ['admin', 'station-login', 'admin-login', undefined, null]) writeLastMode(s, other);
  assert.equal(readLastMode(s), 'print');
  s.setItem(LAST_MODE_KEY, 'admin');
  assert.equal(readLastMode(s), null);
  assert.equal(LAST_MODE_KEY, 'tds-last-mode');
  // Blocked storage is no memory, never an error.
  assert.equal(readLastMode(throwing), null);
  assert.doesNotThrow(() => writeLastMode(throwing, 'kiosk'));
  assert.equal(readLastMode(null), null);
});

test('the last station username is kept trimmed; a blank one is forgotten', () => {
  const s = memory();
  assert.equal(readLastUser(s), '');
  writeLastUser(s, '  plano-kiosk ');
  assert.equal(s.map.get(LAST_USER_KEY), 'plano-kiosk');
  assert.equal(readLastUser(s), 'plano-kiosk');
  writeLastUser(s, '   ');
  assert.equal(readLastUser(s), '');
  assert.equal(readLastUser(throwing), '');
  assert.doesNotThrow(() => writeLastUser(throwing, 'x'));
});

test('the return state is the page\'s own: mode, query, site and batch, dropped when stale or malformed', () => {
  const s = memory();
  const now = Date.parse('2026-12-05T10:00:00Z');
  assert.equal(readReturn(s, now), null);
  saveReturn(s, { mode: 'kiosk', query: '7.1-12', site: 'Nscale · 16K-EW-LS', batch: 3, stationId: 4 }, now);
  assert.equal(OP_RETURN_KEY, 'tds-op-return');
  assert.deepEqual(readReturn(s, now + 1000), { mode: 'kiosk', query: '7.1-12', site: 'Nscale · 16K-EW-LS', batch: 3, stationId: 4, at: now });
  // Partial: what is missing reads empty.
  saveReturn(s, { mode: 'print' }, now);
  assert.deepEqual(readReturn(s, now), { mode: 'print', query: '', site: '', batch: 0, stationId: null, at: now });
  // A day later it is not where anyone left off.
  assert.equal(readReturn(s, now + 13 * 3600_000), null);
  for (const bad of ['{', '[]', 'null', JSON.stringify({ mode: 'admin', at: now }), JSON.stringify({ mode: 'print' })]) {
    s.setItem(OP_RETURN_KEY, bad);
    assert.equal(readReturn(s, now), null, bad);
  }
  s.setItem(OP_RETURN_KEY, JSON.stringify({ mode: 'print', query: 7, site: {}, batch: '3', stationId: 'x', at: now }));
  assert.deepEqual(readReturn(s, now), { mode: 'print', query: '', site: '', batch: 0, stationId: null, at: now });
  saveReturn(s, null, now);
  assert.equal(s.map.has(OP_RETURN_KEY), false);
  assert.equal(readReturn(throwing, now), null);
  assert.doesNotThrow(() => saveReturn(throwing, { mode: 'print' }, now));
});
