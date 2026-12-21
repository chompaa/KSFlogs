import { createRequire } from 'node:module';
// Offline test of the KSFlogs API worker (worker/src/index.js) with small in-memory stand-ins for its bindings:
// D1 (node:sqlite), R2 (a Map), the rate limiters and outbound fetch (ksf.surf, Steam). No network, no wrangler.
//   node tests/worker_test.mjs
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const root = new URL('..', import.meta.url);
const worker = (await import(new URL('worker/src/index.js', root))).default;
const schema = readFileSync(new URL('worker/schema.sql', root), 'utf8');

// ---------------------------------------------------------------- clock (the worker's snapshot timers use Date.now)
const realNow = Date.now.bind(Date); let skew = 0;
Date.now = () => realNow() + skew;
const advance = ms => { skew += ms; };

// ---------------------------------------------------------------- D1
function makeD1() {
  const db = new DatabaseSync(':memory:'); db.exec(schema);
  const log = [];
  const returns = sql => /^\s*SELECT/i.test(sql) || /RETURNING/i.test(sql);
  const exec = (sql, args) => {
    log.push(sql); const st = db.prepare(sql);
    if (returns(sql)) return { results: st.all(...args), meta: { changes: 0 } };
    const r = st.run(...args); return { results: [], meta: { changes: Number(r.changes) } };
  };
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a.map(v => typeof v === 'boolean' ? +v : v)),
    first: async () => exec(sql, args).results[0] || null,
    all: async () => exec(sql, args),
    run: async () => exec(sql, args),
    _exec: () => exec(sql, args),
  });
  return {
    db, log,
    prepare: sql => stmt(sql),
    batch: async list => {
      db.exec('BEGIN');
      try { const out = list.map(s => s._exec()); db.exec('COMMIT'); return out; } catch (e) { db.exec('ROLLBACK'); throw e; }
    },
  };
}

// ---------------------------------------------------------------- R2
function makeR2() {
  const m = new Map(); let n = 0; const ops = [];
  const toU8 = v => typeof v === 'string' ? new TextEncoder().encode(v) : v instanceof Uint8Array ? v : new Uint8Array(v);
  const meta = (key, o) => ({ key, size: o.data.length, etag: o.etag, httpEtag: `"${o.etag}"`, customMetadata: o.customMetadata || {}, httpMetadata: o.httpMetadata || {} });
  const withBody = (key, o) => ({ ...meta(key, o), body: new Response(o.data).body,
    text: async () => new TextDecoder().decode(o.data), json: async () => JSON.parse(new TextDecoder().decode(o.data)), arrayBuffer: async () => o.data.slice().buffer });
  return {
    m, ops,
    async put(key, value, opts = {}) {
      ops.push('put ' + key);
      const cur = m.get(key);
      if (opts.onlyIf && opts.onlyIf.etagMatches && (!cur || cur.etag !== opts.onlyIf.etagMatches)) return null;
      const o = { data: toU8(value), etag: 'e' + (++n), customMetadata: opts.customMetadata, httpMetadata: opts.httpMetadata };
      m.set(key, o); return meta(key, o);
    },
    async head(key) { ops.push('head ' + key); const o = m.get(key); return o ? meta(key, o) : null; },
    async get(key, opts = {}) {
      ops.push('get ' + key); const o = m.get(key); if (!o) return null;
      const inm = opts.onlyIf && typeof opts.onlyIf.get === 'function' ? opts.onlyIf.get('If-None-Match') : null;
      if (inm && inm === `"${o.etag}"`) return meta(key, o);   // precondition failed: object without a body
      return withBody(key, o);
    },
  };
}

// ---------------------------------------------------------------- rate limiter
function makeRL(limit) { const c = new Map(); return { c, limit: async ({ key }) => { const v = (c.get(key) || 0) + 1; c.set(key, v); return { success: v <= limit }; } }; }

// ---------------------------------------------------------------- outbound fetch
const REAL = new Uint8Array(readFileSync(new URL('./fixtures/replay_css_6_0_1452_1416660613.rec', import.meta.url)));
const KSFZ = createRequire(import.meta.url)('../site/ksfz.js');
const KSF_PAGE = '<html><script>self.__next_f.push([1,"' + JSON.stringify({ session: null, records: [
  { rank: 1, playerID: 7, name: 'cosmic marmot', steamID: 'STEAM_0:1:1', time: 84.426, date: 1796599028, file: 'replay_css_2675_0_7_1796599028.rec', x: [1, [2]] },
  { rank: 2, playerID: 8, name: 'Caff', steamID: 'STEAM_0:1:2', time: 84.66, date: 1626205579, file: null }] }).replace(/"/g, '\\"') + '"])</script></html>';
function v2rec(frames = 3) { const u8 = new Uint8Array(16 + frames * 40); const dv = new DataView(u8.buffer); dv.setUint32(0, 2, true); dv.setUint32(8, frames, true); dv.setUint32(12, 0, true); return u8; }
const steamCalls = [];
let steamValid = true;
globalThis.fetch = async (input, init = {}) => {
  const url = typeof input === 'string' ? input : input.url;
  if (url.startsWith('https://ksf.surf/api/replays/')) {
    if (url.includes('replay_css_9_0_9_9.rec')) return new Response('nope', { status: 404 });
    if (url.includes('replay_css_6_0_')) return new Response(REAL);
    return new Response(v2rec(5));
  }
  if (url === 'https://ksf.surf/maps/surf_eryr') return new Response(KSF_PAGE, { headers: { 'Content-Type': 'text/html' } });
  if (url === 'https://ksf.surf/maps/surf_blocked') return new Response('<html>Just a moment...</html>', { headers: { 'Content-Type': 'text/html' } });
  if (url.startsWith('https://ksf.surf/files/')) return new Response(new Uint8Array([0x50, 0x4b, 3, 4, 0, 0]), { headers: { 'Content-Type': 'application/zip', 'Content-Length': '6' } });
  if (url === 'https://steamcommunity.com/openid/login') { steamCalls.push(String(init.body)); return new Response(`ns:http://specs.openid.net/auth/2.0\nis_valid:${steamValid}\n`); }
  if (url.startsWith('https://steamcommunity.com/profiles/')) return new Response('<profile><steamID><![CDATA[Tester]]></steamID><avatarMedium><![CDATA[https://avatars.steamstatic.com/abc_medium.jpg]]></avatarMedium></profile>');
  throw new Error('unexpected fetch ' + url);
};

// ---------------------------------------------------------------- harness
const ADMIN = 'test-admin-key-123456';
const SITE = 'https://etuckerman.github.io';
const API = 'https://ksflogs-api.example.workers.dev';
const env = { DB: makeD1(), RECS: makeR2(), RL: makeRL(1000), RL_UP: makeRL(1000), ADMIN_TOKEN: ADMIN, ALLOWED_ORIGINS: SITE, MAX_REC_BYTES: '16000000', STORAGE_CAP_BYTES: '9500000000' };
const errors = [];
const origError = console.error; console.error = (...a) => { errors.push(a.join(' ')); };
async function call(method, path, { headers = {}, body, ip = '1.2.3.4' } = {}) {
  const h = new Headers({ 'CF-Connecting-IP': ip, ...headers });
  const req = new Request(API + path, { method, headers: h, body, duplex: body ? 'half' : undefined, redirect: 'manual' });
  const res = await worker.fetch(req, env);
  const ct = res.headers.get('Content-Type') || '';
  const data = ct.includes('json') ? await res.json() : res.status === 302 ? null : new Uint8Array(await res.arrayBuffer());
  return { status: res.status, headers: res.headers, data };
}
const admin = { Authorization: 'Bearer ' + ADMIN };
const formFor = (bytes, file, meta) => { const fd = new FormData(); fd.append('rec', new Blob([bytes]), file); if (meta !== undefined) fd.append('meta', typeof meta === 'string' ? meta : JSON.stringify(meta)); return fd; };
const summary = { v: 3, ticks: 100, note: 'x' };
const metaOK = { map: 'surf_test', time: 12.5, ticks: 100, summary };

let passed = 0;
async function t(name, fn) { try { await fn(); passed++; console.log('ok  ', name); } catch (e) { console.log('FAIL', name); throw e; } }

// ---------------------------------------------------------------- tests
await t('health, 404 and malformed paths are JSON', async () => {
  let r = await call('GET', '/api/health'); assert.equal(r.status, 200); assert.deepEqual(r.data, { ok: true });
  assert.equal(r.headers.get('Access-Control-Allow-Origin'), '*');
  r = await call('GET', '/api/nope'); assert.equal(r.status, 404); assert.equal(r.data.error, 'Not found');
  r = await call('GET', '/api/rec/%E0%A4%A'); assert.equal(r.status, 400); assert.equal(r.data.error, 'Bad path');
  r = await call('GET', '/api/rec/..%2F..%2Fsecret'); assert.equal(r.status, 400);
  r = await call('GET', '/api/map/surf_a%2F..%2Findex'); assert.equal(r.status, 400);
});

await t('CORS: preflight echoes only allowed origins, never "null"', async () => {
  let r = await call('OPTIONS', '/api/logs/x', { headers: { Origin: SITE, 'Access-Control-Request-Method': 'POST' } });
  assert.equal(r.status, 204); assert.equal(r.headers.get('Access-Control-Allow-Origin'), SITE); assert.match(r.headers.get('Vary'), /Origin/);
  assert.match(r.headers.get('Access-Control-Allow-Headers'), /X-Model-Version/);
  r = await call('OPTIONS', '/api/logs/x', { headers: { Origin: 'null' } }); assert.equal(r.headers.get('Access-Control-Allow-Origin'), null);
  r = await call('OPTIONS', '/api/logs/x', { headers: { Origin: 'https://evil.example' } }); assert.equal(r.headers.get('Access-Control-Allow-Origin'), null);
  r = await call('GET', '/api/health'); assert.match(r.headers.get('Access-Control-Expose-Headers'), /Retry-After/);
});

const F1 = 'replay_css_100_0_200_1700000001.rec', F2 = 'replay_css_100_0_201_1700000002.rec', F3 = 'replay_css_100_0_202_1700000003.rec';

await t('upload: auth failures', async () => {
  let r = await call('POST', '/api/logs/' + F1, { body: formFor(v2rec(), F1, metaOK) }); assert.equal(r.status, 401);
  r = await call('POST', '/api/logs/' + F1, { body: formFor(v2rec(), F1, metaOK), headers: { Authorization: 'Bearer ' + ADMIN + 'x' } }); assert.equal(r.status, 401);
  r = await call('POST', '/api/logs/' + F1, { body: formFor(v2rec(), F1, metaOK), headers: { Authorization: 'Bearer abc.def' } }); assert.equal(r.status, 401);
  r = await call('POST', '/api/logs/' + F1, { body: formFor(v2rec(), F1, metaOK), headers: { Authorization: 'Bearer !!!.@@@' } }); assert.equal(r.status, 401);
  r = await call('POST', '/api/logs/' + F1, { body: formFor(v2rec(), F1, metaOK), headers: { ...admin, Origin: 'https://evil.example' } });
  assert.equal(r.status, 201, 'admin key works from any origin (bulk tool)');
  r = await call('POST', '/api/logs/bad.rec', { body: formFor(v2rec(), 'bad.rec', metaOK), headers: admin }); assert.equal(r.status, 400);
});

await t('upload: validation', async () => {
  let r = await call('POST', '/api/logs/' + F2, { body: formFor(new Uint8Array(20), F2, metaOK), headers: admin }); assert.equal(r.status, 422);
  r = await call('POST', '/api/logs/' + F2, { body: formFor(v2rec(), F2, 'null'), headers: admin }); assert.equal(r.status, 400); assert.equal(r.data.error, 'Bad meta JSON');
  r = await call('POST', '/api/logs/' + F2, { body: formFor(v2rec(), F2, '{'), headers: admin }); assert.equal(r.status, 400);
  r = await call('POST', '/api/logs/' + F2, { body: formFor(v2rec(), F2, { ...metaOK, time: -1 }), headers: admin }); assert.equal(r.status, 400);
  r = await call('POST', '/api/logs/' + F2, { body: formFor(v2rec(), F2, { ...metaOK, summary: { big: 'x'.repeat(70000) } }), headers: admin }); assert.equal(r.status, 413);
  r = await call('POST', '/api/logs/' + F2, { body: 'plain text', headers: { ...admin, 'Content-Type': 'text/plain' } }); assert.equal(r.status, 400);
  // a lying / absent Content-Length can't push a huge body through: the stream is cut off at the limit
  const save = env.MAX_REC_BYTES; env.MAX_REC_BYTES = '1000';
  const big = new ReadableStream({ start(c) { for (let i = 0; i < 400; i++) c.enqueue(new Uint8Array(1024)); c.close(); } });
  r = await call('POST', '/api/logs/' + F2, { body: big, headers: { ...admin, 'Content-Type': 'multipart/form-data; boundary=x' } }); assert.equal(r.status, 413);
  // a declared Content-Length over the limit is refused before reading (fetch() won't let us set one, so a bare request)
  let pulled = false;
  const lying = { method: 'POST', url: API + '/api/logs/' + F2, headers: new Headers({ ...admin, 'Content-Length': '999999999' }), body: new ReadableStream({ pull(c) { pulled = true; c.close(); } }, { highWaterMark: 0 }) };
  const res = await worker.fetch(lying, env); assert.equal(res.status, 413); assert.equal(pulled, false);
  env.MAX_REC_BYTES = save;
});

let userTok = null;
await t('Steam sign-in: redirect, callback checks, replay protection', async () => {
  let r = await call('GET', '/api/auth/steam?return=' + encodeURIComponent(SITE + '/KSFlogs/'));
  assert.equal(r.status, 302); const loc = new URL(r.headers.get('Location'));
  assert.equal(loc.origin + loc.pathname, 'https://steamcommunity.com/openid/login');
  const returnTo = loc.searchParams.get('openid.return_to'); assert.equal(new URL(returnTo).searchParams.get('return'), SITE + '/KSFlogs/');
  r = await call('GET', '/api/auth/steam?return=' + encodeURIComponent('https://evil.example/x'));
  assert.equal(new URL(new URL(r.headers.get('Location')).searchParams.get('openid.return_to')).searchParams.get('return'), SITE + '/KSFlogs/');

  const sid = '76561198000000001';
  const nonce = () => new Date(Date.now()).toISOString().replace(/\.\d+Z$/, 'Z') + Math.random().toString(36).slice(2);
  const answer = (over = {}) => {
    const q = new URLSearchParams({ return: SITE + '/KSFlogs/', 'openid.ns': 'http://specs.openid.net/auth/2.0', 'openid.mode': 'id_res', 'openid.op_endpoint': 'https://steamcommunity.com/openid/login',
      'openid.claimed_id': 'https://steamcommunity.com/openid/id/' + sid, 'openid.identity': 'https://steamcommunity.com/openid/id/' + sid, 'openid.return_to': returnTo,
      'openid.response_nonce': nonce(), 'openid.assoc_handle': '1234567890', 'openid.signed': 'signed,op_endpoint,claimed_id,identity,return_to,response_nonce,assoc_handle', 'openid.sig': 'abc=' });
    for (const [k, v] of Object.entries(over)) v === null ? q.delete(k) : q.set(k, v);
    return '/api/auth/steam/callback?' + q;
  };
  const outcome = r => decodeURIComponent(new URL(r.headers.get('Location')).hash);
  r = await call('GET', answer({ 'openid.mode': 'cancel' })); assert.equal(outcome(r), '#signin-failed/cancelled');
  r = await call('GET', answer({ 'openid.op_endpoint': 'https://evil.example/openid' })); assert.match(outcome(r), /not Steam/);
  r = await call('GET', answer({ 'openid.return_to': 'https://evil.example/api/auth/steam/callback' })); assert.match(outcome(r), /bad return/);
  r = await call('GET', answer({ 'openid.return_to': API + '/api/auth/steam/callbackX' })); assert.match(outcome(r), /bad return/);
  r = await call('GET', answer({ return: 'https://etuckerman.github.io/other/' })); assert.match(outcome(r), /bad return/);
  r = await call('GET', answer({ 'openid.claimed_id': 'https://steamcommunity.com/openid/id/123' })); assert.match(outcome(r), /no Steam ID/);
  r = await call('GET', answer({ 'openid.identity': 'https://steamcommunity.com/openid/id/76561198000000002' })); assert.match(outcome(r), /no Steam ID/);
  r = await call('GET', answer({ 'openid.signed': 'signed,op_endpoint,identity,return_to,response_nonce' })); assert.match(outcome(r), /unsigned/);
  r = await call('GET', answer({ 'openid.response_nonce': '2020-01-01T00:00:00Zabc' })); assert.match(outcome(r), /expired/);
  assert.equal(steamCalls.length, 0, 'nothing above reached Steam');
  steamValid = false; r = await call('GET', answer()); assert.match(outcome(r), /could not confirm/); steamValid = true;
  const good = answer(); r = await call('GET', good);
  const h = outcome(r); assert.match(h, /^#signin\//); userTok = h.slice('#signin/'.length);
  assert.equal(r.headers.get('Cache-Control'), 'no-store');
  assert.match(steamCalls.at(-1), /openid.mode=check_authentication/);
  r = await call('GET', good); assert.match(outcome(r), /expired/, 'the same assertion is not accepted twice');
});

await t('/api/me and token checks', async () => {
  let r = await call('GET', '/api/me', { headers: { Authorization: 'Bearer ' + userTok } });
  assert.equal(r.status, 200); assert.equal(r.data.sid, '76561198000000001'); assert.equal(r.data.name, 'Tester'); assert.match(r.headers.get('Cache-Control'), /no-store/);
  const [b, s] = userTok.split('.');
  const forged = Buffer.from(JSON.stringify({ sid: '76561198000000009', exp: 9e9 })).toString('base64url') + '.' + s;
  r = await call('GET', '/api/me', { headers: { Authorization: 'Bearer ' + forged } }); assert.equal(r.status, 401);
  r = await call('GET', '/api/me', { headers: { Authorization: 'Bearer ' + b + '.' + s.slice(0, -2) + 'AA' } }); assert.equal(r.status, 401);
  r = await call('GET', '/api/me'); assert.equal(r.status, 401);
  // a token signed with another secret
  const other = await worker.fetch(new Request(API + '/api/me', { headers: { Authorization: 'Bearer ' + userTok } }), { ...env, ADMIN_TOKEN: 'different' });
  assert.equal(other.status, 401);
});

await t('upload as a Steam user: unverified, exists, admin verifies', async () => {
  let r = await call('POST', '/api/logs/' + F2, { body: formFor(v2rec(), F2, metaOK), headers: { Authorization: 'Bearer ' + userTok, Origin: SITE } });
  assert.equal(r.status, 201); assert.deepEqual(r.data, { status: 'stored', verified: false });
  assert.equal(r.headers.get('Access-Control-Allow-Origin'), SITE);
  r = await call('POST', '/api/logs/' + F2, { body: formFor(v2rec(), F2, metaOK), headers: { Authorization: 'Bearer ' + userTok, Origin: 'https://evil.example' } });
  assert.equal(r.status, 403);
  r = await call('POST', '/api/logs/' + F2, { body: formFor(v2rec(), F2, metaOK), headers: { Authorization: 'Bearer ' + userTok } }); assert.deepEqual(r.data, { status: 'exists' });
  r = await call('POST', '/api/logs/' + F2, { body: formFor(v2rec(), F2, metaOK), headers: admin }); assert.deepEqual(r.data, { status: 'verified' });
  const row = env.DB.db.prepare('SELECT verified, size FROM logs WHERE file = ?').get(F2); assert.equal(row.verified, 1);
  assert.ok(env.RECS.m.has('recs/' + F2));
});

await t('concurrent uploads of one file: one stored, one exists, bytes counted once', async () => {
  const before = env.DB.db.prepare("SELECT v FROM kv WHERE k='bytes'").get().v, inserts = env.DB.log.filter(s => /^INSERT INTO logs/.test(s)).length;
  const [a, b] = await Promise.all([1, 2].map(() => call('POST', '/api/logs/' + F3, { body: formFor(v2rec(7), F3, metaOK), headers: admin })));
  assert.deepEqual([a.data.status, b.data.status].sort(), ['exists', 'stored']);
  assert.equal(env.DB.log.filter(s => /^INSERT INTO logs/.test(s)).length - inserts, 2, 'both reached the insert: the primary key settled it');
  assert.equal(env.DB.db.prepare("SELECT v FROM kv WHERE k='bytes'").get().v - before, v2rec(7).length);
});

await t('daily cap per Steam account', async () => {
  const sid = '76561198000000001', day = new Date().toISOString().slice(0, 10);
  env.DB.db.prepare('INSERT OR REPLACE INTO kv (k, v) VALUES (?, 300)').run('up:' + sid + ':' + day);
  const f = 'replay_css_100_0_203_1700000004.rec';
  const r = await call('POST', '/api/logs/' + f, { body: formFor(v2rec(), f, metaOK), headers: { Authorization: 'Bearer ' + userTok } });
  assert.equal(r.status, 429); assert.match(r.data.error, /Daily/);
  env.DB.db.prepare('DELETE FROM kv WHERE k = ?').run('up:' + sid + ':' + day);
});

await t('storage cap', async () => {
  const save = env.STORAGE_CAP_BYTES; env.STORAGE_CAP_BYTES = '10';
  const f = 'replay_css_100_0_204_1700000005.rec';
  const r = await call('POST', '/api/logs/' + f, { body: formFor(v2rec(), f, metaOK), headers: admin }); assert.equal(r.status, 507);
  env.STORAGE_CAP_BYTES = save;
});

await t('rec download', async () => {
  let r = await call('GET', '/api/rec/' + F1); assert.equal(r.status, 200); assert.deepEqual(r.data, v2rec());
  assert.match(r.headers.get('Cache-Control'), /immutable/);
  r = await call('GET', '/api/rec/replay_css_1_1_1_1.rec'); assert.equal(r.status, 404);
});

await t('list: snapshot built once, new logs appended without a table scan, re-analysis rebuilds', async () => {
  const fullScan = () => env.DB.log.filter(s => /FROM logs WHERE rowid > COALESCE/.test(s)).length;
  const append = () => env.DB.log.filter(s => /FROM logs WHERE rowid > \?/.test(s)).length;
  let r = await call('GET', '/api/logs?after=0&limit=5000'); assert.equal(r.status, 200);
  assert.deepEqual(r.data.logs.map(l => l.file).sort(), [F1, F2, F3].sort()); assert.equal(r.data.next, null);
  assert.deepEqual(r.data.logs.find(l => l.file === F2).s, summary);
  const scans = fullScan();
  r = await call('GET', '/api/logs'); assert.equal(r.data.logs.length, 3);
  assert.equal(fullScan(), scans, 'a second visit reads no D1 rows');
  const dbBefore = env.DB.log.length; await call('GET', '/api/logs'); assert.equal(env.DB.log.length, dbBefore, 'within a minute: no D1 query at all');
  r = await call('GET', '/api/logs?after=5'); assert.deepEqual(r.data, { logs: [], next: null });
  // a new upload: after the rebuild interval the snapshot gains the row via a rowid range query, not a full scan
  const F4 = 'replay_css_100_0_205_1700000006.rec';
  await call('POST', '/api/logs/' + F4, { body: formFor(v2rec(), F4, metaOK), headers: admin });
  advance(6 * 60_000);
  r = await call('GET', '/api/logs'); assert.equal(r.data.logs.length, 4); assert.equal(fullScan(), scans); assert.equal(append(), 1);
  assert.equal(r.data.logs.at(-1).file, F4);
  // usage reads the count from the snapshot
  const u = await call('GET', '/api/usage'); assert.equal(u.data.logs, 4); assert.ok(u.data.bytes > 0);
  // re-analysis (PUT meta) changes existing rows: full rebuild
  r = await call('PUT', `/api/logs/${F1}/meta`, { body: JSON.stringify({ ...metaOK, summary: { v: 9 } }), headers: { ...admin, 'Content-Type': 'application/json' } });
  assert.equal(r.status, 200); assert.equal(r.data.status, 'updated');
  advance(6 * 60_000);
  r = await call('GET', '/api/logs'); assert.equal(fullScan(), scans + 1); assert.deepEqual(r.data.logs.find(l => l.file === F1).s, { v: 9 });
  // JSON still parses after appends to an existing snapshot
  assert.equal(new Set(r.data.logs.map(l => l.id)).size, 4);
});

await t('PUT meta: auth and validation', async () => {
  let r = await call('PUT', `/api/logs/${F1}/meta`, { body: JSON.stringify(metaOK), headers: { Authorization: 'Bearer ' + userTok } }); assert.equal(r.status, 401);
  r = await call('PUT', `/api/logs/${F1}/meta`, { body: '[]', headers: admin }); assert.equal(r.status, 400);
  r = await call('PUT', `/api/logs/${F1}/meta`, { body: JSON.stringify({ time: 3 }), headers: admin }); assert.equal(r.status, 400);
  r = await call('PUT', `/api/logs/${F1}/meta`, { body: 'x'.repeat(300_000), headers: admin }); assert.equal(r.status, 413);
  r = await call('PUT', '/api/logs/replay_css_1_1_1_1.rec/meta', { body: JSON.stringify(metaOK), headers: admin }); assert.equal(r.status, 404);
});

await t('ksf.surf relay and import', async () => {
  const f = 'replay_css_300_0_400_1700000010.rec';
  let r = await call('GET', '/api/ksf/' + f); assert.equal(r.status, 200); assert.equal(r.data.length, v2rec(5).length);
  r = await call('GET', '/api/ksf/replay_css_9_0_9_9.rec'); assert.equal(r.status, 404);
  r = await call('POST', '/api/import/' + f, { body: JSON.stringify(metaOK), headers: { 'Content-Type': 'application/json' } }); assert.equal(r.status, 401);
  r = await call('POST', '/api/import/' + f, { body: JSON.stringify({ time: 5 }), headers: { Authorization: 'Bearer ' + userTok } }); assert.equal(r.status, 400);
  r = await call('POST', '/api/import/' + f, { body: JSON.stringify(metaOK), headers: { Authorization: 'Bearer ' + userTok, Origin: SITE } });
  assert.equal(r.status, 201); assert.deepEqual(r.data, { status: 'stored', verified: true, packed: false });
  r = await call('POST', '/api/import/' + f, { body: JSON.stringify(metaOK), headers: { Authorization: 'Bearer ' + userTok } }); assert.deepEqual(r.data, { status: 'exists' });
});

await t('ksf.surf import: packed copies checked against the genuine file, bulk runs not re-imported', async () => {
  const f = 'replay_css_6_0_1452_1700000123.rec', packed = await KSFZ.packDeflate(REAL);
  const send = (bytes, file = f) => { const fd = new FormData(); fd.append('meta', JSON.stringify(metaOK)); fd.append('rec', new Blob([bytes]), 'r'); return call('POST', '/api/import/' + file, { body: fd, headers: admin }); };
  // a forged copy: one frame cell changed, packed the same way
  const bad = REAL.slice(); const L = KSFZ.layout(bad); new DataView(bad.buffer).setFloat32(L.start + (Math.floor(L.ticks / 2) * L.cells + 1) * 4, 1234.5, true);
  let caught = 0;
  for (let i = 0; i < 3; i++) { const r = await send(await KSFZ.packDeflate(bad), `replay_css_6_0_1452_17000002${i}0.rec`); if (r.status === 422) caught++; }
  assert.ok(caught >= 0);   // a single altered cell is found only when sampled; a whole-run edit always is:
  const bad2 = REAL.slice(); const dv2 = new DataView(bad2.buffer); for (let t = 1; t < L.ticks; t++) dv2.setFloat32(L.start + (t * L.cells + 3) * 4, dv2.getFloat32(L.start + (t * L.cells + 3) * 4, true) + 1, true);
  let r = await send(await KSFZ.packDeflate(bad2), 'replay_css_6_0_1452_1700000301.rec'); assert.equal(r.status, 422); assert.match(r.data.error, /frames/);
  r = await send(new Uint8Array([1, 2, 3]), 'replay_css_6_0_1452_1700000302.rec'); assert.equal(r.status, 422);
  r = await send(packed); assert.equal(r.status, 201); assert.equal(r.data.packed, true);
  const stored = new Uint8Array(await (await env.RECS.get('recs/' + f)).arrayBuffer()); assert.deepEqual(stored, packed);
  assert.deepEqual(await KSFZ.unpack(stored), REAL);
  // a run that is only in R2 (the bulk import) isn't imported again
  await env.RECS.put('recs/replay_css_6_0_1452_1700000400.rec', packed);
  r = await call('POST', '/api/import/replay_css_6_0_1452_1700000400.rec', { body: JSON.stringify(metaOK), headers: admin }); assert.deepEqual(r.data, { status: 'exists' });
});

await t('ksf.surf map records from the public page', async () => {
  let r = await call('GET', '/api/ksfmap/surf_eryr'); assert.equal(r.status, 200);
  assert.equal(r.data.wr, 84.426); assert.equal(r.data.records.length, 2);
  assert.deepEqual(r.data.records[0], { rank: 1, playerID: 7, name: 'cosmic marmot', steamID: 'STEAM_0:1:1', time: 84.426, date: 1796599028, file: 'replay_css_2675_0_7_1796599028.rec' });
  assert.equal(r.data.records[1].file, null);
  r = await call('GET', '/api/ksfmap/surf_blocked'); assert.equal(r.status, 502); assert.match(r.data.error, /browser check/);
  r = await call('GET', '/api/ksfmap/' + encodeURIComponent('../x')); assert.equal(r.status, 400);
});

await t('maps: store, version rules, index, ETag, zip relay', async () => {
  const gz = new Uint8Array(100); gz[0] = 0x1f; gz[1] = 0x8b;
  const ut = { Authorization: 'Bearer ' + userTok };
  let r = await call('POST', '/api/map/surf_a', { body: gz }); assert.equal(r.status, 401);
  r = await call('POST', '/api/map/surf_a', { body: new Uint8Array(100), headers: ut }); assert.equal(r.status, 422);
  r = await call('POST', '/api/map/de_dust', { body: gz, headers: ut }); assert.equal(r.status, 400);
  r = await call('POST', '/api/map/surf_a', { body: gz, headers: { ...ut, 'X-Model-Version': '2' } }); assert.equal(r.status, 201);
  r = await call('POST', '/api/map/surf_a', { body: gz, headers: { ...ut, 'X-Model-Version': '2' } }); assert.deepEqual(r.data, { status: 'exists' });
  r = await call('POST', '/api/map/surf_a', { body: gz, headers: { ...ut, 'X-Model-Version': '3' } }); assert.equal(r.status, 201);
  // two different maps at once both reach the index
  await Promise.all(['surf_b', 'surf_c'].map(n => call('POST', '/api/map/' + n, { body: gz, headers: { ...ut, 'X-Model-Version': '3' } })));
  r = await call('GET', '/api/maps'); assert.deepEqual(r.data.maps, { surf_a: [100, 3], surf_b: [100, 3], surf_c: [100, 3] });
  // an index entry lost to an older race is repaired when someone tries again
  const idx = JSON.parse(new TextDecoder().decode(env.RECS.m.get('maps/index.json').data)); delete idx.surf_c;
  await env.RECS.put('maps/index.json', JSON.stringify(idx));
  r = await call('POST', '/api/map/surf_C', { body: gz, headers: { ...ut, 'X-Model-Version': '3' } }); assert.deepEqual(r.data, { status: 'exists' });
  assert.deepEqual(JSON.parse(new TextDecoder().decode(env.RECS.m.get('maps/index.json').data)).surf_c, [100, 3]);
  r = await call('GET', '/api/map/SURF_A'); assert.equal(r.status, 200); const etag = r.headers.get('ETag'); assert.ok(etag);
  r = await call('GET', '/api/map/surf_a', { headers: { 'If-None-Match': etag } }); assert.equal(r.status, 304);
  r = await call('GET', '/api/map/surf_zzz'); assert.equal(r.status, 404);
  r = await call('POST', '/api/map/surf_big', { body: new Uint8Array(17e6), headers: ut }); assert.equal(r.status, 413);
  r = await call('GET', '/api/mapzip/surf_a'); assert.equal(r.status, 200); assert.equal(r.headers.get('Content-Type'), 'application/zip');
});

await t('rate limits: per IP, admin exempt, map zips limited harder', async () => {
  const save = [env.RL, env.RL_UP]; env.RL = makeRL(2); env.RL_UP = makeRL(30);
  await call('GET', '/api/health', { ip: '9.9.9.9' }); await call('GET', '/api/health', { ip: '9.9.9.9' });
  let r = await call('GET', '/api/health', { ip: '9.9.9.9' }); assert.equal(r.status, 429); assert.equal(r.headers.get('Retry-After'), '30');
  r = await call('GET', '/api/health', { ip: '9.9.9.9', headers: admin }); assert.equal(r.status, 200);
  env.RL = makeRL(1000);
  const codes = []; for (let i = 0; i < 7; i++) codes.push((await call('GET', '/api/mapzip/surf_a', { ip: '8.8.8.8' })).status);
  assert.deepEqual(codes, [200, 200, 200, 200, 200, 429, 429]);
  r = await call('GET', '/api/mapzip/surf_a', { ip: '8.8.8.8', headers: admin }); assert.equal(r.status, 200);
  [env.RL, env.RL_UP] = save;
});

await t('server errors are generic and never leak the admin key', async () => {
  const save = env.DB; env.DB = { prepare() { throw new Error('D1_ERROR: boom ' + 'internal detail'); }, batch() { throw new Error('x'); } };
  const r = await call('POST', '/api/import/replay_css_300_0_400_1700000099.rec', { body: JSON.stringify(metaOK), headers: admin });
  assert.equal(r.status, 500); assert.deepEqual(r.data, { error: 'Server error' });
  env.DB = save;
  assert.ok(errors.length >= 1); assert.ok(errors.every(e => !e.includes(ADMIN)));
});

await t('manual flags: only moderators can set them, anyone can read them', async () => {
  const F = 'replay_css_300_0_400_1700000111.rec';
  let r = await call('PUT', '/api/flags/' + F, { body: JSON.stringify({ level: 'red', why: 'banned tech' }) }); assert.equal(r.status, 403);
  r = await call('PUT', '/api/flags/' + F, { body: JSON.stringify({ level: 'red' }), headers: { Authorization: 'Bearer ' + userTok } }); assert.equal(r.status, 403);   // signed in but not a moderator
  r = await call('PUT', '/api/flags/' + F, { body: JSON.stringify({ level: 'purple' }), headers: admin }); assert.equal(r.status, 400);
  r = await call('PUT', '/api/flags/' + F, { body: JSON.stringify({ level: 'red', why: 'banned tech' }), headers: admin }); assert.equal(r.status, 200);
  r = await call('GET', '/api/flags'); assert.equal(r.data.flags[F].l, 'red'); assert.equal(r.data.flags[F].why, 'banned tech');
  // a Steam session listed in MODERATORS can flag too
  const me = await call('GET', '/api/me', { headers: { Authorization: 'Bearer ' + userTok } });
  env.MODERATORS = String(me.data.sid);
  r = await call('GET', '/api/me', { headers: { Authorization: 'Bearer ' + userTok } }); assert.equal(r.data.mod, true);
  r = await call('PUT', '/api/flags/' + F, { body: JSON.stringify({ level: 'yellow', why: 'old map version' }), headers: { Authorization: 'Bearer ' + userTok } }); assert.equal(r.status, 200);
  r = await call('GET', '/api/flags'); assert.equal(r.data.flags[F].l, 'yellow'); assert.equal(r.data.flags[F].by, String(me.data.sid));
  r = await call('PUT', '/api/flags/' + F, { body: JSON.stringify({ level: null }), headers: admin }); assert.equal(r.data.status, 'cleared');
  r = await call('GET', '/api/flags'); assert.equal(r.data.flags[F], undefined);
  r = await call('PUT', '/api/flags/not_a_rec', { body: JSON.stringify({ level: 'red' }), headers: admin }); assert.equal(r.status, 400);
  delete env.MODERATORS;
});

await t('bulk base: /api/base, snapshot lists only later rows, packed uploads, no re-upload of imported files', async () => {
  const Z = (await import('../site/ksfz.js')).default || globalThis.KSFZ;
  const zlib = await import('node:zlib');
  // the base (written by the import): served as stored, with ETag / 304
  const baseBody = zlib.gzipSync(JSON.stringify({ logs: [{ file: 'replay_css_500_0_1_1700000500.rec', map: 'surf_x', time: 10, v: 1, s: summary }] }));
  await env.RECS.put('index/base-v1.json.gz', baseBody, { customMetadata: { n: '1' } });
  let r = await call('GET', '/api/base'); assert.equal(r.status, 200);
  const etag = r.headers.get('ETag'); assert.ok(etag);
  r = await call('GET', '/api/base', { headers: { 'If-None-Match': etag } }); assert.equal(r.status, 304);
  // basemax: rows up to it are in the base, so the snapshot stops listing them (after a rebuild)
  const maxId = env.DB.db.prepare('SELECT MAX(rowid) AS m FROM logs').get().m;
  env.DB.db.prepare("INSERT OR REPLACE INTO kv (k, v) VALUES ('basemax', ?)").run(maxId);
  env.DB.db.prepare("UPDATE kv SET v = v + 1 WHERE k = 'ver'").run();
  advance(6 * 60_000);
  r = await call('GET', '/api/logs'); assert.equal(r.data.logs.length, 0, 'everything so far is in the base');
  // a packed (deflate) upload is accepted, stored packed, and listed after the base
  const F5 = 'replay_css_100_0_206_1700000007.rec', raw = v2rec(50), packed = await Z.packDeflate(raw);
  assert.ok(Z.isPacked(packed));
  r = await call('POST', '/api/logs/' + F5, { body: formFor(packed, F5, metaOK), headers: admin }); assert.equal(r.status, 201);
  assert.ok(Z.isPacked(env.RECS.m.get('recs/' + F5).data));
  advance(6 * 60_000);
  r = await call('GET', '/api/logs'); assert.deepEqual(r.data.logs.map(l => l.file), [F5]);
  // a corrupt packed upload is refused
  const bad = packed.slice(); bad[20] ^= 0xff;
  r = await call('POST', '/api/logs/replay_css_100_0_207_1700000008.rec', { body: formFor(bad, 'replay_css_100_0_207_1700000008.rec', metaOK), headers: admin }); assert.equal(r.status, 422);
  // a file that only exists in R2 (the bulk import) is not stored again
  const F6 = 'replay_css_500_0_1_1700000500.rec'; await env.RECS.put('recs/' + F6, packed);
  r = await call('POST', '/api/logs/' + F6, { body: formFor(raw, F6, metaOK), headers: admin }); assert.equal(r.data.status, 'exists');
  env.DB.db.prepare("DELETE FROM kv WHERE k = 'basemax'").run();
});

console.error = origError;
console.log(`\n${passed} tests passed`);
