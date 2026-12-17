// KSFlogs API: stores uploaded .rec replays in R2 and their summaries in D1.
//   POST /api/logs/<file>   multipart: rec=<file bytes>, meta=<JSON {map,time,ticks,summary}>
//                           Authorization: Bearer <ADMIN_TOKEN> stores the log verified; Bearer <Steam session token>
//                           stores it unverified, up to UPLOADS_PER_DAY per Steam account. Signed-out uploads are refused.
// Every caller except the admin is rate limited per IP (RL binding: GETs, RL_UP binding: uploads).
//   PUT  /api/logs/<file>/meta   JSON {map,time,ticks,summary}; admin only. Replaces a stored log's summary
//                           (used to re-analyse logs after the analysis engine changes).
//   GET  /api/logs          every log (summaries, no bytes), served from a snapshot in R2 so a page visit costs
//                           at most one D1 row read; the snapshot is rebuilt from D1 at most every few minutes after writes
//   GET  /api/rec/<file>    the replay bytes
//   GET  /api/usage         stored bytes vs the cap
//   GET  /api/health
//   GET  /api/auth/steam?return=<site url>   Sign in through Steam (OpenID 2.0). Steam sends the player back to
//                           /api/auth/steam/callback, which checks the answer with Steam and returns to the site with
//                           #signin/<token>. The token is signed here and holds only the public Steam ID, name and avatar.
//   GET  /api/me            Authorization: Bearer <token> → the signed-in player
//   GET  /api/ksf/<file>    the replay from ksf.surf's API (relay, cached for a day so ksf.surf sees one request per file)
//   POST /api/import/<file> JSON {map,time,ticks,summary}; admin or Steam session. Stores a ksf.surf replay as a log: the
//                           bytes are fetched from ksf.surf here (so they're genuine), the summary comes from the site's engine
const NAME = /^replay_css_(\d+)_(\d+)_(\d+)_(\d+)\.rec$/;
const SNAP = 'index/logs-v1.json', CHECK_MS = 60_000, REBUILD_MS = 5 * 60_000, UPLOADS_PER_DAY = 300;
const isAdmin = (req, env) => !!env.ADMIN_TOKEN && req.headers.get('Authorization') === 'Bearer ' + env.ADMIN_TOKEN;

// Running counters (kv table) so nothing scans the whole logs table per request: D1's free tier allows 5M row reads a day.
let kvReady = false;
async function ensureKv(env) {
  if (kvReady) return;
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v INTEGER NOT NULL)').run();
  const have = await env.DB.prepare("SELECT k FROM kv WHERE k IN ('ver','bytes','logs')").all();
  if ((have.results || []).length < 3) {
    const t = await env.DB.prepare('SELECT COUNT(*) AS n, COALESCE(SUM(size), 0) AS b FROM logs').first(); // one-time scan
    await env.DB.batch([
      env.DB.prepare("INSERT OR IGNORE INTO kv (k, v) VALUES ('ver', 1)"),
      env.DB.prepare("INSERT OR REPLACE INTO kv (k, v) VALUES ('bytes', ?)").bind(t.b),
      env.DB.prepare("INSERT OR REPLACE INTO kv (k, v) VALUES ('logs', ?)").bind(t.n)]);
  }
  kvReady = true;
}
async function kvGet(env, k) { await ensureKv(env); const r = await env.DB.prepare('SELECT v FROM kv WHERE k = ?').bind(k).first(); return r ? r.v : 0; }
const bumpVer = env => env.DB.prepare("UPDATE kv SET v = v + 1 WHERE k = 'ver'");

function cors(req, env, extra = {}) {
  const origin = req.headers.get('Origin') || '';
  const allowed = (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  const h = { 'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS', 'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Model-Version', 'Access-Control-Max-Age': '86400', Vary: 'Origin', ...extra };
  h['Access-Control-Allow-Origin'] = req.method === 'GET' ? '*' : (allowed.includes(origin) ? origin : 'null');
  return h;
}
const json = (req, env, body, status = 200, extra = {}) => new Response(JSON.stringify(body), { status, headers: cors(req, env, { 'Content-Type': 'application/json', ...extra }) });

// Cheap structural check of a .rec: header version and a byte length that matches the frame/event counts.
function checkRec(u8) {
  if (u8.length < 16) return 'File too small';
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const version = dv.getUint32(0, true);
  if (version === 3) {
    if (u8.length < 184) return 'Truncated v3 header';
    const frames = dv.getUint32(8, true), events = dv.getUint32(12, true);
    if (frames < 2 || frames > 2_000_000 || events > 10_000) return 'Implausible frame/event count';
    if (184 + events * 524 + frames * 72 !== u8.length) return 'Size does not match a v3 replay';
    return { version, frames };
  }
  if (version === 2) {
    const frames = dv.getUint32(8, true), events = dv.getUint32(12, true);
    if (frames < 2 || frames > 2_000_000 || events > 10_000) return 'Implausible frame/event count';
    if (16 + events * 524 + frames * 40 !== u8.length) return 'Size does not match a v2 replay';
    return { version, frames };
  }
  return 'Unknown replay version ' + version;
}

async function upload(req, env, file) {
  const m = NAME.exec(file); if (!m) return json(req, env, { error: 'Filename must look like replay_css_<map>_<zone>_<player>_<time>.rec' }, 400);
  const origin = req.headers.get('Origin');
  const allowed = (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim());
  const admin = isAdmin(req, env);
  if (!admin && origin && !allowed.includes(origin)) return json(req, env, { error: 'Origin not allowed' }, 403);
  let user = null;
  if (!admin) {
    user = await readToken(env, (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '')).catch(() => null);
    if (!user) return json(req, env, { error: 'Sign in through Steam to store logs on KSFlogs' }, 401);
  }
  const len = +req.headers.get('Content-Length') || 0;
  if (len > (+env.MAX_REC_BYTES || 16e6) + 200000) return json(req, env, { error: 'Too large' }, 413);
  let form; try { form = await req.formData(); } catch (e) { return json(req, env, { error: 'Expected multipart form data' }, 400); }
  const rec = form.get('rec'); if (!rec || typeof rec === 'string') return json(req, env, { error: 'Missing rec' }, 400);
  const u8 = new Uint8Array(await rec.arrayBuffer());
  if (u8.length > (+env.MAX_REC_BYTES || 16e6)) return json(req, env, { error: 'Too large' }, 413);
  const chk = checkRec(u8); if (typeof chk === 'string') return json(req, env, { error: chk }, 422);
  let meta = {}; try { meta = JSON.parse(form.get('meta') || '{}'); } catch (e) { return json(req, env, { error: 'Bad meta JSON' }, 400); }
  const summary = meta.summary && typeof meta.summary === 'object' ? JSON.stringify(meta.summary) : null;
  if (summary && summary.length > 64000) return json(req, env, { error: 'Summary too large' }, 413);
  const time = +meta.time, ticks = +meta.ticks | 0, map = typeof meta.map === 'string' ? meta.map.slice(0, 64) : null;
  if (!(time > 0 && time < 36000)) return json(req, env, { error: 'Bad time' }, 400);

  const existing = await env.DB.prepare('SELECT verified FROM logs WHERE file = ?').bind(file).first();
  if (existing) {
    if (admin && !existing.verified) { await ensureKv(env); await env.DB.batch([env.DB.prepare('UPDATE logs SET verified = 1 WHERE file = ?').bind(file), bumpVer(env)]); return json(req, env, { status: 'verified' }); }
    return json(req, env, { status: 'exists' });
  }
  // per-account daily cap for non-admin uploads (one row per account per day)
  if (user) {
    await ensureKv(env);
    const key = 'up:' + user.sid + ':' + new Date().toISOString().slice(0, 10);
    const r = await env.DB.prepare('INSERT INTO kv (k, v) VALUES (?, 1) ON CONFLICT(k) DO UPDATE SET v = v + 1 RETURNING v').bind(key).first();
    if (r && r.v > UPLOADS_PER_DAY) return json(req, env, { error: `Daily upload limit reached (${UPLOADS_PER_DAY} logs per account per day). Try again tomorrow.` }, 429);
  }
  // hard storage cap, kept under R2's free 10 GB so uploads stop instead of billing
  const cap = +env.STORAGE_CAP_BYTES || 9.5e9;
  const used = await kvGet(env, 'bytes');
  if (used + u8.length > cap) return json(req, env, { error: `Storage is full (${(used / 1e9).toFixed(2)} GB of ${(cap / 1e9).toFixed(1)} GB). Ask the site owner to raise the limit.` }, 507);
  await env.RECS.put('recs/' + file, u8, { httpMetadata: { contentType: 'application/octet-stream', cacheControl: 'public, max-age=31536000, immutable' } });
  await env.DB.batch([
    env.DB.prepare('INSERT INTO logs (file, map_id, zone, player_id, recorded_at, map, time, ticks, version, size, summary, verified, uploaded_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .bind(file, +m[1], +m[2], +m[3], +m[4], map, time, ticks, chk.version, u8.length, summary, admin ? 1 : 0, Date.now()),
    // 2 row writes per upload (D1 free tier: 100k writes a day): the log row and the byte counter. The byte counter
    // also marks the snapshot as stale, and the log count comes from the snapshot.
    env.DB.prepare("UPDATE kv SET v = v + ? WHERE k = 'bytes'").bind(u8.length)]);
  return json(req, env, { status: 'stored', verified: !!admin }, 201);
}

async function updateMeta(req, env, file) {
  if (!NAME.test(file)) return json(req, env, { error: 'Bad filename' }, 400);
  if (!(env.ADMIN_TOKEN && req.headers.get('Authorization') === 'Bearer ' + env.ADMIN_TOKEN)) return json(req, env, { error: 'Admin key required' }, 401);
  let meta; try { meta = await req.json(); } catch (e) { return json(req, env, { error: 'Bad JSON' }, 400); }
  const summary = meta.summary && typeof meta.summary === 'object' ? JSON.stringify(meta.summary) : null;
  if (!summary || summary.length > 64000) return json(req, env, { error: 'Bad summary' }, 400);
  const time = +meta.time, ticks = +meta.ticks | 0, map = typeof meta.map === 'string' ? meta.map.slice(0, 64) : null;
  if (!(time > 0 && time < 36000)) return json(req, env, { error: 'Bad time' }, 400);
  await ensureKv(env);
  const [r] = await env.DB.batch([env.DB.prepare('UPDATE logs SET summary = ?, time = ?, ticks = ?, map = COALESCE(?, map), verified = 1 WHERE file = ?').bind(summary, time, ticks, map, file), bumpVer(env)]);
  return json(req, env, { status: r.meta.changes ? 'updated' : 'missing' }, r.meta.changes ? 200 : 404);
}

async function rebuildSnapshot(env, ver) {
  const { results } = await env.DB.prepare('SELECT rowid AS id, file, map, time, verified, summary FROM logs ORDER BY rowid').all();
  const body = '{"logs":[' + results.map(r => JSON.stringify({ id: r.id, file: r.file, map: r.map, time: r.time, v: r.verified, s: null }).replace(/"s":null}$/, '"s":' + (r.summary || 'null') + '}')).join(',') + '],"next":null}';
  await env.RECS.put(SNAP, body, { httpMetadata: { contentType: 'application/json' }, customMetadata: { ver: String(ver), built: String(Date.now()), n: String(results.length) } });
  return body;
}
// Every log in one response. Pages past the first are empty, so older clients that page with ?after= still work.
async function list(req, env, url) {
  const hdr = { 'Cache-Control': 'public, max-age=60' };
  if (+url.searchParams.get('after') > 0) return json(req, env, { logs: [], next: null }, 200, hdr);
  const head = await env.RECS.head(SNAP), meta = head ? head.customMetadata || {} : {}, age = head ? Date.now() - +meta.built : Infinity;
  let body = null;
  if (age > CHECK_MS) {
    try {
      await ensureKv(env);
      const kv = (await env.DB.prepare("SELECT k, v FROM kv WHERE k IN ('ver', 'bytes')").all()).results || [];
      const ver = kv.map(r => r.k + r.v).sort().join(':');   // changes on every upload (bytes) and every re-analysis (ver)
      if (!head || (String(ver) !== meta.ver && age > REBUILD_MS)) body = await rebuildSnapshot(env, ver);
    } catch (e) { if (!head) throw e; /* D1 unavailable: serve the last snapshot */ }
  }
  if (body) return new Response(body, { headers: cors(req, env, { 'Content-Type': 'application/json', ...hdr }) });
  const obj = await env.RECS.get(SNAP);
  return new Response(obj.body, { headers: cors(req, env, { 'Content-Type': 'application/json', ...hdr }) });
}

async function rec(req, env, file) {
  if (!NAME.test(file)) return json(req, env, { error: 'Bad filename' }, 400);
  const obj = await env.RECS.get('recs/' + file);
  if (!obj) return json(req, env, { error: 'Not found' }, 404);
  return new Response(obj.body, { headers: cors(req, env, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'public, max-age=31536000, immutable', 'Content-Disposition': `attachment; filename="${file}"` }) });
}

// ---------------------------------------------------------------- Steam sign-in
const STEAM_OP = 'https://steamcommunity.com/openid/login';
const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const b64uStr = str => b64u(new TextEncoder().encode(str));
const unb64u = s => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0)));
async function sessionKey(env) {
  const secret = env.SESSION_SECRET || ('ksflogs-session-v1:' + (env.ADMIN_TOKEN || ''));
  if (!env.SESSION_SECRET && !env.ADMIN_TOKEN) throw new Error('Sign-in is not configured');
  return crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}
async function signToken(env, payload) {
  const body = b64uStr(JSON.stringify(payload));
  const sig = await crypto.subtle.sign('HMAC', await sessionKey(env), new TextEncoder().encode(body));
  return body + '.' + b64u(sig);
}
async function readToken(env, tok) {
  const [body, sig] = String(tok || '').split('.'); if (!body || !sig) return null;
  const raw = Uint8Array.from(atob(sig.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
  if (!await crypto.subtle.verify('HMAC', await sessionKey(env), raw, new TextEncoder().encode(body))) return null;
  const p = JSON.parse(unb64u(body)); return p.exp > Date.now() / 1000 ? p : null;
}
// only send players back to the site itself
function safeReturn(env, ret) {
  const allowed = (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  try { const u = new URL(ret); if (allowed.includes(u.origin)) return u; } catch (e) { /* fall through */ }
  return allowed[0] ? new URL(allowed[0] + '/KSFlogs/') : null;
}
function steamLogin(req, env, url) {
  const back = safeReturn(env, url.searchParams.get('return') || ''); if (!back) return json(req, env, { error: 'No site configured' }, 500);
  const cb = new URL('/api/auth/steam/callback', url.origin); cb.searchParams.set('return', back.origin + back.pathname);
  const q = new URLSearchParams({ 'openid.ns': 'http://specs.openid.net/auth/2.0', 'openid.mode': 'checkid_setup', 'openid.return_to': cb.href, 'openid.realm': url.origin,
    'openid.identity': 'http://specs.openid.net/auth/2.0/identifier_select', 'openid.claimed_id': 'http://specs.openid.net/auth/2.0/identifier_select' });
  return Response.redirect(STEAM_OP + '?' + q, 302);
}
async function steamProfile(id64) {
  try {
    const r = await fetch(`https://steamcommunity.com/profiles/${id64}/?xml=1`, { headers: { 'User-Agent': 'KSFlogs' }, cf: { cacheTtl: 3600 } });
    const x = await r.text(), tag = t => { const m = new RegExp(`<${t}><!\\[CDATA\\[([\\s\\S]*?)\\]\\]></${t}>`).exec(x) || new RegExp(`<${t}>([^<]*)</${t}>`).exec(x); return m ? m[1].trim() : ''; };
    const avatar = tag('avatarMedium');
    return { name: tag('steamID').slice(0, 64), avatar: /^https:\/\/avatars\.(steamstatic|akamai\.steamstatic|fastly\.steamstatic)\.com\//.test(avatar) || /^https:\/\/[a-z0-9.-]+\.steamstatic\.com\//.test(avatar) ? avatar : '' };
  } catch (e) { return { name: '', avatar: '' }; }
}
async function steamCallback(req, env, url) {
  const back = safeReturn(env, url.searchParams.get('return') || '');
  const fail = why => Response.redirect(back.origin + back.pathname + '#signin-failed/' + encodeURIComponent(why), 302);
  const P = url.searchParams;
  if (P.get('openid.mode') !== 'id_res') return fail('cancelled');
  const rt = P.get('openid.return_to') || '';
  if (!rt.startsWith(url.origin + '/api/auth/steam/callback')) return fail('bad return address');
  if (P.get('openid.op_endpoint') !== STEAM_OP) return fail('not Steam');
  const m = /^https:\/\/steamcommunity\.com\/openid\/id\/(\d{17})$/.exec(P.get('openid.claimed_id') || '');
  if (!m) return fail('no Steam ID');
  // ask Steam to confirm the signed answer really came from it
  const check = new URLSearchParams(); for (const [k, v] of P) if (k.startsWith('openid.')) check.set(k, v);
  check.set('openid.mode', 'check_authentication');
  const r = await fetch(STEAM_OP, { method: 'POST', body: check, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
  if (!/is_valid\s*:\s*true/.test(await r.text())) return fail('Steam could not confirm the sign-in');
  const id64 = m[1], prof = await steamProfile(id64), now = Math.floor(Date.now() / 1000);
  const tok = await signToken(env, { sid: id64, name: prof.name, avatar: prof.avatar, iat: now, exp: now + 60 * 60 * 24 * 30 });
  return new Response(null, { status: 302, headers: { Location: back.origin + back.pathname + '#signin/' + tok, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
}
async function me(req, env) {
  const tok = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  const p = await readToken(env, tok).catch(() => null);
  return p ? json(req, env, { sid: p.sid, name: p.name, avatar: p.avatar, exp: p.exp }) : json(req, env, { error: 'Not signed in' }, 401);
}

// ---------------------------------------------------------------- replays straight from ksf.surf
const KSF_REPLAY = file => `https://ksf.surf/api/replays/${encodeURIComponent(file)}?game=66t`;
async function ksfBytes(file) {
  const r = await fetch(KSF_REPLAY(file), { headers: { 'User-Agent': 'KSFlogs (https://etuckerman.github.io/KSFlogs/)' }, cf: { cacheTtl: 86400, cacheEverything: true } });
  if (!r.ok) return { error: r.status === 404 ? 'ksf.surf has no replay for this run' : `ksf.surf answered HTTP ${r.status}`, status: r.status === 404 ? 404 : 502 };
  const u8 = new Uint8Array(await r.arrayBuffer()), chk = checkRec(u8);
  if (typeof chk === 'string') return { error: 'ksf.surf sent something that isn’t a replay (' + chk + ')', status: 502 };
  return { u8, chk };
}
async function ksfRelay(req, env, file) {
  if (!NAME.test(file)) return json(req, env, { error: 'Bad filename' }, 400);
  const got = await ksfBytes(file); if (got.error) return json(req, env, { error: got.error }, got.status);
  return new Response(got.u8, { headers: cors(req, env, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'public, max-age=86400' }) });
}
async function importKsf(req, env, file) {
  const m = NAME.exec(file); if (!m) return json(req, env, { error: 'Bad filename' }, 400);
  const admin = isAdmin(req, env);
  const user = admin ? null : await readToken(env, (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '')).catch(() => null);
  if (!admin && !user) return json(req, env, { error: 'Sign in through Steam to add replays to KSFlogs' }, 401);
  let meta; try { meta = await req.json(); } catch (e) { return json(req, env, { error: 'Bad JSON' }, 400); }
  const summary = meta.summary && typeof meta.summary === 'object' ? JSON.stringify(meta.summary) : null;
  if (!summary || summary.length > 64000) return json(req, env, { error: 'Bad summary' }, 400);
  const time = +meta.time, ticks = +meta.ticks | 0, map = typeof meta.map === 'string' ? meta.map.slice(0, 64) : null;
  if (!(time > 0 && time < 36000)) return json(req, env, { error: 'Bad time' }, 400);
  if (await env.DB.prepare('SELECT 1 AS x FROM logs WHERE file = ?').bind(file).first()) return json(req, env, { status: 'exists' });
  await ensureKv(env);
  if (user) {
    const r = await env.DB.prepare('INSERT INTO kv (k, v) VALUES (?, 1) ON CONFLICT(k) DO UPDATE SET v = v + 1 RETURNING v').bind('up:' + user.sid + ':' + new Date().toISOString().slice(0, 10)).first();
    if (r && r.v > UPLOADS_PER_DAY) return json(req, env, { error: `Daily limit reached (${UPLOADS_PER_DAY} logs per account per day). Try again tomorrow.` }, 429);
  }
  const got = await ksfBytes(file); if (got.error) return json(req, env, { error: got.error }, got.status);
  const cap = +env.STORAGE_CAP_BYTES || 9.5e9, used = await kvGet(env, 'bytes');
  if (used + got.u8.length > cap) return json(req, env, { error: 'Storage is full' }, 507);
  await env.RECS.put('recs/' + file, got.u8, { httpMetadata: { contentType: 'application/octet-stream', cacheControl: 'public, max-age=31536000, immutable' } });
  await env.DB.batch([
    env.DB.prepare('INSERT INTO logs (file, map_id, zone, player_id, recorded_at, map, time, ticks, version, size, summary, verified, uploaded_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,1,?)')
      .bind(file, +m[1], +m[2], +m[3], +m[4], map, time, ticks, got.chk.version, got.u8.length, summary, Date.now()),
    env.DB.prepare("UPDATE kv SET v = v + ? WHERE k = 'bytes'").bind(got.u8.length)]);
  return json(req, env, { status: 'stored', verified: true }, 201);
}

// ---------------------------------------------------------------- maps: ksf.surf's map zips, and the compact 3D model we keep
// A map zip is ~15 MB (a ~60 MB .bsp); keeping hundreds would fill the free 10 GB, so we only relay the zip (cached at the
// edge for a week) and store the model the browser builds from it: geometry, UVs and small textures, about 1–3 MB.
const MAPNAME = /^surf_[a-z0-9_\-.]{1,60}$/i, MAPS_INDEX = 'maps/index.json', MAP_MAX = 16e6, MAPS_PER_DAY = 40;
async function mapZip(req, env, map) {
  if (!MAPNAME.test(map)) return json(req, env, { error: 'Bad map name' }, 400);
  const r = await fetch(`https://ksf.surf/files/${encodeURIComponent(map)}.zip`, { headers: { 'User-Agent': 'KSFlogs (https://etuckerman.github.io/KSFlogs/)' }, cf: { cacheTtl: 604800, cacheEverything: true } });
  if (!r.ok) return json(req, env, { error: r.status === 404 ? 'ksf.surf has no download for this map' : `ksf.surf answered HTTP ${r.status}` }, r.status === 404 ? 404 : 502);
  const ct = r.headers.get('Content-Type') || '';
  if (/text\/html/i.test(ct)) return json(req, env, { error: 'ksf.surf sent a web page instead of the map file' }, 502);
  const h = { 'Content-Type': 'application/zip', 'Cache-Control': 'public, max-age=86400' }; if (r.headers.get('Content-Length')) h['Content-Length'] = r.headers.get('Content-Length');
  return new Response(r.body, { headers: cors(req, env, h) });
}
async function mapsIndex(env) { const o = await env.RECS.get(MAPS_INDEX); return o ? await o.json() : {}; }
async function mapsList(req, env) {
  const cache = caches.default, key = new Request('https://ksflogs-cache/maps-index');
  let hit = await cache.match(key); if (hit) { hit = new Response(hit.body, hit); for (const [k, v] of Object.entries(cors(req, env))) hit.headers.set(k, v); return hit; }
  const body = JSON.stringify({ maps: await mapsIndex(env) });
  await cache.put(key, new Response(body, { headers: { 'Cache-Control': 'public, max-age=120' } }));
  return new Response(body, { headers: cors(req, env, { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=60' }) });
}
async function mapGet(req, env, map) {
  if (!MAPNAME.test(map)) return json(req, env, { error: 'Bad map name' }, 400);
  const o = await env.RECS.get('maps/' + map.toLowerCase() + '.ksfm');
  if (!o) return json(req, env, { error: 'This map hasn’t been downloaded to KSFlogs yet' }, 404);
  return new Response(o.body, { headers: cors(req, env, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'public, max-age=3600', ETag: o.httpEtag }) });
}
async function mapPut(req, env, map) {
  if (!MAPNAME.test(map)) return json(req, env, { error: 'Bad map name' }, 400);
  const admin = isAdmin(req, env);
  const user = admin ? null : await readToken(env, (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '')).catch(() => null);
  if (!admin && !user) return json(req, env, { error: 'Sign in through Steam to add maps to KSFlogs' }, 401);
  const key = 'maps/' + map.toLowerCase() + '.ksfm', ver = Math.max(1, Math.min(99, +req.headers.get('X-Model-Version') || 1));
  // anyone signed in may replace a map built by an older version of the map reader (e.g. one without models)
  const prev = await env.RECS.head(key);
  if (!admin && prev && ver <= (+(prev.customMetadata || {}).v || 1)) return json(req, env, { status: 'exists' });
  const len = +req.headers.get('Content-Length') || 0; if (len > MAP_MAX) return json(req, env, { error: 'Too large' }, 413);
  const u8 = new Uint8Array(await req.arrayBuffer());
  if (u8.length > MAP_MAX || u8.length < 64) return json(req, env, { error: 'Bad size' }, 413);
  if (u8[0] !== 0x1f || u8[1] !== 0x8b) return json(req, env, { error: 'Expected a gzipped KSFlogs map model' }, 422);
  await ensureKv(env);
  if (user) {
    const r = await env.DB.prepare('INSERT INTO kv (k, v) VALUES (?, 1) ON CONFLICT(k) DO UPDATE SET v = v + 1 RETURNING v').bind('mp:' + user.sid + ':' + new Date().toISOString().slice(0, 10)).first();
    if (r && r.v > MAPS_PER_DAY) return json(req, env, { error: `Daily limit reached (${MAPS_PER_DAY} maps per account per day)` }, 429);
  }
  const cap = +env.STORAGE_CAP_BYTES || 9.5e9, used = await kvGet(env, 'bytes');
  if (used + u8.length > cap) return json(req, env, { error: 'Storage is full' }, 507);
  const old = prev;
  await env.RECS.put(key, u8, { httpMetadata: { contentType: 'application/octet-stream' }, customMetadata: { by: user ? user.sid : 'admin', v: String(ver) } });
  const idx = await mapsIndex(env); idx[map.toLowerCase()] = [u8.length, ver];
  await env.RECS.put(MAPS_INDEX, JSON.stringify(idx), { httpMetadata: { contentType: 'application/json' } });
  await caches.default.delete(new Request('https://ksflogs-cache/maps-index'));
  await env.DB.prepare("UPDATE kv SET v = v + ? WHERE k = 'bytes'").bind(u8.length - (old ? old.size : 0)).run();
  return json(req, env, { status: 'stored', bytes: u8.length }, 201);
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url), p = url.pathname;
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req, env) });
    // per-IP rate limits for everyone but the admin, so nobody can burn through the free daily quotas
    if (!isAdmin(req, env)) {
      const ip = req.headers.get('CF-Connecting-IP') || 'unknown', lim = req.method === 'GET' ? env.RL : env.RL_UP;
      if (lim) { const { success } = await lim.limit({ key: ip }); if (!success) return json(req, env, { error: 'Too many requests, slow down a little' }, 429, { 'Retry-After': '30' }); }
    }
    let m0;
    try {
      if (p === '/api/health') return json(req, env, { ok: true });
      if (p === '/api/usage') { const h = await env.RECS.head(SNAP); return json(req, env, { logs: h ? +h.customMetadata.n || null : null, bytes: await kvGet(env, 'bytes'), cap: +env.STORAGE_CAP_BYTES || 9.5e9 }, 200, { 'Cache-Control': 'public, max-age=60' }); }
      if (p === '/api/auth/steam') return steamLogin(req, env, url);
      if (p === '/api/auth/steam/callback') return await steamCallback(req, env, url);
      if (p === '/api/me') return await me(req, env);
      if ((m0 = /^\/api\/ksf\/([^/]+)$/.exec(p)) && req.method === 'GET') return await ksfRelay(req, env, decodeURIComponent(m0[1]));
      if ((m0 = /^\/api\/import\/([^/]+)$/.exec(p)) && req.method === 'POST') return await importKsf(req, env, decodeURIComponent(m0[1]));
      if (p === '/api/maps' && req.method === 'GET') return await mapsList(req, env);
      if ((m0 = /^\/api\/mapzip\/([^/]+)$/.exec(p)) && req.method === 'GET') return await mapZip(req, env, decodeURIComponent(m0[1]));
      if ((m0 = /^\/api\/map\/([^/]+)$/.exec(p)) && req.method === 'GET') return await mapGet(req, env, decodeURIComponent(m0[1]));
      if ((m0 = /^\/api\/map\/([^/]+)$/.exec(p)) && req.method === 'POST') return await mapPut(req, env, decodeURIComponent(m0[1]));
      if (p === '/api/logs' && req.method === 'GET') return await list(req, env, url);
      let m;
      if ((m = /^\/api\/logs\/([^/]+)$/.exec(p)) && req.method === 'POST') return await upload(req, env, decodeURIComponent(m[1]));
      if ((m = /^\/api\/logs\/([^/]+)\/meta$/.exec(p)) && req.method === 'PUT') return await updateMeta(req, env, decodeURIComponent(m[1]));
      if ((m = /^\/api\/rec\/([^/]+)$/.exec(p)) && req.method === 'GET') return await rec(req, env, decodeURIComponent(m[1]));
      return json(req, env, { error: 'Not found' }, 404);
    } catch (e) {
      return json(req, env, { error: 'Server error', detail: String(e && e.message || e) }, 500);
    }
  }
};
