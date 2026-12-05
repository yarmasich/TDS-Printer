import test from 'node:test';
import assert from 'node:assert/strict';
import {createPinia,setActivePinia} from 'pinia';
import {api, requestAuthHeader} from '../src/api/client.ts';
import {stationPrinter, needsPrinterChoice, useStationAuth} from '../src/stores/stationAuth.ts';
import {RESTORE_TIMEOUT_MS} from '../src/stores/stationAuth.ts';
import {useCart} from '../src/stores/cart.ts';
import {useSession} from '../src/stores/session.ts';
function setup(){setActivePinia(createPinia());const map=new Map();globalThis.sessionStorage=globalThis.localStorage={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)};sessionStorage.setItem('tds-admin-token','admin');sessionStorage.setItem('tds-station-token','station-a');sessionStorage.setItem('tds-station-id','1');}
const deferred=()=>{let resolve;return {promise:new Promise(r=>resolve=r),resolve:v=>resolve(v)}};
test('operator and admin authorization stay independent',()=>{setup();assert.equal(requestAuthHeader('/api/cart?sid=x').Authorization,'Bearer station-a');assert.equal(requestAuthHeader('/api/labels/4/preview').Authorization,'Bearer station-a');assert.equal(requestAuthHeader('/api/print').Authorization,'Bearer station-a');assert.equal(requestAuthHeader('/api/print/test').Authorization,'Bearer admin');assert.equal(requestAuthHeader('/api/stations').Authorization,'Bearer admin');assert.deepEqual(requestAuthHeader('/api/station-auth/login'),{});sessionStorage.removeItem('tds-station-token');assert.deepEqual(requestAuthHeader('/api/cart'),{});});
test('failed station login preserves admin session',async()=>{setup();globalThis.fetch=async()=>new Response('{"detail":"Invalid credentials"}',{status:401});await assert.rejects(api.post('/api/station-auth/login',{}));assert.equal(sessionStorage.getItem('tds-admin-token'),'admin');});
test('delayed unauthorized response cannot sign out new station',async()=>{setup();const pending=deferred();globalThis.fetch=()=>pending.promise;const request=api.get('/api/cart?sid=x');sessionStorage.setItem('tds-station-token','station-b');pending.resolve(new Response('{}',{status:401}));await assert.rejects(request);assert.equal(sessionStorage.getItem('tds-station-token'),'station-b');});
test('station account keeps its own Print and Kiosk cart IDs',()=>{setup();const session=useSession();const first=session.ensure();assert.notEqual(first,session.ensure('kiosk'));sessionStorage.setItem('tds-station-id','2');assert.notEqual(first,session.ensure());sessionStorage.setItem('tds-station-id','1');assert.equal(first,session.ensure());});
test('logout clears both local carts and rejects old snapshots',async()=>{setup();const pending=deferred();globalThis.fetch=()=>pending.promise;const cart=useCart();useCart('kiosk').items=[{id:2}];const request=cart.fetch();useStationAuth().logout();pending.resolve(new Response('[{"id":1}]'));await request;assert.deepEqual(cart.items,[]);assert.deepEqual(useCart('kiosk').items,[]);assert.equal(sessionStorage.getItem('tds-admin-token'),'admin');});
test('bulk add stops when station changes during a request',async()=>{setup();const pending=deferred();let calls=0;globalThis.fetch=()=>{calls++;return pending.promise};const request=useCart().addMany([1,2,3]);sessionStorage.setItem('tds-station-token','station-b');pending.resolve(new Response('{}'));await request;assert.equal(calls,1);});
test('an unauthorized print releases the cart lock even though it clears the station token',async()=>{setup();globalThis.fetch=async(url,init)=>init.method==='POST'?new Response('{"detail":"Station session expired"}',{status:401}):new Response('[]');const cart=useCart();cart.items=[{id:1,status:'queued'}];await assert.rejects(cart.printAll(),/Station session expired/);assert.equal(sessionStorage.getItem('tds-station-token'),null);assert.equal(cart.printing,false);assert.equal(cart.hasPrinting,false);});
test('a stale print cannot release the lock the next station holds',async()=>{setup();const first=deferred(),second=deferred();let n=0;globalThis.fetch=()=>++n===1?first.promise:n===2?second.promise:Promise.resolve(new Response('[]'));const cart=useCart();cart.items=[{id:1,status:'queued'}];const stale=cart.printAll();useStationAuth().logout();sessionStorage.setItem('tds-station-token','station-b');cart.items=[{id:2,status:'queued'}];const current=cart.printAll();first.resolve(new Response('{}',{status:409}));await assert.rejects(stale);assert.equal(cart.printing,true);second.resolve(new Response('{}'));await current;assert.equal(cart.printing,false);});
test('a backend outage keeps the print page reachable while a revoked session fails closed',async()=>{setup();sessionStorage.removeItem('tds-station-token');const auth=useStationAuth();globalThis.fetch=async()=>new Response('{"required":false}');await auth.restore();assert.equal(auth.required,false);
 for(const outage of [async()=>{throw new TypeError('Failed to fetch')},async()=>new Response('{"detail":"offline"}',{status:503})]){globalThis.fetch=outage;await auth.restore();assert.equal(auth.required,false);assert.equal(auth.error,'');}
 sessionStorage.setItem('tds-station-token','station-a');globalThis.fetch=async(url)=>url.endsWith('/status')?new Response('{"required":false}'):new Response('{"detail":"Station session expired"}',{status:401});await auth.restore();assert.equal(auth.required,true);assert.equal(auth.error,'Station session expired');assert.equal(auth.station,null);assert.equal(sessionStorage.getItem('tds-station-token'),null);});

test('saving RFID settings uses the admin token even with a station session', async () => {
  setup();
  globalThis.fetch = async (_url, request) => {
    assert.equal(request.method, 'PATCH');
    assert.equal(request.headers.Authorization, 'Bearer admin');
    assert.deepEqual(JSON.parse(request.body), { require_rfid: false });
    return new Response(JSON.stringify({ id: 1, require_rfid: false }));
  };
  assert.equal((await api.patch('/api/projects/1', { require_rfid: false })).require_rfid, false);
  assert.equal(sessionStorage.getItem('tds-admin-token'), 'admin');
  assert.equal(sessionStorage.getItem('tds-station-token'), 'station-a');
});

test('a rejected shared catalogue read only clears the token it sent', async () => {
  setup();
  globalThis.fetch = async (_url, request) => {
    assert.equal(request.headers.Authorization, 'Bearer station-a');
    return new Response('{"detail":"Expired token"}', { status: 401 });
  };
  await assert.rejects(api.get('/api/projects'), { status: 401 });
  assert.equal(sessionStorage.getItem('tds-admin-token'), 'admin');
  assert.equal(sessionStorage.getItem('tds-station-token'), null);
});

test('station routing uses the template intersection and only eligible defaults', () => {
  const discipline = { printer_id: 1, printer_ids: [1, 2] };
  const first = { id: 1, name: 'WS1' };
  const second = { id: 2, name: 'XAI' };
  const other = { id: 3, name: 'Other' };
  const station = { allowed_printers: [second, other], default_printer_id: 3 };
  assert.equal(stationPrinter(station, discipline).printer_id, 2);
  station.allowed_printers.push(first);
  assert.equal(needsPrinterChoice(station, discipline), true);
  station.default_printer_id = 1;
  assert.equal(stationPrinter(station, discipline).printer_id, 1);
  assert.equal(needsPrinterChoice(station, discipline), false);
});

// ── Keep this device signed in (Must 18), reachable, other tabs ──────────

/** A tab: its own sessionStorage over the device's shared localStorage. */
function device() {
  const local = new Map();
  const store = (map) => ({ map, getItem: k => map.get(k) ?? null, setItem: (k, v) => map.set(k, String(v)), removeItem: k => map.delete(k) });
  const tab = () => { const s = store(new Map()); globalThis.sessionStorage = s; return s; };
  globalThis.localStorage = store(local);
  return { local, tab };
}
const station7 = { id: 7, username: 'plano', display_name: 'Plano1', enabled: true, allowed_printers: [], default_printer_id: null, projects: [] };
const answer = (calls) => async (url, init) => {
  calls.push({ url, auth: init.headers.Authorization });
  if (url.endsWith('/api/station-auth/status')) return new Response('{"required":true}');
  if (url.endsWith('/api/station-auth/me')) return new Response(JSON.stringify(station7));
  if (url.endsWith('/api/station-auth/login')) return new Response(JSON.stringify({ access_token: 'tok-7', token_type: 'bearer', station: station7 }));
  return new Response('[]');
};

test('signing in with "Keep this device signed in" mirrors the token and id; without it no copy is left', async () => {
  setActivePinia(createPinia());
  const { local, tab } = device();
  const session = tab();
  globalThis.fetch = answer([]);
  const auth = useStationAuth();
  await auth.login('plano', 'pw', true);
  assert.equal(session.getItem('tds-station-token'), 'tok-7');
  assert.equal(session.getItem('tds-station-id'), '7');
  assert.equal(local.get('tds-station-token.keep'), 'tok-7');
  assert.equal(local.get('tds-station-id.keep'), '7');
  // The old two-argument call keeps today's behaviour: this tab only, and an
  // older kept sign-in on this device is not left behind.
  await auth.login('plano', 'pw');
  assert.equal(session.getItem('tds-station-token'), 'tok-7');
  assert.equal(local.has('tds-station-token.keep'), false);
  assert.equal(local.has('tds-station-id.keep'), false);
});

test('a new window copies the kept sign-in back into its session before restore() reads it', async () => {
  setActivePinia(createPinia());
  const { local, tab } = device();
  local.set('tds-station-token.keep', 'tok-7');
  local.set('tds-station-id.keep', '7');
  const session = tab();
  const calls = [];
  globalThis.fetch = answer(calls);
  const auth = useStationAuth();
  await auth.restore();
  assert.equal(session.getItem('tds-station-token'), 'tok-7');
  assert.equal(session.getItem('tds-station-id'), '7');
  assert.deepEqual(calls.map(c => [c.url, c.auth]), [['/api/station-auth/status', undefined], ['/api/station-auth/me', 'Bearer tok-7']]);
  assert.equal(auth.station.id, 7);
  assert.equal(auth.reachable, true);
  // The cart ids are this station's at once.
  assert.match(useSession().ensure('kiosk'), /./);
  assert.ok([...local.keys()].includes('tds.sid.kiosk.station.7'));
  // A tab that already holds a session keeps its own.
  session.setItem('tds-station-token', 'tok-other');
  local.set('tds-station-token.keep', 'tok-7');
  await auth.restore();
  assert.equal(session.getItem('tds-station-token'), 'tok-other');
});

test('restore() keeps the kept id in step with the station the server names', async () => {
  setActivePinia(createPinia());
  const { local, tab } = device();
  local.set('tds-station-token.keep', 'tok-7');
  local.set('tds-station-id.keep', '3');
  tab();
  globalThis.fetch = answer([]);
  await useStationAuth().restore();
  assert.equal(sessionStorage.getItem('tds-station-id'), '7');
  assert.equal(local.get('tds-station-id.keep'), '7');
});

test('sign-out and a 401 in restore() remove both copies; the admin session stays', async () => {
  setActivePinia(createPinia());
  const { local, tab } = device();
  const session = tab();
  session.setItem('tds-admin-token', 'admin');
  globalThis.fetch = answer([]);
  const auth = useStationAuth();
  await auth.login('plano', 'pw', true);
  auth.logout();
  for (const key of ['tds-station-token', 'tds-station-id']) assert.equal(session.getItem(key), null, key);
  for (const key of ['tds-station-token.keep', 'tds-station-id.keep']) assert.equal(local.has(key), false, key);
  assert.equal(session.getItem('tds-admin-token'), 'admin');

  await auth.login('plano', 'pw', true);
  globalThis.fetch = async (url) => url.endsWith('/status') ? new Response('{"required":true}') : new Response('{"detail":"Station session revoked; log in again"}', { status: 401 });
  await auth.restore();
  assert.equal(auth.error, 'Station session revoked; log in again');
  assert.equal(auth.reachable, true, 'a 401 is an answer');
  assert.equal(session.getItem('tds-station-token'), null);
  assert.equal(local.has('tds-station-token.keep'), false);
  assert.equal(local.has('tds-station-id.keep'), false);
  // Nothing comes back on the next check.
  globalThis.fetch = answer([]);
  await auth.restore();
  assert.equal(auth.station, null);
  assert.equal(session.getItem('tds-station-token'), null);
});

test('reachable says whether the server answered: unknown, then yes or no; an outage still changes nothing else', async () => {
  setActivePinia(createPinia());
  device().tab();
  const auth = useStationAuth();
  assert.equal(auth.reachable, null);
  globalThis.fetch = async () => new Response('{"required":false}');
  await auth.restore();
  assert.equal(auth.reachable, true);
  for (const outage of [async () => { throw new TypeError('Failed to fetch'); }, async () => new Response('{"detail":"offline"}', { status: 503 }), async () => new Response('bad gateway', { status: 502 })]) {
    globalThis.fetch = outage;
    await auth.restore();
    assert.equal(auth.reachable, false);
    assert.equal(auth.required, false);
    assert.equal(auth.error, '');
  }
  globalThis.fetch = async () => new Response('{"required":true}');
  await auth.restore();
  assert.equal(auth.reachable, true);
  assert.equal(auth.required, true);
});

test('a status request that never answers is no answer after RESTORE_TIMEOUT_MS', async (t) => {
  setActivePinia(createPinia());
  device().tab();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  globalThis.fetch = () => new Promise(() => {});
  const auth = useStationAuth();
  const pending = auth.restore();
  t.mock.timers.tick(RESTORE_TIMEOUT_MS - 1);
  await Promise.resolve();
  assert.equal(auth.reachable, null);
  t.mock.timers.tick(1);
  await pending;
  assert.equal(auth.reachable, false);
  assert.equal(auth.error, '');
  assert.equal(auth.station, null);
});

test('a station check that answers status but never /me is no answer either, and a late /me still lands', async (t) => {
  setActivePinia(createPinia());
  const { local, tab } = device();
  local.set('tds-station-token.keep', 'tok-7');
  local.set('tds-station-id.keep', '7');
  tab();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let answerMe;
  globalThis.fetch = async (url) => {
    if (url.endsWith('/api/station-auth/status')) return new Response('{"required":true}');
    return new Promise((ok) => (answerMe = () => ok(new Response(JSON.stringify(station7)))));
  };
  const auth = useStationAuth();
  const pending = auth.restore();
  for (let i = 0; i < 5; i++) await Promise.resolve();
  // Status alone says nothing about this station: reachable is not yet true.
  assert.equal(auth.reachable, null);
  t.mock.timers.tick(RESTORE_TIMEOUT_MS);
  await pending;
  // A kept token and no word on it from the server: the connection screen, never the form.
  assert.equal(auth.reachable, false);
  assert.equal(auth.station, null);
  assert.equal(auth.error, '');
  // The sign-in page checks again: status answers, /me does not yet. Still no answer.
  const firstMe = answerMe;
  const again = auth.restore();
  for (let i = 0; i < 5; i++) await Promise.resolve();
  assert.equal(auth.reachable, false);
  t.mock.timers.tick(RESTORE_TIMEOUT_MS);
  await again;
  assert.equal(auth.reachable, false);
  firstMe();
  for (let i = 0; i < 10; i++) await Promise.resolve();
  await new Promise((ok) => setImmediate(ok));
  assert.equal(auth.reachable, true);
  assert.equal(auth.station?.id, 7);
});

test('removing the kept sign-in in another tab signs out the tabs that share it, and only those', async () => {
  setActivePinia(createPinia());
  const { local, tab } = device();
  local.set('tds-station-token.keep', 'tok-7');
  local.set('tds-station-id.keep', '7');
  const session = tab();
  globalThis.fetch = answer([]);
  const auth = useStationAuth();
  await auth.restore();
  useCart('kiosk').items = [{ id: 1 }];
  const event = (over) => ({ key: 'tds-station-token.keep', oldValue: 'tok-7', newValue: null, ...over });
  // Not ours, or not a removal: nothing happens.
  for (const other of [event({ key: 'tds-theme' }), event({ key: null }), event({ newValue: 'tok-8' }), event({ oldValue: 'tok-other' }), event({ oldValue: null })]) {
    assert.equal(auth.signedOutElsewhere(other), false, JSON.stringify(other));
    assert.equal(session.getItem('tds-station-token'), 'tok-7');
  }
  assert.equal(auth.signedOutElsewhere(event()), true);
  assert.equal(session.getItem('tds-station-token'), null);
  assert.equal(session.getItem('tds-station-id'), null);
  assert.equal(auth.station, null);
  assert.deepEqual(useCart('kiosk').items, []);
  // Already signed out: a second event changes nothing.
  assert.equal(auth.signedOutElsewhere(event()), false);
});

test('signing out leaves "signed-out" for the other tabs before the kept copy goes; a new kept sign-in clears it', async () => {
  setActivePinia(createPinia());
  const { local, tab } = device();
  local.set('tds-station-token.keep', 'tok-7');
  local.set('tds-station-id.keep', '7');
  local.set('tds-station-token.why', 'revoked');
  tab();
  globalThis.fetch = answer([]);
  const auth = useStationAuth();
  await auth.restore();
  const order = [];
  const { setItem, removeItem } = globalThis.localStorage;
  globalThis.localStorage.setItem = (k, v) => { order.push(`set ${k}=${v}`); setItem(k, v); };
  globalThis.localStorage.removeItem = (k) => { order.push(`remove ${k}`); removeItem(k); };
  auth.logout();
  assert.deepEqual(order, ['set tds-station-token.why=signed-out', 'remove tds-station-token.keep', 'remove tds-station-id.keep']);
  order.length = 0;
  await auth.login('plano', 'pw', true);
  assert.equal(local.has('tds-station-token.why'), false);
  assert.equal(local.get('tds-station-token.keep'), 'tok-7');
});

test('a revoked session found by restore() leaves "revoked" for the other tabs; the sign-out after it does not overwrite it', async () => {
  setActivePinia(createPinia());
  const { local, tab } = device();
  local.set('tds-station-token.keep', 'tok-7');
  local.set('tds-station-id.keep', '7');
  tab();
  globalThis.fetch = async (url) => url.endsWith('/api/station-auth/status')
    ? new Response('{"required":true}')
    : new Response('{"detail":"Station session revoked; log in again"}', { status: 401 });
  const auth = useStationAuth();
  await auth.restore();
  assert.equal(auth.error, 'Station session revoked; log in again');
  assert.equal(local.has('tds-station-token.keep'), false);
  assert.equal(local.get('tds-station-token.why'), 'revoked');
});

test('signing this tab out never removes a newer kept sign-in made in another tab', async () => {
  setActivePinia(createPinia());
  const { local, tab } = device();
  const session = tab();
  session.setItem('tds-station-token', 'tok-old');
  local.set('tds-station-token.keep', 'tok-new');
  local.set('tds-station-id.keep', '8');
  const auth = useStationAuth();
  auth.logout();
  assert.equal(local.get('tds-station-token.keep'), 'tok-new');
  // A 401 in restore(): the client already cleared this tab's token.
  session.setItem('tds-station-token', 'tok-old');
  globalThis.fetch = async (url) => url.endsWith('/status') ? new Response('{"required":true}') : new Response('{"detail":"Invalid or expired session"}', { status: 401 });
  await auth.restore();
  assert.equal(auth.error, 'Invalid or expired session');
  assert.equal(session.getItem('tds-station-token'), null);
  assert.equal(local.get('tds-station-token.keep'), 'tok-new');
  assert.equal(local.get('tds-station-id.keep'), '8');
});
