/**
 * The admin-token opt-in of src/api/client.ts.
 *
 * Shared catalogue reads (projects, halls, disciplines, …) go out with the
 * station token when the browser holds one, which is right for Print and
 * Kiosk. An admin screen on the same tablet must not depend on what that
 * station may see, so it can ask for the admin token by name:
 * `api.get(path, { auth: 'admin' })`. Everything else routes as before.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {api, requestAuthHeader, ApiError, keptSignOutWhy, forgetKeptStation} from '../src/api/client.ts';

function setup({admin = 'admin', station = 'station-a'} = {}) {
  const map = new Map();
  globalThis.sessionStorage = globalThis.localStorage = {
    getItem: k => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, v),
    removeItem: k => map.delete(k),
  };
  if (admin) sessionStorage.setItem('tds-admin-token', admin);
  if (station) sessionStorage.setItem('tds-station-token', station);
  delete globalThis.window;
}

/** Records every request and answers each with `respond(url, init)`. */
function recordFetch(respond = () => new Response('[]')) {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({url, method: init.method, authorization: init.headers.Authorization});
    return respond(url, init);
  };
  return calls;
}

test('a shared catalogue read uses the station token unless the caller asks for the admin token', async () => {
  setup();
  const calls = recordFetch();
  await api.get('/api/disciplines');
  await api.get('/api/disciplines', {auth: 'admin'});
  await api.get('/api/projects', {auth: 'admin'});
  await api.get('/api/printers/3/ping', {auth: 'admin'});
  assert.deepEqual(calls.map(c => c.authorization), ['Bearer station-a', 'Bearer admin', 'Bearer admin', 'Bearer admin']);
  assert.ok(calls.every(c => c.method === 'GET'));
});

test('the opt-in changes nothing for a call that already used the admin token', async () => {
  setup();
  const calls = recordFetch();
  await api.get('/api/stations');
  await api.get('/api/stations', {auth: 'admin'});
  await api.get('/api/admin/overview', {auth: 'admin'});
  assert.deepEqual(calls.map(c => c.authorization), ['Bearer admin', 'Bearer admin', 'Bearer admin']);
});

test('requestAuthHeader takes the same opt-in, and routes as before without it', () => {
  setup();
  assert.equal(requestAuthHeader('/api/projects').Authorization, 'Bearer station-a');
  assert.equal(requestAuthHeader('/api/projects', 'GET').Authorization, 'Bearer station-a');
  assert.equal(requestAuthHeader('/api/projects', 'GET', {auth: 'admin'}).Authorization, 'Bearer admin');
  assert.equal(requestAuthHeader('/api/cart?sid=x').Authorization, 'Bearer station-a');
  assert.equal(requestAuthHeader('/api/projects', 'PATCH').Authorization, 'Bearer admin');
});

test('without an admin token the opt-in sends no credentials rather than the station token', async () => {
  setup({admin: null});
  const calls = recordFetch();
  await api.get('/api/disciplines', {auth: 'admin'});
  assert.equal(calls[0].authorization, undefined);
  assert.deepEqual(requestAuthHeader('/api/disciplines', 'GET', {auth: 'admin'}), {});
});

test('a rejected opt-in read clears the admin token it sent and leaves the station session alone', async () => {
  setup();
  recordFetch(() => new Response('{"detail":"Expired token"}', {status: 401}));
  await assert.rejects(api.get('/api/disciplines', {auth: 'admin'}), {status: 401});
  assert.equal(sessionStorage.getItem('tds-admin-token'), null);
  assert.equal(sessionStorage.getItem('tds-station-token'), 'station-a');
});

test('an expired admin session returns to the same admin section after signing in again', async () => {
  setup();
  const assigned = [];
  globalThis.window = {
    location: {pathname: '/admin', search: '', hash: '#history?status=error', assign: url => assigned.push(url)},
  };
  try {
    recordFetch(() => new Response('{"detail":"Expired token"}', {status: 401}));
    await assert.rejects(api.get('/api/stations'), {status: 401});
    assert.deepEqual(assigned, ['/admin/login?redirect=' + encodeURIComponent('/admin#history?status=error')]);

    // A bare /admin (no hash) keeps the address it always produced.
    assigned.length = 0;
    sessionStorage.setItem('tds-admin-token', 'admin');
    globalThis.window.location.hash = '';
    await assert.rejects(api.get('/api/stations'), {status: 401});
    assert.deepEqual(assigned, ['/admin/login?redirect=%2Fadmin']);

    // The login page itself is never a redirect target.
    assigned.length = 0;
    sessionStorage.setItem('tds-admin-token', 'admin');
    globalThis.window.location.pathname = '/admin/login';
    await assert.rejects(api.get('/api/stations'), {status: 401});
    assert.deepEqual(assigned, []);
  } finally {
    delete globalThis.window;
  }
});

// ── The station's 401: why, both copies; Retry-After on ApiError ────────

/** sessionStorage for this tab, localStorage for the device (kept copies). */
function tabAndDevice({ station = 'station-a', kept = station } = {}) {
  const make = () => { const map = new Map(); return { map, getItem: k => map.get(k) ?? null, setItem: (k, v) => map.set(k, String(v)), removeItem: k => map.delete(k) }; };
  globalThis.sessionStorage = make();
  globalThis.localStorage = make();
  sessionStorage.setItem('tds-admin-token', 'admin');
  if (station) { sessionStorage.setItem('tds-station-token', station); sessionStorage.setItem('tds-station-id', '7'); }
  if (kept) { localStorage.setItem('tds-station-token.keep', kept); localStorage.setItem('tds-station-id.keep', '7'); }
}
function onPage(pathname) {
  const assigned = [];
  globalThis.window = { location: { pathname, search: '', hash: '', assign: url => assigned.push(url) } };
  return assigned;
}

test('a station 401 on Print or Kiosk opens sign-in with the reason and the way back', async () => {
  try {
    for (const [path, detail, expected] of [
      ['/', 'Invalid or expired session', '/login?redirect=%2F&why=expired'],
      ['/kiosk', 'Station session revoked; log in again', '/login?redirect=%2Fkiosk&why=revoked'],
      ['/kiosk', 'Station login required', '/login?redirect=%2Fkiosk&why=expired'],
    ]) {
      tabAndDevice();
      const assigned = onPage(path);
      recordFetch(() => new Response(JSON.stringify({ detail }), { status: 401 }));
      await assert.rejects(api.get('/api/cart?sid=x'), { status: 401, message: detail });
      assert.deepEqual(assigned, [expected]);
    }
    // Anywhere else the token goes, but the page stays.
    tabAndDevice();
    const assigned = onPage('/admin');
    recordFetch(() => new Response('{"detail":"Invalid or expired session"}', { status: 401 }));
    await assert.rejects(api.get('/api/cart?sid=x'), { status: 401 });
    assert.deepEqual(assigned, []);
    assert.equal(sessionStorage.getItem('tds-station-token'), null);
  } finally {
    delete globalThis.window;
  }
});

test('a station 401 removes the kept copy of the same sign-in, never a newer one or the admin session', async () => {
  tabAndDevice();
  recordFetch(() => new Response('{"detail":"Invalid or expired session"}', { status: 401 }));
  await assert.rejects(api.get('/api/cart?sid=x'), { status: 401 });
  assert.equal(sessionStorage.getItem('tds-station-token'), null);
  assert.equal(localStorage.getItem('tds-station-token.keep'), null);
  assert.equal(localStorage.getItem('tds-station-id.keep'), null);
  assert.equal(sessionStorage.getItem('tds-admin-token'), 'admin');

  // Another tab has since signed this device in again: its copy stays.
  tabAndDevice({ station: 'station-a', kept: 'station-b' });
  await assert.rejects(api.get('/api/cart?sid=x'), { status: 401 });
  assert.equal(sessionStorage.getItem('tds-station-token'), null);
  assert.equal(localStorage.getItem('tds-station-token.keep'), 'station-b');
  assert.equal(localStorage.getItem('tds-station-id.keep'), '7');

  // An admin 401 never touches the station's copies.
  tabAndDevice();
  await assert.rejects(api.get('/api/stations'), { status: 401 });
  assert.equal(sessionStorage.getItem('tds-admin-token'), null);
  assert.equal(sessionStorage.getItem('tds-station-token'), 'station-a');
  assert.equal(localStorage.getItem('tds-station-token.keep'), 'station-a');
});

test('a station 401 leaves its reason for the other tabs before it removes the kept copy', async () => {
  for (const [detail, why] of [['Station session revoked; log in again', 'revoked'], ['Invalid or expired session', 'expired']]) {
    tabAndDevice();
    // Records the order of the device's writes: the other tabs act on the token's removal.
    const order = [];
    const { getItem, setItem, removeItem } = localStorage;
    Object.assign(localStorage, {
      setItem: (k, v) => { order.push(`set ${k}=${v}`); setItem(k, v); },
      removeItem: k => { order.push(`remove ${k}`); removeItem(k); },
      getItem,
    });
    recordFetch(() => new Response(JSON.stringify({ detail }), { status: 401 }));
    await assert.rejects(api.get('/api/cart?sid=x'), { status: 401 });
    assert.deepEqual(order, [`set tds-station-token.why=${why}`, 'remove tds-station-token.keep', 'remove tds-station-id.keep']);
    assert.equal(keptSignOutWhy(), why);
  }
  // A newer sign-in kept by another tab is not ours: no reason is written over it.
  tabAndDevice({ station: 'station-a', kept: 'station-b' });
  recordFetch(() => new Response('{"detail":"Station session revoked; log in again"}', { status: 401 }));
  await assert.rejects(api.get('/api/cart?sid=x'), { status: 401 });
  assert.equal(localStorage.getItem('tds-station-token.why'), null);
  assert.equal(keptSignOutWhy(), 'signed-out');
});

test('the reason left for other tabs reads as one of the three, else as a sign-out', () => {
  tabAndDevice();
  assert.equal(keptSignOutWhy(), 'signed-out');
  localStorage.setItem('tds-station-token.why', 'revoked');
  assert.equal(keptSignOutWhy(), 'revoked');
  localStorage.setItem('tds-station-token.why', 'nonsense');
  assert.equal(keptSignOutWhy(), 'signed-out');
  forgetKeptStation();
  assert.equal(keptSignOutWhy(), 'signed-out');
  globalThis.localStorage = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); }, removeItem() { throw new Error('blocked'); } };
  assert.equal(keptSignOutWhy(), 'signed-out');
});

test('a sign-in made while a token answers 401 is never removed by that answer', async () => {
  tabAndDevice();
  let release;
  const body = new Promise(ok => (release = ok));
  recordFetch(() => new Response(new ReadableStream({
    async start(controller) { await body; controller.enqueue(new TextEncoder().encode('{"detail":"Invalid or expired session"}')); controller.close(); },
  }), { status: 401 }));
  const pending = assert.rejects(api.get('/api/cart?sid=x'), { status: 401 });
  await new Promise(ok => setTimeout(ok, 5));
  // The operator signs in again (another tab, or this one) before the old answer's body arrives.
  sessionStorage.setItem('tds-station-token', 'station-new');
  localStorage.setItem('tds-station-token.keep', 'station-new');
  release();
  await pending;
  assert.equal(sessionStorage.getItem('tds-station-token'), 'station-new');
  assert.equal(localStorage.getItem('tds-station-token.keep'), 'station-new');
});

test('a request without localStorage (node, a locked-down browser) still handles its 401', async () => {
  tabAndDevice({ kept: null });
  delete globalThis.localStorage;
  recordFetch(() => new Response('{"detail":"Invalid or expired session"}', { status: 401 }));
  await assert.rejects(api.get('/api/cart?sid=x'), { status: 401 });
  assert.equal(sessionStorage.getItem('tds-station-token'), null);
  globalThis.localStorage = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); }, removeItem() { throw new Error('blocked'); } };
  sessionStorage.setItem('tds-station-token', 'station-a');
  await assert.rejects(api.get('/api/cart?sid=x'), { status: 401 });
  assert.equal(sessionStorage.getItem('tds-station-token'), null);
});

test('ApiError keeps Retry-After in seconds for the sign-in countdown', async () => {
  setup();
  recordFetch(() => new Response('{"detail":"Too many login attempts. Try again later."}', { status: 429, headers: { 'Retry-After': '42' } }));
  const error = await api.post('/api/station-auth/login', { username: 'x', password: 'y' }).catch(e => e);
  assert.ok(error instanceof ApiError);
  assert.equal(error.status, 429);
  assert.equal(error.message, 'Too many login attempts. Try again later.');
  assert.equal(error.retryAfter, 42);
  recordFetch(() => new Response('{"detail":"Invalid username or password"}', { status: 401 }));
  const plain = await api.post('/api/station-auth/login', {}).catch(e => e);
  assert.equal(plain.retryAfter, null);
  assert.equal(new ApiError(500, 'x').retryAfter, null);
});
