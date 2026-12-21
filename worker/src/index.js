// KSFlogs API: stores uploaded .rec replays in R2 and their summaries in D1.
//   POST /api/logs/<file>   multipart: rec=<file bytes>, meta=<JSON {map,time,ticks,summary}>
//                           Authorization: Bearer <ADMIN_TOKEN> stores the log verified; Bearer <Steam session token>
//                           stores it unverified, up to UPLOADS_PER_DAY per Steam account. Signed-out uploads are refused.
// Every caller except the admin is rate limited per IP (RL binding: GETs, RL_UP binding: uploads).
//   GET  /api/flags                manual moderator flags {flags:{file:{l,why,by,at}}}
//   PUT  /api/flags/<file>         JSON {level:'red'|'yellow'|'ok'|null, why}; admin key or a Steam session listed in MODERATORS
//   PUT  /api/logs/<file>/meta   JSON {map,time,ticks,summary}; admin only. Replaces a stored log's summary
//                           (used to re-analyse logs after the analysis engine changes).
//   GET  /api/logs          every log (summaries, no bytes), served from a snapshot in R2 so a page visit costs
//                           no D1 reads; each isolate checks two kv rows at most once a minute, and the snapshot is
//                           brought up to date at most every few minutes after writes (new logs are appended by rowid,
//                           so only a re-analysis or verification re-reads the whole table)
//   GET  /api/rec/<file>    the replay bytes: the original .rec, or a KSFZ-packed one (the site unpacks it, losslessly)
//   GET  /api/base          every bulk-imported log (gzipped JSON {logs:[...]}, built offline from KSF's replay dump);
//                           /api/logs then lists only logs added after it (rowid > kv 'basemax')
//   GET  /api/usage         stored bytes vs the cap
//   GET  /api/health
//   GET  /api/auth/steam?return=<site url>   Sign in through Steam (OpenID 2.0). Steam sends the player back to
//                           /api/auth/steam/callback, which checks the answer with Steam and returns to the site with
//                           #signin/<token>. The token is signed here and holds only the public Steam ID, name and avatar.
//   GET  /api/me            Authorization: Bearer <token> → the signed-in player
//   GET  /api/ksf/<file>    the replay from ksf.surf's API (relay, cached for a day so ksf.surf sees one request per file)
//   POST /api/import/<file> JSON {map,time,ticks,summary}, or multipart meta=<that JSON> + rec=<the replay KSFZ-packed>;
//                           admin or Steam session. Stores a ksf.surf replay as a log: the bytes are fetched from ksf.surf
//                           here (so they're genuine), the summary comes from the site's engine. A packed copy is checked
//                           against the genuine file (head, sizes and a random sample of frame cells) and stored instead
//   GET  /api/ksfmap/<map>  the map's top 10 from its public ksf.surf page {map, wr, records:[{rank,playerID,name,
//                           steamID,time,date,file}]} (cached an hour, so ksf.surf sees at most one request per map per hour)
//   GET  /api/maps          {maps: {<map>: [bytes, modelVersion]}} of the 3D map models stored here
//   GET  /api/mapzip/<map>  ksf.surf's map zip, streamed through (15–150 MB; rate limited harder than other GETs)
//   GET  /api/map/<map>     the stored 3D model (gzip), with ETag / If-None-Match
//   POST /api/map/<map>     gzipped model body, X-Model-Version: <n>; admin or Steam session. A signed-in player may
//                           replace a model built by an older model version; same or newer versions answer {status:'exists'}.
// Errors are always JSON {error} with a 4xx/5xx status; nothing secret (the admin key, stack traces) is ever returned or logged.
const NAME = /^replay_css_(\d+)_(\d+)_(\d+)_(\d+)\.rec$/;
const BASE = 'index/base-v1.json.gz', SNAP = 'index/logs-v1.json', SNAP_TAIL = '],"next":null}', CHECK_MS = 60_000, REBUILD_MS = 5 * 60_000, UPLOADS_PER_DAY = 300;
const JSON_MAX = 256_000;   // PUT meta / import bodies: a summary is at most 64 kB

class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }

// Constant-time string compare (the loop length depends only on the caller-supplied value).
function safeEq(given, secret) {
  given = String(given); secret = String(secret);
  let d = given.length ^ secret.length;
  for (let i = 0; i < given.length; i++) d |= given.charCodeAt(i) ^ secret.charCodeAt(i % (secret.length || 1));
  return d === 0;
}
const isAdmin = (req, env) => !!env.ADMIN_TOKEN && safeEq(req.headers.get('Authorization') || '', 'Bearer ' + env.ADMIN_TOKEN);
const bearer = req => (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
const userFrom = (req, env) => readToken(env, bearer(req)).catch(() => null);
const allowedOrigins = env => (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
const today = () => new Date().toISOString().slice(0, 10);
const errMsg = e => String((e && e.message) || e).slice(0, 300);

// Reads a body stream, refusing it as soon as it passes `max` bytes (Content-Length can lie or be missing).
async function readLimited(stream, max, declared) {
  if (declared != null && declared !== '' && +declared > max) throw new HttpError(413, 'Too large');
  if (!stream) return new Uint8Array(0);
  const reader = stream.getReader(), parts = []; let n = 0;
  for (;;) {
    const { done, value } = await reader.read(); if (done) break;
    n += value.byteLength;
    if (n > max) { reader.cancel().catch(() => { }); throw new HttpError(413, 'Too large'); }
    parts.push(value);
  }
  const out = new Uint8Array(n); let o = 0; for (const p of parts) { out.set(p, o); o += p.byteLength; }
  return out;
}
const readBody = (req, max) => readLimited(req.body, max, req.headers.get('Content-Length'));
async function readJson(req, max = JSON_MAX) {
  const u8 = await readBody(req, max);
  let v; try { v = JSON.parse(new TextDecoder().decode(u8)); } catch (e) { throw new HttpError(400, 'Bad JSON'); }
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new HttpError(400, 'Bad JSON');
  return v;
}
// {map,time,ticks,summary} → validated columns
function parseMeta(meta, needSummary) {
  const summary = meta.summary && typeof meta.summary === 'object' && !Array.isArray(meta.summary) ? JSON.stringify(meta.summary) : null;
  if (needSummary && !summary) throw new HttpError(400, 'Bad summary');
  if (summary && summary.length > 64000) throw new HttpError(413, 'Summary too large');
  const time = +meta.time, ticks = +meta.ticks | 0, map = typeof meta.map === 'string' ? meta.map.slice(0, 64) : null;
  if (!(time > 0 && time < 36000)) throw new HttpError(400, 'Bad time');
  return { summary, time, ticks, map };
}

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
// per-account daily counter (one kv row per account per day); true when the limit is passed
async function overDaily(env, prefix, sid, limit) {
  await ensureKv(env);
  const r = await env.DB.prepare('INSERT INTO kv (k, v) VALUES (?, 1) ON CONFLICT(k) DO UPDATE SET v = v + 1 RETURNING v').bind(prefix + sid + ':' + today()).first();
  return !!(r && r.v > limit);
}

function cors(req, env, extra = {}) {
  const h = { 'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS', 'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Model-Version', 'Access-Control-Max-Age': '86400', 'Access-Control-Expose-Headers': 'Retry-After, ETag', ...extra };
  if (req.method === 'GET' || req.method === 'HEAD') h['Access-Control-Allow-Origin'] = '*';
  else {
    // writes and preflights: only the site's own origins (no header at all for others; never the literal "null",
    // which sandboxed iframes and file:// pages send and would match)
    const origin = req.headers.get('Origin') || '';
    if (allowedOrigins(env).includes(origin)) h['Access-Control-Allow-Origin'] = origin;
    h.Vary = 'Origin';
  }
  return h;
}
const json = (req, env, body, status = 200, extra = {}) => new Response(JSON.stringify(body), { status, headers: cors(req, env, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...extra }) });

// Cheap structural check of a .rec: header version and a byte length that matches the frame/event counts.
// A KSFZ-packed upload (codec 2 = deflate, what browsers can make): the packed frames keep the original header and
// length, so the usual size check runs on the inflated bytes without undoing the transform.
async function checkPacked(u8, max) {
  if (u8.length < 16 || (u8[0] | u8[1] << 8 | u8[2] << 16 | u8[3] << 24) >>> 0 !== 0x5A46534B) return null;   // not packed
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), orig = dv.getUint32(8, true);
  if (u8[4] !== 1 || u8[5] !== 2) return 'Unsupported packed replay';
  if (orig > max) return 'Too large';
  let t8;
  try { t8 = new Uint8Array(await new Response(new Blob([u8.subarray(16)]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer()); }
  catch (e) { return 'Corrupt packed replay'; }
  if (t8.length !== orig) return 'Corrupt packed replay';
  return checkRec(t8);
}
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
    const used = 16 + events * 524 + frames * 40;   // old recordings may carry leftover whole frames after the counted ones
    if (used > u8.length || (u8.length - used) % 40 !== 0) return 'Size does not match a v2 replay';
    return { version, frames };
  }
  return 'Unknown replay version ' + version;
}

// Claims the log row first (the primary key makes concurrent uploads of one file safe), then stores the bytes.
// 2 row writes (the log row and the byte counter, which also marks the snapshot as stale). Returns false if the file
// was stored by someone else in the meantime.
async function storeLog(env, file, m, cols, version, u8, verified) {
  try {
    await env.DB.batch([
      env.DB.prepare('INSERT INTO logs (file, map_id, zone, player_id, recorded_at, map, time, ticks, version, size, summary, verified, uploaded_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)')
        .bind(file, +m[1], +m[2], +m[3], +m[4], cols.map, cols.time, cols.ticks, version, u8.length, cols.summary, verified ? 1 : 0, Date.now()),
      env.DB.prepare("UPDATE kv SET v = v + ? WHERE k = 'bytes'").bind(u8.length)]);
  } catch (e) {
    if (/UNIQUE|constraint/i.test(errMsg(e))) return false;
    throw e;
  }
  try {
    await env.RECS.put('recs/' + file, u8, { httpMetadata: { contentType: 'application/octet-stream', cacheControl: 'public, max-age=31536000, immutable' } });
  } catch (e) {
    // undo the claim so the file can be uploaded again (bumpVer: the snapshot may already list it)
    await env.DB.batch([env.DB.prepare('DELETE FROM logs WHERE file = ?').bind(file), env.DB.prepare("UPDATE kv SET v = v - ? WHERE k = 'bytes'").bind(u8.length), bumpVer(env)]).catch(() => { });
    throw e;
  }
  return true;
}
async function checkCap(env, add) {
  const cap = +env.STORAGE_CAP_BYTES || 9.5e9, used = await kvGet(env, 'bytes');
  if (used + add > cap) throw new HttpError(507, `Storage is full (${(used / 1e9).toFixed(2)} GB of ${(cap / 1e9).toFixed(1)} GB). Ask the site owner to raise the limit.`);
}

async function upload(req, env, file) {
  const m = NAME.exec(file); if (!m) return json(req, env, { error: 'Filename must look like replay_css_<map>_<zone>_<player>_<time>.rec' }, 400);
  const origin = req.headers.get('Origin');
  const admin = isAdmin(req, env);
  if (!admin && origin && !allowedOrigins(env).includes(origin)) return json(req, env, { error: 'Origin not allowed' }, 403);
  let user = null;
  if (!admin) {
    user = await userFrom(req, env);
    if (!user) return json(req, env, { error: 'Sign in through Steam to store logs on KSFlogs' }, 401);
  }
  const max = +env.MAX_REC_BYTES || 16e6;
  const raw = await readBody(req, max + 200_000);
  let form; try { form = await new Response(raw, { headers: { 'Content-Type': req.headers.get('Content-Type') || '' } }).formData(); } catch (e) { return json(req, env, { error: 'Expected multipart form data' }, 400); }
  const rec = form.get('rec'); if (!rec || typeof rec === 'string') return json(req, env, { error: 'Missing rec' }, 400);
  const u8 = new Uint8Array(await rec.arrayBuffer());
  if (u8.length > max) return json(req, env, { error: 'Too large' }, 413);
  const chk = (await checkPacked(u8, max)) || checkRec(u8); if (typeof chk === 'string') return json(req, env, { error: chk }, 422);
  const mt = form.get('meta'); if (mt !== null && typeof mt !== 'string') return json(req, env, { error: 'Bad meta JSON' }, 400);
  let meta; try { meta = JSON.parse(mt || '{}'); } catch (e) { return json(req, env, { error: 'Bad meta JSON' }, 400); }
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return json(req, env, { error: 'Bad meta JSON' }, 400);
  const cols = parseMeta(meta, false);

  const existing = await env.DB.prepare('SELECT verified FROM logs WHERE file = ?').bind(file).first();
  if (existing) {
    if (admin && !existing.verified) { await ensureKv(env); await env.DB.batch([env.DB.prepare('UPDATE logs SET verified = 1 WHERE file = ?').bind(file), bumpVer(env)]); return json(req, env, { status: 'verified' }); }
    return json(req, env, { status: 'exists' });
  }
  if (await env.RECS.head('recs/' + file)) return json(req, env, { status: 'exists' });   // in the bulk import
  // hard storage cap, kept under R2's free 10 GB so uploads stop instead of billing (checked before the daily
  // counter so a full store doesn't use up anyone's quota)
  await checkCap(env, u8.length);
  if (user && await overDaily(env, 'up:', user.sid, UPLOADS_PER_DAY)) return json(req, env, { error: `Daily upload limit reached (${UPLOADS_PER_DAY} logs per account per day). Try again tomorrow.` }, 429);
  if (!await storeLog(env, file, m, cols, chk.version, u8, admin)) return json(req, env, { status: 'exists' });
  return json(req, env, { status: 'stored', verified: !!admin }, 201);
}

async function updateMeta(req, env, file) {
  if (!NAME.test(file)) return json(req, env, { error: 'Bad filename' }, 400);
  if (!isAdmin(req, env)) return json(req, env, { error: 'Admin key required' }, 401);
  const meta = await readJson(req);
  const { summary, time, ticks, map } = parseMeta(meta, true);
  await ensureKv(env);
  const [r] = await env.DB.batch([env.DB.prepare('UPDATE logs SET summary = ?, time = ?, ticks = ?, map = COALESCE(?, map), verified = 1 WHERE file = ?').bind(summary, time, ticks, map, file), bumpVer(env)]);
  return json(req, env, { status: r.meta.changes ? 'updated' : 'missing' }, r.meta.changes ? 200 : 404);
}

// ---------------------------------------------------------------- the /api/logs snapshot
// The summary column is JSON written by this worker, so it is spliced in as is (no parse/stringify per row).
const snapRow = r => JSON.stringify({ id: r.id, file: r.file, map: r.map, time: r.time, v: r.verified, s: null }).replace(/"s":null}$/, '"s":' + (r.summary || 'null') + '}');
const snapMeta = (gen, bytes, n, max) => ({ gen, bytes, n: String(n), max: String(max), built: String(Date.now()) });
async function rebuildSnapshot(env, gen, bytes) {
  // rows up to kv 'basemax' are in the bulk base (/api/base); the snapshot lists only what came after
  const { results } = await env.DB.prepare("SELECT rowid AS id, file, map, time, verified, summary FROM logs WHERE rowid > COALESCE((SELECT v FROM kv WHERE k = 'basemax'), 0) ORDER BY rowid").all();
  const body = '{"logs":[' + results.map(snapRow).join(',') + SNAP_TAIL;
  const max = results.length ? results[results.length - 1].id : Math.max(0, +(await kvGet(env, 'basemax')) || 0);
  await env.RECS.put(SNAP, body, { httpMetadata: { contentType: 'application/json' }, customMetadata: snapMeta(gen, bytes, results.length, max) });
  return body;
}
// New uploads only add rows (rowids grow), so they are appended without re-reading the table. Returns null when a full
// rebuild is needed instead.
async function appendSnapshot(env, gen, bytes) {
  const obj = await env.RECS.get(SNAP); if (!obj) return null;
  const meta = obj.customMetadata || {};
  if (meta.gen !== gen || !meta.max) return null;
  let body = await obj.text();
  if (!body.endsWith(SNAP_TAIL)) return null;
  const { results } = await env.DB.prepare('SELECT rowid AS id, file, map, time, verified, summary FROM logs WHERE rowid > ? ORDER BY rowid').bind(+meta.max).all();
  let n = +meta.n || 0, max = +meta.max;
  if (results.length) {
    const head = body.slice(0, -SNAP_TAIL.length);
    body = head + (head.endsWith('[') ? '' : ',') + results.map(snapRow).join(',') + SNAP_TAIL;
    n += results.length; max = results[results.length - 1].id;
  }
  await env.RECS.put(SNAP, body, { httpMetadata: { contentType: 'application/json' }, customMetadata: snapMeta(gen, bytes, n, max) });
  return body;
}
// Returns a fresh body when the snapshot was (re)written, otherwise null (serve the stored one).
async function refreshSnapshot(env) {
  const head = await env.RECS.head(SNAP), meta = head ? head.customMetadata || {} : {}, age = head ? Date.now() - (+meta.built || 0) : Infinity;
  if (head && age < CHECK_MS) return null;
  await ensureKv(env);
  const kv = {}; for (const r of (await env.DB.prepare("SELECT k, v FROM kv WHERE k IN ('ver', 'bytes')").all()).results || []) kv[r.k] = String(r.v);
  const gen = kv.ver || '0', bytes = kv.bytes || '0';   // ver: bumped by re-analysis/verification; bytes: by every upload
  if (head && meta.gen === gen && meta.bytes === bytes) return null;
  if (head && age < REBUILD_MS) return null;
  if (head && meta.gen === gen && meta.max) { const b = await appendSnapshot(env, gen, bytes); if (b) return b; }
  return rebuildSnapshot(env, gen, bytes);
}
// one refresh at a time per isolate, and at most one check a minute per isolate
let snapCheckedAt = 0, snapPending = null;
const refreshOnce = env => snapPending || (snapPending = refreshSnapshot(env).finally(() => { snapPending = null; }));
// Every log in one response. Pages past the first are empty, so older clients that page with ?after= still work.
async function list(req, env, url) {
  const hdr = { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=60' };
  if (+url.searchParams.get('after') > 0) return json(req, env, { logs: [], next: null }, 200, hdr);
  let body = null;
  if (Date.now() - snapCheckedAt > CHECK_MS) {
    snapCheckedAt = Date.now();
    try { body = await refreshOnce(env); } catch (e) { console.error('snapshot refresh failed:', errMsg(e)); /* D1 unavailable: serve the last snapshot */ }
  }
  if (!body) {
    const obj = await env.RECS.get(SNAP);
    if (obj) return new Response(obj.body, { headers: cors(req, env, hdr) });
    snapCheckedAt = Date.now(); body = await refreshOnce(env);   // no snapshot yet (or it was deleted): build it now
    if (!body) throw new Error('snapshot missing');
  }
  return new Response(body, { headers: cors(req, env, hdr) });
}

// The bulk base: gzipped JSON stored by the import, passed through untouched (the site gunzips it)
async function base(req, env) {
  const obj = await env.RECS.get(BASE, { onlyIf: req.headers });   // If-None-Match → no body (304)
  if (!obj) return json(req, env, { logs: [], next: null }, 200, { 'Cache-Control': 'public, max-age=60' });
  const hdr = { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'public, max-age=300', ETag: obj.httpEtag, 'X-Logs': (obj.customMetadata || {}).n || '' };
  if (!obj.body) return new Response(null, { status: 304, headers: cors(req, env, hdr) });
  return new Response(obj.body, { headers: cors(req, env, hdr) });
}
async function rec(req, env, file) {
  if (!NAME.test(file)) return json(req, env, { error: 'Bad filename' }, 400);
  const obj = await env.RECS.get('recs/' + file);
  if (!obj) return json(req, env, { error: 'Not found' }, 404);
  return new Response(obj.body, { headers: cors(req, env, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'public, max-age=31536000, immutable', 'Content-Disposition': `attachment; filename="${file}"` }) });
}

// ---------------------------------------------------------------- Steam sign-in
const STEAM_OP = 'https://steamcommunity.com/openid/login', OPENID_NS = 'http://specs.openid.net/auth/2.0';
const NONCE_MAX_AGE_MS = 5 * 60_000, TOKEN_DAYS = 30;
const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const b64uStr = str => b64u(new TextEncoder().encode(str));
const unb64u = s => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0)));
let sessionKeyMemo = null;
async function sessionKey(env) {
  if (!env.SESSION_SECRET && !env.ADMIN_TOKEN) throw new Error('Sign-in is not configured');
  // separate secret if set; otherwise derived from the admin key (the token can't reveal it: HMAC is one-way)
  const secret = env.SESSION_SECRET || ('ksflogs-session-v1:' + env.ADMIN_TOKEN);
  if (sessionKeyMemo && sessionKeyMemo.secret === secret) return sessionKeyMemo.key;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
  sessionKeyMemo = { secret, key };
  return key;
}
async function signToken(env, payload) {
  const body = b64uStr(JSON.stringify(payload));
  const sig = await crypto.subtle.sign('HMAC', await sessionKey(env), new TextEncoder().encode(body));
  return body + '.' + b64u(sig);
}
// HMAC verify is constant time; anything malformed is simply "not signed in"
async function readToken(env, tok) {
  tok = String(tok || ''); if (tok.length > 4096) return null;
  const [body, sig, extra] = tok.split('.'); if (!body || !sig || extra !== undefined) return null;
  const raw = Uint8Array.from(atob(sig.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
  if (!await crypto.subtle.verify('HMAC', await sessionKey(env), raw, new TextEncoder().encode(body))) return null;
  const p = JSON.parse(unb64u(body));
  return p && /^\d{17}$/.test(String(p.sid)) && p.exp > Date.now() / 1000 ? p : null;
}
// only send players back to the site itself
function safeReturn(env, ret) {
  const allowed = allowedOrigins(env);
  try { const u = new URL(ret); if (allowed.includes(u.origin)) return u; } catch (e) { /* fall through */ }
  return allowed[0] ? new URL(allowed[0] + '/KSFlogs/') : null;
}
const CALLBACK = '/api/auth/steam/callback';
function steamLogin(req, env, url) {
  const back = safeReturn(env, url.searchParams.get('return') || ''); if (!back) return json(req, env, { error: 'No site configured' }, 500);
  const cb = new URL(CALLBACK, url.origin); cb.searchParams.set('return', back.origin + back.pathname);
  const q = new URLSearchParams({ 'openid.ns': OPENID_NS, 'openid.mode': 'checkid_setup', 'openid.return_to': cb.href, 'openid.realm': url.origin,
    'openid.identity': OPENID_NS + '/identifier_select', 'openid.claimed_id': OPENID_NS + '/identifier_select' });
  return new Response(null, { status: 302, headers: { Location: STEAM_OP + '?' + q, 'Cache-Control': 'no-store' } });
}
async function steamProfile(id64) {
  try {
    const r = await fetch(`https://steamcommunity.com/profiles/${id64}/?xml=1`, { headers: { 'User-Agent': 'KSFlogs' }, cf: { cacheTtl: 3600 }, signal: AbortSignal.timeout(5000) });
    const x = (await r.text()).slice(0, 200_000), tag = t => { const m = new RegExp(`<${t}><!\\[CDATA\\[([\\s\\S]*?)\\]\\]></${t}>`).exec(x) || new RegExp(`<${t}>([^<]*)</${t}>`).exec(x); return m ? m[1].trim() : ''; };
    const avatar = tag('avatarMedium');
    return { name: tag('steamID').slice(0, 64), avatar: /^https:\/\/[a-z0-9.-]+\.steamstatic\.com\/[^\s"'<>]*$/.test(avatar) ? avatar : '' };
  } catch (e) { return { name: '', avatar: '' }; }
}
// Assertions already turned into a session by this isolate (Steam should refuse a second check_authentication of the
// same assertion anyway; this plus the nonce age bounds replays of a leaked callback URL).
const seenNonces = new Map();
function nonceFresh(nonce) {
  const m = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ)./.exec(nonce || ''); if (!m) return false;
  const t = Date.parse(m[1]), now = Date.now();
  if (!(t > now - NONCE_MAX_AGE_MS && t < now + 60_000)) return false;
  for (const [k, exp] of seenNonces) if (exp < now || seenNonces.size > 2000) seenNonces.delete(k);
  if (seenNonces.has(nonce)) return false;
  seenNonces.set(nonce, now + NONCE_MAX_AGE_MS + 60_000);
  return true;
}
async function steamCallback(req, env, url) {
  const back = safeReturn(env, url.searchParams.get('return') || '');
  if (!back) return json(req, env, { error: 'No site configured' }, 500);
  const fail = why => new Response(null, { status: 302, headers: { Location: back.origin + back.pathname + '#signin-failed/' + encodeURIComponent(why), 'Cache-Control': 'no-store' } });
  const P = url.searchParams;
  if (P.get('openid.mode') !== 'id_res') return fail('cancelled');
  if (P.get('openid.ns') !== OPENID_NS || P.get('openid.op_endpoint') !== STEAM_OP) return fail('not Steam');
  // return_to must be exactly this callback with the same site address (Steam signs return_to, so this binds `return`)
  let rt; try { rt = new URL(P.get('openid.return_to') || ''); } catch (e) { return fail('bad return address'); }
  if (rt.origin !== url.origin || rt.pathname !== CALLBACK || rt.searchParams.get('return') !== P.get('return')) return fail('bad return address');
  const claimed = P.get('openid.claimed_id') || '';
  const m = /^https:\/\/steamcommunity\.com\/openid\/id\/(\d{17})$/.exec(claimed);
  if (!m || P.get('openid.identity') !== claimed) return fail('no Steam ID');
  // check_authentication only vouches for the signed fields, so the ones we rely on must all be signed
  const signed = new Set((P.get('openid.signed') || '').split(','));
  if (!['op_endpoint', 'claimed_id', 'identity', 'return_to', 'response_nonce'].every(f => signed.has(f))) return fail('unsigned answer');
  if (!nonceFresh(P.get('openid.response_nonce'))) return fail('sign-in link expired, try again');
  // ask Steam to confirm the signed answer really came from it
  const check = new URLSearchParams(); for (const [k, v] of P) if (k.startsWith('openid.')) check.set(k, v);
  check.set('openid.mode', 'check_authentication');
  let ok = false;
  try {
    const r = await fetch(STEAM_OP, { method: 'POST', body: check, headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: AbortSignal.timeout(10_000) });
    ok = r.ok && /^is_valid\s*:\s*true\s*$/m.test((await r.text()).slice(0, 10_000));
  } catch (e) { return fail('Steam could not be reached'); }
  if (!ok) return fail('Steam could not confirm the sign-in');
  const id64 = m[1], prof = await steamProfile(id64), now = Math.floor(Date.now() / 1000);
  const tok = await signToken(env, { sid: id64, name: prof.name, avatar: prof.avatar, iat: now, exp: now + 60 * 60 * 24 * TOKEN_DAYS });
  return new Response(null, { status: 302, headers: { Location: back.origin + back.pathname + '#signin/' + tok, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
}
async function me(req, env) {
  const p = await userFrom(req, env);
  const mods = String(env.MODERATORS || '').split(',').map(s => s.trim());
  return p ? json(req, env, { sid: p.sid, name: p.name, avatar: p.avatar, exp: p.exp, mod: mods.includes(String(p.sid)) }, 200, { 'Cache-Control': 'private, no-store' }) : json(req, env, { error: 'Not signed in' }, 401);
}

// ---------------------------------------------------------------- replays straight from ksf.surf
const KSF_UA = 'KSFlogs (https://etuckerman.github.io/KSFlogs/)';
const KSF_REPLAY = file => `https://ksf.surf/api/replays/${encodeURIComponent(file)}?game=66t`;
async function ksfBytes(env, file) {
  let r;
  try { r = await fetch(KSF_REPLAY(file), { headers: { 'User-Agent': KSF_UA }, cf: { cacheTtl: 86400, cacheEverything: true }, signal: AbortSignal.timeout(30_000) }); }
  catch (e) { return { error: 'ksf.surf could not be reached', status: 502 }; }
  if (!r.ok) return { error: r.status === 404 ? 'ksf.surf has no replay for this run' : `ksf.surf answered HTTP ${r.status}`, status: r.status === 404 ? 404 : 502 };
  let u8;
  try { u8 = await readLimited(r.body, +env.MAX_REC_BYTES || 16e6, r.headers.get('Content-Length')); }
  catch (e) { return { error: e instanceof HttpError ? 'ksf.surf sent a file too large to be a replay' : 'ksf.surf could not be reached', status: 502 }; }
  const chk = checkRec(u8);
  if (typeof chk === 'string') return { error: 'ksf.surf sent something that isn’t a replay (' + chk + ')', status: 502 };
  return { u8, chk };
}
async function ksfRelay(req, env, file) {
  if (!NAME.test(file)) return json(req, env, { error: 'Bad filename' }, 400);
  const got = await ksfBytes(env, file); if (got.error) return json(req, env, { error: got.error }, got.status);
  return new Response(got.u8, { headers: cors(req, env, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'public, max-age=86400' }) });
}
async function importKsf(req, env, file) {
  const m = NAME.exec(file); if (!m) return json(req, env, { error: 'Bad filename' }, 400);
  const admin = isAdmin(req, env);
  const user = admin ? null : await userFrom(req, env);
  if (!admin && !user) return json(req, env, { error: 'Sign in through Steam to add replays to KSFlogs' }, 401);
  let meta, packed = null;
  if (/multipart\/form-data/i.test(req.headers.get('Content-Type') || '')) {
    const max = +env.MAX_REC_BYTES || 16e6;
    let form; try { form = await new Response(await readBody(req, max + 200_000), { headers: { 'Content-Type': req.headers.get('Content-Type') } }).formData(); } catch (e) { return json(req, env, { error: 'Expected multipart form data' }, 400); }
    const mt = form.get('meta'); try { meta = JSON.parse(typeof mt === 'string' ? mt : ''); } catch (e) { return json(req, env, { error: 'Bad meta JSON' }, 400); }
    if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return json(req, env, { error: 'Bad meta JSON' }, 400);
    const rec = form.get('rec'); if (rec && typeof rec !== 'string') packed = new Uint8Array(await rec.arrayBuffer());
  } else meta = await readJson(req);
  const cols = parseMeta(meta, true);
  if (await env.DB.prepare('SELECT 1 AS x FROM logs WHERE file = ?').bind(file).first()) return json(req, env, { status: 'exists' });
  if (await env.RECS.head('recs/' + file)) return json(req, env, { status: 'exists' });   // in the bulk import
  await checkCap(env, 0);
  if (user && await overDaily(env, 'up:', user.sid, UPLOADS_PER_DAY)) return json(req, env, { error: `Daily limit reached (${UPLOADS_PER_DAY} logs per account per day). Try again tomorrow.` }, 429);
  const got = await ksfBytes(env, file); if (got.error) return json(req, env, { error: got.error }, got.status);
  let store = got.u8;
  if (packed) {
    const ok = await packedMatches(packed, got.u8);
    if (ok !== true) return json(req, env, { error: 'The packed replay doesn’t match ksf.surf’s file (' + ok + ')' }, 422);
    store = packed;
  }
  await checkCap(env, store.length);
  if (!await storeLog(env, file, m, cols, got.chk.version, store, true)) return json(req, env, { status: 'exists' });
  return json(req, env, { status: 'stored', verified: true, packed: store !== got.u8 }, 201);
}
// Is `packed` (KSFZ, deflate) the genuine `raw` file? Packing is too slow for the free CPU budget here, so the site packs
// and this checks it: same length and untouched head, then the transform recomputed from the genuine bytes for a random
// sample of frame cells (picked after the upload arrived, so a forged copy can't know which cells are checked).
async function packedMatches(packed, raw) {
  if (packed.length < 16 || (packed[0] | packed[1] << 8 | packed[2] << 16 | packed[3] << 24) >>> 0 !== 0x5A46534B || packed[4] !== 1 || packed[5] !== 2) return 'not KSFZ deflate';
  const pv = new DataView(packed.buffer, packed.byteOffset, packed.byteLength), orig = pv.getUint32(8, true), head = pv.getUint32(12, true);
  if (orig !== raw.length) return 'size';
  let t8; try { t8 = new Uint8Array(await new Response(new Blob([packed.subarray(16)]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer()); } catch (e) { return 'corrupt'; }
  if (t8.length !== raw.length) return 'size';
  const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength), ver = dv.getInt32(0, true), ticks = dv.getInt32(8, true), cells = ver >= 3 ? dv.getInt32(16, true) : 10;
  if (head !== raw.length - ticks * cells * 4 || head < 16) return 'layout';
  for (let i = 0; i < head; i++) if (t8[i] !== raw[i]) return 'head';
  const F32 = new Float32Array(1), U32 = new Uint32Array(F32.buffer), INT = new Set([0, 10, 11, 12, 15, 16]), DT = 0.015;
  const u = (t, c) => dv.getUint32(head + (t * cells + c) * 4, true), f = (t, c) => dv.getFloat32(head + (t * cells + c) * 4, true);
  const rnd = new Uint32Array(4096); crypto.getRandomValues(rnd);
  for (let k = 0; k < rnd.length; k += 2) {
    const t = k < 64 ? Math.min(ticks - 1, k >> 1) : rnd[k] % ticks, c = rnd[k + 1] % cells;   // the first ticks always, then random ones
    let x;
    if (t === 0) x = u(t, c);
    else if (INT.has(c)) x = (u(t, c) - u(t - 1, c)) >>> 0;
    else if (c >= 1 && c <= 3) { F32[0] = f(t - 1, c) + f(t - 1, c + 6) * DT; x = (u(t, c) ^ U32[0]) >>> 0; }
    else x = (u(t, c) ^ u(t - 1, c)) >>> 0;
    const o = head + c * 4 * ticks + t;
    if (t8[o] !== (x & 255) || t8[o + ticks] !== ((x >>> 8) & 255) || t8[o + 2 * ticks] !== ((x >>> 16) & 255) || t8[o + 3 * ticks] !== (x >>> 24)) return 'frames';
  }
  return true;
}
// ---------------------------------------------------------------- a map's top 10 from its public ksf.surf page
// (the page is server-rendered with the records, including replay file names; ksf.surf's JSON API wants a browser
// proof, which we never try to get around: if the page itself is refused, we say so)
async function ksfMap(req, env, map) {
  if (!/^[A-Za-z0-9_.\-]{1,64}$/.test(map)) return json(req, env, { error: 'Bad map name' }, 400);
  let r;
  try { r = await fetch(`https://ksf.surf/maps/${encodeURIComponent(map)}`, { headers: { 'User-Agent': KSF_UA }, cf: { cacheTtl: 3600, cacheEverything: true }, signal: AbortSignal.timeout(20_000) }); }
  catch (e) { return json(req, env, { error: 'ksf.surf could not be reached' }, 502); }
  if (!r.ok) return json(req, env, { error: r.status === 404 ? 'ksf.surf has no page for this map' : `ksf.surf answered HTTP ${r.status}` }, r.status === 404 ? 404 : 502);
  const html = new TextDecoder().decode(await readLimited(r.body, 3_000_000, r.headers.get('Content-Length')).catch(() => new Uint8Array(0)));
  const txt = html.replace(/\\"/g, '"'), at = txt.indexOf('"records":[');
  if (at < 0) return json(req, env, { error: 'ksf.surf’s page had no records (it may be asking for a browser check)' }, 502);
  let depth = 0, end = -1;
  for (let i = at + 10; i < txt.length && i < at + 200_000; i++) { const ch = txt[i]; if (ch === '[') depth++; else if (ch === ']' && --depth === 0) { end = i + 1; break; } }
  let recs; try { recs = JSON.parse(txt.slice(at + 10, end)); } catch (e) { return json(req, env, { error: 'Couldn’t read ksf.surf’s records' }, 502); }
  const records = (Array.isArray(recs) ? recs : []).slice(0, 50).map(x => ({ rank: +x.rank || null, playerID: +x.playerID || null, name: String(x.name || '').slice(0, 64), steamID: String(x.steamID || '').slice(0, 32), time: +x.time || null, date: +x.date || null, file: NAME.test(x.file || '') ? x.file : null }));
  return json(req, env, { map, wr: records[0] ? records[0].time : null, records, at: Date.now() }, 200, { 'Cache-Control': 'public, max-age=900' });
}

// ---------------------------------------------------------------- maps: ksf.surf's map zips, and the compact 3D model we keep
// A map zip is ~15 MB (a ~60 MB .bsp); keeping hundreds would fill the free 10 GB, so we only relay the zip (cached at the
// edge for a week) and store the model the browser builds from it: geometry, UVs and small textures, about 1–3 MB.
const MAPNAME = /^surf_[a-z0-9_\-.]{1,60}$/i, MAPS_INDEX = 'maps/index.json', MAP_MAX = 16e6, MAPS_PER_DAY = 40;
const ZIP_MAX = 400e6, ZIP_WEIGHT = 6, MAPS_MEMO_MS = 30_000;
// Each zip costs ksf.surf (and us) up to 150 MB, so it gets its own, much smaller per-IP budget: an RL_ZIP binding if
// one is configured, otherwise ZIP_WEIGHT units of RL_UP under a separate key (30/min ÷ 6 = 5 zips a minute per IP).
async function zipAllowed(req, env) {
  const ip = req.headers.get('CF-Connecting-IP') || 'unknown';
  if (env.RL_ZIP) return (await env.RL_ZIP.limit({ key: ip })).success;
  if (!env.RL_UP) return true;
  const r = await Promise.all(Array.from({ length: ZIP_WEIGHT }, () => env.RL_UP.limit({ key: 'zip:' + ip })));
  return r.every(x => x.success);
}
async function mapZip(req, env, map) {
  if (!MAPNAME.test(map)) return json(req, env, { error: 'Bad map name' }, 400);
  if (!isAdmin(req, env) && !await zipAllowed(req, env)) return json(req, env, { error: 'Too many map downloads, try again in a minute' }, 429, { 'Retry-After': '60' });
  let r;
  try { r = await fetch(`https://ksf.surf/files/${encodeURIComponent(map)}.zip`, { headers: { 'User-Agent': KSF_UA }, cf: { cacheTtl: 604800, cacheEverything: true } }); }
  catch (e) { return json(req, env, { error: 'ksf.surf could not be reached' }, 502); }
  if (!r.ok) return json(req, env, { error: r.status === 404 ? 'ksf.surf has no download for this map' : `ksf.surf answered HTTP ${r.status}` }, r.status === 404 ? 404 : 502);
  const ct = r.headers.get('Content-Type') || '', cl = r.headers.get('Content-Length');
  if (/text\/html/i.test(ct)) { r.body && r.body.cancel().catch(() => { }); return json(req, env, { error: 'ksf.surf sent a web page instead of the map file' }, 502); }
  if (cl && +cl > ZIP_MAX) { r.body && r.body.cancel().catch(() => { }); return json(req, env, { error: 'ksf.surf’s file is too large' }, 502); }
  const h = { 'Content-Type': 'application/zip', 'Cache-Control': 'public, max-age=86400' };
  if (cl && !r.headers.get('Content-Encoding')) h['Content-Length'] = cl;   // a decoded body no longer matches the length
  return new Response(r.body, { headers: cors(req, env, h) });
}
// Workers' Cache API (caches.default) does nothing on *.workers.dev, so the index is memoised per isolate instead.
let mapsMemo = null;
async function mapsList(req, env) {
  if (!mapsMemo || Date.now() - mapsMemo.at > MAPS_MEMO_MS) {
    const o = await env.RECS.get(MAPS_INDEX);
    mapsMemo = { at: Date.now(), body: JSON.stringify({ maps: o ? await o.json() : {} }) };
  }
  return new Response(mapsMemo.body, { headers: cors(req, env, { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=60' }) });
}
// Sets one entry of maps/index.json with a compare-and-swap on the ETag, so two maps stored at once don't drop each other.
// With onlyIfStale, a present entry of the same model version is left alone (used to repair entries a race lost).
async function indexSet(env, k, entry, onlyIfStale) {
  for (let i = 0; i < 6; i++) {
    const o = await env.RECS.get(MAPS_INDEX), idx = o ? await o.json() : {}, cur = idx[k];
    const curVer = Array.isArray(cur) ? cur[1] : cur != null ? 1 : 0;
    if (onlyIfStale ? curVer === entry[1] : (Array.isArray(cur) && cur[0] === entry[0] && cur[1] === entry[1])) return;
    idx[k] = entry;
    const done = await env.RECS.put(MAPS_INDEX, JSON.stringify(idx), { httpMetadata: { contentType: 'application/json' }, ...(o ? { onlyIf: { etagMatches: o.etag } } : {}) });
    if (done) { mapsMemo = null; return; }
  }
  throw new Error('maps index busy');
}
async function mapGet(req, env, map) {
  if (!MAPNAME.test(map)) return json(req, env, { error: 'Bad map name' }, 400);
  const o = await env.RECS.get('maps/' + map.toLowerCase() + '.ksfm', { onlyIf: req.headers });
  if (!o) return json(req, env, { error: 'This map hasn’t been downloaded to KSFlogs yet' }, 404);
  const h = { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'public, max-age=3600', ETag: o.httpEtag };
  if (!('body' in o) || !o.body) return new Response(null, { status: 304, headers: cors(req, env, h) });   // If-None-Match matched
  return new Response(o.body, { headers: cors(req, env, h) });
}
async function mapPut(req, env, map) {
  if (!MAPNAME.test(map)) return json(req, env, { error: 'Bad map name' }, 400);
  const admin = isAdmin(req, env);
  const user = admin ? null : await userFrom(req, env);
  if (!admin && !user) return json(req, env, { error: 'Sign in through Steam to add maps to KSFlogs' }, 401);
  const lk = map.toLowerCase(), key = 'maps/' + lk + '.ksfm', ver = Math.max(1, Math.min(99, Math.floor(+req.headers.get('X-Model-Version')) || 1));
  // anyone signed in may replace a map built by an older version of the map reader (e.g. one without models)
  const prev = await env.RECS.head(key), prevVer = prev ? +(prev.customMetadata || {}).v || 1 : 0;
  if (!admin && prev && ver <= prevVer) { await indexSet(env, lk, [prev.size, prevVer], true); return json(req, env, { status: 'exists' }); }
  const u8 = await readBody(req, MAP_MAX);
  if (u8.length > MAP_MAX || u8.length < 64) return json(req, env, { error: 'Bad size' }, 413);
  if (u8[0] !== 0x1f || u8[1] !== 0x8b) return json(req, env, { error: 'Expected a gzipped KSFlogs map model' }, 422);
  await checkCap(env, u8.length - (prev ? prev.size : 0));
  if (user && await overDaily(env, 'mp:', user.sid, MAPS_PER_DAY)) return json(req, env, { error: `Daily limit reached (${MAPS_PER_DAY} maps per account per day)` }, 429);
  await env.RECS.put(key, u8, { httpMetadata: { contentType: 'application/octet-stream' }, customMetadata: { by: user ? user.sid : 'admin', v: String(ver) } });
  await indexSet(env, lk, [u8.length, ver], false);
  await env.DB.prepare("UPDATE kv SET v = v + ? WHERE k = 'bytes'").bind(u8.length - (prev ? prev.size : 0)).run();
  return json(req, env, { status: 'stored', bytes: u8.length }, 201);
}

const seg = s => { try { return decodeURIComponent(s); } catch (e) { throw new HttpError(400, 'Bad path'); } };
// ---------------------------------------------------------------- manual flags (moderators)
// One small R2 object, index/flags.json: { "<file>": { l: 'red'|'yellow'|'ok', why, by, at } }. 'red' = cheated / banned tech,
// 'yellow' = outdated, 'ok' = reviewed clean (overrides an automatic flag). No D1 reads or writes at all.
const FLAGS = 'index/flags.json', FLAG_LEVELS = new Set(['red', 'yellow', 'ok']), FLAGS_MEMO_MS = 30_000;
let flagsMemo = null;
// moderators: the admin key, or a Steam session whose SteamID64 is listed in the MODERATORS variable (comma separated)
async function moderator(req, env) {
  if (isAdmin(req, env)) return 'admin';
  const u = await userFrom(req, env);
  const mods = String(env.MODERATORS || '').split(',').map(s => s.trim()).filter(Boolean);
  return u && mods.includes(String(u.sid)) ? u.sid : null;
}
async function flagsList(req, env) {
  if (!flagsMemo || Date.now() - flagsMemo.at > FLAGS_MEMO_MS) { const o = await env.RECS.get(FLAGS); flagsMemo = { at: Date.now(), body: JSON.stringify({ flags: o ? await o.json() : {} }) }; }
  return new Response(flagsMemo.body, { headers: cors(req, env, { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=30' }) });
}
async function flagSet(req, env, file) {
  if (!NAME.test(file)) return json(req, env, { error: 'Bad filename' }, 400);
  const by = await moderator(req, env);
  if (!by) return json(req, env, { error: 'Only moderators can flag logs' }, 403);
  const body = await readJson(req, 4000);
  const level = body && body.level == null ? null : String(body && body.level || '');
  if (level !== null && !FLAG_LEVELS.has(level)) return json(req, env, { error: 'level must be red, yellow, ok or null' }, 400);
  const why = String(body && body.why || '').replace(/[\u0000-\u001f]/g, ' ').slice(0, 300);
  // compare-and-swap on the ETag so two moderators flagging at once don't drop each other's flags
  for (let i = 0; i < 6; i++) {
    const o = await env.RECS.get(FLAGS), all = o ? await o.json() : {};
    if (level === null) delete all[file]; else all[file] = { l: level, why, by: String(by), at: Math.floor(Date.now() / 1000) };
    const done = await env.RECS.put(FLAGS, JSON.stringify(all), { httpMetadata: { contentType: 'application/json' }, ...(o ? { onlyIf: { etagMatches: o.etag } } : {}) });
    if (done) { flagsMemo = null; return json(req, env, { status: level === null ? 'cleared' : 'flagged', flag: all[file] || null }); }
  }
  return json(req, env, { error: 'Busy, try again' }, 503);
}
async function route(req, env, url) {
  const p = url.pathname, GET = req.method === 'GET', POST = req.method === 'POST';
  let m;
  if (p === '/api/health') return json(req, env, { ok: true });
  if (p === '/api/usage') { const [h, hb] = await Promise.all([env.RECS.head(SNAP), env.RECS.head(BASE)]); return json(req, env, { logs: (h ? +(h.customMetadata || {}).n || 0 : 0) + (hb ? +(hb.customMetadata || {}).n || 0 : 0) || null, bytes: await kvGet(env, 'bytes'), cap: +env.STORAGE_CAP_BYTES || 9.5e9 }, 200, { 'Cache-Control': 'public, max-age=60' }); }
  if (p === '/api/auth/steam') return steamLogin(req, env, url);
  if (p === CALLBACK) return await steamCallback(req, env, url);
  if (p === '/api/me') return await me(req, env);
  if ((m = /^\/api\/ksf\/([^/]+)$/.exec(p)) && GET) return await ksfRelay(req, env, seg(m[1]));
  if ((m = /^\/api\/import\/([^/]+)$/.exec(p)) && POST) return await importKsf(req, env, seg(m[1]));
  if ((m = /^\/api\/ksfmap\/([^/]+)$/.exec(p)) && GET) return await ksfMap(req, env, seg(m[1]));
  if (p === '/api/maps' && GET) return await mapsList(req, env);
  if (p === '/api/flags' && GET) return await flagsList(req, env);
  if ((m = /^\/api\/flags\/([^/]+)$/.exec(p)) && req.method === 'PUT') return await flagSet(req, env, seg(m[1]));
  if ((m = /^\/api\/mapzip\/([^/]+)$/.exec(p)) && GET) return await mapZip(req, env, seg(m[1]));
  if ((m = /^\/api\/map\/([^/]+)$/.exec(p)) && GET) return await mapGet(req, env, seg(m[1]));
  if ((m = /^\/api\/map\/([^/]+)$/.exec(p)) && POST) return await mapPut(req, env, seg(m[1]));
  if (p === '/api/base' && GET) return await base(req, env);
  if (p === '/api/logs' && GET) return await list(req, env, url);
  if ((m = /^\/api\/logs\/([^/]+)$/.exec(p)) && POST) return await upload(req, env, seg(m[1]));
  if ((m = /^\/api\/logs\/([^/]+)\/meta$/.exec(p)) && req.method === 'PUT') return await updateMeta(req, env, seg(m[1]));
  if ((m = /^\/api\/rec\/([^/]+)$/.exec(p)) && GET) return await rec(req, env, seg(m[1]));
  return json(req, env, { error: 'Not found' }, 404);
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    try {
      if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req, env) });
      // per-IP rate limits for everyone but the admin, so nobody can burn through the free daily quotas
      if (!isAdmin(req, env)) {
        const ip = req.headers.get('CF-Connecting-IP') || 'unknown', lim = req.method === 'GET' ? env.RL : env.RL_UP;
        if (lim) { const { success } = await lim.limit({ key: ip }); if (!success) return json(req, env, { error: 'Too many requests, slow down a little' }, 429, { 'Retry-After': '30' }); }
      }
      return await route(req, env, url);
    } catch (e) {
      if (e instanceof HttpError) return json(req, env, { error: e.message }, e.status);
      // only the message (never headers or bodies, so never the admin key); the caller gets no internals
      console.error('KSFlogs API error', req.method, url.pathname, errMsg(e));
      return json(req, env, { error: 'Server error' }, 500);
    }
  }
};
