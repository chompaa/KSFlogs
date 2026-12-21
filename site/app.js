{
'use strict';
const $ = (s, r = document) => r.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const C = { s1: '#338ced', s2: '#e76624', s3: '#00a888', s4: '#d28e05', s5: '#e24d8b', s6: '#0aac23', s7: '#9887ef', s8: '#eb6263', mute: '#8a8a8a', ink: '#e6e6e6', lk: '#3db0ff', gr: '#2bdd66', acc: '#ffb100' };
const KIND_COL = ['#5f6b7c', C.s3, C.s4, C.s8, C.s2, C.s5, C.s7, C.s6, '#c8a25a'];
const RAMP = ['#0f4a96', '#1757ac', '#1b64be', '#2370cd', '#257de0', '#338ced', '#519ced', '#6aabf1', '#84b9f3', '#9dc8f7', '#b6d5f8', '#cce3fd'];
// v != null: isFinite(null) is true, and summaries store null for a stat the run has no data for
const f0 = v => v != null && isFinite(v) ? Math.round(v).toLocaleString('en-US') : '—';
const f1 = v => v != null && isFinite(v) ? v.toFixed(1) : '—';
const f2 = v => v != null && isFinite(v) ? v.toFixed(2) : '—';
const f3 = v => v != null && isFinite(v) ? v.toFixed(3) : '—';
const pc = v => v != null && isFinite(v) ? (v * 100).toFixed(1) + '%' : '—';
const sgn = (v, f = f1) => isFinite(v) ? (v > 0 ? '+' : '') + f(v) : '—';
const NF_K = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }), NF_LOC = new Intl.NumberFormat(); // cached: toLocaleString builds a formatter per call
const nloc = v => NF_LOC.format(v); // same text as v.toLocaleString()
const kE = v => isFinite(v) ? NF_K.format(v / 1000) + 'k' : '—';
const tfmt = s => { if (!isFinite(s)) return '—'; if (s < 0) return '−' + tfmt(-s); const m = Math.floor(s / 60), r = s - m * 60; return (m ? m + ':' + (r < 10 ? '0' : '') : '') + r.toFixed(3); };
const mmss = s => { if (s < 0) return '-' + mmss(-s); const m = Math.floor(s / 60), r = Math.floor(s - m * 60); return (m < 10 ? '0' : '') + m + ':' + (r < 10 ? '0' : '') + r; };
// Warcraft Logs parse colours (percentile → item quality)
const QCOL = p => !isFinite(p) ? '#777' : p >= 100 ? '#e5cc80' : p >= 99 ? '#e268a8' : p >= 95 ? '#ff8000' : p >= 75 ? '#a335ee' : p >= 50 ? '#0070ff' : p >= 25 ? '#1eff00' : '#9d9d9d';
const tipAttr = html => html ? ` data-tip="${esc(html)}"` : '';
const FEW = 10; // parses from fewer logs than this are marked as provisional
const parseCell = (p, tip, n) => isFinite(p) ? `<span class="parse${n !== undefined && n < FEW ? ' few' : ''}" style="color:${QCOL(p)}"${tipAttr(tip + (n !== undefined && n < FEW ? `<div class="tt-n" style="color:#ffb100">Provisional: based on only ${n} comparison${n === 1 ? '' : 's'}, so it will move as more logs are uploaded.</div>` : ''))}>${Math.floor(p)}</span>` : `<span style="color:#555"${tipAttr(tip)}>–</span>`;
// WCL-style hover card: the counts behind a parse live here, never in the page text
function ptip(title, p, scope, n, more, unit) {
  unit = unit || 'parses';
  return `<div class="tt-h">${esc(title)}</div><div><b style="color:${QCOL(p)}">${isFinite(p) ? Math.floor(p) + '%' : 'No parse'}</b> for all <span style="color:#3db0ff">${esc(scope)}</span> <span style="color:#aaa">(${nloc(n || 0)} ${n === 1 ? unit.replace(/s$/, '') : unit})</span></div>${more ? `<div class="tt-n">${more}</div>` : ''}`;
}
const KC = { W: 'W', A: 'A', S: 'S', D: 'D' };

// ------------------------------------------------------------------ reference data (ksf.surf record replays)
const MAPS = new Map(), MAPS_BY_ID = new Map();
for (const row of (window.KSF_MAPS_RAW || '').split(';')) {
  const p = row.split(','); if (p.length < 9) continue;
  const m = { id: +p[0], name: p[1], linear: p[2] === '1', tier: +p[3], cps: +p[4], bonuses: +p[5], maxvel: +p[6] || 3500, completions: +p[7], wr: +p[8] };
  MAPS.set(m.name, m); MAPS_BY_ID.set(m.id, m);
}
const REF = window.KSF_REF || { runs: [], recs: {}, stage: {} };
// ID tables from KSF: replay filenames are replay_css_<mapID>_<zone>_<playerID>_<unixtime>.rec
const IDS = window.KSF_IDS || { maps: {}, players: '' };
const PLAYER_BY_ID = new Map(), PLAYER_BY_STEAM = new Map();
for (const line of IDS.players.split('\n')) { const [id, steam, name] = line.split('\t'); if (!id) continue; const p = { id: +id, steam: steam || '', name: name || '' }; PLAYER_BY_ID.set(+id, p); if (steam) PLAYER_BY_STEAM.set(steam, p); }
const fileParts = f => { const m = /replay_css_(\d+)_(\d+)_(\d+)_(\d+)/i.exec(String(f || '')); return m ? { mapId: +m[1], zone: +m[2], playerId: +m[3], time: +m[4] } : null; };
// one profile per Steam ID; players missing from the table fall back to their KSF player ID
const pidOf = f => { const fp = fileParts(f); if (!fp) return null; const p = PLAYER_BY_ID.get(fp.playerId); return p && p.steam ? p.steam : 'id:' + fp.playerId; };
const nameOf = f => { const fp = fileParts(f); if (!fp) return null; const p = PLAYER_BY_ID.get(fp.playerId); return p && p.name ? p.name : 'Player #' + fp.playerId; };
// accepts a Steam ID, an id:<n> key or a bare KSF player ID (old links)
const normPid = x => { if (!x) return x; if (/^\d+$/.test(x)) { const p = PLAYER_BY_ID.get(+x); return p && p.steam ? p.steam : 'id:' + x; } return x; };
// a replay whose file name doesn't identify the player is shown under its file name, never as "unknown"
const fileStem = f => String(f || '').replace(/^.*\//, '').replace(/\.rec$/i, '') || 'Uploaded run';
const steam64 = st => { const m = /^STEAM_\d:([01]):(\d+)$/.exec(st || ''); return m ? (76561197960265728n + BigInt(m[2]) * 2n + BigInt(m[1])).toString() : null; };
const LOCAL_KEY = 'ksflogs:uploads';
let LOCAL = []; try { LOCAL = JSON.parse(localStorage.getItem(LOCAL_KEY) || '[]'); } catch (e) { LOCAL = []; }
// ---------- log integrity: red = physically impossible (suspected cheat), yellow = bad or outdated.
// Flagged logs stay visible but are left out of parse pools, rank numbers and leaderboards.
const FLAG_CACHE = new WeakMap();
// flags set by moderators (from /api/flags) override the automatic checks: 'red' cheated / banned tech, 'yellow' outdated,
// 'ok' reviewed clean
let MANUAL_FLAGS = {};
const isMod = () => !!(typeof adminToken === 'function' && adminToken()) || !!(ME && ME.mod);
function logFlag(r) {
  const mf = r && r.file && MANUAL_FLAGS[r.file];
  if (mf) {
    if (mf.l === 'ok') return null;
    return { level: mf.l, manual: true, title: mf.l === 'red' ? 'Flagged by a moderator: cheated / banned tech' : 'Flagged by a moderator: outdated',
      why: [mf.why || (mf.l === 'red' ? 'uses a banned technique' : 'run on an older version of the map')] };
  }
  const s = r && r.s; if (!s) return null;
  let f = FLAG_CACHE.get(s); if (f !== undefined) return f;
  const map = MAPS.get(r.map), why = [];
  if (s.ux > 2) why.push(`${s.ux} mid-air speed jumps that physics can't explain (largest +${s.uxMax} u/s in one tick; clean runs stay under 13)`);
  const airNet = s.airNet != null ? s.airNet : (s.v || 0) < 4 ? s.airEff : null;
  if (airNet > 1.02) why.push(`air strafing gained ${pc(airNet)} of the theoretical maximum`);
  if (map && s.top > map.maxvel * Math.SQRT2 * 1.01) why.push(`top speed ${f0(s.top)} u/s is above the ${map.maxvel} per-axis cap`);
  if (s.sync >= 0.995 && s.angDev < 0.15) why.push(`bot-perfect strafing (${pc(s.sync)} sync, ${f3(s.angDev)}° average angle error)`);
  if (why.length) f = { level: 'red', title: 'Suspected cheat', why };
  else {
    const t = r.time;
    if (map && map.wr && t < map.wr * 0.998) why.push(`faster than the current world record (${tfmt(map.wr)}), so it was probably run on an older version of the map`);
    const snap = !!r.rank && !r.hosted; // bundled ksf.surf snapshot: analysed once, can't be re-analysed
    if (map && s.zones && s.zones.length !== Math.max(1, map.cps || 1) && (s.v || 1) >= 2 && !snap) why.push(`the replay has ${s.zones.length} of the map's ${map.cps} ${map.linear ? 'checkpoint legs' : 'stages'}, so its zones don't match the current map`);
    // a stage or checkpoint leg that took (almost) no time: the replay missed that zone, so its splits are impossible
    const zk = s.zones ? s.zones.findIndex(z => !(z[0] >= 2)) : -1;
    if (zk >= 0) why.push(`${map && map.linear ? 'checkpoint leg' : 'stage'} ${zk + 1} took ${tfmt((s.zones[zk][0] || 0) * 0.015)}, which isn't possible: the replay missed that zone, so its splits can't be compared`);
    if (map && map.wr && t > map.wr * 4) why.push(`over 4× the world record time (AFK or lots of restarts)`);
    if ((s.v || 1) < 2 && !snap) why.push('analysed by an older version of KSFlogs and needs re-analysing');
    f = why.length ? { level: 'yellow', title: 'Bad or outdated log', why } : null;
  }
  FLAG_CACHE.set(s, f); return f;
}
const flagTip = f => `<div class="tt-h" style="color:${f.level === 'red' ? '#ff5a5a' : '#ffcc33'}">${f.level === 'red' ? '⚑ ' : ''}${f.title}</div>${f.why.map(w => '• ' + esc(w)).join('<br>')}<div class="tt-n">${f.manual ? 'Flagged by a moderator after review. It doesn’t count towards parses, rankings or coaching comparisons.' : f.level === 'red' ? 'Flagged automatically from the replay’s physics. It may be a false positive, but it doesn’t count towards parses or rankings.' : 'Doesn’t count towards parses or rankings.'}</div>`;
const flagIcon = r => { const f = logFlag(r); return (f ? ` <span class="flag ${f.level}"${tipAttr(flagTip(f))}>${f.level === 'red' ? '⚑' : '!'}</span>` : '') + (r && r.file && isMod() ? ` <span class="flagctl${MANUAL_FLAGS[r.file] ? ' set' : ''}" data-flagfile="${esc(r.file)}" role="button" tabindex="0" title="Moderator: flag this log" aria-label="Flag this log">⚐</span>` : ''); };
const rowFlagCls = r => { const f = logFlag(r); return f ? ' class="fl-' + f.level + '"' : ''; };

// ---------- log sources: bundled record runs, the hosted API, and this browser's own uploads
const API = ((window.KSF_CONFIG || {}).api || '').replace(/\/+$/, '');
const HOSTED = new Map();          // file -> log entry served by the API
const LOCALREC = new Set();        // files whose bytes are kept in this browser (IndexedDB)
let ALL = null;
function buildAll() {
  const seen = new Set(), out = [];
  const add = r => { if (!r || !r.s || seen.has(r.file)) return; const fp = fileParts(r.file); if (fp && fp.zone) return; seen.add(r.file); out.push(r); };
  // a run in the bundled ksf.surf snapshot that is also stored here uses the stored copy (current engine, every stat),
  // keeping the snapshot's leaderboard rank
  REF.runs.forEach(r => { const h = HOSTED.get(r.file); add(h && h.s ? Object.assign({}, h, { rank: r.rank }) : r); }); HOSTED.forEach(add); LOCAL.forEach(add);
  return out;
}
const allRefRuns = () => ALL || (ALL = buildAll());
function dataChanged() { ALL = null; IDX = null; dbInfo(); for (const r of S.runs) r.parses = computeParses(r); }
// IndexedDB: replay bytes and summaries of logs uploaded in this browser
const DB = (() => {
  let p = null;
  const open = () => p || (p = new Promise((res, rej) => { const q = indexedDB.open('ksflogs', 1); q.onupgradeneeded = () => { q.result.createObjectStore('recs'); q.result.createObjectStore('logs'); }; q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }));
  const tx = async (store, mode, fn) => { const db = await open(); return new Promise((res, rej) => { const t = db.transaction(store, mode), r = fn(t.objectStore(store)); t.oncomplete = () => res(r && r.result); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error); }); };
  return { put: (st, k, v) => tx(st, 'readwrite', o => o.put(v, k)), get: (st, k) => tx(st, 'readonly', o => o.get(k)), all: st => tx(st, 'readonly', o => o.getAll()), keys: st => tx(st, 'readonly', o => o.getAllKeys()) };
})();
async function loadLocalStore() {
  try {
    for (const e of LOCAL) await DB.put('logs', e.file, e); // move older localStorage uploads into IndexedDB
    if (LOCAL.length) localStorage.removeItem(LOCAL_KEY);
    LOCAL = (await DB.all('logs')) || []; (await DB.keys('recs') || []).forEach(k => LOCALREC.add(k));
  } catch (e) { console.warn('IndexedDB unavailable', e); }
  dataChanged();
}
// maps whose 3D model is stored on KSFlogs (name → bytes)
let MAPS3D = {};
let MAPVIEW = { geo: true, tex: true, touch: true }; try { Object.assign(MAPVIEW, JSON.parse(localStorage.getItem('ksflogs.mapview') || '{}')); } catch (e) {}
const GETTINGMAP = new Map();
async function loadMaps3D() { if (!API) return; try { const r = await fetch(`${API}/api/maps`); if (r.ok) { MAPS3D = (await r.json()).maps || {}; mapsArrived(); } } catch (e) { /* the viewer still works without */ } }
// the list arrives after the first render: update badges and the open viewer in place (a full re-render would lose the route)
function mapsArrived() {
  document.querySelectorAll('[data-getmap]').forEach(el => { const n = el.dataset.getmap; if (!map3d(n)) return; if (!map3dOld(n)) { if (el.classList.contains('getrec')) el.outerHTML = '<span style="color:#2bdd66" title="Replays of this map show the real map">3D map ✓</span>'; } else el.outerHTML = mapGetBtn(n, el.classList.contains('getrec') ? 'getrec' : 'btn'); });
  if (RV && RV.mapReady) RV.mapReady();
}
async function loadFlags() {
  try { const r = await fetch(`${API}/api/flags`); if (r.ok) MANUAL_FLAGS = (await r.json()).flags || {}; } catch (e) { /* no flags: the automatic checks still apply */ }
}
async function setFlag(file, level, why) {
  const tok = adminToken() || (ME && ME.tok);
  try {
    const r = await fetch(`${API}/api/flags/${encodeURIComponent(file)}`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok }, body: JSON.stringify({ level, why }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status);
    if (j.flag) MANUAL_FLAGS[file] = j.flag; else delete MANUAL_FLAGS[file];
    dataChanged(); renderAll();
    flash(level === 'red' ? 'Flagged as cheated: left out of parses, rankings and coaching' : level === 'yellow' ? 'Flagged as outdated: left out of parses, rankings and coaching' : level === 'ok' ? 'Marked as reviewed clean' : 'Manual flag removed');
  } catch (e) { flash('Couldn’t flag the log: ' + e.message, true); }
}
function flagMenu(anchor, file) {
  const cur = MANUAL_FLAGS[file], ask = (level, def) => { const why = prompt('Reason (optional, shown in the flag tooltip):', def); if (why !== null) setFlag(file, level, why.trim()); };
  openMenu(anchor, [
    { label: '<span style="color:#ff4d4d">⚑</span> Cheated / banned tech', on: cur && cur.l === 'red', act: () => ask('red', cur && cur.l === 'red' ? cur.why : 'banned technique') },
    { label: '<span style="color:#ffb100">!</span> Outdated (old map version)', on: cur && cur.l === 'yellow', act: () => ask('yellow', cur && cur.l === 'yellow' ? cur.why : 'run on an older version of the map') },
    { label: '<span style="color:#2bdd66">✓</span> Reviewed clean (clear the automatic flag)', on: cur && cur.l === 'ok', act: () => setFlag(file, 'ok', '') },
    ...(cur ? [{ label: 'Remove my flag', act: () => setFlag(file, null, '') }] : []),
  ]);
}
document.addEventListener('click', e => { const g = e.target.closest('[data-flagfile]'); if (g) { e.preventDefault(); e.stopPropagation(); flagMenu(g, g.dataset.flagfile); } }, true);
document.addEventListener('keydown', e => { const g = e.target.closest && e.target.closest('[data-flagfile]'); if (g && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); flagMenu(g, g.dataset.flagfile); } });
async function loadHosted() {
  if (!API) return;
  loadMaps3D();
  await loadFlags();
  let after = 0;
  const hostedRow = e => { if (e.s && e.s.pn) learnPlayer(e.file, e.s.pn, e.s.ps); return { file: e.file, map: e.map, time: e.time, rank: null, player: nameOf(e.file) || fileStem(e.file), s: e.s, hosted: 1, unv: !e.v }; };
  // the bulk base (every run from KSF's replay dump, gzipped) first; /api/logs then adds the logs stored since
  try {
    // served by GitHub Pages with the site (no API request, cached by the browser); the API copy is the fallback
    let r = await fetch('data/logs-base.json.gz').catch(() => null);
    if (!r || !r.ok) r = await fetch('https://etuckerman.github.io/KSFlogs/data/logs-base.json.gz').catch(() => null); // copies hosted elsewhere
    if (!r || !r.ok) r = await fetch(`${API}/api/base`);
    if (r.ok) {
      const u8 = new Uint8Array(await r.arrayBuffer());
      if (u8[0] === 0x1f && u8[1] === 0x8b) {
        const j = JSON.parse(await new Response(new Blob([u8]).stream().pipeThrough(new DecompressionStream('gzip'))).text());
        for (const e of j.logs) if (e.s) HOSTED.set(e.file, hostedRow(e));
      }
    }
  } catch (e) { console.warn('Could not load the log base', e); }
  try {
    for (;;) {
      const r = await fetch(`${API}/api/logs?after=${after}&limit=5000`); if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json();
      for (const e of j.logs) if (e.s) HOSTED.set(e.file, hostedRow(e));
      if (!j.next) break; after = j.next;
    }
  } catch (e) { console.warn('Could not load hosted logs', e); flash('Could not reach the KSFlogs server, showing bundled logs only', true); }
  HOSTED_READY = true; dataChanged();
}
let HOSTED_READY = !API;
function dbInfo() { if (!HOSTED_READY) { $('#dbInfo').textContent = 'Loading logs…'; return; } const I = idx(); $('#dbInfo').textContent = `${allRefRuns().length.toLocaleString()} logs · ${I.byMap.size} maps · ${I.players.size} players`; }

// percentile = share of reference runs you beat (ties count half), like a WCL parse
function pctl(val, arr, higher) {
  if (!isFinite(val) || !arr.length) return NaN;
  let worse = 0, eq = 0;
  for (const v of arr) { if (!isFinite(v)) continue; if (v === val) eq++; else if (higher ? v < val : v > val) worse++; }
  const n = arr.filter(isFinite).length; if (!n) return NaN;
  const p = 100 * (worse + eq * 0.5) / n;
  return worse === n ? 100 : Math.min(99.9, p);
}
const METRICS = [
  { k: 'sync', n: 'Sync', hi: true, f: pc, d: 'Ticks where the mouse turned the same way as the held strafe key' },
  { k: 'acc', n: 'Strafe angle %', hi: true, f: pc, d: 'Share of strafing ticks where your strafe angle was inside the window that adds speed. Turning too slowly or too fast misses it' },
  { k: 'airEff', n: 'Gain', hi: true, f: pc, d: 'Bhop-style gain: of the speed your air strafes could have added at your current speed, the share you actually got, tick by tick. Speed spent deliberately turning in the air does not count against you' },
  { k: 'angDev', n: 'Strafe angle error', hi: false, f: v => f3(v) + '°', d: 'How far your strafe angle was from the ideal one on average, in degrees. Lower is better' },
  { k: 'yawDev', n: 'Yaw speed match', hi: false, f: v => pc(1 - v), d: 'Median turn rate vs. the ideal atan(30/v), closeness to 100%' },
  { k: 'impMed', n: 'Boarding angle', hi: false, f: v => f1(v) + '°', d: 'Median angle you hit each ramp at (0° = tangent)' },
  { k: 'slamRate', n: 'Slam-free boards', hi: true, f: pc, d: 'Share of ramp boards under the slam threshold' },
  { k: 'keepPct', n: 'Speed kept', hi: true, f: pc, d: 'Avoidable kinetic-energy loss relative to average speed' },
  { k: 'dead', n: 'Dead air ticks', hi: false, f: f0, d: 'Airborne ticks with no movement key' }
];
function derive(s) {
  const num = v => v == null ? NaN : v; // null = no data (e.g. no ramp boards); as a number it would count as 0, a perfect score where lower is better
  return Object.assign({}, s, {
    sync: num(s.sync), acc: num(s.acc), angDev: num(s.angDev), impMed: num(s.impMed), dead: num(s.dead), avg: num(s.avg),
    airEff: (s.v || 0) >= 4 ? num(s.airEff) : NaN, // older summaries stored net gain (could go negative) – not comparable
    yawDev: isFinite(num(s.yaw)) ? Math.abs(1 - s.yaw) : NaN,
    slamRate: s.boards ? 1 - s.slams / s.boards : NaN,
    keepPct: s.avg ? Math.max(0, 1 - (s.lostE * 1000) / (0.5 * s.avg * s.avg) / 20) : NaN
  });
}

// ------------------------------------------------------------------ state
const S = { lg: { q: '', kind: 'all', page: 0 }, ghosts: [], mb: { sort: 'time' }, mbAll: false, page: null, mf: { tier: 0, type: 'all', logged: true }, pf: { type: 'all', tier: 0, sort: 'map', dir: 1 }, rf: { type: 'all' }, runs: [], A: null, B: null, seg: 0, range: null, mode: 'analyze', view: 'tables', type: 'summary', cursor: 0, playing: false, mapGeo: null };
function b64ToBuf(b64) { const bin = atob(b64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u.buffer; }
function guessMap(name) {
  const fi = KSF.parseFilename(name);
  if (fi && IDS.maps[fi.mapId] && MAPS.has(IDS.maps[fi.mapId])) return IDS.maps[fi.mapId];
  if (fi && REF.stage[fi.mapId]) return REF.stage[fi.mapId];
  const m = /(surf_[a-z0-9_\-]+)/i.exec(name || ''); if (m && MAPS.has(m[1].toLowerCase())) return m[1].toLowerCase();
  try { const st = JSON.parse(localStorage.getItem('ksflogs:file:' + name) || '{}'); if (st.map) return st.map; } catch (e) { }
  return null;
}
function loadRun(buf, name, meta) {
  meta = Object.fromEntries(Object.entries(meta || {}).filter(([, v]) => v !== undefined && v !== null && v !== ''));
  const rec = KSF.parse(buf, name);
  if (rec.n < 2) throw new Error('No frames found in ' + name);
  const mapName = (meta && meta.map) || guessMap(name);
  const map = mapName ? MAPS.get(mapName) : null;
  const R = KSF.analyze(rec, { linear: map ? map.linear : null, maxvel: map ? map.maxvel : 0 });
  const sum = KSF.summarize(R);
  const fi = rec.fileInfo || {};
  const ref = REF.runs.find(r => r.file === name.replace(/^.*\//, '')) || null;
  let store = {}; try { store = JSON.parse(localStorage.getItem('ksflogs:file:' + name) || '{}'); } catch (e) { }
  const run = { buf, rec, R, sum, name, map, ref, meta: Object.assign({ player: nameOf(name) || (ref && ref.player) || store.player || fileStem(name) }, meta || {}) };
  run.zone = fi.zone || 0;
  run.parses = computeParses(run);
  return run;
}
const logEntry = run => ({ map: run.map.name, rank: null, player: run.meta.player, time: run.sum.ticks * 0.015, file: run.name, s: run.sum, local: 1 });
// ---------- uploads to the hosted API
const adminToken = () => { try { return localStorage.getItem('ksflogs:adminToken') || ''; } catch (e) { return ''; } };
async function uploadBytes(file, buf, entry) {
  if (!API) return { status: 'local' };
  if (!fileParts(file)) return { status: 'skipped', error: 'Filename isn’t a KSF replay name, kept in this browser only' };
  const fd = new FormData();
  // packed losslessly in the browser first (~4x smaller), so storage goes further; the server checks it the same way
  let body = buf; try { const p = window.KSFZ && await KSFZ.packDeflate(new Uint8Array(buf)); if (p) body = p; } catch (e) { /* send it as is */ }
  fd.append('rec', new Blob([body], { type: 'application/octet-stream' }), file);
  fd.append('meta', JSON.stringify({ map: entry.map, time: entry.time, ticks: entry.s.ticks, summary: entry.s }));
  // the admin key stores logs as verified; anyone else needs to be signed in through Steam to store logs
  const h = {}, tok = adminToken() || (ME && ME.tok);
  if (!tok) throw new Error('Sign in through Steam to store logs on KSFlogs. This one is kept in your browser only.');
  h.Authorization = 'Bearer ' + tok;
  let r, j;
  for (let tries = 0; ; tries++) {   // wait and retry when the per-minute limit is hit (not the daily cap)
    r = await fetch(`${API}/api/logs/${encodeURIComponent(file)}`, { method: 'POST', body: fd, headers: h });
    j = await r.json().catch(() => ({}));
    if (r.status !== 429 || /daily/i.test(j.error || '') || tries >= 8) break;
    await new Promise(res => setTimeout(res, (+r.headers.get('Retry-After') || 30) * 1000));
  }
  if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status);
  if (!HOSTED.has(file)) HOSTED.set(file, Object.assign({}, entry, { hosted: 1, local: 0, unv: !(j.verified || j.status === 'verified') }));
  return j;
}
async function updateMeta(file, entry) {
  const r = await fetch(`${API}/api/logs/${encodeURIComponent(file)}/meta`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + adminToken() }, body: JSON.stringify({ map: entry.map, time: entry.time, ticks: entry.s.ticks, summary: entry.s }) });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status);
  const h = HOSTED.get(file); if (h) Object.assign(h, { s: entry.s, time: entry.time, unv: false });
  return j;
}
const summaryStale = e => !e || !e.s || (e.s.v || 1) < KSF.SUMMARY_VERSION;
async function uploadRun(run) {
  try { const j = await uploadBytes(run.name, run.buf, logEntry(run)); dataChanged(); return j; }
  catch (e) { DB.put('recs', run.name, run.buf).then(() => LOCALREC.add(run.name)).catch(() => { }); const signIn = /^Sign in/.test(e.message); flash(signIn ? e.message : 'Upload failed: ' + e.message + ' (kept in this browser)', !signIn); throw e; }
}
// stored replays may be KSFZ-packed (lossless, ~4.5x smaller): unpack to the original .rec bytes
async function unpackAB(ab) { const u8 = new Uint8Array(ab); return window.KSFZ && KSFZ.isPacked(u8) ? (await KSFZ.unpack(u8)).buffer : ab; }
const recBytes = async r => unpackAB(await r.arrayBuffer());
async function fetchRec(file) {
  const have = S.runs.find(x => x.name === file); if (have) return have.buf;
  if (LOCALREC.has(file)) { const b = await DB.get('recs', file); if (b) return b; }
  if (API && HOSTED.has(file)) { const r = await fetch(`${API}/api/rec/${encodeURIComponent(file)}`); if (r.ok) return recBytes(r); }
  if (LIB && LIB.some(e => e.file === file)) { const r = await fetch('replays/' + file); if (r.ok) return recBytes(r); }
  if (API) { const r = await fetch(`${API}/api/rec/${encodeURIComponent(file)}`); if (r.ok) return recBytes(r); }
  throw new Error('This replay isn’t stored on KSFlogs yet');
}
function remember(run) {
  if (run.ref || !run.map || run.meta.sample) return;
  const key = run.name;
  if (LOCAL.some(r => r.file === key)) return;
  if (run.zone) return; // stage/bonus replays aren't full-map runs
  const e = logEntry(run); LOCAL.push(e);
  DB.put('logs', key, e).catch(() => { });
  if (!API) DB.put('recs', key, run.buf).then(() => LOCALREC.add(key)).catch(() => { });
  else uploadRun(run).catch(() => { });
  dataChanged();
}
// ---------- shared parse helpers (used by reports, map pages, player profiles)
let IDX = null;
function idx() {
  if (IDX) return IDX;
  const players = new Map(), byMap = new Map(), flaggedByMap = new Map();
  for (const r of allRefRuns()) {
    if (!r.player || r.player === 'Unknown surfer') r.player = fileStem(r.file); // older uploads stored this placeholder
    r.pid = pidOf(r.file) || 'n:' + r.player;
    const known = nameOf(r.file); if (known && !/^Player #/.test(known)) r.player = known;
    let P = players.get(r.pid); if (!P) { P = { pid: r.pid, name: r.player, runs: [] }; players.set(r.pid, P); }
    P.runs.push(r); if (r.player) P.name = r.player;
    if (!r.unv && logFlag(r)) { if (!flaggedByMap.has(r.map)) flaggedByMap.set(r.map, []); flaggedByMap.get(r.map).push(r); }
    if (r.unv || logFlag(r)) continue; // unverified and flagged logs stay out of rankings and parse pools
    if (!byMap.has(r.map)) byMap.set(r.map, []); byMap.get(r.map).push(r);
  }
  return IDX = { players, byMap, flaggedByMap, parse: new Map() };
}
const DER = new WeakMap(); const dv = s => { let d = DER.get(s); if (!d) { d = derive(s); DER.set(s, d); } return d; };
// Parse pools: each comparison group is built and sorted once, then every parse is a binary search.
// (With ~9,000 logs a linear scan per metric per log froze the page.)
let POOLS = new Map();
const lowerB = (a, v) => { let lo = 0, hi = a.length; while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] < v) lo = m + 1; else hi = m; } return lo; };
const upperB = (a, v) => { let lo = 0, hi = a.length; while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] <= v) lo = m + 1; else hi = m; } return lo; };
// same result as pctl(val, pool without self, higher)
function pctlSorted(val, sorted, higher, selfIn) {
  if (!isFinite(val)) return NaN;
  let n = sorted.length; const lo = lowerB(sorted, val), hi = upperB(sorted, val);
  let eq = hi - lo; const less = lo, greater = n - hi;
  if (selfIn) { eq--; n--; }
  if (n <= 0) return NaN;
  const worse = higher ? less : greater;
  return worse === n ? 100 : Math.min(99.9, 100 * (worse + Math.max(0, eq) * 0.5) / n);
}
function buildPool(key, runs, scope) {
  const P = { key, runs, scope, files: new Set(runs.map(r => r.file)), sorted: {} };
  for (const m of METRICS) P.sorted[m.k] = Float64Array.from(runs.map(r => dv(r.s)[m.k]).filter(isFinite)).sort();
  P.sorted.avg = Float64Array.from(runs.map(r => r.s.avg).filter(isFinite)).sort();
  POOLS.set(key, P); return P;
}
function poolFor(map, self) {
  const I = idx(); if (I.pools !== POOLS) { POOLS = new Map(); I.pools = POOLS; }
  const sameRuns = (map && I.byMap.get(map.name)) || [];
  const same = POOLS.get('m:' + (map ? map.name : '')) || buildPool('m:' + (map ? map.name : ''), sameRuns, map ? map.name + ' logs' : 'logs');
  const others = P => P.runs.length - (P.files.has(self) ? 1 : 0);
  // skill parses only ever compare against the same map: boards, angles and speeds differ too much between maps
  const pool = same;
  if (false) {
    const key = `t:${map.tier}:${map.linear}`;
    pool = POOLS.get(key) || buildPool(key, allRefRuns().filter(r => { if (r.unv || logFlag(r)) return false; const m = MAPS.get(r.map); return m && m.linear === map.linear && Math.abs(m.tier - map.tier) <= 1; }), `tier ${Math.max(1, map.tier - 1)}–${map.tier + 1} ${map.linear ? 'linear' : 'staged'} map logs`);
  }
  return { same, pool, scope: pool.scope, selfInPool: pool.files.has(self), selfInSame: same.files.has(self) };
}
// a map's stages (staged) or start/checkpoint/end legs (linear); logs with another count can't be compared split by split
const expectedZones = map => map ? Math.max(1, map.cps || 1) : 0;
const zonesOk = (s, map) => !map || s.zones.length === expectedZones(map);
// per zone of a map's comparable logs: sorted times, and the fastest two (as the loop in skillParses picks them)
function zoneStat(same, peers, k) {
  const C = same.zoneStat || (same.zoneStat = []); if (C[k]) return C[k];
  const vals = peers.map(r => r.s.zones[k][0]), finite = vals.every(isFinite);
  const pick = skip => { let best = NaN, by = null; peers.forEach(r => { if (r !== skip && !(r.s.zones[k][0] >= best)) { best = r.s.zones[k][0]; by = r; } }); return [best, by]; };
  const [b1, by1] = pick(null), [b2, by2] = pick(by1);
  return (C[k] = { finite, sorted: Float64Array.from(vals).sort(), b1, by1, b2, by2 });
}
function skillParses(s, map, self) {
  const { same, pool, scope, selfInPool, selfInSame } = poolFor(map, self), ds = dv(s);
  const metrics = {};
  for (const m of METRICS) { const arr = pool.sorted[m.k]; const selfHere = selfInPool && isFinite(ds[m.k]); metrics[m.k] = { v: ds[m.k], p: pctlSorted(ds[m.k], arr, m.hi, selfHere), n: arr.length - (selfHere ? 1 : 0), scope }; }
  const avgSelf = selfInSame && isFinite(ds.avg);
  metrics.avg = { v: ds.avg, p: pctlSorted(ds.avg, same.sorted.avg, true, avgSelf), n: same.sorted.avg.length - (avgSelf ? 1 : 0), scope: same.scope };
  const ok = zonesOk(s, map);
  const peers = ok ? same.zonePeers || (same.zonePeers = same.runs.filter(r => zonesOk(r.s, map))) : [];
  let peersAll = null; const peersX = () => peersAll || (peersAll = peers.filter(r => r.file !== self));
  const selfPeer = ok ? (same.zonePeerOf || (same.zonePeerOf = new Map(peers.map(r => [r.file, r])))).get(self) : null;
  const zones = s.zones.map((z, k) => {
    if (!ok) return { ticks: z[0], p: NaN, n: 0, best: NaN, bestBy: null, bad: true };
    // fast path: each zone's sorted times and two fastest are kept on the pool, so a zone parse is a binary search
    const Z = zoneStat(same, peers, k), sv = selfPeer ? selfPeer.s.zones[k][0] : NaN;
    if (Z.finite && (!selfPeer || sv === z[0])) {
      const B = selfPeer && selfPeer === Z.by1 ? [Z.b2, Z.by2] : [Z.b1, Z.by1];
      return { ticks: z[0], p: peers.length - (selfPeer ? 1 : 0) ? pctlSorted(z[0], Z.sorted, false, !!selfPeer) : NaN, n: peers.length - (selfPeer ? 1 : 0), best: B[0], bestBy: B[1] };
    }
    const pa = peersX(), arr = pa.map(r => r.s.zones[k][0]);
    let best = NaN, bestBy = null; pa.forEach(r => { if (!(r.s.zones[k][0] >= best)) { best = r.s.zones[k][0]; bestBy = r; } });
    return { ticks: z[0], p: pctl(z[0], arr, false), n: arr.length, best, bestBy };
  });
  const ps = METRICS.map(m => metrics[m.k].p).filter(isFinite).sort((x, y) => x - y);
  return { metrics, zones, zonesOk: ok, skill: ps.length ? ps[ps.length >> 1] : NaN, scope };
}
// Time parse works like a Warcraft Logs parse, but against the map's whole leaderboard: the share of every player who has
// completed the map that this time beats. ksf.surf gives the top-20 times and the completion count; below the top 20 the
// place is estimated from the best times of logged players who sit below the top 20.
function mapBests(map) {
  const I = idx(); I.bestTimes = I.bestTimes || new Map();
  let arr = I.bestTimes.get(map); if (!arr) { arr = bestPerPlayer(I.byMap.get(map) || []).map(x => [x.pid, x.time]); I.bestTimes.set(map, arr); }
  return arr;
}
// The typical leaderboard shape across maps that have top-20 data: log(rank) against log(gap to WR / WR). Those maps are the
// most played ones, so for a smaller map the rank is scaled down by the square root of its share of their completions.
// Used to place times on maps whose own top 20 isn't in the snapshot.
let CURVE = null;
function lbCurve() {
  if (CURVE) return CURVE;
  const as = [], bs = [], ns = [];
  for (const [name, times] of Object.entries(REF.recs)) {
    const m = MAPS.get(name); if (!m || !(m.completions > 40) || times.length < 8) continue;
    const lb = times.slice().sort((x, y) => x - y), wr = m.wr > 0 ? m.wr : lb[0];
    const pts = lb.map((x, i) => [Math.log((x - wr) / wr), Math.log(i + 1)]).filter(([gx], i) => i > 0 && isFinite(gx));
    if (pts.length < 6) continue;
    const mx = mean(pts.map(q => q[0])), my = mean(pts.map(q => q[1]));
    const b = pts.reduce((a, q) => a + (q[0] - mx) * (q[1] - my), 0) / pts.reduce((a, q) => a + (q[0] - mx) ** 2, 0);
    if (b > 0 && b < 10) { bs.push(b); as.push(my - b * mx); ns.push(m.completions); }
  }
  const med = v => { const x = v.slice().sort((p, q) => p - q); return x.length ? x[x.length >> 1] : NaN; };
  return (CURVE = { a: med(as), b: med(bs), nRef: med(ns), n: bs.length });
}
// per-map values timeParse needs for every log: the sorted top-20 times and the fit of their curve never change, and the
// sorted logged times change only with the data (they live on the map's parse pool, which dataChanged() drops)
const LB_SORTED = new Map(), LB_FIT = new Map();
const lbSorted = name => { let a = LB_SORTED.get(name); if (!a) { a = (REF.recs[name] || []).slice().sort((x, y) => x - y); LB_SORTED.set(name, a); } return a; };
function lbFit(map, lb, wr) {
  let F = LB_FIT.get(map.name); if (F && F.wr === wr) return F;
  const pts = lb.map((x, i) => [Math.log(x - wr), Math.log(i + 1)]).filter(([gx], i) => i > 0 && isFinite(gx));
  F = { wr, n: pts.length, mx: NaN, my: NaN, b: NaN };
  if (pts.length >= 4) { F.mx = mean(pts.map(q => q[0])); F.my = mean(pts.map(q => q[1])); F.b = pts.reduce((a, q) => a + (q[0] - F.mx) * (q[1] - F.my), 0) / pts.reduce((a, q) => a + (q[0] - F.mx) ** 2, 0); }
  LB_FIT.set(map.name, F); return F;
}
function mapPool(name) { // the map's parse pool (same key and scope as poolFor), built once per data version
  const I = idx(); if (I.pools !== POOLS) { POOLS = new Map(); I.pools = POOLS; }
  return POOLS.get('m:' + name) || buildPool('m:' + name, I.byMap.get(name) || [], name + ' logs');
}
function loggedTimesPctl(map, t, self) { // = pctl(t, times of the map's other logs, false), via binary search
  const P = mapPool(map.name);
  if (!P.times) { P.times = Float64Array.from(P.runs.map(r => r.time).filter(isFinite)).sort(); P.timeOf = new Map(P.runs.map(r => [r.file, r.time])); }
  const has = P.timeOf.has(self), st = P.timeOf.get(self), n = P.runs.length - (has ? 1 : 0);
  if (!n) return { p: NaN, n };
  if (has && isFinite(st) && st !== t) return { p: pctl(t, P.runs.filter(r => r.file !== self).map(r => r.time), false), n }; // stored time differs from this one
  return { p: pctlSorted(t, P.times, false, has && isFinite(st)), n };
}
function belowBests(name, cut) {
  const I = idx(); if (I.pools !== POOLS) { POOLS = new Map(); I.pools = POOLS; }
  const key = 'bb:' + name; let B = POOLS.get(key);
  if (!B || B.cut !== cut) {
    const byPid = new Map(), xs = [];
    for (const [pid, x] of mapBests(name)) if (x > cut) { byPid.set(pid, x); xs.push(x); }
    B = { cut, byPid, xs: Float64Array.from(xs).sort() }; POOLS.set(key, B);
  }
  return B;
}
function timeParse(map, t, rank, self) {
  const lb = lbSorted(map.name), k0 = lb.length, eps = 0.0015;
  let N = Math.max(map.completions || 0, lb.length, 1);
  const selfPid = pidOf(self);
  if (!rank && map.wr && t <= map.wr + eps) rank = 1;
  // a replay can run one tick longer than the time KSF lists (admin-adjusted times, tick rounding): it is still the WR
  // when no other logged player is faster on this map
  if (!rank && map.wr && t <= map.wr + 0.015 + eps && !mapBests(map.name).some(([pid, x]) => pid !== selfPid && x < t - eps)) rank = 1;
  if (!rank && k0 && t <= lb[k0 - 1] + eps) rank = 1 + lb.filter(x => x < t - eps).length;
  let est = NaN, upper = false, sample = 0;
  if (!rank) {
    const cut = k0 ? lb[k0 - 1] + eps : -Infinity;
    // logged players' bests below the top 20, sorted once per map (this ran a full scan per log: quadratic on big maps)
    const BB = belowBests(map.name, cut), selfB = BB.byPid.get(selfPid), xs = BB.xs;
    const less = v => { let lo = 0, hi = xs.length; while (lo < hi) { const m = (lo + hi) >> 1; if (xs[m] < v) lo = m + 1; else hi = m; } return lo; };
    const countLess = v => less(v) - (selfB !== undefined && selfB < v ? 1 : 0);   // others only
    sample = xs.length - (selfB !== undefined ? 1 : 0);
    const minOther = xs.length ? (selfB === xs[0] ? (xs.length > 1 ? xs[1] : Infinity) : xs[0]) : Infinity;
    // two estimates: where the time falls among logged players below the top 20, and where the top 20's own curve
    // (rank grows as a power of the gap to the WR) says it lands; with few logged players the curve counts for more
    const wr = map.wr > 0 ? map.wr : lb[0];
    let fit = NaN;
    const F = lbFit(map, lb, wr);
    if (F.n >= 4 && t - wr > 0) {
      const { mx, my, b } = F;
      if (b > 0) fit = Math.exp(my + b * (Math.log(t - wr) - mx));
    }
    if (!isFinite(fit) && wr > 0 && t > wr && N > 20) { const C = lbCurve(); if (isFinite(C.b)) fit = Math.exp(C.a + C.b * Math.log((t - wr) / wr)) * Math.min(1, Math.sqrt(N / C.nRef)); }
    // logged players with a faster best are certainly ahead, so they set a floor; the curve gives the expected place.
    // (Logged players are mostly strong players, so scaling their share up to the whole leaderboard overshoots badly.)
    const nLess = countLess(t - eps);
    const floor = k0 + 1 + nLess + (k0 === 0 && wr > 0 && t > wr + eps && !(minOther <= wr + eps) ? 1 : 0);
    const scaled = sample ? k0 + 1 + nLess / sample * (N - k0 - 1) : NaN;
    const raw = isFinite(fit) ? Math.max(floor, fit) : isFinite(scaled) ? Math.max(floor, scaled) : NaN;
    if (N <= k0 + 1) est = k0 + 1;
    else if (isFinite(raw)) est = Math.min(N, Math.max(floor, Math.round(raw)));
    else { est = floor; upper = true; }
  }
  const place = rank || est;
  N = Math.max(N, place || 1); // a time slower than a complete snapshot leaderboard adds a place (never a negative parse)
  const p = place === 1 ? 100 : N > 1 ? 100 * (N - place) / (N - 1) : 100;
  const LT = loggedTimesPctl(map, t, self), logP = LT.p, others = { length: LT.n };
  const rankTxt = rank ? '#' + rank : upper ? 'outside the top ' + k0 : '≈#' + nloc(est);
  const note = rank === 1 ? 'World record' : rank ? 'Rank #' + rank : upper ? 'Outside the top ' + k0 : 'Rank ≈#' + nloc(est);
  // the hover text is built only when something shows it: building it for every log was most of a full parse pass
  let tip = null; const makeTip = () => {
  const topPct = 100 * place / N, topTxt = topPct < 1 ? topPct.toFixed(2) : topPct.toFixed(1);
  const how = rank ? `Leaderboard rank <b>#${rank}</b> of ${N.toLocaleString()} players who have completed ${esc(map.name)} (top ${topTxt}%)`
    : upper ? `Outside the top ${k0} of ${N.toLocaleString()} players. No logged players below the top ${k0} yet, so this is the best it could be`
    : `Estimated rank <b>≈#${est.toLocaleString()}</b> of ${N.toLocaleString()} players (top ${topTxt}%). ${k0 ? `Below the top ${k0} the place is estimated from the shape of the top ${k0} times` : 'Estimated from the gap to the WR, the completion count and the typical shape of KSF leaderboards'}, and it is never better than the number of logged players with a faster time allows`;
  return ptip('Time Performance Comparison', p, map.name + ' leaderboard', N, `${how} · WR ${tfmt(map.wr || (lb[0] ?? NaN))}` + (isFinite(logP) ? `<br>Faster than ${Math.floor(logP)}% of the ${others.length.toLocaleString()} other logged runs` : ''), 'players');
  };
  // n: how much the parse rests on – the full leaderboard when the place is exact, the logged sample when it is estimated
  return { p, rank, est, upper, rankTxt, note, get tip() { return tip === null ? (tip = makeTip()) : tip; }, comp: N, n: rank || N <= k0 + 1 ? N : k0 + sample, logP, logN: others.length };
}
function logParse(r) {
  const I = idx(); let o = I.parse.get(r.file); if (o) return o;
  const map = MAPS.get(r.map);
  o = { time: map ? timeParse(map, r.time, r.rank, r.file) : { p: NaN, tip: '' }, skill: skillParses(r.s, map, r.file) };
  I.parse.set(r.file, o); return o;
}
const provNote = n => n < FEW ? `<div class="tt-n" style="color:#ffb100">Provisional: only ${n} other log${n === 1 ? '' : 's'} on this map to compare with.</div>` : '';
const metricTip = (m, x) => ptip(m.n + ' Performance Comparison', x.p, x.scope, x.n, `${esc(m.d)}<br>Your value: ${m.f ? m.f(x.v) : f0(x.v)}${isFinite(x.p) ? '' : '<br>No other logs on this map to compare with yet.'}`) + (isFinite(x.p) ? provNote(x.n) : '');
const skillTip = sk => ptip('Skill Performance Comparison', sk.skill, sk.scope, sk.metrics.sync.n, 'Median of these parses, each compared against the same logs:<br>' + METRICS.map(m => `${m.n}: <b style="color:${QCOL(sk.metrics[m.k].p)}">${isFinite(sk.metrics[m.k].p) ? Math.floor(sk.metrics[m.k].p) : '–'}</b> <span style="color:#777">(${m.f(sk.metrics[m.k].v)})</span>`).join('<br>'));
const zoneTip = (z, name) => ptip(name + ' Performance Comparison', z.p, 'logs of this map with the same zones', z.n, isFinite(z.best) ? `Best ${tfmt(z.best * .015)}${z.bestBy ? ' by ' + esc(z.bestBy.player) : ''}` : '');
function computeParses(run) {
  const self = run.name.replace(/^.*\//, ''), sp = skillParses(run.sum, run.map, self);
  const out = { metrics: sp.metrics, zones: sp.zones, skill: sp.skill, scope: sp.scope, time: null, sk: sp };
  if (run.map) { const t = run.ref ? run.ref.time : run.sum.ticks * 0.015, tp = timeParse(run.map, t, run.ref && run.ref.rank, self); out.time = Object.assign({ t, wr: run.map.wr }, tp); out.timeUpper = tp.upper; }
  return out;
}
function addRun(run, makeActive) {
  const i = S.runs.findIndex(r => r.name === run.name); if (i >= 0) S.runs[i] = run; else S.runs.push(run);
  remember(run);
  if (makeActive || !S.A) { S.A = run; S.seg = 0; S.range = null; S.cursor = run.R.startI; }
  else if (!S.B) S.B = run;
  renderAll();
}
// CDN libraries load on first use instead of blocking every page: three.js for the 3D replay viewer, JSZip for .zip uploads
const LIBS = { three: ['https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js', 'THREE'], jszip: ['https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js', 'JSZip'] };
const LIBP = {}, LIBDONE = {};
const needLib = k => LIBP[k] || (LIBP[k] = new Promise(res => {
  const done = () => { LIBDONE[k] = true; res(); };
  if (window[LIBS[k][1]]) return done();
  const el = document.createElement('script'); el.src = LIBS[k][0]; el.onload = el.onerror = done; document.head.appendChild(el);
}));
// the replay view waits for three.js (it shows its own message if the library can't load)
const waitLib = k => { needLib(k).then(() => { if (!S.page && S.mode === 'replay') renderAll(); }); return '<div style="padding:40px;color:#aaa;text-align:center">Loading the 3D viewer…</div>'; };
// ---------- uploads: single files open their report; batches run through the upload queue
async function expandFiles(files) {
  const out = [];
  if (files.some(f => /\.zip$/i.test(f.name))) await needLib('jszip');
  for (const f of files) {
    if (/\.zip$/i.test(f.name) && window.JSZip) {
      try { const z = await JSZip.loadAsync(f); for (const e of Object.values(z.files)) if (!e.dir && /\.rec$/i.test(e.name)) out.push({ name: e.name.replace(/^.*\//, ''), read: () => e.async('arraybuffer') }); }
      catch (err) { if (/\.(bsp)/i.test(f.name)) continue; flash('Couldn’t open ' + f.name + ': ' + err.message, true); }
    } else if (/\.rec$/i.test(f.name)) out.push({ name: f.name, read: () => f.arrayBuffer().then(unpackAB) });
  }
  return out;
}
async function entriesFromDrop(dt) { // walks dropped folders
  const items = [...(dt.items || [])].map(i => i.webkitGetAsEntry && i.webkitGetAsEntry()).filter(Boolean);
  if (!items.length) return [...dt.files];
  const files = [];
  const walk = async ent => {
    if (ent.isFile) { files.push(await new Promise((res, rej) => ent.file(res, rej))); return; }
    const rd = ent.createReader(); let batch;
    do { batch = await new Promise((res, rej) => rd.readEntries(res, rej)); for (const c of batch) await walk(c); } while (batch.length);
  };
  for (const it of items) await walk(it);
  return files;
}
const UP = { running: false, total: 0, done: 0, added: 0, dupes: 0, failed: 0, sent: 0, unsent: 0, refreshed: 0, rows: [], cancel: false };
async function handleFiles(files) {
  files = [...files];
  const bsp = files.filter(f => /\.(bsp|bz2)$/i.test(f.name) || (/\.zip$/i.test(f.name) && /surf_/i.test(f.name) && !/replay/i.test(f.name)));
  for (const f of bsp) { try { S.mapGeo = (await KSFBSP.loadMapFile(f)).model; flash(`Loaded map ${S.mapGeo.name} (${Math.round(S.mapGeo.tris).toLocaleString()} triangles)`); if (S.mode === 'replay') renderAll(); } catch (e) { flash(e.message, true); } }
  const recs = await expandFiles(files.filter(f => !bsp.includes(f)));
  if (!recs.length) return;
  if (recs.length === 1) {
    try {
      const run = loadRun(await recs[0].read(), recs[0].name);
      S.page = null; S.mode = 'analyze'; S.view = 'tables'; S.type = 'summary';
      addRun(run, true); syncHash();
      if (!run.map) { flash('Which map is this replay from? Type it in the search box.'); prompt2(); }
    } catch (e) { flash(e.message, true); }
    return;
  }
  return batchUpload(recs);
}
async function batchUpload(recs) {
  if (UP.running) { flash('An upload is already running', true); return; }
  Object.assign(UP, { running: true, total: recs.length, done: 0, added: 0, dupes: 0, failed: 0, sent: 0, unsent: 0, refreshed: 0, rows: [], cancel: false });
  go('#uploads');
  const known = new Set(allRefRuns().map(r => r.file).concat([...HOSTED.keys()]));
  const inflight = new Set();
  const row = (name, status, r, err) => { UP.rows.push({ name, status, r, err }); if (UP.rows.length > 500) UP.rows.shift(); };
  let lastPaint = 0;
  for (const it of recs) {
    if (UP.cancel) break;
    try {
      const hosted = HOSTED.get(it.name);
      if (API && adminToken() && hosted && (summaryStale(hosted) || hosted.unv)) {
        // already stored but analysed by an older engine (or unverified): re-analyse here and send the new summary only
        const run = loadRun(await it.read(), it.name);
        if (!run.map || run.zone) { UP.failed++; row(it.name, 'failed', null, run.map ? 'Stage/bonus replay' : 'Unknown map ID'); }
        else {
          const e = logEntry(run);
          while (inflight.size >= 6) await Promise.race(inflight);
          const p = updateMeta(it.name, e).then(() => { UP.refreshed++; row(it.name, 're-analysed', e); }).catch(err => { UP.failed++; row(it.name, 'failed', null, err.message); }).finally(() => inflight.delete(p));
          inflight.add(p);
        }
      }
      else if (known.has(it.name)) { UP.dupes++; row(it.name, 'already logged'); }
      else {
        const buf = await it.read(), run = loadRun(buf, it.name);
        if (!run.map) { UP.failed++; row(it.name, 'failed', null, 'Unknown map ID'); }
        else if (run.zone) { UP.failed++; row(it.name, 'skipped', null, 'Stage/bonus replay, not a full run'); }
        else {
          const e = logEntry(run); known.add(it.name); UP.added++;
          if (API) {
            while (inflight.size >= 4) await Promise.race(inflight);
            const p = uploadBytes(it.name, buf, e).then(() => { UP.sent++; }).catch(err => { UP.unsent++; row(it.name, 'not uploaded', null, err.message); LOCAL.push(e); DB.put('logs', e.file, e).catch(() => { }); DB.put('recs', e.file, buf).then(() => LOCALREC.add(e.file)).catch(() => { }); }).finally(() => inflight.delete(p));
            inflight.add(p);
          } else { LOCAL.push(e); await DB.put('logs', e.file, e).catch(() => { }); await DB.put('recs', e.file, buf).then(() => LOCALREC.add(e.file)).catch(() => { }); }
          row(it.name, 'added', e);
        }
      }
    } catch (err) { UP.failed++; row(it.name, 'failed', null, err.message); }
    UP.done++;
    if (performance.now() - lastPaint > 400) { lastPaint = performance.now(); paintUploads(); await new Promise(r => setTimeout(r, 0)); }
  }
  await Promise.allSettled([...inflight]);
  UP.running = false; dataChanged(); paintUploads(); if (S.page && S.page.k === 'uploads') renderAll();
  flash(`Upload finished: ${UP.added} new logs` + (UP.dupes ? `, ${UP.dupes} already logged` : '') + (UP.failed ? `, ${UP.failed} failed` : ''), !!UP.failed && !UP.added);
}
function paintUploads() { const el = document.getElementById('upstat'); if (el) el.innerHTML = upStatHtml(); }
function upStatHtml() {
  const pct = UP.total ? Math.round(100 * UP.done / UP.total) : 0;
  return `<div style="display:flex;gap:24px;flex-wrap:wrap;align-items:center;font-size:12px"><div style="flex:1;min-width:240px"><div style="height:10px;background:#1a1a1a;border:1px solid #333"><div style="height:100%;width:${pct}%;background:#2a6fcf"></div></div><div style="margin-top:4px;color:#aaa">${UP.running ? 'Analysing' : 'Finished'} ${UP.done.toLocaleString()} of ${UP.total.toLocaleString()} replays</div></div>
    <div>New logs <b style="color:#2bdd66">${UP.added.toLocaleString()}</b></div><div>Already logged <b>${UP.dupes.toLocaleString()}</b></div>${UP.refreshed ? `<div>Re-analysed <b style="color:#3db0ff">${UP.refreshed.toLocaleString()}</b></div>` : ''}<div>Failed <b style="color:${UP.failed ? '#ff5a5a' : '#fff'}">${UP.failed.toLocaleString()}</b></div>
    ${API ? `<div>Stored on KSFlogs <b style="color:#3db0ff">${UP.sent.toLocaleString()}</b>${UP.unsent ? ` · not uploaded <b style="color:#ff5a5a">${UP.unsent}</b>` : ''}</div>` : '<div style="color:#ffb100">Saved in this browser only (no server configured)</div>'}
    ${UP.running ? '<span class="btn" id="upCancel">Stop</span>' : ''}</div>`;
}
$('#fileA').addEventListener('change', e => { handleFiles(e.target.files); e.target.value = ''; });
$('#fileDir').addEventListener('change', e => { handleFiles(e.target.files); e.target.value = ''; });
document.addEventListener('click', e => { if (e.target.id === 'upCancel') { UP.cancel = true; e.target.textContent = 'Stopping…'; } });
let dragDepth = 0;
addEventListener('dragenter', e => { e.preventDefault(); dragDepth++; $('#drop').classList.add('on'); });
addEventListener('dragleave', () => { if (--dragDepth <= 0) $('#drop').classList.remove('on'); });
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', async e => { e.preventDefault(); dragDepth = 0; $('#drop').classList.remove('on'); handleFiles(await entriesFromDrop(e.dataTransfer)); });
let toastT = 0;
function flash(msg, bad) { const el = $('#toast'); el.innerHTML = `<span style="color:${bad ? '#ff5a5a' : '#2bdd66'}">${esc(msg)}</span>`; el.style.display = 'block'; clearTimeout(toastT); toastT = setTimeout(() => el.style.display = 'none', 4500); }
// hover tooltips
const gtip = $('#gtip');
document.addEventListener('pointerover', e => { const t = e.target.closest && e.target.closest('[data-tip]'); if (!t) { gtip.style.display = 'none'; return; } gtip.innerHTML = t.dataset.tip; gtip.style.display = 'block'; });
document.addEventListener('pointermove', e => { if (gtip.style.display !== 'block') return; let x = e.clientX + 14, y = e.clientY + 16; const w = gtip.offsetWidth, h = gtip.offsetHeight; if (x + w > innerWidth - 6) x = e.clientX - w - 14; if (y + h > innerHeight - 6) y = e.clientY - h - 12; gtip.style.left = x + 'px'; gtip.style.top = y + 'px'; });
// dropdown menus
const menuEl = $('#menu'); let menuFor = null;
function openMenu(anchor, items) {
  if (menuFor === anchor && menuEl.style.display === 'block') { closeMenu(); return; }
  menuFor = anchor; menuEl.innerHTML = items.map((it, k) => `<div data-k="${k}" class="${it.on ? 'on' : ''}">${it.label}</div>`).join('');
  const r = anchor.getBoundingClientRect(); menuEl.style.display = 'block';
  menuEl.style.left = Math.max(4, Math.min(innerWidth - menuEl.offsetWidth - 4, r.left)) + 'px'; menuEl.style.top = (r.bottom + 2) + 'px';
  menuEl.onclick = e => { const d = e.target.closest('[data-k]'); if (!d) return; closeMenu(); items[+d.dataset.k].act(); };
}
function closeMenu() { menuEl.style.display = 'none'; menuFor = null; }
addEventListener('click', e => { if (menuFor && !menuEl.contains(e.target) && !menuFor.contains(e.target)) closeMenu(); });
addEventListener('scroll', closeMenu, true);
$('#navTiers').onclick = e => openMenu(e.currentTarget, [{ label: 'All tiers', act: () => go('#maps') }].concat([1, 2, 3, 4, 5, 6, 7, 8].map(t => ({ label: `<span style="color:${tierCol(t)}">Tier ${t}</span>`, act: () => go('#maps/t' + t) }))));
const go = h => { if (location.hash === h) { readHash(); renderAll(); } else location.hash = h; };
const thumbUrl = (name, w) => `https://ksf.surf/_next/image?url=${encodeURIComponent('https://ksf.surf/images/' + name + '.jpg')}&w=${w || 128}&q=75`;
// map thumbnail from ksf.surf, falls back to the tier badge if the map has no picture
function mapThumb(m, size, w) {
  if (!m) return '';
  const tc = tierCol(m.tier);
  return `<span class="mthumb" style="width:${size}px;height:${size}px;border-color:${tc}"><img src="${thumbUrl(m.name, w)}" alt="" loading="lazy" onerror="this.remove()"><b style="color:${tc}">T${m.tier}</b></span>`;
}
const tierCol = t => ['#9d9d9d', '#1eff00', '#1eff00', '#0070ff', '#0070ff', '#a335ee', '#a335ee', '#ff8000', '#e268a8'][t] || '#fff';

// search: maps and players
const q = $('#q'), sugg = $('#sugg');
function searchHits(v) {
  const maps = [...MAPS.values()].filter(m => m.name.includes(v)).sort((x, y) => (x.name === v ? -1 : 0) - (y.name === v ? -1 : 0) || y.completions - x.completions).slice(0, 10);
  const players = S.pickMapFor ? [] : [...idx().players.values()].filter(P => P.name.toLowerCase().includes(v)).sort((x, y) => y.runs.length - x.runs.length).slice(0, 6);
  return { maps, players };
}
q.addEventListener('input', () => {
  const v = q.value.trim().toLowerCase(); if (v.length < 2) { sugg.style.display = 'none'; return; }
  const { maps, players } = searchHits(v);
  sugg.innerHTML = players.map(P => `<div data-p="${esc(P.pid)}"><span style="color:#ff7d0a">${esc(P.name)}</span><span style="color:#888">player</span></div>`).join('') +
    maps.map(m => `<div data-m="${esc(m.name)}"><span>${esc(m.name)}</span><span style="color:#888">T${m.tier} · ${m.linear ? 'linear' : 'staged'} · WR ${f3(m.wr)}</span></div>`).join('') || '<div style="color:#888">Nothing found</div>';
  const r = (suggAnchor || q).getBoundingClientRect(); sugg.style.left = r.left + 'px'; sugg.style.top = (r.bottom + 2) + 'px'; sugg.style.width = Math.max(320, r.width) + 'px';
  sugg.style.display = 'block';
});
let suggAnchor = null; q.addEventListener('focus', () => suggAnchor = null);
function pickSuggestion(d) {
  sugg.style.display = 'none'; q.value = ''; q.placeholder = 'Search a map or player';
  if (d.dataset.p) return go('#player/' + enc(d.dataset.p));
  const m = d.dataset.m; if (!m) return;
  if (S.pickMapFor) {
    const run = S.pickMapFor; S.pickMapFor = null;
    try { localStorage.setItem('ksflogs:file:' + run.name, JSON.stringify({ map: m })); } catch (err) { }
    const fresh = loadRun(run.buf, run.name, Object.assign({}, run.meta, { map: m }));
    S.page = null; S.mode = 'analyze'; addRun(fresh, true); syncHash(true); return;
  }
  go('#map/' + encodeURIComponent(m));
}
sugg.addEventListener('click', e => { const d = e.target.closest('[data-m],[data-p]'); if (d) pickSuggestion(d); });
// arrow keys move through the suggestions; Enter opens the highlighted one (or the first)
function suggNav(e) {
  if (sugg.style.display !== 'block' || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return false;
  const items = [...sugg.querySelectorAll('[data-m],[data-p]')]; if (!items.length) return false;
  const k = items.findIndex(x => x.classList.contains('on')), n = e.key === 'ArrowDown' ? (k + 1) % items.length : k <= 0 ? items.length - 1 : k - 1;
  items.forEach((x, i) => x.classList.toggle('on', i === n)); items[n].scrollIntoView({ block: 'nearest' }); e.preventDefault(); return true;
}
const suggPicked = () => sugg.style.display === 'block' ? sugg.querySelector('.on[data-m],.on[data-p]') : null;
q.addEventListener('keydown', e => { if (suggNav(e)) return; if (e.key === 'Enter') { const on = suggPicked(); if (on) return pickSuggestion(on); q.dispatchEvent(new Event('input')); const d = sugg.querySelector('[data-m],[data-p]'); if (d) pickSuggestion(d); } if (e.key === 'Escape') { sugg.style.display = 'none'; S.pickMapFor = null; q.placeholder = 'Search a map or player'; } });
$('#qbtn').onclick = () => { q.dispatchEvent(new Event('input')); const d = sugg.querySelector('[data-m],[data-p]'); if (d) pickSuggestion(d); else q.focus(); };
addEventListener('click', e => { if (!e.target.closest('.srch') && !e.target.closest('#sugg') && e.target.id !== 'hq') sugg.style.display = 'none'; });
addEventListener('scroll', () => { sugg.style.display = 'none'; });
q.placeholder = 'Search a map or player';
q.title = 'Search a map or player (press / to focus)'; q.setAttribute('aria-label', 'Search maps and players');
// keyboard: "/" or Ctrl/⌘+K focuses search (the big one on the home page), Escape closes menus, suggestions and tooltips
addEventListener('keydown', e => {
  if (e.key === 'Escape') { closeMenu(); sugg.style.display = 'none'; gtip.style.display = 'none'; return; }
  const slash = e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey, ck = (e.key === 'k' || e.key === 'K') && (e.ctrlKey || e.metaKey) && !e.altKey;
  if (!slash && !ck) return;
  const a = document.activeElement;
  if (slash && a && (/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) || a.isContentEditable)) return;
  const hq = $('#hq'), t = hq && hq.offsetParent ? hq : q;
  if (!t.offsetParent) return; // search box hidden (small screens)
  e.preventDefault(); t.focus(); t.select();
});

// ------------------------------------------------------------------ chrome: title, fight bar, tabs
const ICONS = {
  analyze: '<svg viewBox="0 0 16 16"><path d="M8 3C4 3 1.5 8 1.5 8S4 13 8 13s6.5-5 6.5-5S12 3 8 3zm0 8a3 3 0 110-6 3 3 0 010 6z"/></svg>',
  compare: '<svg viewBox="0 0 16 16"><path d="M2 2h5v12H2zM9 2h5v12H9zM3 4h3v1H3zM10 7h3v1h-3z"/></svg>',
  rankings: '<svg viewBox="0 0 16 16"><path d="M1 3h14v2H1zM1 7h10v2H1zM1 11h6v2H1z"/></svg>',
  replay: '<svg viewBox="0 0 16 16"><path d="M3 1h10v14l-5-3-5 3z"/></svg>',
  tables: '<svg viewBox="0 0 16 16"><path d="M1 2h14v12H1zm1 1v3h5V3zm6 0v3h6V3zM2 7v3h5V7zm6 0v3h6V7zm-6 4v2h5v-2zm6 0v2h6v-2z"/></svg>',
  timelines: '<svg viewBox="0 0 16 16"><path d="M8 1a7 7 0 100 14A7 7 0 008 1zm0 1.6a5.4 5.4 0 110 10.8A5.4 5.4 0 018 2.6zM7.3 4h1.4v4l3 1.8-.7 1.2L7.3 9z"/></svg>',
  events: '<svg viewBox="0 0 16 16"><path d="M1 3h2v2H1zm4 0h10v2H5zM1 7h2v2H1zm4 0h10v2H5zm-4 4h2v2H1zm4 0h10v2H5z"/></svg>',
  queries: '<svg viewBox="0 0 16 16"><path d="M8 1a5 5 0 00-5 5c0 4 5 9 5 9s5-5 5-9a5 5 0 00-5-5zm0 7a2 2 0 110-4 2 2 0 010 4z"/></svg>'
};
const MODES = [['analyze', 'Analyze'], ['compare', 'Compare'], ['rankings', 'Rankings'], ['replay', 'Replay']];
const VIEWS = [['tables', 'Tables'], ['timelines', 'Timelines'], ['events', 'Events'], ['queries', 'Log format']];
const TYPES = [['summary', 'Summary'], ['gained', 'Speed Gained'], ['lost', 'Speed Lost'], ['strafes', 'Strafes'], ['ramps', 'Ramps & Boarding'], ['angles', 'Strafe Angles'], ['losses', 'Losses'], ['resources', 'Resources'], ['inputs', 'Inputs']];
$('#modeTabs').innerHTML = MODES.map(([k, l]) => `<button class="itab" data-k="${k}">${ICONS[k]}${l}</button>`).join('');
$('#viewTabs').innerHTML = VIEWS.map(([k, l]) => `<button class="itab" data-k="${k}">${ICONS[k]}${l}</button>`).join('');
$('#modeTabs').onclick = e => { const b = e.target.closest('.itab'); if (b) setMode(b.dataset.k); };
$('#viewTabs').onclick = e => { const b = e.target.closest('.itab'); if (b) { S.view = b.dataset.k; S.mode = 'analyze'; syncHash(); renderAll(); } };
$('#typeTabs').onclick = e => { const b = e.target.closest('.ttab'); if (b) { S.type = b.dataset.k; S.mode = 'analyze'; if (S.view === 'queries') S.view = 'tables'; syncHash(); renderAll(); } };
function setMode(m) { S.page = null; S.mode = m; syncHash(); renderAll(); }
// Report addresses name the run they show, so back/forward and reloads always land on the same report:
// #log/<file>/<view>[/<map>], view = tables-summary, timelines-gained, replay, compare, rankings …
const viewPart = () => S.mode === 'analyze' ? `${S.view}-${S.type}` : S.mode;
const logHash = (file, view, map) => `log/${enc(file)}/${view}${map ? '/' + enc(map) : ''}`;
const reportHash = () => S.A ? logHash(S.A.name, viewPart(), S.A.map && S.A.map.name) : viewPart();
const cleanUrl = h => location.pathname + '#' + h;   // no ?query: old ?rec= links are converted once on load
// every move between reports, tabs and runs is its own history entry (push); only fix-ups replace
function syncHash(push = true) { if (S.page || !S.A) return; const h = reportHash(); if (location.hash.slice(1) !== h || location.search) history[push && location.hash.slice(1) !== h ? 'pushState' : 'replaceState'](null, '', cleanUrl(h)); }
function setView(part) {
  if (part === 'replay' || MODES.some(m => m[0] === part)) { S.mode = part; return true; }
  const [v, t] = part.split('-'); if (VIEWS.some(x => x[0] === v)) { S.mode = 'analyze'; S.view = v; if (TYPES.some(x => x[0] === t)) S.type = t; return true; }
  return false;
}
// the run a #log address wants; loaded on demand (also when you go back to a report of another run)
let LOADING = null, DATA_READY = null;
async function ensureRun(file, map) {
  const have = S.runs.find(x => x.name === file);
  if (have) { if (S.A !== have) { S.A = have; S.seg = 0; S.range = null; S.cursor = have.R.startI; } return; }
  if (LOADING === file) return;
  LOADING = file;
  try { if (DATA_READY) await DATA_READY; await openLibraryReplay(file, { map: map || undefined }); }
  catch (err) { console.error(err); flash(err.message || 'Couldn’t open that log', true); if (location.hash.startsWith('#log/' + enc(file))) history.replaceState(null, '', cleanUrl('home')); }
  finally { LOADING = null; readHash(); renderAll(); }
}
function readHash() {
  const h = location.hash.slice(1), parts = h.split('/').map(x => { try { return decodeURIComponent(x); } catch (e) { return x; } });
  S.page = null;
  if (h === '' || h === 'home') { S.page = { k: 'home' }; return; }
  // a report: #log/<file>/<view>[/<map>] (a bare #log is the logs list, via the aliases below)
  if (parts[0] === 'log' && parts[1]) {
    const file = safeRec(parts[1]); if (!file) { S.page = { k: 'notfound' }; return; }
    if (!setView(parts[2] || 'tables-summary')) setView('tables-summary');
    if (!S.A || S.A.name !== file) ensureRun(file, parts[3]);
    return;
  }
  // friendly aliases for guessable addresses; #rankings is the report's Rankings tab only while a log is open
  const alias = ROUTE_ALIAS[parts[0].toLowerCase()] || (parts[0] === 'rankings' ? 'players' : null);
  if (alias) { history.replaceState(null, '', location.pathname + '#' + [alias].concat(h.split('/').slice(1)).join('/')); return readHash(); }
  if (parts[0] === 'signin' && parts[1]) { const me = acceptSignIn(parts.slice(1).join('/')); history.replaceState(null, '', location.pathname + (me ? '#player/' + enc(me.pid) : '#home')); renderAcct(); return readHash(); }
  if (parts[0] === 'signin-failed') { flash('Steam sign-in didn’t complete' + (parts[1] && parts[1] !== 'cancelled' ? ': ' + parts[1] : ''), true); history.replaceState(null, '', cleanUrl('home')); return readHash(); }
  if (parts[0] === 'about' || parts[0] === 'privacy') { S.page = { k: parts[0] }; return; }
  if (parts[0] === 'me') { if (ME) { history.replaceState(null, '', '#player/' + enc(ME.pid)); S.page = { k: 'player', pid: ME.pid }; } else { if (API) flash('Sign in through Steam (top right) to open your profile'); history.replaceState(null, '', cleanUrl('home')); S.page = { k: 'home' }; } return; }
  if (parts[0] === 'map' && parts[1]) { S.page = { k: 'map', map: parts[1], pid: normPid(parts[2]) || null }; return; }
  if (parts[0] === 'player' && parts[1]) { S.page = { k: 'player', pid: normPid(parts[1]) }; return; }
  if (parts[0] === 'players') { S.page = { k: 'players', board: parts[1], type: parts[2] }; return; }
  if (parts[0] === 'maps') { S.page = { k: 'maps' }; S.mf.tier = Math.min(8, +(parts[1] || '').replace(/\D/g, '') || 0); return; }
  if (parts[0] === 'uploads') { S.page = { k: 'uploads' }; return; }
  if (parts[0] === 'library') { S.page = { k: 'library' }; loadLibrary().then(() => { if (S.page && S.page.k === 'library') renderAll(); }); return; }
  if (setView(h)) { if (S.A) history.replaceState(null, '', cleanUrl(reportHash())); else { S.page = { k: 'home' }; history.replaceState(null, '', cleanUrl('home')); } return; }
  if (h) S.page = { k: 'notfound' };
}
const ROUTE_ALIAS = { logs: 'library', log: 'library', upload: 'uploads', leaderboard: 'players', leaderboards: 'players', ranking: 'players', tiers: 'maps', profile: 'me' };
addEventListener('hashchange', () => { readHash(); renderAll(); scrollTo(0, 0); });

function renderTitle() {
  const A = S.A; if (!A) return;
  const fi = A.rec.fileInfo;
  $('#rtitle').innerHTML = `Report: <b>${esc(A.map ? A.map.name : 'Unknown map')}</b> — ${runPlayerLink(A)} · ${esc(A.name)}${fi ? ' · recorded ' + esc(fi.date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })) : ''} · ${A.rec.n.toLocaleString()} ticks` +
    (canShare(A) ? ` · <span class="dd" id="shareLnk" style="color:#3db0ff">Copy report link</span>` : '') +
    (S.runs.length > 1 ? ` · <span class="dd" id="runPick" style="color:#3db0ff">Switch log</span>` : '') +
    (isMod() ? ` · <span class="dd" data-flagfile="${esc(A.name)}" style="color:#e5cc80">⚐ ${MANUAL_FLAGS[A.name] ? { red: 'Flagged: cheated', yellow: 'Flagged: outdated', ok: 'Reviewed clean' }[MANUAL_FLAGS[A.name].l] + ' (change)' : 'Flag this log'}</span>` : '');
  const sl = $('#shareLnk'); if (sl) sl.onclick = async () => { const l = shareLink(A); try { await navigator.clipboard.writeText(l); flash('Report link copied'); } catch (e) { flash(l); } };
  const rp = $('#runPick'); if (rp) rp.onclick = e => openMenu(e.currentTarget, S.runs.map(r => ({ label: `${esc(r.meta.player)} · ${esc(r.map ? r.map.name : '?')} · ${tfmt(r.sum.ticks * .015)}`, on: r === S.A, act: () => { S.A = r; S.seg = 0; S.range = null; S.cursor = r.R.startI; syncHash(); renderAll(); } })));
}
function renderChrome() {
  const A = S.A, R = A.R, m = A.map;
  renderTitle();
  const t = (R.endI - R.startI) * R.opt.dt, tp = A.parses.time;
  const tierCol = m ? ['#9d9d9d', '#1eff00', '#1eff00', '#0070ff', '#0070ff', '#a335ee', '#a335ee', '#ff8000', '#e268a8'][m.tier] || '#fff' : '#777';
  $('#tier').innerHTML = m ? mapThumb(m, 36) : '?'; $('#tier').style.background = m ? 'none' : `linear-gradient(135deg,${tierCol}55,#0b1626)`; $('#tier').style.border = m ? '0' : ''; 
  $('#mapName').textContent = (m ? m.name : 'Pick map…') + (m ? ` (${m.linear ? 'Linear' : 'Staged'})` : '');
  $('#mapSt').innerHTML = `Completion (${tfmt(tp ? tp.t : t)}) <i>${A.rec.fileInfo ? A.rec.fileInfo.date.toLocaleDateString() : ''}</i>` + (tp && isFinite(tp.p) ? ` <span style="color:${QCOL(tp.p)};margin-left:6px"${tipAttr(tp.tip)}>${esc(tp.note)}</span>` : '');
  const seg = R.segments[S.seg];
  $('#zoneName').textContent = S.range ? 'Custom range' : (seg.kind === 'run' ? (m && !m.linear ? 'All Stages' : 'All Checkpoints') : seg.name);
  $('#zoneSub').textContent = S.range ? `${tfmt(relT(S.range[0]))} – ${tfmt(relT(S.range[1]))}` : (seg.kind === 'run' ? 'Entire Run' : tfmt((seg.b - seg.a) * R.opt.dt));
  const pid = runPid(A); $('#pName').textContent = A.meta.player; $('#pName').style.color = tp && isFinite(tp.p) ? QCOL(tp.p) : '#ff7d0a';
  $('#pName').href = pid ? '#player/' + enc(pid) : '#players'; $('#pName').title = 'Open ' + A.meta.player + '’s profile';
  $('#pX').href = m ? '#map/' + encodeURIComponent(m.name) : '#maps';
  $('#segRow').innerHTML = R.segments.map((s, i) => `<span data-i="${i}" class="${i === S.seg && !S.range ? 'on' : ''}">${esc(s.kind === 'run' ? 'Run' : s.name)}</span>`).join('');
  document.querySelectorAll('#modeTabs .itab').forEach(b => b.classList.toggle('on', b.dataset.k === S.mode));
  document.querySelectorAll('#viewTabs .itab').forEach(b => b.classList.toggle('on', S.mode === 'analyze' && b.dataset.k === S.view));
  $('#typeTabs').innerHTML = TYPES.map(([k, l]) => `<button class="ttab ${S.mode === 'analyze' && S.type === k ? 'on' : ''}" data-k="${k}">${l}</button>`).join('');
  $('#typeTabs').style.display = S.mode === 'analyze' && S.view !== 'queries' ? '' : 'none';
}
$('#segRow').onclick = e => { const s = e.target.closest('[data-i]'); if (!s) return; S.seg = +s.dataset.i; S.range = null; renderAll(); };
const segMenu = anchor => { const R = S.A.R; openMenu(anchor, R.segments.map((sg, i) => ({ label: esc(sg.kind === 'run' ? (S.A.map && !S.A.map.linear ? 'All Stages' : 'All Checkpoints') : sg.name), on: i === S.seg && !S.range, act: () => { S.seg = i; S.range = null; renderAll(); } }))); };
$('#zoneSel').onclick = e => segMenu(e.currentTarget);
$('#boss').onclick = e => { const m = S.A.map; openMenu(e.currentTarget, (m ? [{ label: 'Map rankings · ' + esc(m.name), act: () => go('#map/' + encodeURIComponent(m.name)) }] : []).concat([{ label: m ? 'Wrong map? Pick another…' : 'Pick the map this replay was run on…', act: prompt2 }])); };
function prompt2() { S.pickMapFor = S.A; q.placeholder = 'Type the map this replay was run on…'; q.focus(); }
const runPid = run => pidOf(run.name) || (run.ref && run.ref.pid) || null;
const runPlayerLink = run => { const pid = runPid(run); return pid ? `<a href="#player/${enc(pid)}">${esc(run.meta.player)}</a>` : esc(run.meta.player); };
function cur() { const R = S.A.R; if (S.range) return S.range; const s = R.segments[S.seg]; return [s.a, s.b]; }
const relT = i => S.A.R.T.t[i] - S.A.R.T.t[S.A.R.startI];
function setRange(a, b) { if (b - a < 2) return; S.range = [a, b]; renderAll(); }

// ------------------------------------------------------------------ charts (navy WCL graph look)
function niceTicks(lo, hi, n) { const span = hi - lo || 1, s0 = span / n, mag = Math.pow(10, Math.floor(Math.log10(s0))), r = s0 / mag; const st = (r < 1.5 ? 1 : r < 3 ? 2 : r < 7 ? 5 : 10) * mag, o = []; for (let v = Math.ceil(lo / st) * st; v <= hi + 1e-9; v += st) o.push(+v.toFixed(10)); return o; }
class TimeChart {
  constructor(el, cfg) {
    this.el = el; this.cfg = cfg; el.classList.add('chart');
    el.innerHTML = `<canvas></canvas><canvas style="position:absolute;inset:0"></canvas><div class="tip"></div>`;
    [this.cv, this.ov] = el.querySelectorAll('canvas'); this.tip = el.querySelector('.tip');
    this.ro = new ResizeObserver(() => { if (!el.isConnected) return this.ro.disconnect(); this.draw(); }); this.ro.observe(el); // let go once the chart leaves the page
    const ov = this.ov; ov.style.touchAction = 'pan-y';
    ov.addEventListener('pointerdown', e => { this.drag = { x0: e.offsetX, x1: e.offsetX }; ov.setPointerCapture(e.pointerId); });
    ov.addEventListener('pointermove', e => { if (this.drag) this.drag.x1 = e.offsetX; this.hover(e.offsetX, e.offsetY); });
    ov.addEventListener('pointerup', e => { const d = this.drag; this.drag = null; if (!d) return; if (Math.abs(d.x1 - d.x0) > 6) setRange(this.tickAt(Math.min(d.x0, d.x1)), this.tickAt(Math.max(d.x0, d.x1))); else { S.cursor = this.tickAt(d.x0); if (this.cfg.onClick) this.cfg.onClick(S.cursor); } this.overlay(null); });
    ov.addEventListener('pointerleave', () => { if (!this.drag) { this.tip.style.display = 'none'; this.overlay(null); } });
  }
  tickAt(px) { const { a, b } = this.cfg, T = S.A.R.T.t; const t = this.t0 + (px - this.L) / this.W * (this.t1 - this.t0); let lo = a, hi = b; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (T[m] < t) lo = m; else hi = m; } return Math.max(a, Math.min(b, (t - T[lo] < T[hi] - t) ? lo : hi)); }
  xOf(i) { return this.L + (S.A.R.T.t[i] - this.t0) / (this.t1 - this.t0) * this.W; }
  yOf(v) { return this.Tp + (1 - (v - this.y0) / (this.y1 - this.y0)) * this.H; }
  draw() {
    const cfg = this.cfg, R = S.A.R, el = this.el, dpr = devicePixelRatio || 1, w = el.clientWidth, h = cfg.height || 200; if (!w) return;
    for (const c of [this.cv, this.ov]) { c.width = w * dpr; c.height = h * dpr; c.style.height = h + 'px'; }
    const g = this.cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const a = cfg.a, b = cfg.b; this.L = 44; this.Rp = 6; this.Tp = 6; this.B = 18; this.W = w - this.L - this.Rp; this.H = h - this.Tp - this.B;
    this.t0 = R.T.t[a]; this.t1 = R.T.t[b] || this.t0 + 1;
    let lo = Infinity, hi = -Infinity;
    for (const s of cfg.series) for (let i = a; i <= b; i++) { const v = s.get(i); if (isFinite(v)) { if (v < lo) lo = v; if (v > hi) hi = v; } }
    if (cfg.zero) { lo = Math.min(lo, 0); hi = Math.max(hi, 0); }
    if (cfg.yMin !== undefined) lo = cfg.yMin; if (cfg.yMax !== undefined) hi = cfg.yMax;
    if (!isFinite(lo)) { lo = 0; hi = 1; } if (hi === lo) { hi += 1; lo -= 1; }
    if (cfg.yMax === undefined) hi += (hi - lo) * .06; if (cfg.yMin === undefined && !(cfg.zero && lo === 0)) lo -= (hi - lo) * .06;
    this.y0 = lo; this.y1 = hi;
    g.font = '9.5px Verdana,sans-serif';
    if (S.range && cfg.showRange !== false) { /* selected range shading like WCL */ }
    for (const bd of (cfg.bands || [])) { if (bd.b < a || bd.a > b) continue; g.fillStyle = bd.color; const x0 = this.xOf(Math.max(a, bd.a)), x1 = this.xOf(Math.min(b, bd.b)); g.fillRect(x0, this.Tp, Math.max(1, x1 - x0), this.H); }
    g.strokeStyle = '#1b2148'; g.fillStyle = '#c8c8c8'; g.textAlign = 'right'; g.textBaseline = 'middle'; g.lineWidth = 1;
    for (const v of niceTicks(lo, hi, 4)) { const y = Math.round(this.yOf(v)) + .5; g.beginPath(); g.moveTo(this.L, y); g.lineTo(w - this.Rp, y); g.stroke(); g.fillText((cfg.yFmt || f0)(v), this.L - 5, y); }
    if (cfg.yLabel) { g.save(); g.translate(9, this.Tp + this.H / 2); g.rotate(-Math.PI / 2); g.textAlign = 'center'; g.font = 'bold 9.5px Verdana'; g.fillText(cfg.yLabel, 0, 0); g.restore(); }
    g.textAlign = 'center'; g.textBaseline = 'top'; const base = R.T.t[R.startI];
    for (const v of niceTicks(this.t0 - base, this.t1 - base, Math.max(2, Math.floor(this.W / 70)))) { const x = this.L + (v + base - this.t0) / (this.t1 - this.t0) * this.W; if (x < this.L - 1 || x > w - this.Rp + 1) continue; g.fillText(Math.abs(this.t1 - this.t0) < 4 ? v.toFixed(2) + 's' : mmss(v), x, h - this.B + 5); }
    g.setLineDash([3, 3]); g.strokeStyle = '#5a6aa0'; g.textAlign = 'left';
    for (const m of (cfg.markers || [])) { if (m.i <= a || m.i >= b) continue; const x = Math.round(this.xOf(m.i)) + .5; g.beginPath(); g.moveTo(x, this.Tp); g.lineTo(x, this.Tp + this.H); g.stroke(); if (m.label) { g.fillStyle = '#aab'; g.fillText(m.label, x + 3, this.Tp + 1); } }
    g.setLineDash([]);
    g.save(); g.beginPath(); g.rect(this.L, this.Tp, this.W, this.H); g.clip();
    if (cfg.area) { const ar = cfg.area; g.fillStyle = ar.color; let seg = []; const flush = () => { if (seg.length > 1) { g.beginPath(); seg.forEach(([x, l], k) => k ? g.lineTo(x, this.yOf(l)) : g.moveTo(x, this.yOf(l))); for (let k = seg.length - 1; k >= 0; k--) g.lineTo(seg[k][0], this.yOf(seg[k][2])); g.closePath(); g.fill(); } seg = []; }; for (let i = a; i <= b; i++) { const l = ar.lo(i), hh = ar.hi(i); if (!isFinite(l) || !isFinite(hh)) { flush(); continue; } seg.push([this.xOf(i), l, hh]); } flush(); }
    for (const s of cfg.series) {
      g.strokeStyle = s.color; g.lineWidth = s.width || 1.5; g.globalAlpha = s.alpha || 1;
      if (s.bars) { g.fillStyle = s.color; const y0 = this.yOf(Math.max(lo, Math.min(hi, 0))), bw = Math.max(2, s.bw || 3); for (const [i, v] of s.points()) { if (i < a || i > b || !isFinite(v)) continue; const x = this.xOf(i), y = this.yOf(v); g.fillStyle = s.colorOf ? s.colorOf(i, v) : s.color; g.fillRect(x - bw / 2, Math.min(y, y0), bw, Math.abs(y0 - y) || 1); } g.globalAlpha = 1; continue; }
      g.beginPath(); let pen = false, lastCol = -1, mn = 0, mx = 0; const dense = (b - a) > this.W * 1.5;
      for (let i = a; i <= b; i++) {
        const v = s.get(i); if (!isFinite(v)) { pen = false; continue; }
        const x = this.xOf(i), y = this.yOf(v);
        if (dense) { const col = Math.floor(x); if (col === lastCol && pen) { if (y < mn) { mn = y; g.lineTo(x, y); } if (y > mx) { mx = y; g.lineTo(x, y); } continue; } lastCol = col; mn = mx = y; }
        if (pen) g.lineTo(x, y); else { g.moveTo(x, y); pen = true; }
      }
      g.stroke();
      if (s.fill) { g.globalAlpha = .18; g.lineTo(this.xOf(b), this.yOf(Math.max(lo, 0))); g.lineTo(this.xOf(a), this.yOf(Math.max(lo, 0))); g.fillStyle = s.color; g.fill(); }
      g.globalAlpha = 1;
    }
    g.restore(); this.overlay(null);
  }
  overlay(hx) {
    const g = this.ov.getContext('2d'), dpr = devicePixelRatio || 1; g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, this.ov.width, this.ov.height);
    if (this.drag && Math.abs(this.drag.x1 - this.drag.x0) > 2) { g.fillStyle = 'rgba(40,50,160,.45)'; const x = Math.min(this.drag.x0, this.drag.x1); g.fillRect(x, this.Tp, Math.abs(this.drag.x1 - this.drag.x0), this.H); }
    if (hx != null) { g.strokeStyle = '#ddd'; g.beginPath(); g.moveTo(Math.round(hx) + .5, this.Tp); g.lineTo(Math.round(hx) + .5, this.Tp + this.H); g.stroke(); }
  }
  hover(px, py) {
    if (px < this.L || px > this.L + this.W) { this.tip.style.display = 'none'; this.overlay(null); return; }
    const i = this.tickAt(px), x = this.xOf(i); this.overlay(x);
    let html = `<b>${tfmt(relT(i))}</b> <span style="color:#999">tick ${i} · ${KSF.KIND_NAMES[S.A.R.T.kind[i]]}</span>`;
    for (const s of this.cfg.series) if (!s.bars) html += `<div><span class="k" style="background:${s.color}"></span>${esc(s.name)}: <b class="num">${(s.fmt || this.cfg.yFmt || f1)(s.get(i))}</b></div>`;
    if (this.cfg.extra) html += this.cfg.extra(i);
    this.tip.innerHTML = html; this.tip.style.display = 'block';
    const tw = this.tip.offsetWidth; let left = px + 14; if (left + tw > this.el.clientWidth) left = px - tw - 14;
    this.tip.style.left = Math.max(0, left) + 'px'; this.tip.style.top = Math.max(0, Math.min(py - 10, (this.cfg.height || 200) - this.tip.offsetHeight)) + 'px';
  }
}
class Bars {
  constructor(el, cfg) { this.el = el; this.cfg = cfg; el.classList.add('chart'); el.innerHTML = `<canvas></canvas><div class="tip"></div>`; this.cv = el.querySelector('canvas'); this.tip = el.querySelector('.tip'); new ResizeObserver(() => this.draw()).observe(el); this.cv.addEventListener('pointermove', e => this.hover(e.offsetX, e.offsetY)); this.cv.addEventListener('pointerleave', () => { this.tip.style.display = 'none'; }); this.cv.addEventListener('click', e => { const k = this.idx(e.offsetX); if (k >= 0 && cfg.onClick) cfg.onClick(k); }); }
  idx(px) { const n = this.cfg.values.length; const k = Math.floor((px - this.L) / this.W * n); return k >= 0 && k < n ? k : -1; }
  draw() {
    const cfg = this.cfg, w = this.el.clientWidth, h = cfg.height || 170, dpr = devicePixelRatio || 1; if (!w) return;
    this.cv.width = w * dpr; this.cv.height = h * dpr; this.cv.style.height = h + 'px';
    const g = this.cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.L = 42; this.W = w - this.L - 6; const T = 6, H = h - T - 20;
    const vals = cfg.values; let lo = Math.min(0, ...vals.filter(isFinite)), hi = Math.max(0, ...vals.filter(isFinite)); if (cfg.yMax !== undefined) hi = cfg.yMax; if (cfg.yMin !== undefined) lo = cfg.yMin; if (hi === lo) hi = lo + 1;
    const yOf = v => T + (1 - (v - lo) / (hi - lo)) * H;
    g.font = '9.5px Verdana'; g.strokeStyle = '#1b2148'; g.fillStyle = '#c8c8c8'; g.textAlign = 'right'; g.textBaseline = 'middle';
    for (const v of niceTicks(lo, hi, 4)) { const y = Math.round(yOf(v)) + .5; g.beginPath(); g.moveTo(this.L, y); g.lineTo(w - 6, y); g.stroke(); g.fillText((cfg.yFmt || f0)(v), this.L - 5, y); }
    const n = vals.length, bw = this.W / n, gap = n > 60 ? 0 : 2;
    for (let k = 0; k < n; k++) { const v = vals[k]; if (!isFinite(v)) continue; const y = yOf(Math.max(lo, Math.min(hi, v))), y0 = yOf(0); g.fillStyle = cfg.color ? cfg.color(k, v) : '#3ecf5e'; g.fillRect(this.L + k * bw + gap / 2, Math.min(y, y0), Math.max(1, bw - gap), Math.max(1, Math.abs(y0 - y))); }
    g.fillStyle = '#c8c8c8'; g.textAlign = 'center'; g.textBaseline = 'top';
    const step = Math.ceil(n / Math.max(2, Math.floor(this.W / 55)));
    for (let k = 0; k < n; k += step) g.fillText(cfg.labels[k], this.L + (k + .5) * bw, h - 15);
    if (cfg.vline !== undefined) { const x = this.L + cfg.vline * bw; g.strokeStyle = '#fff'; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(x, T); g.lineTo(x, T + H); g.stroke(); g.setLineDash([]); }
  }
  hover(px, py) { const k = this.idx(px); if (k < 0) { this.tip.style.display = 'none'; return; } this.tip.innerHTML = this.cfg.tip(k); this.tip.style.display = 'block'; const tw = this.tip.offsetWidth; let l = px + 12; if (l + tw > this.el.clientWidth) l = px - tw - 12; this.tip.style.left = Math.max(0, l) + 'px'; this.tip.style.top = Math.max(0, py - 30) + 'px'; }
}

// ------------------------------------------------------------------ helpers
let mounts = [];
const mount = (id, fn) => { mounts.push([id, fn]); return `<div id="${id}"></div>`; };
function flushMounts() { const m = mounts; mounts = []; for (const [id, fn] of m) { const el = document.getElementById(id); if (el) fn(el); } }
const panel = (title, sub, body) => `<div class="panel"><h3>${title}${sub ? `<small>${sub}</small>` : ''}</h3><div class="pb">${body}</div></div>`;
const legend = items => `<div class="legend">${items.map(([n, c]) => `<span><i style="background:${c}"></i>${n}</span>`).join('')}</div>`;
function zoneMarkers() { const R = S.A.R; return R.stages.map(s => ({ i: s.a, label: s.name.split(' → ')[0] })).concat([{ i: R.endI, label: 'End' }]); }
function rampBands(alpha = .16) { return S.A.R.ramps.map(r => ({ a: r.a, b: r.b, color: r.slam ? `rgba(235,98,99,${alpha + .1})` : `rgba(0,168,136,${alpha})` })); }
function barCell(v, max, col, label) { const w = max > 0 ? Math.max(0, Math.min(100, Math.abs(v) / max * 100)) : 0; return `<div class="bar"><span style="width:${w}%;background:${col}"></span><em class="num">${label}</em></div>`; }
function sortable(tableEl, rows, cols, onRow) {
  let key = null, dir = -1; const at = new Map(rows.map((r, i) => [r, i])); // row -> index (indexOf per row was O(n²))
  const paint = () => {
    const rs = rows.slice(); if (key !== null) rs.sort((p, q2) => { const x = cols[key].v(p), y = cols[key].v(q2); return ((isFinite(x) ? x : -1e18) - (isFinite(y) ? y : -1e18)) * dir; });
    tableEl.innerHTML = `<thead><tr>${cols.map((c, k) => `<th class="${c.r ? 'r' : ''}" data-k="${k}" title="${esc(c.t || '')}">${c.h}${key === k ? (dir < 0 ? ' ▾' : ' ▴') : ''}</th>`).join('')}</tr></thead><tbody>${rs.map(r => `<tr class="hl" data-n="${at.get(r)}">${cols.map(c => `<td class="${c.r ? 'r num' : ''}">${c.f(r)}</td>`).join('')}</tr>`).join('')}</tbody>`;
  };
  tableEl.addEventListener('click', e => { const th = e.target.closest('th'); if (th) { const k = +th.dataset.k; if (key === k) dir = -dir; else { key = k; dir = -1; } paint(); return; } const tr = e.target.closest('tr[data-n]'); if (tr && onRow) onRow(rows[+tr.dataset.n]); });
  paint();
}
const ic = (t, bg) => `<span class="ic" style="${bg ? 'background:' + bg : ''}">${t}</span>`;

// ------------------------------------------------------------------ graph panel (top of every Tables view)
let GRAPH_ONLY = false;
// returns the graph a Tables view draws, so Timelines can show the same graph for the selected tab
function typeGraph(t) { GRAPH_ONLY = true; const keep = mounts.length; try { (V[t] || V.summary)(); } catch (e) { if (e && e.__graph) return e.__graph; throw e; } finally { GRAPH_ONLY = false; mounts.length = keep; } return null; }
function graphPanel(cfg) {
  if (GRAPH_ONLY) throw { __graph: cfg };
  const id = 'gp' + Math.random().toString(36).slice(2, 7);
  return `<div class="gpanel"><div class="gh"><span class="sp"></span>${S.range ? `<span>Range ${tfmt(relT(S.range[0]))} – ${tfmt(relT(S.range[1]))}</span><span class="dd" id="clr" style="color:#3db0ff">Clear</span>` : '<span style="color:#9aa">Drag across the graph to select a time range</span>'}</div>${cfg.legend ? legend(cfg.legend) : ''}<div class="gb">${mount(id, el => new TimeChart(el, cfg))}</div></div>`;
}
document.addEventListener('click', e => { if (e.target.id === 'clr') { S.range = null; renderAll(); } });

// ------------------------------------------------------------------ render
function renderAll() {
  readHashOnce();
  closeMenu(); gtip.style.display = 'none';
  const el = $('#content'); mounts = [];
  stopReplay();
  $('#rep').style.display = S.page ? 'none' : '';
  if (S.page) {
    let html = '';
    try { html = (PAGES[S.page.k] || PAGES.notfound)(S.page); } catch (err) { console.error(err); html = errPanel(err); }
    $('#filters').innerHTML = ''; el.innerHTML = html; flushMounts(); setDocTitle(); return;
  }
  if (LOADING && (!S.A || S.A.name !== LOADING)) { $('#content').innerHTML = '<div style="padding:40px;color:#aaa;text-align:center">Loading report…</div>'; return; }
  if (!S.A) { S.page = { k: 'home' }; history.replaceState(null, '', cleanUrl('home')); return renderAll(); }
  renderChrome();
  let html = '';
  try {
    if (S.mode === 'rankings') html = V.rankings();
    else if (S.mode === 'compare') html = V.compare();
    else if (S.mode === 'replay') html = window.THREE || LIBDONE.three ? V.replay() : waitLib('three');
    else if (S.view === 'timelines') html = V.timelines();
    else if (S.view === 'events') html = V.events();
    else if (S.view === 'queries') html = V.format();
    else html = (V[S.type] || V.summary)();
  } catch (err) { console.error(err); html = errPanel(err); }
  $('#filters').innerHTML = filterRow();
  el.innerHTML = html; flushMounts(); setDocTitle();
  if (!LIBP.three) (window.requestIdleCallback || setTimeout)(() => needLib('three')); // a report is open: get the 3D viewer ready
}
const errPanel = err => panel('Error', 'something went wrong showing this page', `<div style="margin-bottom:6px">Reload to try again. If it keeps happening, please <a href="https://github.com/etuckerman/KSFlogs/issues" target="_blank" rel="noopener">report it</a> with the details below.</div><pre style="white-space:pre-wrap;color:#999;font-size:11px;margin:0">${esc(err && (err.stack || err.message) || err)}</pre>`);
// browser tab / history title for the current page
const BASE_TITLE = document.title;
function setDocTitle() {
  const pg = S.page, L = { players: 'Rankings', maps: 'Maps', library: 'Logs', uploads: 'Upload logs', about: 'About', privacy: 'Privacy', notfound: 'Page not found' };
  let t = '';
  try {
    if (!pg) t = S.A ? `${S.A.meta.player} on ${S.A.map ? S.A.map.name : 'an unknown map'}` : '';
    else if (pg.k === 'map') { const m = MAPS.get(pg.map) || MAPS.get(String(pg.map).toLowerCase()); t = m ? (pg.pid ? pidName(pg.pid) + ' on ' : '') + m.name : 'Map not found'; }
    else if (pg.k === 'player') t = pidName(pg.pid);
    else t = L[pg.k] || '';
  } catch (e) { t = ''; }
  document.title = t ? t + ' · KSFlogs' : BASE_TITLE;
}
let hashRead = false; function readHashOnce() { if (!hashRead) { hashRead = true; readHash(); } }
function filterRow() {
  if (S.page || S.mode !== 'analyze') return '';
  const R = S.A.R, sg = R.segments[S.seg];
  return `<span class="dd" id="fSeg">${S.range ? 'Custom range' : esc(sg.kind === 'run' ? (S.A.map && !S.A.map.linear ? 'All Stages' : 'All Checkpoints') : sg.name)}</span>${S.range ? '<span class="dd" id="clr" style="color:#3db0ff">Clear range</span>' : ''}<span class="sp"></span><span style="color:#888">${esc(S.A.meta.player)} · ${esc(S.A.map ? S.A.map.name : 'unknown map')}</span>`;
}
document.addEventListener('click', e => { if (e.target.id === 'fSeg') segMenu(e.target); });

const V = {};
// ---------- Summary
// the result card: what a player sees after tabbing out of a run
function runCard(A) {
  if (GRAPH_ONLY || !A.map) return '';
  const P = A.parses, tp = P.time, t = A.ref ? A.ref.time : A.sum.ticks * 0.015, map = A.map;
  const fl = logFlag({ s: A.sum, map: map.name, time: t, file: A.name });
  const pid = runPid(A), mine = pid ? (idx().players.get(pid)?.runs || []).filter(r => r.map === map.name && r.file !== A.name.replace(/^.*\//, '') && !logFlag(r)) : [];
  const pb = mine.length ? Math.min(...mine.map(r => r.time)) : NaN;
  const pbTxt = !isFinite(pb) ? '<span style="color:#aaa">First log on this map</span>' : t < pb - 0.0005 ? `<span style="color:#2bdd66">New PB by ${f3(pb - t)}</span>` : t <= pb + 0.0005 ? '<span style="color:#2bdd66">Personal best</span>' : `<span style="color:#ff8a65">+${f3(t - pb)} off PB</span>`;
  const wrTxt = map.wr ? (t <= map.wr + 0.0005 ? '<span style="color:#e5cc80">World record</span>' : `<span style="color:#aaa">+${f3(t - map.wr)} to WR</span>`) : '';
  const names = A.R.stages.map(z => z.name);
  const chips = P.zones.map((z, k) => `<div class="rc-chip"${tipAttr(z.bad ? 'Splits can’t be compared for this log' : zoneTip(z, names[k] || 'Zone ' + (k + 1)))}><div style="color:${QCOL(z.p)}">${isFinite(z.p) ? Math.floor(z.p) : '–'}</div><span>${esc((names[k] || '').replace('Start → ', '').replace(' → ', '→'))}</span></div>`).join('');
  const beat = tp && isFinite(tp.logP) ? `Faster than ${Math.floor(tp.logP)}% of logged runs` : '';
  const prov = tp && tp.n < FEW ? ` <span style="color:#ffb100"${tipAttr(`This place is estimated from only ${tp.n} logged player${tp.n === 1 ? '' : 's'} below the top 20, so it will settle as more players upload.`)}>· provisional</span>` : '';
  return (fl ? `<div class="flagban ${fl.level}"><b>${fl.level === 'red' ? '⚑ Suspected cheat' : '! Bad or outdated log'}</b> · ${fl.why.map(esc).join(' · ')}. This log doesn’t count towards parses or rankings.</div>` : '') +
    `<div class="runcard"><div class="rc-main"${tipAttr(tp ? tp.tip : '')}><div class="rc-p${tp && tp.n < FEW ? ' few' : ''}" style="color:${QCOL(tp && tp.p)}">${tp && isFinite(tp.p) ? Math.floor(tp.p) : '—'}</div><div class="rc-l">parse</div></div>
      <div class="rc-mid"><div class="rc-t">${tfmt(t)} <span style="font-size:13px;font-weight:normal">${pbTxt}${wrTxt ? ' · ' + wrTxt : ''}</span></div><div class="rc-s">${tp ? `Leaderboard <b>${tp.rankTxt}</b> of ${tp.comp.toLocaleString()} players${prov} · ` : ''}${(() => { const pr = playerRank({ map: map.name, time: t, pid }); return `<b>#${pr.rank}</b> of ${pr.of} players on KSFlogs · `; })()}${beat}</div>
      <div class="rc-chips">${chips}</div></div>
      <div class="rc-side"><div${tipAttr(skillTip(P.sk))}><span>Skill</span><b style="color:${QCOL(P.skill)}">${isFinite(P.skill) ? Math.floor(P.skill) : '—'}</b></div><div${tipAttr(metricTip(METRICS[0], P.metrics.sync))}><span>Sync</span><b style="color:${QCOL(P.metrics.sync.p)}">${pc(P.metrics.sync.v)}</b></div><div${tipAttr(metricTip(METRICS.find(m => m.k === 'impMed'), P.metrics.impMed))}><span>Boarding</span><b style="color:${QCOL(P.metrics.impMed.p)}">${isFinite(P.metrics.impMed.v) ? f1(P.metrics.impMed.v) + '°' : '—'}</b></div></div></div>`;
}
V.summary = () => {
  const A = S.A, R = A.R, T = R.T, [a, b] = cur(), s = R.stats(a, b), P = A.parses, bud = s.budget;
  const gains = [['Gravity (height → speed)', bud.gravity, C.s1, 'GRV'], ['Air strafing', bud.airGain, '#3ecf5e', 'AIR'], ['Ramp strafing', bud.rampGain, C.s3, 'RMP'], ['Boosters / pushes', bud.push, C.s7, 'PSH']].filter(x => x[1] > 0);
  const spent = [['Boarding ramps (clean)', bud.boarding, C.s3, 'BRD'], ['Riding ramps (surface clip)', bud.riding, C.s3, 'RID'], ['Steering into ramps', bud.steer, C.s4, 'STR'], ['sv_maxvelocity cap (' + R.maxvel + '/axis)', bud.cap, '#777', 'CAP'], ['Teleports', bud.teleport, C.s7, 'TP']].filter(x => Math.abs(x[1]) > 1);
  const lost = [['Ramp seams & multi-plane hits', bud.seam, C.s5, 'SEM'], ['Slammed boards', bud.slam, C.s8, 'SLM'], ['Air strafe errors', bud.airErr, C.s2, 'AIR'], ['Ramp strafe errors', bud.rampErr, C.s3, 'RMP'], ['Walls & ceilings', bud.wall, C.s8, 'WAL'], ['Ground friction', bud.ground, C.s4, 'GND']].filter(x => x[1] < -1);
  const table = (rows, sign) => { const sum = rows.reduce((p, x) => p + Math.abs(x[1]), 0) || 1, mx = Math.max(1, ...rows.map(x => Math.abs(x[1]))); return `<table><thead><tr><th>Name</th><th>Amount</th><th class="r">%</th></tr></thead><tbody>${rows.map(([n, v, c, t]) => `<tr><td>${ic(t)}<span class="ab">${n}</span></td><td style="width:58%">${barCell(v, mx, c, (v > 0 ? '+' : '') + kE(v))}</td><td class="r num">${pc(Math.abs(v) / sum)}</td></tr>`).join('') || '<tr><td colspan=3 style="color:#777">None</td></tr>'}</tbody></table>`; };
  const pm = P.metrics, tp = P.time;
  const kp = (l, v, d, p, tip) => `<div${tipAttr(tip)}><div class="l">${l}</div><div class="v num" style="color:${isFinite(p) ? QCOL(p) : '#fff'}">${v}</div><div class="d">${d}${isFinite(p) ? ` · parse ${Math.floor(p)}` : ''}</div></div>`;
  const mt = k => { const m = METRICS.find(x => x.k === k); return m ? metricTip(m, pm[k]) : ptip('Average Speed Performance Comparison', pm.avg.p, pm.avg.scope, pm.avg.n); };
  return runCard(A) + (A.map && !isMe(runPid(A)) ? meStrip(A.map, A.ref ? A.ref.time : A.sum.ticks * 0.015) : '') + graphPanel({ a, b, height: 190, yLabel: 'Speed (u/s)', markers: zoneMarkers(), bands: rampBands(), legend: [['Horizontal speed', C.s1], ['3D speed', C.s2], ['Run energy (speed + height)', '#e5cc80'], ...(nearCeil(R) ? [['Maxvel ceiling', '#ff6b6b']] : []), ['Ramp contact', 'rgba(0,168,136,.6)'], ['Slammed board', 'rgba(235,98,99,.7)']], series: [{ name: 'Run energy', color: '#e5cc80', get: i => T.Eu[i], width: 1 }, ...(nearCeil(R) ? [{ name: 'Maxvel ceiling', color: '#ff6b6b', get: () => R.capCeil, width: 0.8 }] : []), { name: '3D speed', color: C.s2, get: i => T.spd3[i], width: 1.2 }, { name: 'Horizontal', color: C.s1, get: i => T.spd[i], fill: true }] }) +
  `<div class="kp">
    ${S.range || R.segments[S.seg].kind !== 'run' ? kp('Time', tfmt(s.time), `${s.ticks} ticks`, NaN) : kp('Time', tfmt(s.time), tp && tp.note ? esc(tp.note) : `${s.ticks} ticks`, tp && tp.p, tp && tp.tip)}
    ${kp('Avg speed', f0(s.avgSpd), `u/s · ${f1(s.avgSpd * .015)} units/tick`, pm.avg.p, mt('avg'))}
    ${kp('Sync', pc(s.sync), 'mouse with key', pm.sync.p, mt('sync'))}
    ${kp('Strafe angle %', pc(s.accuracy), 'ticks in the gain window', pm.acc.p, mt('acc'))}
    ${kp('Gain', pc(s.airEff), `${f1(s.airUseV)} of ${f1(s.airOptV)} u/s possible`, pm.airEff.p, mt('airEff'))}
    ${kp('Strafe angle error', f3(s.angDev) + '°', `${pc(s.overPct)} over-turned`, pm.angDev.p, mt('angDev'))}
    ${kp('Boarding angle', f1(A.sum.impMed) + '°', `${A.sum.boards} boards · ${A.sum.slams} slams`, pm.impMed.p, mt('impMed'))}
    ${kp('Top speed', f0(s.maxSpd3), `3D · map maxvel ${R.maxvel}/axis`, NaN)}
  </div>
  <div class="grid3">
    ${panel('Speed Gained', 'kinetic energy ½v² added', table(gains))}
    ${panel('Speed Spent', 'unavoidable: boarding, riding, cap', table(spent))}
    ${panel('Speed Lost', 'avoidable: seams, slams, errors, walls', table(lost))}
  </div>
  ${panel(A.map && !A.map.linear ? 'Stages' : 'Checkpoints', 'hover a parse for the comparison · click a row to focus that zone', '<div class="scroll"><table id="t-z"></table></div>')}
  <div class="grid2">
    ${panel('Biggest losses', 'largest avoidable speed losses', '<table id="t-d"></table>')}
    ${panel('Parses', 'hover a parse for the comparison', '<table id="t-p"></table>')}
  </div>` + mount('m-sum', () => {
    const zrows = R.stages.map((z, k) => Object.assign({ z, k }, R.stats(z.a, z.b), { pz: P.zones[k] || {} }));
    sortable($('#t-z'), zrows, [
      { h: 'Zone', f: r => `${ic(A.map && !A.map.linear ? 'S' + r.z.index : 'CP')}<span class="ab">${esc(r.z.name)}</span>`, v: r => r.k },
      { h: 'Parse', r: 1, f: r => parseCell(r.pz.p, r.pz.n !== undefined ? zoneTip(r.pz, r.z.name) : ''), v: r => r.pz.p }, { h: 'Time', r: 1, f: r => tfmt(r.time), v: r => r.time },
      { h: 'Best', r: 1, f: r => isFinite(r.pz.best) ? `<span${tipAttr(r.pz.bestBy ? 'Held by ' + esc(r.pz.bestBy.player) : '')}>${tfmt(r.pz.best * .015)}</span>` : '—', v: r => r.pz.best },
      { h: 'Entry u/s', r: 1, f: r => f0(r.v0), v: r => r.v0 }, { h: 'Exit u/s', r: 1, f: r => f0(r.v1), v: r => r.v1 },
      { h: 'Sync', r: 1, f: r => pc(r.sync), v: r => r.sync }, { h: 'Angle %', r: 1, f: r => pc(r.accuracy), v: r => r.accuracy }, { h: 'Losses', r: 1, f: r => r.losses.length, v: r => r.losses.length }
    ], r => { S.seg = R.segments.findIndex(x => x.a === r.z.a && x.b === r.z.b); S.range = null; renderAll(); });
    const bigLoss = s.losses.slice().sort((p, q2) => (q2.v0 - q2.v1) - (p.v0 - p.v1)).slice(0, 8);
    sortable($('#t-d'), bigLoss, [{ h: 'Name', f: r => `${ic('▼', '#5a1c1c')}<span class="ab">${esc(r.kind)}</span>`, v: () => 0 }, { h: 'Time', r: 1, f: r => mmss(relT(r.i)) + '.' + String(Math.floor((relT(r.i) % 1) * 1000)).padStart(3, '0'), v: r => r.i }, { h: 'Speed', r: 1, f: r => f0(r.v0) + ' → ' + f0(r.v1), v: r => r.v1 }, { h: 'Δ', r: 1, f: r => `<span class="${r.v1 < r.v0 ? 'neg' : 'pos'}">${sgn(r.v1 - r.v0, f0)}</span>`, v: r => r.v1 - r.v0 }], r => { S.cursor = r.i; setMode('replay'); });
    const prow = METRICS.map(m => ({ m, x: P.metrics[m.k] }));
    sortable($('#t-p'), prow, [{ h: 'Metric', f: r => `<span title="${esc(r.m.d)}">${r.m.n}</span>`, v: () => 0 }, { h: 'Parse', r: 1, f: r => parseCell(r.x.p, metricTip(r.m, r.x)), v: r => r.x.p }, { h: 'Value', r: 1, f: r => r.m.f(r.x.v), v: r => r.x.v }]);
  });
};
// ---------- Speed gained / lost (Damage Done / Damage Taken)
function perSecond(fn) { const R = S.A.R, [a, b] = cur(), pts = []; let acc = 0, i0 = a; for (let i = a + 1; i <= b; i++) { acc += fn(i); if (i - i0 >= 33 || i === b) { pts.push([(i0 + i) >> 1, acc / ((i - i0) * .015) / 1000]); acc = 0; i0 = i; } } return pts; }
V.gained = () => {
  const R = S.A.R, T = R.T, F = R.rec.frames, [a, b] = cur(), s = R.stats(a, b), bud = s.budget;
  const rows = [
    { n: 'Gravity (height → speed)', t: 'GRV', v: bud.gravity, c: C.s1, d: 'Potential energy converted as you drop' },
    { n: 'Air strafing (gains)', t: 'AIR', v: bud.airGain, c: '#3ecf5e', d: 'AirAccelerate adding speed in free air' },
    { n: 'Ramp strafing (gains)', t: 'RMP', v: bud.rampGain, c: C.s3, d: 'Strafing that added speed through the ramp clip' },
    { n: 'Boosters / pushes', t: 'PSH', v: bud.push, c: C.s7, d: 'trigger_push, boosters, base velocity' }
  ].filter(r => r.v > 0);
  const sum = rows.reduce((p, r) => p + r.v, 0), mx = Math.max(1, ...rows.map(r => r.v));
  return graphPanel({ a, b, height: 170, yLabel: 'k u²/s² per s', zero: true, markers: zoneMarkers(), legend: [['Gravity', C.s1], ['Strafing', '#3ecf5e']], series: [{ name: 'Gravity', color: C.s1, bars: true, bw: 5, points: () => perSecond(i => -R.opt.gravity * (F.z[i] - F.z[i - 1])), get: () => NaN }, { name: 'Strafing', color: '#3ecf5e', bars: true, bw: 3, points: () => perSecond(i => T.kind[i] === 0 ? Math.max(0, T.dEacc[i]) : (T.kind[i] === 1 && !isNaN(T.eff[i]) ? Math.max(0, T.act[i]) : 0)), get: () => NaN }] }) +
    panel('Speed Gained', `${kE(sum)} kinetic energy added · ${tfmt(s.time)}`, `<table><thead><tr><th>Name</th><th>Amount</th><th class="r">Per second</th><th class="r">%</th></tr></thead><tbody>${rows.map(r => `<tr><td title="${esc(r.d)}">${ic(r.t)}<span class="ab">${r.n}</span></td><td style="width:55%">${barCell(r.v, mx, r.c, kE(r.v) + ' · ' + pc(r.v / sum))}</td><td class="r num">${kE(r.v / Math.max(.015, s.time))}</td><td class="r num">${pc(r.v / sum)}</td></tr>`).join('')}</tbody></table><div class="note">Energy is ½v² (u²/s²). Speed itself isn't additive across sources, energy is — a 3500/axis maxvel cap lets you hold √2·3500 ≈ 4950 u/s horizontally, so caps are booked as energy too, never as speed loss.</div>`);
};
V.lost = () => {
  const R = S.A.R, T = R.T, [a, b] = cur(), s = R.stats(a, b), bud = s.budget;
  const rows = [
    { n: 'Ramp seams & multi-plane hits', t: 'SEM', v: bud.seam, c: C.s5, d: 'Bumps where two brushes meet (rampbug family)', cls: 'lost' },
    { n: 'Slammed boards (excess)', t: 'SLM', v: bud.slam, c: C.s8, d: `Board energy beyond a clean ≤${R.opt.slamDeg}° landing`, cls: 'lost' },
    { n: 'Air strafe errors', t: 'AIR', v: bud.airErr, c: C.s2, d: 'Ticks where the wish angle was outside the gain window', cls: 'lost' },
    { n: 'Ramp strafe errors', t: 'RMP', v: bud.rampErr, c: C.s3, d: 'Input that cost energy through the clip', cls: 'lost' },
    { n: 'Walls & ceilings', t: 'WAL', v: bud.wall, c: C.s8, cls: 'lost' }, { n: 'Ground friction', t: 'GND', v: bud.ground, c: C.s4, cls: 'lost' },
    { n: 'Ladders (part of the map)', t: 'LAD', v: bud.ladder, c: '#3a6b62', d: 'On a ladder your keys set your speed directly; grabbing one stops you. How well you climbed and left it is in the coach.', cls: 'spent' }, { n: 'Landing on slopes & floors (part of the map)', t: 'LND', v: bud.floor, c: '#3a6b62', d: 'Slopes and autobhop floors are built into KSF maps: touching them is how the map is meant to be ridden. How well you used them is in the coach.', cls: 'spent' }, { n: 'Boarding ramps (clean, required)', t: 'BRD', v: bud.boarding, c: '#3a6b62', cls: 'spent' }, { n: 'Riding ramps (surface clip)', t: 'RID', v: bud.riding, c: '#3a6b62', cls: 'spent' },
    { n: 'Steering into ramps', t: 'STR', v: bud.steer, c: '#7a6420', cls: 'spent' }, { n: `sv_maxvelocity cap (${R.maxvel}/axis)`, t: 'CAP', v: bud.cap, c: '#555', cls: 'spent' }, { n: 'Teleports', t: 'TP', v: bud.teleport, c: '#555', cls: 'spent' }
  ].filter(r => r.v < -1);
  const mx = Math.max(1, ...rows.map(r => -r.v)), lostSum = rows.filter(r => r.cls === 'lost').reduce((p, r) => p - r.v, 0);
  return graphPanel({ a, b, height: 170, yLabel: 'k u²/s² per s', zero: true, markers: zoneMarkers(), legend: [['Avoidable loss', C.s8]], series: [{ name: 'Loss', color: C.s8, bars: true, bw: 4, points: () => perSecond(i => { const k = T.kind[i]; if (k === 0) return Math.min(0, T.dEacc[i]); if (k === 5 && T.sub[i] !== 2) return Math.min(0, T.dEtot[i]); if (k === 1 && T.board[i]) return -T.slamE[i]; if (k === 3 || k === 4 || k === 7) return T.dEclip[i]; return 0; }), get: () => NaN }] }) +
    panel('Speed Lost', `${kE(lostSum)} avoidable · spent items are required to surf and are not counted against you`, `<table><thead><tr><th>Name</th><th>Type</th><th>Amount</th><th class="r">Speed equiv.</th></tr></thead><tbody>${rows.map(r => `<tr><td title="${esc(r.d || '')}">${ic(r.t)}<span class="ab">${r.n}</span></td><td style="color:${r.cls === 'lost' ? '#ff6b6b' : '#8aa'}">${r.cls === 'lost' ? 'Avoidable' : 'Required'}</td><td style="width:50%">${barCell(-r.v, mx, r.c, kE(r.v))}</td><td class="r num">${f0(-r.v / Math.max(1, s.avgSpd))} u/s</td></tr>`).join('')}</tbody></table><div class="note">“Speed equiv.” = energy ÷ your average speed: roughly how many u/s that energy is worth at your pace.</div>`);
};
// ---------- Strafes (Casts)
V.strafes = () => {
  const R = S.A.R, [a, b] = cur(), st = R.stats(a, b), list = st.strafes;
  const gpts = () => list.map(x => [x.a, isFinite(x.eff) ? Math.max(-1, x.eff) * 100 : NaN]);
  return graphPanel({ a, b, height: 160, yLabel: 'Strafe eff. %', yMin: -100, yMax: 100, yFmt: v => v + '%', markers: zoneMarkers(), legend: [['Each bar = one strafe (key press), coloured by efficiency', '#3ecf5e']], series: [{ name: 'Strafe eff', color: '#3ecf5e', bars: true, bw: 5, points: gpts, colorOf: (i, v) => QCOL(v), get: () => NaN }] }) +
    panel('Strafes', `${list.length} strafes · ${f1(list.length / Math.max(.015, st.time))}/s · click a row to zoom`, '<div class="scroll"><table id="t-s"></table></div>') + mount('m-s', () => sortable($('#t-s'), list, [
      { h: 'Name', f: r => `${ic(r.dir < 0 ? 'A' : 'D', r.dir < 0 ? '#1d4f7a' : '#7a4a1d')}<span class="ab">Strafe ${r.dir < 0 ? 'left (A)' : 'right (D)'} #${r.id}</span>`, v: r => r.id },
      { h: 'Time', r: 1, f: r => tfmt(relT(r.a)), v: r => r.a }, { h: 'Ticks', r: 1, f: r => r.ticks, v: r => r.ticks },
      { h: 'Speed', r: 1, f: r => f0(r.v0) + ' → ' + f0(r.v1), v: r => r.v1 }, { h: 'Δ', r: 1, f: r => `<span class="${r.gain < 0 ? 'neg' : 'pos'}">${sgn(r.gain)}</span>`, v: r => r.gain },
      { h: 'Gain / best', r: 1, f: r => `${sgn(r.gainV, f2)} / ${f2(r.optV)}`, v: r => r.gainV },
      { h: 'Eff.', r: 1, f: r => `<span style="color:${QCOL(r.eff * 100)}">${isFinite(r.eff) && r.eff < -1 ? '&lt;−100%' : pc(r.eff)}</span>`, v: r => r.eff },
      { h: 'Sync', r: 1, f: r => pc(r.sync), v: r => r.sync }, { h: 'Angle %', r: 1, f: r => pc(r.accuracy), v: r => r.accuracy },
      { h: 'Angle err', r: 1, f: r => f2(r.angDev) + '°', v: r => r.angDev }, { h: 'Yaw spd', r: 1, f: r => pc(r.yawRatio), v: r => r.yawRatio },
      { h: 'Turn', r: 1, f: r => f1(Math.abs(r.turn)) + '°', v: r => Math.abs(r.turn) }, { h: 'Mouse', r: 1, f: r => f0(r.mouse), v: r => r.mouse }, { h: 'On ramp', r: 1, f: r => pc(r.rampPct), v: r => r.rampPct }
    ], r => setRange(Math.max(0, r.a - 10), Math.min(R.rec.n - 1, r.b + 10))));
};
// ---------- Ramps & boarding
V.ramps = () => {
  const R = S.A.R, [a, b] = cur(), list = R.ramps.filter(r => r.a >= a && r.b <= b), boards = list.filter(r => !r.reboard);
  const imp = boards.map(r => r.impact);
  const hist = new Array(21).fill(0); imp.forEach(v => hist[Math.min(20, Math.floor(v))]++);
  return graphPanel({ a, b, height: 170, yLabel: '3D speed', markers: zoneMarkers(), bands: rampBands(.22), legend: [['3D speed', C.s2], ['Ramp contact (clean board)', 'rgba(0,168,136,.7)'], ['Slammed board', 'rgba(235,98,99,.8)']], series: [{ name: '3D speed', color: C.s2, get: i => R.T.spd3[i] }] }) +
    `<div class="grid2">${panel('Approach vs. ramp angle', 'each new ramp: the angle you were falling at vs. the ramp’s own slope along your heading', mount('c-r1', el => new Bars(el, { height: 190, values: boards.map(r => r.approachPitch - r.surfacePitch), labels: boards.map(r => '#' + r.id), yFmt: v => v + '°', color: (k, v) => boards[k].slam ? C.s8 : Math.abs(v) < 4 ? '#3ecf5e' : C.s4, tip: k => { const r = boards[k]; return `<b>Ramp #${r.id}</b> slope ${f1(r.slope)}°<br>you fell at ${f1(r.approachPitch)}° · ramp drops ${f1(r.surfacePitch)}° along your heading<br>impact ${f2(r.impact)}° · board cost ${f1(r.boardV)} u/s${r.slam ? ' · <span style="color:#ff6b6b">SLAM</span>' : ''}`; }, onClick: k => setRange(Math.max(0, boards[k].a - 30), boards[k].b + 10) })))}
    ${panel('Impact angle distribution', `angle between your velocity and the ramp surface on contact · slam threshold ${R.opt.slamDeg}°`, mount('c-r2', el => new Bars(el, { height: 190, values: hist, labels: hist.map((_, k) => k === 20 ? '20+' : k + '°'), vline: R.opt.slamDeg, color: k => k >= R.opt.slamDeg ? C.s8 : '#3ecf5e', tip: k => `${k}–${k + 1}°: ${hist[k]} boards` })))}</div>` +
    panel('Ramps', `${list.length} contact sessions · ${boards.length} boards · ${boards.filter(r => r.slam).length} slams · slope from the surface normal recovered off ClipVelocity each tick`, '<div class="scroll"><table id="t-r"></table></div>') + mount('m-r', () => sortable($('#t-r'), list, [
      { h: 'Name', f: r => `${ic(r.reboard ? 'RE' : 'BD', r.slam ? '#6a1f1f' : '#1f5a4f')}<span class="ab">Ramp #${r.id}${r.reboard ? ' (next face)' : ''}</span>`, v: r => r.id },
      { h: 'Time', r: 1, f: r => tfmt(relT(r.a)), v: r => r.a }, { h: 'Ticks', r: 1, f: r => r.ticks, v: r => r.ticks }, { h: 'Slope', r: 1, f: r => f1(r.slope) + '°', v: r => r.slope },
      { h: 'Approach', r: 1, t: 'Velocity descent angle at contact', f: r => f1(r.approachPitch) + '°', v: r => r.approachPitch },
      { h: 'Ramp along heading', r: 1, t: 'How steeply the ramp drops along your travel direction', f: r => f1(r.surfacePitch) + '°', v: r => r.surfacePitch },
      { h: 'Impact', r: 1, f: r => `<span style="color:${r.slam ? '#ff6b6b' : r.impact < 3 ? '#3ecf5e' : '#ddd'}">${f2(r.impact)}°</span>`, v: r => r.impact },
      { h: 'Heading', r: 1, t: '90° = riding along the ramp, 0° = straight into it', f: r => f0(r.headingVsFall) + '°', v: r => r.headingVsFall },
      { h: 'Board cost', r: 1, f: r => f1(r.boardV) + ' u/s', v: r => r.boardV },
      { h: 'Entry → exit', r: 1, f: r => f0(r.v0) + ' → ' + f0(r.v1), v: r => r.v1 - r.v0 }, { h: 'Δ', r: 1, f: r => `<span class="${r.v1 < r.v0 ? 'neg' : 'pos'}">${sgn(r.v1 - r.v0, f0)}</span>`, v: r => r.v1 - r.v0 },
      { h: 'Sync', r: 1, f: r => pc(r.sync), v: r => r.sync }, { h: 'Steer cost', r: 1, f: r => f2(r.steerV) + ' u/s', v: r => r.steerV }
    ], r => setRange(Math.max(0, r.a - 30), Math.min(R.rec.n - 1, r.b + 10))));
};
// ---------- Angles
V.angles = () => {
  const R = S.A.R, T = R.T, F = R.rec.frames, [a, b] = cur(), st = R.stats(a, b), uy = R.yawUnit;
  const win = i => T.kind[i] === 0 && isFinite(T.ang[i]) ? Math.asin(Math.min(1, 30 / Math.max(30, Math.hypot(F.vx[i - 1], F.vy[i - 1])))) * 180 / Math.PI : NaN;
  const bins = new Array(61).fill(0); let nb = 0; for (let i = a + 1; i <= b; i++) if (T.kind[i] === 0 && isFinite(T.angDev[i])) { bins[Math.max(0, Math.min(60, Math.round(T.angDev[i] / .1) + 30))]++; nb++; }
  return graphPanel({ a, b, height: 210, yLabel: 'Angle error', markers: zoneMarkers(), yMin: -2, yMax: 2, yFmt: v => v.toFixed(1) + '°', area: { lo: i => -win(i), hi: win, color: 'rgba(43,221,102,.22)' }, legend: [['Angle error vs optimal (air 90°, ramps solved through the clip)', C.s2], ['Gain window ±asin(30/v)', 'rgba(43,221,102,.7)']], series: [{ name: 'Angle error', color: C.s2, get: i => T.angDev[i], width: 1.2, fmt: v => f3(v) + '°' }], extra: i => `<div style="color:#aaa">angle ${f3(T.ang[i])}° · optimal ${f3(T.angOpt[i])}° · gain ${sgn(T.gainV[i], f3)} / ${f3(T.optV[i])} u/s</div>` }) +
    `<div class="grid2">${panel('Yaw speed vs. ideal', 'turn rate per tick against atan(30/v), the rate that holds exactly 90°', mount('c-a2', el => new TimeChart(el, { a, b, height: 200, yMin: 0, yFmt: v => v.toFixed(2) + '°', series: [{ name: 'Ideal', color: '#3ecf5e', get: i => T.kind[i] === 0 ? T.idealDyaw[i] : NaN, fmt: v => f3(v) + '°' }, { name: 'Yours', color: C.s2, get: i => T.smE[i] !== 0 && T.kind[i] !== 2 ? Math.abs(T.dyaw[i]) : NaN, width: 1.1, fmt: v => f3(v) + '°' }], extra: i => uy ? `<div style="color:#aaa">${f0(Math.abs(T.mouse[i]))} counts moved · ${f0(T.idealDyaw[i] / uy)} needed</div>` : '' })) + legend([['Ideal |Δyaw|', '#3ecf5e'], ['Your |Δyaw|', C.s2]]))}
    ${panel('Angle error distribution', `${nb} air ticks · 0.1° bins · mean |err| ${f3(st.angDev)}° · ${pc(st.overPct)} over-turned`, mount('c-a3', el => new Bars(el, { height: 200, values: bins, labels: bins.map((_, k) => ((k - 30) / 10).toFixed(1)), vline: 30.5, color: k => Math.abs(k - 30) <= 2 ? '#3ecf5e' : k > 30 ? C.s2 : C.s1, tip: k => `${((k - 30) / 10).toFixed(1)}°: ${bins[k]} ticks` })))}</div>` +
    panel('How “optimal” is defined', '', `<div style="max-width:900px;line-height:1.6">CS:S <code>CGameMovement::AirAccelerate</code>: addspeed = min(wishspeed, 30) − v·ŵ; the velocity gains min(150·wishspeed·0.015, addspeed) along ŵ. Energy changes by ½(900 − d²) with d = v·ŵ, so the best wish direction is exactly perpendicular to velocity (+30²/2v u/s per tick) and you only gain inside 90° ± asin(30/v) — ±0.86° at 2000 u/s, ±0.49° at 3500 u/s. On a ramp the accelerated velocity is clipped by <code>ClipVelocity</code>; the surface normal is recovered from each tick and the best angle is searched through that clip. Every free-air tick in KSF replays reproduces exactly under this model using the view angles of tick n and the keys of tick n−1.</div>`);
};
// ---------- Losses
V.losses = () => {
  const R = S.A.R, [a, b] = cur(), list = R.losses.filter(l => l.i >= a && l.i <= b);
  const slams = R.ramps.filter(r => r.slam && r.a >= a && r.b <= b).map(r => ({ i: r.a, kind: 'Slammed board', v0: R.T.spd3[r.a - 1], v1: R.T.spd3[r.a], ticks: 1, note: `impact ${f2(r.impact)}°` }));
  const all = list.concat(slams).sort((p, q2) => p.i - q2.i);
  return graphPanel({ a, b, height: 170, yLabel: '3D speed', markers: all.slice(0, 60).map(l => ({ i: l.i, label: '' })), series: [{ name: '3D speed', color: C.s2, get: i => R.T.spd3[i] }] }) +
    panel('Speed losses', `${all.length} events — click to open in the replay`, '<div class="scroll"><table id="t-l"></table></div>') + mount('m-l', () => sortable($('#t-l'), all, [
      { h: 'Name', f: r => `${ic('▼', '#5a1c1c')}<span class="ab">${esc(r.kind)}</span>`, v: () => 0 }, { h: 'Time', r: 1, f: r => tfmt(relT(r.i)), v: r => r.i }, { h: 'Tick', r: 1, f: r => r.i, v: r => r.i },
      { h: 'Speed', r: 1, f: r => f0(r.v0) + ' → ' + f0(r.v1), v: r => r.v1 }, { h: 'Δ', r: 1, f: r => `<span class="${r.v1 < r.v0 ? 'neg' : 'pos'}">${sgn(r.v1 - r.v0, f1)}</span>`, v: r => r.v1 - r.v0 }, { h: 'Note', f: r => esc(r.note || (r.ticks > 1 ? r.ticks + ' ticks' : '')), v: () => 0 }
    ], r => { S.cursor = r.i; setMode('replay'); }));
};
// ---------- Resources
V.resources = () => {
  const R = S.A.R, T = R.T, F = R.rec.frames, [a, b] = cur();
  const KE = i => .5 * T.spd3[i] ** 2, PE = i => R.opt.gravity * (F.z[i] - F.z[R.startI]);
  return graphPanel({ a, b, height: 190, yLabel: 'u/s', markers: zoneMarkers(), bands: rampBands(), legend: [['Horizontal', C.s1], ['3D', C.s2], ['Run energy (speed + height)', '#e5cc80'], ...(nearCeil(R) ? [['Maxvel ceiling', '#ff6b6b']] : [])], series: [{ name: 'Horizontal', color: C.s1, get: i => T.spd[i] }, { name: '3D', color: C.s2, get: i => T.spd3[i], width: 1.1 }, { name: 'Run energy', color: '#e5cc80', get: i => T.Eu[i], width: 1.1 }, ...(nearCeil(R) ? [{ name: 'Maxvel ceiling', color: '#ff6b6b', get: () => R.capCeil, width: 0.8 }] : [])], extra: i => `<div style="color:#aaa">${f2(T.spd3[i] * .015)} units/tick · vx ${f0(F.vx[i])} vy ${f0(F.vy[i])} vz ${f0(F.vz[i])}</div>` }) + graphPanel({ a, b, height: 150, yLabel: 'Energy (units)', markers: zoneMarkers(), bands: rampBands(), legend: [['Energy, as KSF shows it', '#3db0ff']], series: [{ name: 'Energy', color: '#3db0ff', get: i => T.Ek[i], width: 1.2 }], extra: i => `<div style="color:#aaa">speed²/2g ${f0(T.spd3[i] ** 2 / (2 * (R.opt.gravity || 800)))} + height ${f0(T.Ek[i] - T.spd3[i] ** 2 / (2 * (R.opt.gravity || 800)))} above the zone exit or last jump</div>` }) +
    panel('Energy', 'kinetic ½v², potential g·Δz and their sum (thousands of u²/s²) — the total only drops to walls, seams, slams and the velocity cap', mount('c-e', el => new TimeChart(el, { a, b, height: 200, yFmt: kE, markers: zoneMarkers(), series: [{ name: 'Kinetic', color: C.s2, get: KE, fmt: kE }, { name: 'Potential', color: C.s1, get: PE, fmt: kE }, { name: 'Total', color: '#eee', get: i => KE(i) + PE(i), fmt: kE, width: 1.1 }] })) + legend([['Kinetic', C.s2], ['Potential', C.s1], ['Total', '#eee']])) +
    panel('Velocity per axis', `sv_maxvelocity clamps each axis at ±${R.maxvel} separately`, mount('c-v', el => new TimeChart(el, { a, b, height: 190, zero: true, area: { lo: () => -R.maxvel, hi: () => R.maxvel, color: 'rgba(255,255,255,.02)' }, series: [{ name: 'vx', color: C.s1, get: i => F.vx[i] }, { name: 'vy', color: C.s2, get: i => F.vy[i] }, { name: 'vz', color: C.s7, get: i => F.vz[i] }] })) + legend([['vx', C.s1], ['vy', C.s2], ['vz', C.s7]])) +
    panel('Height', '', mount('c-h', el => new TimeChart(el, { a, b, height: 150, markers: zoneMarkers(), bands: rampBands(), series: [{ name: 'z', color: C.s7, get: i => F.z[i] }] })));
};
// ---------- Inputs table
const KEYS = () => { const IN = KSF.IN; return [['W', IN.FORWARD, 'W', '#c9a227'], ['A', IN.MOVELEFT, 'A', '#3db0ff'], ['S', IN.BACK, 'S', '#c9a227'], ['D', IN.MOVERIGHT, 'D', '#ff8a3d'], ['Crouch', IN.DUCK, 'CTL', '#9887ef'], ['Jump', IN.JUMP, 'SPC', '#3ecf5e'], ['+left', IN.LEFT, '◀', '#00a888'], ['+right', IN.RIGHT, '▶', '#00a888'], ['Attack (M1)', IN.ATTACK, 'M1', '#eb6263'], ['Attack2 (M2)', IN.ATTACK2, 'M2', '#eb6263'], ['Use (E)', IN.USE, 'E', '#e24d8b'], ['Walk (Shift)', IN.SPEED, 'SH', '#aaa'], ['Reload (R)', IN.RELOAD, 'R', '#aaa']]; };
V.inputs = () => {
  const R = S.A.R, F = R.rec.frames, T = R.T, [a, b] = cur();
  const rows = KEYS().map(([n, m, t, c]) => { let held = 0, presses = 0, longest = 0, run = 0; for (let i = a; i <= b; i++) { if (F.buttons[i] & m) { held++; run++; if (i === a || !(F.buttons[i - 1] & m)) presses++; longest = Math.max(longest, run); } else run = 0; } return { n, t, c, held, presses, longest }; });
  let mL = 0, mR = 0, mU = 0, mD = 0; for (let i = a + 1; i <= b; i++) { const mx = T.mouse[i]; if (mx > 0) mR += mx; else mL -= mx; const dp = F.pitch[i] - F.pitch[i - 1]; if (R.yawUnit) { if (dp > 0) mD += dp / R.yawUnit; else mU -= dp / R.yawUnit; } }
  const mx = Math.max(1, ...rows.map(r => r.held));
  return panel('Casts by key', 'every tracked button press — switch to Timelines for the per-press view', `<table><thead><tr><th>Name</th><th>Casts</th><th class="r">Ticks held</th><th class="r">Avg hold</th><th class="r">Longest</th></tr></thead><tbody>${rows.map(r => `<tr><td>${ic(r.t, r.c + '55')}<span class="ab">${r.n}</span></td><td style="width:45%">${barCell(r.presses, Math.max(1, ...rows.map(x => x.presses)), r.c, String(r.presses))}</td><td class="r num">${r.held}</td><td class="r num">${r.presses ? f1(r.held / r.presses) : '—'}</td><td class="r num">${r.longest}</td></tr>`).join('')}
    <tr><td>${ic('◐')}<span class="ab">Mouse left / right</span></td><td>${barCell(mL, mL + mR, '#3db0ff', f0(mL) + ' ← · → ' + f0(mR) + ' counts')}</td><td class="r num" colspan=3>${R.yawUnit ? f3(R.yawUnit) + '° per count' : ''}</td></tr>
    <tr><td>${ic('◑')}<span class="ab">Mouse up / down</span></td><td>${barCell(mU, mU + mD, '#9887ef', f0(mU) + ' ↑ · ↓ ' + f0(mD) + ' counts')}</td><td colspan=3></td></tr></tbody></table>`);
};

// ------------------------------------------------------------------ WCL-style cast timeline
const TL_FOR = {
  inputs: r => r.kind === 'key' || r.kind === 'mouse' || r.kind === 'pitch',
  strafes: r => ['A', 'D'].includes(r.n) || r.kind === 'mouse' || r.kind === 'strafe' || r.kind === 'desync' || r.kind === 'zone',
  angles: r => ['A', 'D'].includes(r.n) || r.kind === 'mouse' || r.kind === 'strafe' || r.kind === 'desync',
  ramps: r => ['A', 'D', 'Crouch', 'Jump'].includes(r.n) || r.kind === 'ramp' || r.kind === 'zone' || r.kind === 'loss',
  gained: r => ['A', 'D'].includes(r.n) || r.kind === 'strafe' || r.kind === 'ramp' || r.kind === 'zone',
  lost: r => r.kind === 'loss' || r.kind === 'ramp' || r.kind === 'desync' || r.kind === 'zone',
  losses: r => r.kind === 'loss' || r.kind === 'ramp' || r.kind === 'desync' || r.kind === 'zone',
  resources: r => ['Crouch', 'Jump'].includes(r.n) || r.kind === 'ramp' || r.kind === 'zone'
};
function timelineRows(type) {
  const R = S.A.R, T = R.T, F = R.rec.frames;
  // only keys that were actually used in this replay (W A S D always shown)
  const used = m => { for (let i = 0; i < R.rec.n; i++) if (F.buttons[i] & m) return true; return false; };
  let rows = KEYS().filter(k => ['W', 'A', 'S', 'D'].includes(k[0]) || used(k[1])).map(([n, m, t, c]) => ({ n, t, c, kind: 'key', m }));
  rows.push({ n: 'Mouse ← (turn left)', t: '◐', c: '#3db0ff', kind: 'mouse', sign: -1 }, { n: 'Mouse → (turn right)', t: '◑', c: '#ff8a3d', kind: 'mouse', sign: 1 }, { n: 'Mouse ↑↓ (pitch)', t: '↕', c: '#9887ef', kind: 'pitch' });
  rows.push({ n: S.A.map && !S.A.map.linear ? 'Stages' : 'Checkpoints', t: '⚑', c: '#ffb100', kind: 'zone' }, { n: 'Strafes', t: '≈', c: '#3ecf5e', kind: 'strafe' }, { n: 'Ramp contact', t: '◢', c: C.s3, kind: 'ramp' }, { n: 'Desync ticks', t: '!', c: C.s8, kind: 'desync' }, { n: 'Speed losses', t: '▼', c: C.s8, kind: 'loss' });
  if (type && TL_FOR[type]) rows = rows.filter(TL_FOR[type]);
  return rows;
}
// draw the maxvel ceiling on speed/energy graphs only when this run's energy comes near it
const nearCeil = R => { if (!isFinite(R.capCeil)) return false; if (R._nearCeil === undefined) { let m = 0; for (let i = R.startI; i <= R.endI; i++) if (R.T.Eu[i] > m) m = R.T.Eu[i]; R._nearCeil = m > R.capCeil * 0.9; } return R._nearCeil; };
function mountTimeline(el, opts) {
  const R = S.A.R, F = R.rec.frames, T = R.T, rows = timelineRows(opts.type), RH = 20, LW = 180, RUL = 30;
  const [a, b] = opts.range;
  const dur = (b - a) * R.opt.dt;
  el.innerHTML = `<div style="display:flex;gap:6px;align-items:center;margin-bottom:6px;font-size:10.5px"><span style="color:#999">Zoom</span><button class="btn" data-z="0.5" aria-label="Zoom out">−</button><button class="btn" data-z="2" aria-label="Zoom in">+</button><button class="btn" data-z="fit">Fit</button><span style="color:#777;margin-left:8px">wheel scrolls through the run · ctrl + wheel zooms · click to move the playhead</span></div>
  <div style="display:grid;grid-template-columns:${LW}px minmax(0,1fr);border:1px solid #222">
    <div class="tl-names" style="background:#000">${'<div style="height:' + RUL + 'px;border-bottom:1px solid #333"></div>' + rows.map((r, k) => `<div style="height:${RH}px;display:flex;align-items:center;gap:0;padding-left:4px;border-bottom:1px solid #1c1c1c;background:${k % 2 ? '#0d0d0d' : '#111'};font-size:11px">${ic(r.t, r.c + '66')}<span style="color:${r.kind === 'loss' || r.kind === 'desync' ? '#ff5a5a' : '#3db0ff'}">${r.n}</span></div>`).join('')}</div>
    <div class="tl-scroll" style="overflow-x:auto;overflow-y:hidden;position:relative"><div class="tl-spacer" style="height:1px"></div><canvas class="tl-cv" style="position:sticky;left:0;top:0;display:block"></canvas><div class="tip"></div></div>
  </div>`;
  const sc = el.querySelector('.tl-scroll'), sp = el.querySelector('.tl-spacer'), cv = el.querySelector('.tl-cv'), tip = el.querySelector('.tip');
  sc.style.position = 'relative';
  let pps = 0; // pixels per second
  const H = RUL + rows.length * RH;
  const fit = () => { pps = Math.max(4, (sc.clientWidth - 10) / Math.max(.5, dur)); };
  const timeOf = x => (sc.scrollLeft + x) / pps; // seconds from range start
  const xOf = tSec => tSec * pps - sc.scrollLeft;
  const tickT = i => (i - a) * R.opt.dt;
  // precompute key spans
  const spans = rows.map(r => {
    const out = [];
    if (r.kind === 'key') { let s0 = -1; for (let i = a; i <= b + 1; i++) { const on = i <= b && (F.buttons[i] & r.m); if (on && s0 < 0) s0 = i; if (!on && s0 >= 0) { out.push([s0, i - 1]); s0 = -1; } } }
    else if (r.kind === 'zone') R.stages.forEach(z => out.push([z.a, z.a, z.name]));
    else if (r.kind === 'strafe') R.strafes.forEach(s => { if (s.b >= a && s.a <= b) out.push([s.a, s.b, s]); });
    else if (r.kind === 'ramp') R.ramps.forEach(x => { if (x.b >= a && x.a <= b) out.push([x.a, x.b, x]); });
    else if (r.kind === 'desync') { for (let i = a; i <= b; i++) if (T.sync[i] < 0) out.push([i, i]); }
    else if (r.kind === 'loss') R.losses.forEach(l => { if (l.i >= a && l.i <= b) out.push([l.i, l.i2, l]); });
    return out;
  });
  let maxMouse = 1; for (let i = a + 1; i <= b; i++) maxMouse = Math.max(maxMouse, Math.abs(T.mouse[i]));
  const icon = (g, x, y, r, s = 14) => { g.fillStyle = r.c; g.fillRect(x, y, s, s); g.fillStyle = 'rgba(0,0,0,.35)'; g.fillRect(x, y + s - 4, s, 4); g.strokeStyle = '#000'; g.strokeRect(x + .5, y + .5, s - 1, s - 1); g.fillStyle = '#fff'; g.font = 'bold 8px Arial'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(r.t.slice(0, 3), x + s / 2, y + s / 2 - 1); };
  function draw() {
    const w = sc.clientWidth, dpr = devicePixelRatio || 1; if (!w) return;
    if (!pps) { fit(); if (dur > 12) pps = Math.max(pps, (sc.clientWidth - 10) / 8); } // open showing ~8 s, readable key by key; Fit shows the whole run
    sp.style.width = Math.max(w, dur * pps + 20) + 'px';
    cv.width = w * dpr; cv.height = H * dpr; cv.style.width = w + 'px'; cv.style.height = H + 'px'; cv.style.marginTop = '-1px';
    const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = '#000'; g.fillRect(0, 0, w, H);
    rows.forEach((r, k) => { g.fillStyle = k % 2 ? '#0d0d0d' : '#111'; g.fillRect(0, RUL + k * RH, w, RH); g.fillStyle = '#1c1c1c'; g.fillRect(0, RUL + (k + 1) * RH - 1, w, 1); });
    // ruler
    const t0 = timeOf(0), t1 = timeOf(w), step = [0.05, .1, .25, .5, 1, 2, 5, 10, 15, 30, 60].find(s => s * pps >= 60) || 60;
    g.fillStyle = '#ddd'; g.strokeStyle = '#ddd'; g.font = '10px Verdana'; g.textAlign = 'center'; g.textBaseline = 'top';
    const minor = step / 5;
    for (let t = Math.floor(t0 / minor) * minor; t <= t1; t += minor) { const x = Math.round(xOf(t)) + .5; const big = Math.abs(t / step - Math.round(t / step)) < 1e-6; g.beginPath(); g.moveTo(x, RUL - (big ? 9 : 4)); g.lineTo(x, RUL - 1); g.stroke(); if (big) g.fillText(step < 1 ? (tickT(a) + t + relT(a)).toFixed(2) : mmss(relT(a) + t), x, 4); }
    g.fillRect(0, RUL - 1, w, 1);
    // rows
    rows.forEach((r, k) => {
      const y = RUL + k * RH + 3, sp2 = spans[k];
      if (r.kind === 'mouse' || r.kind === 'pitch') {
        const i0 = Math.max(a + 1, a + Math.floor(t0 / R.opt.dt)), i1 = Math.min(b, a + Math.ceil(t1 / R.opt.dt));
        g.fillStyle = r.c;
        for (let i = i0; i <= i1; i++) {
          let v = r.kind === 'pitch' ? (F.pitch[i] - F.pitch[i - 1]) / (R.yawUnit || .0042) : T.mouse[i] * r.sign;
          if (r.kind === 'pitch') v = Math.abs(v);
          if (v <= 0) continue; const hh = Math.min(RH - 6, (RH - 6) * Math.sqrt(v / maxMouse));
          const x = xOf(tickT(i)); g.fillRect(x, y + (RH - 6) - hh, Math.max(1, pps * R.opt.dt - .3), hh);
        }
        return;
      }
      for (const s of sp2) {
        const x0 = xOf(tickT(s[0])), x1 = xOf(tickT(s[1] + 1)); if (x1 < -20 || x0 > w + 20) continue;
        if (r.kind === 'key') { const grd = g.createLinearGradient(x0, 0, x1, 0); grd.addColorStop(0, '#d8f7a4'); grd.addColorStop(1, '#8fe3a9'); g.fillStyle = grd; if (x1 - x0 > 14) g.fillRect(x0 + 14, y + 1, x1 - x0 - 14, RH - 8); icon(g, x0, y, r); }
        else if (r.kind === 'strafe') { const st = s[2]; g.fillStyle = QCOL(st.eff * 100); g.globalAlpha = .85; g.fillRect(x0, y + 1, Math.max(2, x1 - x0 - 1), RH - 8); g.globalAlpha = 1; }
        else if (r.kind === 'ramp') { g.fillStyle = s[2].slam ? C.s8 : C.s3; g.fillRect(x0, y + 1, Math.max(2, x1 - x0), RH - 8); if (!s[2].reboard) { g.fillStyle = '#fff'; g.fillRect(x0, y - 1, 2, RH - 4); } }
        else if (r.kind === 'desync') { g.fillStyle = C.s8; g.fillRect(x0, y + 2, Math.max(1.5, x1 - x0), RH - 10); }
        else { icon(g, x0 - 7, y, r); }
      }
    });
    // playhead
    const px = xOf(tickT(S.cursor)); if (px >= 0 && px <= w) { g.fillStyle = '#ffb100'; g.fillRect(px - 1, 0, 2, H); g.beginPath(); g.moveTo(px - 5, 0); g.lineTo(px + 5, 0); g.lineTo(px, 7); g.fill(); }
    if (S.range && !opts.noRange) { }
  }
  const zoom = (f, cx) => { const tc = timeOf(cx ?? sc.clientWidth / 2); pps = Math.max(2, Math.min(4000, pps * f)); draw(); sc.scrollLeft = tc * pps - (cx ?? sc.clientWidth / 2); draw(); };
  el.querySelectorAll('[data-z]').forEach(bn => bn.onclick = () => { if (bn.dataset.z === 'fit') { fit(); sc.scrollLeft = 0; draw(); } else zoom(+bn.dataset.z); });
  sc.addEventListener('scroll', draw);
  // the mouse wheel scrolls the timeline sideways (Ctrl+wheel zooms); at either end it lets the page scroll on
  sc.addEventListener('wheel', e => {
    if (e.ctrlKey) { e.preventDefault(); zoom(e.deltaY < 0 ? 1.25 : .8, e.offsetX); return; }
    const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY, max = sc.scrollWidth - sc.clientWidth;
    if (max <= 0 || (d < 0 && sc.scrollLeft <= 0) || (d > 0 && sc.scrollLeft >= max - 1)) return;
    e.preventDefault(); sc.scrollLeft += d * (e.deltaMode === 1 ? 40 : 1);
  }, { passive: false });
  cv.addEventListener('pointermove', e => {
    const k = Math.floor((e.offsetY - RUL) / RH), t = timeOf(e.offsetX), i = Math.max(a, Math.min(b, a + Math.round(t / R.opt.dt)));
    if (k < 0 || k >= rows.length) { tip.style.display = 'none'; return; }
    const r = rows[k]; let html = `<b>${r.n}</b> · ${tfmt(relT(i))} <span style="color:#888">tick ${i}</span>`;
    if (r.kind === 'key') { const s = spans[k].find(x => i >= x[0] && i <= x[1]); html += s ? `<div>pressed ${tfmt(relT(s[0]))}, held ${s[1] - s[0] + 1} ticks (${f3((s[1] - s[0] + 1) * .015)}s)</div>` : '<div style="color:#888">not held</div>'; }
    else if (r.kind === 'mouse' || r.kind === 'pitch') html += `<div>${f0(Math.abs(T.mouse[i]))} counts · Δyaw ${sgn(T.dyaw[i], f3)}° (ideal ${f3(T.idealDyaw[i])}°)</div>`;
    else if (r.kind === 'strafe') { const s = spans[k].find(x => i >= x[0] && i <= x[1]); html += s ? `<div>#${s[2].id} ${s[2].dir < 0 ? 'A' : 'D'} · eff ${pc(s[2].eff)} · sync ${pc(s[2].sync)} · ${sgn(s[2].gain)} u/s</div>` : ''; }
    else if (r.kind === 'ramp') { const s = spans[k].find(x => i >= x[0] && i <= x[1]); html += s ? `<div>Ramp #${s[2].id} · slope ${f1(s[2].slope)}° · impact ${f2(s[2].impact)}°${s[2].slam ? ' · SLAM' : ''}</div>` : ''; }
    else if (r.kind === 'loss') { const s = spans[k].find(x => Math.abs(x[0] - i) < 8); html += s ? `<div>${esc(s[2].kind)} · ${f0(s[2].v0)} → ${f0(s[2].v1)} u/s</div>` : ''; }
    tip.innerHTML = html; tip.style.display = 'block'; let l = e.offsetX + 14; if (l + tip.offsetWidth > sc.clientWidth) l = e.offsetX - tip.offsetWidth - 14; tip.style.left = (sc.scrollLeft + l) + 'px'; tip.style.top = Math.min(e.offsetY + 10, H - 40) + 'px';
  });
  cv.addEventListener('pointerleave', () => tip.style.display = 'none');
  cv.addEventListener('click', e => { const t = timeOf(e.offsetX); S.cursor = Math.max(a, Math.min(b, a + Math.round(t / R.opt.dt))); draw(); if (opts.onSeek) opts.onSeek(S.cursor); });
  const ro = new ResizeObserver(() => { if (!sc.isConnected) return ro.disconnect(); draw(); }); ro.observe(sc);
  const api = { draw, follow() { const px = xOf(tickT(S.cursor)); if (px < 40 || px > sc.clientWidth - 40) sc.scrollLeft = tickT(S.cursor) * pps - sc.clientWidth * .3; draw(); } };
  draw();
  return api;
}
V.timelines = () => {
  const [a, b] = cur(), R = S.A.R, label = (TYPES.find(t => t[0] === S.type) || TYPES[0])[1];
  const g = typeGraph(S.type) || { a, b, height: 130, yLabel: 'Speed', markers: zoneMarkers(), bands: rampBands(), series: [{ name: 'Speed', color: '#3ecf5e', get: i => R.T.spd[i] }] };
  g.height = Math.min(g.height || 150, 150);
  return graphPanel(g) + panel(`Timeline — ${label}`, S.type === 'summary' ? 'every tracked input and run event on one time axis' : 'rows relevant to this tab · Summary shows everything', mount('tl', el => mountTimeline(el, { range: [a, b], type: S.type })));
};

// ------------------------------------------------------------------ events (WCL event log)
V.events = () => {
  const R = S.A.R, F = R.rec.frames, T = R.T, [a, b] = cur(), ev = [];
  for (const [n, m] of KEYS().map(k => [k[0], k[1]])) { for (let i = Math.max(1, a); i <= b; i++) { const on = F.buttons[i] & m, was = F.buttons[i - 1] & m; if (on && !was) ev.push({ i, type: 'Press', ab: n, d: '' }); else if (!on && was) ev.push({ i, type: 'Release', ab: n, d: '' }); } }
  R.stages.forEach(z => { if (z.a >= a && z.a <= b) ev.push({ i: z.a, type: 'Zone', ab: z.name, d: `entered at ${f0(T.spd[z.a])} u/s` }); });
  R.strafes.forEach(s => { if (s.a >= a && s.a <= b) ev.push({ i: s.a, type: 'Strafe', ab: `${s.dir < 0 ? 'A' : 'D'} #${s.id}`, d: `${s.ticks} ticks · eff ${pc(s.eff)} · sync ${pc(s.sync)} · ${sgn(s.gain)} u/s` }); });
  R.ramps.forEach(r => { if (r.a >= a && r.a <= b) ev.push({ i: r.a, type: r.reboard ? 'Ramp (next face)' : 'Board ramp', ab: `Ramp #${r.id}`, d: `slope ${f1(r.slope)}° · impact ${f2(r.impact)}° · ${f0(r.v0)} u/s${r.slam ? ' · SLAM' : ''}` }); });
  R.losses.forEach(l => { if (l.i >= a && l.i <= b) ev.push({ i: l.i, type: 'Loss', ab: l.kind, d: `${f0(l.v0)} → ${f0(l.v1)} u/s` }); });
  ev.sort((p, q2) => p.i - q2.i || (p.type > q2.type ? 1 : -1));
  const types = [...new Set(ev.map(e => e.type))];
  const EV_FOR = { gained: ['Strafe', 'Zone'], lost: ['Loss', 'Board ramp'], strafes: ['Strafe'], angles: ['Strafe'], ramps: ['Board ramp', 'Ramp (next face)'], losses: ['Loss'], resources: ['Zone', 'Board ramp'], inputs: ['Press', 'Release'] };
  const want = EV_FOR[S.type], startOn = want ? types.filter(t => want.includes(t)) : types;
  const pid = runPid(S.A), src = pid ? `<a href="#player/${enc(pid)}" style="color:${QCOL(S.A.parses.time && S.A.parses.time.p)}">${esc(S.A.meta.player)}</a>` : esc(S.A.meta.player);
  return panel('Events', 'click a row to open that moment in the replay', `<div class="frow" id="ev-f" style="padding-top:0"><span style="color:#888">Show:</span>${types.map(t => `<span class="lnk ${startOn.includes(t) ? 'on' : ''}" data-t="${esc(t)}">${esc(t)}</span>`).join('')}</div><div id="ev-box" style="max-height:640px;overflow:auto"><table><thead style="position:sticky;top:0"><tr><th>Time</th><th class="r">Tick</th><th>Type</th><th>Source</th><th>Ability</th><th>Details</th></tr></thead><tbody id="ev-b"></tbody></table></div>`) + mount('m-ev', () => {
    const on = new Set(startOn), body = $('#ev-b'), box = $('#ev-box'); let rows = [], shown = 0;
    const row = e => `<tr class="hl" data-i="${e.i}"><td class="num">${tfmt(relT(e.i))}</td><td class="r num">${e.i}</td><td style="color:${e.type === 'Loss' || e.d.includes('SLAM') ? '#ff6b6b' : e.type === 'Zone' ? '#ffb100' : '#ddd'}">${esc(e.type)}</td><td>${src}</td><td class="ab">${esc(e.ab)}</td><td>${esc(e.d)}</td></tr>`;
    const more = () => { body.insertAdjacentHTML('beforeend', rows.slice(shown, shown + 300).map(row).join('')); shown += 300; };
    const rebuild = () => { rows = ev.filter(e => on.has(e.type)); body.innerHTML = ''; shown = 0; more(); };
    box.onscroll = () => { if (box.scrollTop + box.clientHeight > box.scrollHeight - 200 && shown < rows.length) more(); };
    $('#ev-f').onclick = e => { const t = e.target.closest('[data-t]'); if (!t) return; on.has(t.dataset.t) ? on.delete(t.dataset.t) : on.add(t.dataset.t); t.classList.toggle('on'); rebuild(); };
    body.onclick = e => { if (e.target.closest('a')) return; const tr = e.target.closest('tr[data-i]'); if (tr) { S.cursor = +tr.dataset.i; setMode('replay'); } };
    rebuild();
  });
};

// ------------------------------------------------------------------ rankings (parses + map leaderboard)
V.rankings = () => {
  const A = S.A, P = A.parses, map = A.map;
  const rows = [];
  if (P.time) rows.push(`<tr><td><b>Run time</b></td><td class="r">${parseCell(P.time.p, P.time.tip)}</td><td class="r num">${tfmt(P.time.t)}</td><td>${esc(P.time.note)}</td></tr>`);
  P.zones.forEach((z, k) => rows.push(`<tr><td>${esc(A.R.stages[k] ? A.R.stages[k].name : 'Zone ' + (k + 1))}</td><td class="r">${parseCell(z.p, zoneTip(z, A.R.stages[k] ? A.R.stages[k].name : 'Zone'))}</td><td class="r num">${tfmt(z.ticks * .015)}</td><td>${isFinite(z.best) ? 'best ' + tfmt(z.best * .015) : ''}</td></tr>`));
  rows.push(`<tr><td>Skill (median)</td><td class="r">${parseCell(P.skill, skillTip(P.sk))}</td><td class="r num"></td><td>median of the parses below</td></tr>`);
  rows.push(`<tr><td>Average speed</td><td class="r">${parseCell(P.metrics.avg.p, ptip('Average Speed Performance Comparison', P.metrics.avg.p, P.metrics.avg.scope, P.metrics.avg.n))}</td><td class="r num">${f0(P.metrics.avg.v)}</td><td></td></tr>`);
  METRICS.forEach(m => rows.push(`<tr><td>${m.n}</td><td class="r">${parseCell(P.metrics[m.k].p, metricTip(m, P.metrics[m.k]))}</td><td class="r num">${m.f(P.metrics[m.k].v)}</td><td style="white-space:normal;color:#999">${m.d}</td></tr>`));
  return `<div class="grid2">${panel('Parses', `${runPlayerLink(A)} · hover a parse for the comparison`, `<table><thead><tr><th>Metric</th><th class="r">Parse</th><th class="r">Value</th><th></th></tr></thead><tbody>${rows.join('')}</tbody></table>`)}
    ${map ? panel(`${mapLink(map.name)} — rankings`, 'click a player for their breakdown on this map', mapBoard(map, 10, A)) : panel('Rankings', '', 'This replay has no map set. Click the map name above to pick one.')}</div>`;
};
// ------------------------------------------------------------------ compare
V.compare = () => {
  const A = S.A, B = S.B && S.B !== A ? S.B : S.runs.find(r => r !== A);
  const others = S.runs.filter(r => r !== A);
  const pick = `<label class="btn on" for="fileB" style="display:inline-block">Upload a log to compare</label><input type="file" id="fileB" accept=".rec" hidden>` + (others.length > 1 ? ` <span class="btn dd" id="pickB" style="display:inline-block">Compare against…</span>` : '');
  if (!B) return panel('Compare', 'load a second replay of the same map', pick + mount('m-b', bindB));
  S.B = B;
  const RA = A.R, RB = B.R, dA = KSF.alignRuns(RA, RB), sA = RA.stats(RA.startI, RA.endI), sB = RB.stats(RB.startI, RB.endI);
  const rows = [['Time', x => tfmt(x.time), (p, q2) => q2.time - p.time], ['Avg speed', x => f0(x.avgSpd), (p, q2) => p.avgSpd - q2.avgSpd], ['Sync', x => pc(x.sync), (p, q2) => p.sync - q2.sync], ['Strafe angle %', x => pc(x.accuracy), (p, q2) => p.accuracy - q2.accuracy], ['Gain', x => pc(x.airEff), (p, q2) => p.airEff - q2.airEff], ['Angle error', x => f3(x.angDev) + '°', (p, q2) => q2.angDev - p.angDev], ['Seam loss', x => kE(x.budget.seam), (p, q2) => p.budget.seam - q2.budget.seam], ['Slam loss', x => kE(x.budget.slam), (p, q2) => p.budget.slam - q2.budget.slam]];
  const pl = r => { const id = runPid(r); return id ? `<a href="#player/${encodeURIComponent(id)}">${esc(r.meta.player)}</a>` : esc(r.meta.player); };
  return (A.map && B.map && A.map !== B.map ? `<div class="note" style="color:#ffb100;margin-bottom:8px">These logs are on different maps (${esc(A.map.name)} vs ${esc(B.map.name)}); the route comparison below won't line up.</div>` : '') + panel(`${pl(A)} vs ${pl(B)}`, `<span style="color:${C.acc}">${esc(A.name)}</span> vs ${esc(B.name)} · ${pick}`, `<table><thead><tr><th>Metric</th><th class="r">${esc(A.meta.player)}</th><th class="r">${esc(B.meta.player)}</th></tr></thead><tbody>${rows.map(([n, f, bt]) => { const d = bt(sA, sB); return `<tr><td>${n}</td><td class="r num ${d > 0 ? 'pos' : ''}">${f(sA)}</td><td class="r num ${d < 0 ? 'pos' : ''}">${f(sB)}</td></tr>`; }).join('')}${RA.stages.map((z, k) => RB.stages[k] ? `<tr><td>${esc(z.name)}</td><td class="r num">${tfmt((z.b - z.a) * .015)}</td><td class="r num">${tfmt((RB.stages[k].b - RB.stages[k].a) * .015)}</td></tr>` : '').join('')}</tbody></table>`) +
    panel('Time difference along the route', 'B matched to the nearest point on A’s path — above zero, B is behind', mount('c-c1', el => new TimeChart(el, { a: RA.startI, b: RA.endI, height: 200, zero: true, markers: zoneMarkers(), yFmt: v => v.toFixed(2) + 's', series: [{ name: 'B behind A', color: C.s7, get: i => (dA[i - RA.startI] ?? NaN) * .015, fmt: v => sgn(v, f3) + 's' }] }))) +
    panel('Speed overlay', '', mount('c-c2', el => new TimeChart(el, { a: RA.startI, b: RA.endI, height: 210, markers: zoneMarkers(), series: [{ name: A.meta.player, color: C.acc, get: i => RA.T.spd[i] }, { name: B.meta.player, color: '#eee', get: i => { const j = RB.startI + (i - RA.startI); return j <= RB.endI ? RB.T.spd[j] : NaN; }, width: 1.1 }] })) + legend([[esc(A.meta.player), C.acc], [esc(B.meta.player), '#eee']])) + mount('m-b', bindB);
};
function bindB() {
  const i = $('#fileB'); if (i) i.onchange = async e => { const f = e.target.files[0]; if (!f) return; try { e.target.value = ''; if (f.name === S.A.name) { flash('That is the log you are viewing. Pick a different one to compare.', true); return; } const r = loadRun(await unpackAB(await f.arrayBuffer()), f.name), k = S.runs.findIndex(x => x.name === r.name); if (k >= 0) S.runs[k] = r; else S.runs.push(r); remember(r); S.B = r; renderAll(); } catch (err) { flash(err.message, true); } e.target.value = ''; };
  const pb = $('#pickB'); if (pb) pb.onclick = e => openMenu(e.currentTarget, S.runs.filter(r => r !== S.A).map(r => ({ label: `${esc(r.meta.player)} · ${esc(r.map ? r.map.name : '?')} · ${tfmt(r.sum.ticks * .015)}`, on: r === S.B, act: () => { S.B = r; renderAll(); } })));
}

// ------------------------------------------------------------------ replay (3D viewer + synced timeline)
let RV = null;
function stopReplay() { if (RV) { RV.playing = false; cancelAnimationFrame(RV.raf); if (RV.dispose) RV.dispose(); else if (RV.renderer) RV.renderer.dispose(); RV = null; } }
// ------------------------------------------------------------------ coach: humanly viable improvements, played as a cinematic
// Finds the few places in a run where a realistic change would carry more speed: ramp strafes at ramp-face bends (with a
// counter-strafe tap when the bend turns against the held key), strafe yaw speed, unused air time, hard boards, collisions
// and, on staged maps, the prestrafe out of each stage start. Each moment carries a rough speed value and concrete advice.
const COACH_KIND = { incline: ['Maxvel incline', '#b48cff'], cmp: ['Top runs', '#e5cc80'], skip: ['Skip', '#ff9b3d'], rampTech: ['Ramp technique', '#3db0ff'], ramp: ['Ramp strafe', '#3db0ff'], rampHold: ['Ramp line', '#3db0ff'], yaw: ['Yaw speed', '#ffb100'], afk: ['Unused air', '#ff7d3a'], slam: ['Boarding', '#ff5a5a'], wall: ['Collision', '#ff5a5a'], slope: ['Slope use', '#2bdd66'], ladder: ['Ladder', '#c8a25a'], pre: ['Prestrafe', '#2bdd66'], grid: ['Maxvel', '#b48cff'] };
// turn rates are given as cl_yawspeed (degrees per second while holding +left/+right), rounded to 5
const yawspd = degPerSec => Math.max(5, Math.round(degPerSec / 5) * 5);
// ---------- map geometry queries (Source coordinates): a uniform grid over the model's triangles
// distance from a point (already in the triangle's plane) to the triangle
function triDist(q, A, B, C) {
  const sub = (u, v) => [u[0] - v[0], u[1] - v[1], u[2] - v[2]], dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
  const v0 = sub(B, A), v1 = sub(C, A), v2 = sub(q, A), d00 = dot(v0, v0), d01 = dot(v0, v1), d11 = dot(v1, v1), d20 = dot(v2, v0), d21 = dot(v2, v1), den = d00 * d11 - d01 * d01;
  if (Math.abs(den) < 1e-9) return Infinity;
  const v = (d11 * d20 - d01 * d21) / den, w = (d00 * d21 - d01 * d20) / den;
  if (v >= 0 && w >= 0 && v + w <= 1) return 0;
  const segD = (P0, P1) => { const e = sub(P1, P0), t = Math.max(0, Math.min(1, dot(sub(q, P0), e) / (dot(e, e) || 1))); return Math.hypot(q[0] - P0[0] - e[0] * t, q[1] - P0[1] - e[1] * t, q[2] - P0[2] - e[2] * t); };
  return Math.min(segD(A, B), segD(B, C), segD(C, A));
}
// built in slices (step(ms) → true when done) so a big map never blocks the page for long; mapIndex(M) builds it at once
function mapIndexBuild(M) {
  if (M._ix) return { step: () => true };
  if (M._ixb) return M._ixb;
  const C = 192, P = M.pos, I = M.idx, nT = I.length / 3, Nn = new Float32Array(nT * 3), cells = new Map(), big = [];
  const key = (x, y, z) => ((x + 2048) * 4096 + (y + 2048)) * 4096 + (z + 2048);
  const add = (k, t) => { let L = cells.get(k); if (!L) cells.set(k, L = []); L.push(t); };
  let t = 0;
  const step = ms => {
    if (M._ix) return true;
    const t0 = performance.now();
    while (t < nT) {
      const a = I[t * 3] * 3, b = I[t * 3 + 1] * 3, c = I[t * 3 + 2] * 3;
      const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l; Nn[t * 3] = nx; Nn[t * 3 + 1] = ny; Nn[t * 3 + 2] = nz;
      const x0 = Math.floor(Math.min(P[a], P[b], P[c]) / C), x1 = Math.floor(Math.max(P[a], P[b], P[c]) / C), y0 = Math.floor(Math.min(P[a + 1], P[b + 1], P[c + 1]) / C), y1 = Math.floor(Math.max(P[a + 1], P[b + 1], P[c + 1]) / C), z0 = Math.floor(Math.min(P[a + 2], P[b + 2], P[c + 2]) / C), z1 = Math.floor(Math.max(P[a + 2], P[b + 2], P[c + 2]) / C);
      const n = (x1 - x0 + 1) * (y1 - y0 + 1) * (z1 - z0 + 1);
      if (n <= 512) { for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) add(key(x, y, z), t); }
      else if (n > 300000) big.push(t);
      else {
        // a big ramp or wall only passes through a thin slab of its bounding box: keep the cells its plane crosses
        const pd = nx * P[a] + ny * P[a + 1] + nz * P[a + 2], r = C / 2 * (Math.abs(nx) + Math.abs(ny) + Math.abs(nz)) + 1;
        for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) if (Math.abs(nx * (x + 0.5) * C + ny * (y + 0.5) * C + nz * (z + 0.5) * C - pd) <= r) add(key(x, y, z), t);
      }
      t++;
      if (!(t & 1023) && performance.now() - t0 > ms) return false;
    }
    M._ix = mapIndexQuery(M, C, Nn, cells, big, key); M._ixb = null;
    return true;
  };
  return (M._ixb = { step });
}
function mapIndex(M) { if (!M._ix) mapIndexBuild(M).step(Infinity); return M._ix; }
function mapIndexQuery(M, C, Nn, cells, big, key) {
  const P = M.pos, I = M.idx, nT = I.length / 3;
  const stamp = new Uint32Array(nT); let gen = 0;
  // triangles near a point (its cell and the neighbours)
  function near(p, r, fn) {
    gen++; const x0 = Math.floor((p[0] - r) / C), x1 = Math.floor((p[0] + r) / C), y0 = Math.floor((p[1] - r) / C), y1 = Math.floor((p[1] + r) / C), z0 = Math.floor((p[2] - r) / C), z1 = Math.floor((p[2] + r) / C);
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) { const L = cells.get(key(x, y, z)); if (L) for (const t of L) if (stamp[t] !== gen) { stamp[t] = gen; fn(t); } }
    for (const t of big) if (stamp[t] !== gen) { stamp[t] = gen; fn(t); }
  }
  // first surface a segment crosses: { t, d (0..1), nz } or null (Möller–Trumbore)
  function seg(p, q) {
    const dx = q[0] - p[0], dy = q[1] - p[1], dz = q[2] - p[2], len = Math.hypot(dx, dy, dz); if (len < 1e-3) return null;
    let best = null;
    const test = t => {
      const a = I[t * 3] * 3, b = I[t * 3 + 1] * 3, c = I[t * 3 + 2] * 3;
      const e1x = P[b] - P[a], e1y = P[b + 1] - P[a + 1], e1z = P[b + 2] - P[a + 2], e2x = P[c] - P[a], e2y = P[c + 1] - P[a + 1], e2z = P[c + 2] - P[a + 2];
      const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x, det = e1x * px + e1y * py + e1z * pz; if (Math.abs(det) < 1e-9) return;
      const inv = 1 / det, tx = p[0] - P[a], ty = p[1] - P[a + 1], tz = p[2] - P[a + 2], u = (tx * px + ty * py + tz * pz) * inv; if (u < 0 || u > 1) return;
      const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x, v = (dx * qx + dy * qy + dz * qz) * inv; if (v < 0 || u + v > 1) return;
      const d = (e2x * qx + e2y * qy + e2z * qz) * inv; if (d < 0 || d > 1) return;
      if (!best || d < best.d) best = { t, d, nz: Nn[t * 3 + 2] };
    };
    // walk the grid cells the segment passes through, in order (3D DDA), and stop once a hit is nearer than the next cell
    gen++;
    let x = Math.floor(p[0] / C), y = Math.floor(p[1] / C), z = Math.floor(p[2] / C);
    const sx = Math.sign(dx), sy = Math.sign(dy), sz = Math.sign(dz);
    const tdx = sx ? C / Math.abs(dx) : Infinity, tdy = sy ? C / Math.abs(dy) : Infinity, tdz = sz ? C / Math.abs(dz) : Infinity;
    let tx = sx ? ((sx > 0 ? x + 1 : x) * C - p[0]) / dx : Infinity, ty = sy ? ((sy > 0 ? y + 1 : y) * C - p[1]) / dy : Infinity, tz = sz ? ((sz > 0 ? z + 1 : z) * C - p[2]) / dz : Infinity;
    for (let n = 0, t0 = 0; n < 4096 && t0 <= 1 && !(best && best.d <= t0); n++) {
      const L = cells.get(key(x, y, z)); if (L) for (const t of L) if (stamp[t] !== gen) { stamp[t] = gen; test(t); }
      if (tx <= ty && tx <= tz) { t0 = tx; tx += tdx; x += sx; } else if (ty <= tz) { t0 = ty; ty += tdy; y += sy; } else { t0 = tz; tz += tdz; z += sz; }
    }
    for (const t of big) if (stamp[t] !== gen) { stamp[t] = gen; test(t); }
    return best;
  }
  return { Nn, near, seg, nT };
}
// The slit between two ramp faces, from the map's triangles: the line where the two face planes meet, clipped to the
// part both plates actually cover (so it stops at the ramp's edges). p = where the player crossed; n0/n1 = the faces'
// normals. Returns { a, b } (endpoints) or null when the faces can't be found near p.
function seamFromGeo(M, ix, p, n0, n1) {
  const P = M.pos, I = M.idx, Nn = ix.Nn, dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  // the plane of each face nearest the player's crossing: triangles within ~4° of the measured normal (it's
  // reconstructed from the player's velocity), the nearest plane within 48 u, then the map's exact normal and all
  // triangles of that plane
  const pick = n => {
    // planes near the crossing (within 48 u), each with its exact normal; the face is the one whose normal is closest
    // to the measured one (neighbouring faces differ by only a few degrees, so nearest-plane would pick the wrong one)
    const cand = [], planes = [];
    ix.near(p, 700, t => { let tn = [Nn[t * 3], Nn[t * 3 + 1], Nn[t * 3 + 2]]; const c = dot(tn, n); if (Math.abs(c) < 0.995) return; if (c < 0) tn = tn.map(q => -q);
      // a face is many triangles whose stored planes differ by rounding (far from the origin a tiny normal difference
      // moves d by units), so they're grouped by their distance from the crossing point, not by d
      const a = I[t * 3] * 3, d = tn[0] * P[a] + tn[1] * P[a + 1] + tn[2] * P[a + 2], off = d - dot(tn, p); cand.push({ t, tn, d, off });
      if (Math.abs(off) > 6) return;   // at a slit the crossing point lies on both faces
      let pl = planes.find(x => dot(x.tn, tn) > 0.99993 && Math.abs(x.off - off) < 1.5); if (!pl) planes.push(pl = { tn, d, off, c: dot(tn, n) }); });
    if (!planes.length) return null;
    planes.sort((x, y) => y.c - x.c); const best = planes[0]; if (best.c < 0.9995) return null;
    return { n: best.tn, d: best.d, tris: cand.filter(x => dot(x.tn, best.tn) > 0.99993 && Math.abs(x.off - best.off) < 1.5).map(x => x.t) };
  };
  const f0 = pick(n0), f1 = pick(n1); if (!f0 || !f1) return null;
  n0 = f0.n; n1 = f1.n; if (dot(n0, n1) > 0.99999) return null;   // the same plane: no slit
  const e = [n0[1] * n1[2] - n0[2] * n1[1], n0[2] * n1[0] - n0[0] * n1[2], n0[0] * n1[1] - n0[1] * n1[0]], el = Math.hypot(...e); if (el < 1e-4) return null;
  e[0] /= el; e[1] /= el; e[2] /= el;
  const c = dot(n0, n1), det = 1 - c * c, k0 = (f0.d - f1.d * c) / det, k1 = (f1.d - f0.d * c) / det;
  const x0 = [k0 * n0[0] + k1 * n1[0], k0 * n0[1] + k1 * n1[1], k0 * n0[2] + k1 * n1[2]];
  const sP = dot([p[0] - x0[0], p[1] - x0[1], p[2] - x0[2]], e);
  // the stretch of the line inside each triangle of a face (clip against its 3 edges, 1.5 u of slack), merged
  const cover = (f, n) => {
    const iv = [];
    for (const t of f.tris) {
      let lo = -Infinity, hi = Infinity;
      const v = [0, 1, 2].map(j => { const a = I[t * 3 + j] * 3; return [P[a], P[a + 1], P[a + 2]]; });
      for (let j = 0; j < 3 && lo <= hi; j++) {
        const A = v[j], B = v[(j + 1) % 3], Cc = v[(j + 2) % 3], ed = [B[0] - A[0], B[1] - A[1], B[2] - A[2]];
        let m = [n[1] * ed[2] - n[2] * ed[1], n[2] * ed[0] - n[0] * ed[2], n[0] * ed[1] - n[1] * ed[0]]; const ml = Math.hypot(...m) || 1; m = m.map(q => q / ml);
        if (dot(m, [Cc[0] - A[0], Cc[1] - A[1], Cc[2] - A[2]]) < 0) m = m.map(q => -q);
        // m·(x0 + s e − A) ≥ −1.5
        const a0 = dot(m, [x0[0] - A[0], x0[1] - A[1], x0[2] - A[2]]) + 1.5, b0 = dot(m, e);
        if (Math.abs(b0) < 1e-9) { if (a0 < 0) hi = -Infinity; continue; }
        const s0 = -a0 / b0; if (b0 > 0) lo = Math.max(lo, s0); else hi = Math.min(hi, s0);
      }
      if (lo < hi && isFinite(lo) && isFinite(hi)) iv.push([lo, hi]);
    }
    iv.sort((a, b) => a[0] - b[0]); const out = [];
    for (const r of iv) { const L = out[out.length - 1]; if (L && r[0] <= L[1] + 2) L[1] = Math.max(L[1], r[1]); else out.push(r.slice()); }
    return out;
  };
  const c0 = cover(f0, n0), c1 = cover(f1, n1), both = [];
  for (const a of c0) for (const b of c1) { const lo = Math.max(a[0], b[0]), hi = Math.min(a[1], b[1]); if (hi - lo > 8) both.push([lo, hi]); }
  if (!both.length) return null;
  // the piece of the slit the player crossed (or the nearest one within 96 u)
  let seg = null, bd = Infinity; for (const r of both) { const d = sP < r[0] ? r[0] - sP : sP > r[1] ? sP - r[1] : 0; if (d < bd) { bd = d; seg = r; } }
  if (bd > 96) return null;
  const at = s => [x0[0] + e[0] * s, x0[1] + e[1] * s, x0[2] + e[2] * s];
  // keep to the ramp you rode: at most 900 u either side of the crossing
  return { a: at(Math.max(seg[0], sP - 900)), b: at(Math.min(seg[1], sP + 900)), n: [(n0[0] + n1[0]) / 2, (n0[1] + n1[1]) / 2, (n0[2] + n1[2]) / 2] };
}
// would this path (origins, tick by tick) put the hull into a wall, ceiling or floor where the real path didn't?
function pathBlocked(ix, pts, ref) {
  const hits = (a, b) => {
    const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1, sx = -dy / l * 16, sy = dx / l * 16;
    for (const o of [[0, 0], [sx, sy], [-sx, -sy]]) { const h = ix.seg([a[0] + o[0], a[1] + o[1], a[2] + 36], [b[0] + o[0], b[1] + o[1], b[2] + 36]); if (h && (Math.abs(h.nz) <= 0.05 || Math.abs(h.nz) >= 0.7)) return true; }
    return false;
  };
  for (let k = 1; k < pts.length; k++) if (hits(pts[k - 1], pts[k]) && !(ref && ref[k] && ref[k - 1] && hits(ref[k - 1], ref[k]))) return true;
  return false;
}
// The coach's physics search takes 0.1–0.5 s on a long run: coachAnalyseAsync runs it in ~10 ms slices so the page stays
// responsive (the viewer shows straight away and the coach panel fills in); coachAnalyse runs it at once. Cached per run.
function coachAnalyse(A) {
  if (A._coach) return A._coach;
  const g = coachSteps(A); let r; do r = g.next(); while (!r.done);
  return (A._coach = r.value);
}
function coachAnalyseAsync(A) {
  if (A._coach) return Promise.resolve(A._coach);
  if (A._coachP) return A._coachP;
  const g = coachSteps(A), p = new Promise((res, rej) => {
    const slice = () => {
      if (A._coachP !== p) return res(coachAnalyseAsync(A));   // superseded (the map arrived): hand over to the new one
      try {
        const t0 = performance.now(); let r;
        do r = g.next(); while (!r.done && performance.now() - t0 < 10);
        if (!r.done) return void setTimeout(slice, 0);
        A._coachP = null; res(A._coach || (A._coach = r.value));
      } catch (e) { A._coachP = null; rej(e); }
    };
    setTimeout(slice, 0);
  });
  return (A._coachP = p);
}
// forget the analysis (e.g. the map's walls became known): the next call starts over
function coachReset(A) { A._coach = null; A._coachP = null; }
function* coachSteps(A) {
  // the map's geometry, when it's on KSFlogs and loaded: lets the coach check that advice fits between the walls
  const geoM = S.mapGeo && A.map && S.mapGeo.name.toLowerCase() === A.map.name.toLowerCase() ? S.mapGeo : null;
  if (geoM) { const b = mapIndexBuild(geoM); while (!b.step(8)) yield; }
  const geo = geoM ? geoM._ix : null;
  const faceMemo = new Map(), knownMemo = new Map();
  A._coachGeo = !!geo;
  const R = A.R, T = R.T, F = R.rec.frames, dt = R.opt.dt, a0 = R.startI, a1 = R.endI, K = R.KIND, N = R.rec.n;
  const out = [];
  const zoneOf = i => { const z = R.stages.find(z => i >= z.a && i <= z.b); return z ? z.name : ''; };
  const zoneEnd = i => { const z = R.stages.find(z => i >= z.a && i <= z.b); return z ? z.b : a1; };
  const wrapD = d => ((d % 360) + 540) % 360 - 180;
  const hd = i => Math.atan2(F.vy[i], F.vx[i]) * 180 / Math.PI;
  // rough time value: the extra speed is carried for up to ~3 s of the current split, and about half of it is kept
  const worth = (dv, i) => Math.min(0.5, dv / Math.max(200, T.spd3[i]) * Math.min(3, (zoneEnd(i) - i) * dt) * 0.5);
  // sv_maxvelocity clamps each axis separately: while one horizontal axis sits at the cap, speed lost on it costs nothing
  const mv = R.maxvel, capAxis = i => Math.max(Math.abs(F.vx[i]), Math.abs(F.vy[i])) >= mv - 1.5;
  const capHeld = (a, b) => { let n = 0, m = 0; for (let i = Math.max(1, a); i <= Math.min(a1, b); i++) { m++; if (capAxis(i)) n++; } return m > 0 && n / m > 0.8; };
  let absorbed = 0;
  // the end of the ramp ride a moment belongs to (faces less than 6 ticks apart count as one ride)
  const rideEnd = i => {
    let r = R.ramps.find(r => i >= r.a - 3 && i <= r.b) || R.ramps.find(r => r.a >= i && r.a - i <= 30);
    if (!r) return null;
    let end = r.b; for (const q of R.ramps) if (q.a > r.a && q.a - end <= 6) end = Math.max(end, q.b);
    return end;
  };
  const atCap = i => capAxis(i) || T.spd[i] >= mv * 0.995;
  // reaching the cap again before leaving the same ramp (or by the end of a strafe) means the loss cost nothing at the exit
  const recovered = m => {
    const end = /ramp|slam/i.test(m.kind) ? rideEnd(m.focus) : m.kind === 'wall' || m.kind === 'slope' ? null : m.i2;   // ladder: the whole climb and exit (i2)
    if (end == null) return false;
    for (let i = m.focus; i <= Math.min(a1, end + 5, m.focus + Math.round(4 / dt)); i++) if (atCap(i)) return true;
    return false;
  };
  // stage ends (the end-zone teleport), teleports and the drop out of a spawn/start cage aren't mistakes
  const quiet = [];
  for (let i = a0; i <= a1; i++) if (T.kind[i] === K.TELEPORT) quiet.push([i - 20, i + 30]);
  if (R.staged) R.stages.forEach((z, k) => { quiet.push([z.b - 12, z.b + 12]); if (k > 0) quiet.push([R.stages[k - 1].b, z.a + Math.round(0.8 / dt)]); });
  quiet.push([a0 - 5, a0 + Math.round(0.4 / dt)], [a1 - 12, a1 + 12]);   // the drop out of the start, and landing in the end zone
  const inQuiet = (a, b) => quiet.some(([q0, q1]) => a <= q1 && b >= q0);
  const push = m => {
    m.focus = m.focus ?? m.i;
    if (/^(wall|slope|yaw|afk|slam)$/.test(m.kind) && inQuiet(/^(wall|slope|slam)$/.test(m.kind) ? m.focus : m.i, /^(wall|slope|slam)$/.test(m.kind) ? m.focus : m.i2)) return;
    // a loss that leaves you on the cap anyway (a slam that keeps your height, a seam, an unused strafe) isn't a loss
    if (m.kind !== 'grid' && m.kind !== 'pre' && m.kind !== 'incline' && (capHeld(m.focus - 10, m.focus + 25) || recovered(m))) { absorbed++; return; }
    m.zone = zoneOf(m.focus); m.t = T.t[m.focus] - T.t[a0]; m.worth = worth(m.dv, m.focus); out.push(m);
  };

  // ---- re-ride a stretch of ramp with other inputs (CS:S CGameMovement air move, as the engine reproduces it)
  // (a generator: it yields every few dozen re-rides so the search runs in slices)
  function* rideSim(A0, B0, segs, isCurve, curveSign) {
    const g = R.opt.gravity || 800, hg = g * dt * 0.5, aa = R.opt.aa || 150, cap = R.opt.cap || 30, maxs = R.opt.maxspeed || 250, CEIL = R.capCeil || Infinity;
    const seamT = segs.slice(1).map(x => x.a), faceGeo = facesKnown(A0, B0);
    // which key pushes into the ramp: the one pointing against the face's level normal
    const y0 = F.yaw[A0] * Math.PI / 180, rx = Math.sin(y0), ry = -Math.cos(y0), n0 = segs[0];
    const intoRight = rx * -n0.nx + ry * -n0.ny > 0, key = intoRight ? 400 : -400;
    function run(inp) {
      let x = F.x[A0], y = F.y[A0], z = F.z[A0], vx = F.vx[A0], vy = F.vy[A0], vz = F.vz[A0], off = 0, band = 0, rise = 0;
      for (let k = A0 + 1; k <= B0; k++) {
        const { yaw, fm, sm } = inp(k), yr = yaw * Math.PI / 180, fx = Math.cos(yr), fy = Math.sin(yr), sx = Math.sin(yr), sy = -Math.cos(yr);
        vz -= hg;
        let wx = fx * fm + sx * sm, wy = fy * fm + sy * sm; const wl = Math.hypot(wx, wy);
        if (wl > 0) {
          const ws = Math.min(wl, maxs); wx /= wl; wy /= wl;
          const add = Math.min(ws, cap) - (vx * wx + vy * wy);
          if (add > 0) { const ac = Math.min(aa * ws * dt, add); vx += ac * wx; vy += ac * wy; }
        }
        if (T.kind[k] === K.RAMP) {
          const nx = T.nx[k], ny = T.ny[k], nz = T.nz[k], sd = nx * (x - F.x[k]) + ny * (y - F.y[k]) + nz * (z - F.z[k]);
          if (sd <= 1) { const into = vx * nx + vy * ny + vz * nz; if (into < 0) { vx -= into * nx; vy -= into * ny; vz -= into * nz; } off = 0; }
          else if (sd > 24 && ++off > 4) return null;   // left the ramp: the real run was still on it
          // up/down the face from where you rode: the real face when the map is loaded, otherwise within 64 u
          const hl = Math.hypot(nx, ny) || 1, ux = -ny / hl, uy = nx / hl, wwx = -nz * uy, wwy = nz * ux, wwz = nx * uy - ny * ux;
          if (faceGeo ? ((k - A0) % 3 === 0 && !onRealFace([x - 16 * Math.sign(nx), y - 16 * Math.sign(ny), z], [nx, ny, nz])) : Math.abs((x - F.x[k]) * wwx + (y - F.y[k]) * wwy + (z - F.z[k]) * wwz) > 64) band++;
          if (band > 2) return null;
        }
        vz -= hg;
        vx = Math.max(-mv, Math.min(mv, vx)); vy = Math.max(-mv, Math.min(mv, vy)); vz = Math.max(-mv, Math.min(mv, vz));
        x += vx * dt; y += vy * dt; z += vz * dt;
        if (T.kind[k] === K.RAMP) { const nx = T.nx[k], ny = T.ny[k], nz = T.nz[k], sd = nx * (x - F.x[k]) + ny * (y - F.y[k]) + nz * (z - F.z[k]); if (sd < 0) { x -= sd * nx; y -= sd * ny; z -= sd * nz; } if (vz > 0) rise += vz * dt; }
      }
      // it has to leave the ramp the way you did, or the next ramp is gone
      const dh = Math.abs(wrapD(Math.atan2(vy, vx) * 180 / Math.PI - hd(B0))), dp = Math.hypot(x - F.x[B0], y - F.y[B0]);
      const v = Math.hypot(vx, vy, vz);
      return { v, e: Math.sqrt(Math.max(0, v * v + 2 * g * (z - F.z[B0]))), ok: dh <= 4 && dp <= 96, rise };
    }
    const mine = run(k => ({ yaw: F.yaw[k], fm: F.fm[k - 1], sm: F.sm[k - 1] }));
    if (mine) mine.u = Math.min(mine.e, CEIL);
    if (!mine || Math.abs(mine.v - T.spd3[B0]) > Math.max(15, T.spd3[B0] * 0.02)) return null;   // the model doesn't match this ride: say nothing
    let nRun = 0;
    // the best of each way of riding it (any key): a turnbind held through it, rampstrafing each face change with the
    // key held, or outward yaw taps with no strafe key during the tap
    const methodsAny = {}, methodsLevel = {};
    const noteIn = (pool, name, o) => { const cur = pool[name]; if (!cur || o.u > cur.u + 0.5 || (o.u > cur.u - 0.5 && o.e > cur.e + 0.5)) pool[name] = o; };
    const noteMethod = (name, o) => { noteIn(methodsAny, name, o); if (o.rise <= 8) noteIn(methodsLevel, name, o); };
    function* searchKey(key) {
      // on a curve you don't want to climb the ramp at all: prefer inputs that stay level (≤ 8 u of climbing), then speed
      let best = null, level = null;
      const consider = (res, c) => {
        if (!res || !res.ok) return;
        // only inputs a person can actually hit: taps need ≥ 8 ticks (0.12 s) between them and room for the flick itself
        if (c.taps !== 'none' && (c.gap < 8 || (c.L && c.gap < c.L + 4))) return;
        // ranked by energy at the exit, not speed: leaving a little higher and slower can be worth more on the next ramp
        // ...and only the energy you can still turn into speed under sv_maxvelocity counts; extra height above that only breaks ties
        const o = Object.assign({ v: res.v, e: res.e, u: Math.min(res.e, CEIL), rise: res.rise, key }, c), better = (x, y) => !y || x.u > y.u + 0.5 || (x.u > y.u - 0.5 && x.e > y.e + 0.5);
        if (c.taps === 'none' && Math.abs(c.rate) >= 1) noteMethod('turnbind', o);
        else if (c.taps === 'strafe' && c.tk === key) noteMethod('strafe', o);      // (on a sharp curve the taps ride on top of a steady turn)
        else if (c.taps === 'strafe' && c.tk === 0) noteMethod('tapNoKey', o);
        if (better(o, best)) best = o;
        if (res.rise <= 8 && better(o, level)) level = o;
      };
      const RMAX = isCurve ? 120 : 45, gapOf = ts => ts.length < 2 ? Infinity : Math.min(...ts.slice(1).map((t, j) => t - ts[j])), seamGap = gapOf(seamT);
      for (let rate = -RMAX; rate <= RMAX; rate += 2.5) for (const taps of ['none', 'opp', 'release']) {
        consider(run(k => {
          let sm = key;
          if (taps === 'opp' && seamT.some(t => k >= t - 3 && k <= t + 1)) sm = -key;
          if (taps === 'release' && seamT.some(t => k >= t - 2 && k <= t)) sm = 0;
          return { yaw: F.yaw[A0] + rate * (k - A0) * dt, fm: 0, sm };
        }), { rate, taps, gap: seamGap });
        if (!(++nRun & 31)) yield;
      }
      // rampstrafing: a short yaw burst timed to the face changes (every one, every 2nd or every 3rd), with your key,
      // the opposite key or no key during the burst, on top of a still view or the best steady turn
      if (seamT.length) {
        const bases = [...new Set([0, best ? best.rate : 0])];
        for (const base of bases) for (const m of [1, 2, 3]) for (let ph = 0; ph < m && ph < seamT.length; ph++) {
          const pick = seamT.filter((_, j) => j % m === ph); if (!pick.length) continue;
          for (const th of [1, 2, 3, 4, 6, 8]) for (const sg of [1, -1]) for (const L of [4, 6, 8]) for (const o of [-2, 1]) for (const tk of [key, -key, 0]) {
            const starts = pick.map(t => t + o - L), gap = gapOf(pick);
            consider(run(k => {
              let yaw = F.yaw[A0] + base * (k - A0) * dt, sm = key;
              for (const st of starts) { if (k >= st) yaw += sg * th * Math.min(1, (k - st) / L); if (k >= st && k < st + L) sm = tk; }
              return { yaw, fm: 0, sm };
            }), { rate: base, taps: 'strafe', m, ph, th, sg, L, o, tk, n: pick.length, gap });
            if (!(++nRun & 31)) yield;
          }
        }
      }
      if (isCurve && level) best = level;
      return best;
    }
    // on a curve, strafing into the turn (like air strafing) can beat holding into the ramp: try both keys
    const turnKey = isCurve && curveSign ? (curveSign > 0 ? -400 : 400) : null;
    const bInto = yield* searchKey(key), bTurn = turnKey !== null && turnKey !== key ? yield* searchKey(turnKey) : null;
    let best = bInto, useKey = key, alt = null;
    // a tie goes to strafing into the turn, the usual curve technique
    if (bTurn && (!best || bTurn.u >= best.u - 2)) { alt = best ? { v: best.v, e: best.e, rate: best.rate, key } : null; best = bTurn; useKey = turnKey; }
    else if (bTurn) alt = { v: bTurn.v, e: bTurn.e, rate: bTurn.rate, key: turnKey };
    if (!best) return null;
    // on a curve each method's level version (≤ 8 u of climbing) is the one to use, when it has one
    const methods = {}; for (const n of ['turnbind', 'strafe', 'tapNoKey']) { const o = isCurve && methodsLevel[n] ? methodsLevel[n] : methodsAny[n]; if (o) methods[n] = o; }
    return { best, mine, methods, key: useKey, into: key, alt, keyName: useKey > 0 ? 'D' : 'A', intoName: key > 0 ? 'D' : 'A', sideName: key > 0 ? 'right' : 'left' };
  }
  // ---- ramp faces: one ramp often has several faces; a bend in the surface clips speed unless the aim follows it
  const ramps = R.ramps.filter(r => r.a > a0 && r.b <= a1);
  const chains = []; let ch = null;
  for (const r of ramps) { if (ch && r.a - ch[ch.length - 1].b <= 6) ch.push(r); else { ch = [r]; chains.push(ch); } }
  for (const c of chains) {
    yield;
    // the faces of this ride, tick by tick (one ramp contact can cross several faces of a curved ramp)
    const segs = [];
    for (const r of c) for (let i = r.a; i <= r.b; i++) {
      if (T.kind[i] !== K.RAMP) continue;
      const nx = T.nx[i], ny = T.ny[i], nz = T.nz[i], L = segs[segs.length - 1];
      if (L && L.nx * nx + L.ny * ny + L.nz * nz > 0.9995 && i - L.b <= 6) L.b = i;
      else segs.push({ a: i, b: i, nx, ny, nz, slope: Math.acos(Math.min(1, nz)) * 180 / Math.PI });
    }
    if (segs.length < 2) continue;
    const tr = [];
    for (let n = 1; n < segs.length; n++) {
      const r0 = segs[n - 1], r1 = segs[n];
      const bend = Math.acos(Math.min(1, r0.nx * r1.nx + r0.ny * r1.ny + r0.nz * r1.nz)) * 180 / Math.PI;
      if (bend < 1.5) continue;
      let lossE = 0;
      for (let i = Math.max(1, r0.b - 1); i <= Math.min(a1, r1.a + 3); i++) if (T.kind[i] === K.RAMP || T.kind[i] === K.OTHER) lossE += Math.min(0, T.kind[i] === K.OTHER ? T.dEtot[i] : T.dEclip[i]);
      const dv = -lossE / Math.max(100, T.spd3[r0.b]);
      tr.push({ r0, r1, bend, dv, turn: wrapD(hd(Math.min(a1, r1.a + 4)) - hd(r0.b)), steeper: r1.slope - r0.slope });
    }
    if (!tr.length) continue;
    // One technique per bumpy ramp, picked from its seams:
    //  · many bends turning the same way → hold a steady yaw for the whole ride
    //  · a few seams → a yaw tap into each seam line just before it (counter-strafe tap if it goes against your key)
    //  · head-on seams can't be strafed around: that part is a line choice
    // The speed a seam takes is the part of your velocity pointing into the new face: with e the seam line (n0 × n1) and
    // ψ your angle to it, that scales with sin²ψ, so crossing closer to parallel with the seam keeps speed.
    const first = c[0], last = c[c.length - 1], dur = Math.max(dt, (last.b - first.a) * dt);
    const dvSum = tr.reduce((p, x) => p + x.dv, 0);
    if (dvSum < 8) continue;
    const seams = tr.map(x => {
      const r0 = x.r0, r1 = x.r1, i0 = r0.b;
      let ex = r0.ny * r1.nz - r0.nz * r1.ny, ey = r0.nz * r1.nx - r0.nx * r1.nz, ez = r0.nx * r1.ny - r0.ny * r1.nx;
      const el = Math.hypot(ex, ey, ez) || 1; ex /= el; ey /= el; ez /= el;
      const vx = F.vx[i0], vy = F.vy[i0], vz = F.vz[i0], vl = Math.hypot(vx, vy, vz) || 1;
      if (vx * ex + vy * ey + vz * ez < 0) { ex = -ex; ey = -ey; ez = -ez; }
      const psi = Math.acos(Math.min(1, (vx * ex + vy * ey + vz * ez) / vl)) * 180 / Math.PI;
      const dir = Math.sign(wrapD(Math.atan2(ey, ex) * 180 / Math.PI - Math.atan2(vy, vx) * 180 / Math.PI)) || 1;   // + = left
      const delta = Math.min(psi, 6), sin2 = d => Math.sin(d * Math.PI / 180) ** 2;
      const save = psi > 0.5 && psi <= 50 ? x.dv * (1 - sin2(psi - delta) / sin2(psi)) : 0;
      const held = T.smE[i0] < 0 ? 'A' : T.smE[i0] > 0 ? 'D' : null, need = dir > 0 ? 'A' : 'D';
      // how far the riding direction (along the face, level) turns across the seam: curved ramps turn it every face
      const ride = r => { const a = Math.atan2(r.nx, -r.ny), b = a + Math.PI; return Math.cos(a) * vx + Math.sin(a) * vy >= Math.cos(b) * vx + Math.sin(b) * vy ? a : b; };
      const dRide = wrapD((ride(r1) - ride(r0)) * 180 / Math.PI);
      return Object.assign(x, { psi, dir, delta, save, held, need, dRide, at: (r1.a - first.a) * dt, seam: [ex, ey, ez] });
    });
    const headOn = seams.filter(x => x.psi > 50 && x.dv >= 8 && Math.abs(x.dRide) < 0.5);
    const bends = seams.map(x => x.bend.toFixed(1) + '°').join(', '), tips = []; let dv, tech, target;
    // Find the technique by physics, not by rule of thumb: re-ride these faces tick by tick (CS:S air move: half gravity,
    // AirAccelerate with the 30 u/s wish cap, clip against the face you touched at that tick, half gravity, per-axis cap)
    // with different inputs, and keep the one that leaves fastest while staying on the ramp and leaving the same way.
    const A0 = Math.max(a0 + 1, segs[0].a + 2), B0 = Math.min(a1, segs[segs.length - 1].b);
    if (B0 - A0 < 10) continue;
    const curve = seams.reduce((p, x) => p + x.dRide, 0), curving = seams.filter(x => Math.abs(x.dRide) >= 0.5);
    const isCurve = curving.length >= 2 && curving.every(x => Math.sign(x.dRide) === Math.sign(curve)) && Math.abs(curve) >= 3;
    const ride = yield* rideSim(A0, B0, segs, isCurve, Math.sign(curve));
    if (!ride) continue;
    const { best, mine, key, keyName, sideName, intoName, alt, methods } = ride;
    const gain = best.u - mine.u, capped = isFinite(R.capCeil) && Math.max(best.e, mine.e) > R.capCeil;
    if (gain < 5) continue;
    const r = best.rate, rTxt = Math.abs(r) < 1 ? null : `+${r > 0 ? 'left' : 'right'} at cl_yawspeed ${yawspd(Math.abs(r))}`;
    tech = best.taps === 'strafe' ? `rampstrafe ${best.m === 1 ? 'every face change' : best.m === 2 ? 'every 2nd face change' : 'every 3rd face change'}` : best.taps === 'opp' ? 'counter-strafe taps' : best.taps === 'release' ? 'ease off at the seams' : rTxt ? `hold ${keyName} and a yaw` : `hold ${keyName} the whole ramp`;
    dv = gain;
    // one instruction: the best line a person can hit (the search only keeps hittable inputs)
    const seamWhen = segs.slice(1, 6).map(g => ((g.a - segs[0].a) * dt).toFixed(2) + ' s').join(', ') + (segs.length > 6 ? ', …' : '');
    const other = keyName === 'A' ? 'D' : 'A', hold = `Hold ${keyName}${keyName !== intoName ? ' (into the turn, not the ramp)' : ''}`;
    let how;
    if (best.taps === 'strafe') {
      const at = segs.slice(1).filter((_, j) => j % best.m === best.ph), when = at.slice(0, 6).map(g => ((g.a - segs[0].a) * dt).toFixed(2) + ' s').join(', ') + (at.length > 6 ? ', …' : '');
      const keyDuring = best.tk === key ? '' : best.tk === 0 ? `, letting go of ${keyName} during it` : `, on ${other} during it`;
      how = `${hold}${rTxt ? ` turning ${rTxt}` : ''}. At ${best.m === 1 ? 'each face change' : `every ${best.m === 2 ? '2nd' : '3rd'} face change`} (${when}) tap +${best.sg > 0 ? 'left' : 'right'} at cl_yawspeed ${yawspd(best.th / (best.L * dt))} for ${best.L} ticks${keyDuring}`;
    } else if (best.taps === 'opp') how = `${hold}${rTxt ? ` turning ${rTxt}` : ''}. At each face change (${seamWhen}) tap ${other} for 5 ticks, then straight back to ${keyName}`;
    else if (best.taps === 'release') how = `${hold}${rTxt ? ` turning ${rTxt}` : ''}. At each face change (${seamWhen}) let go of ${keyName} for 3 ticks`;
    else how = rTxt ? `${hold} with +${r > 0 ? 'left' : 'right'} at cl_yawspeed ${yawspd(Math.abs(r))} the whole ride` : `${hold} the whole ride, view still`;
    tips.push(`${how} → leaves with ${f0(best.u)} energy instead of your ${f0(mine.u)} (+${f0(gain)})`);
    tips.push(`What you did: ${inputPattern(F, T, A0, B0)}`);
    if (isCurve && tech && !/rampstrafe/.test(tech)) tech = 'level yaw through the curve';
    target = rTxt ? { yaw: Math.abs(r), dir: Math.sign(r) } : { ramp: segs[1] };
    // the seams (slits) on this ramp, to draw on it: where you crossed each face change, along the seam line.
    // The hull touches a plane with its lowest corner, so the surface point is the origin minus 16·(|nx|+|ny|) along n.
    {
      const tapAt = best.taps === 'strafe' ? new Set(segs.slice(1).filter((_, j) => j % best.m === best.ph).map(g => g.a)) : null;
      // every slit actually crossed: each change of face between ramp ticks over the ride (the coach's seam list merges
      // faces closer than ~2°, so it can skip slits). A slit is marked bold where the best method taps.
      const out = []; let prev = -1;
      for (let i = A0 - 2; i <= B0 && out.length < 40; i++) {
        if (T.kind[i] !== K.RAMP) continue;
        if (prev >= 0 && T.nx[i] * T.nx[prev] + T.ny[i] * T.ny[prev] + T.nz[i] * T.nz[prev] < 0.99995 && i - prev <= 6) {
          const n0 = [T.nx[prev], T.ny[prev], T.nz[prev]], n = [T.nx[i], T.ny[i], T.nz[i]], d = 16 * (Math.abs(n[0]) + Math.abs(n[1]));
          let e = [n0[1] * n[2] - n0[2] * n[1], n0[2] * n[0] - n0[0] * n[2], n0[0] * n[1] - n0[1] * n[0]]; const el = Math.hypot(...e) || 1; e = e.map(q => q / el);
          const p = [F.x[i] - n[0] * d, F.y[i] - n[1] * d, F.z[i] - n[2] * d], o = { p, e, n, tap: tapAt ? [...tapAt].some(t => t >= prev - 3 && t <= i + 3) : false };
          if (geo) { const g = seamFromGeo(geoM, geo, p, n0, n); if (g) { o.a = g.a; o.b = g.b; o.n = g.n; } }
          out.push(o);
        }
        prev = i;
      }
      target.seams = out; target.seamsExact = !!geo;
    }
    for (const x of headOn.slice(0, 1)) tips.push(`${x.at.toFixed(2)} s in the ramp gets ${x.steeper > 0 ? 'steeper' : 'flatter'} (${x.bend.toFixed(1)}°) right across your path: no strafe fixes that; ${x.steeper < 0 ? 'ease off the strafe key for 1–2 ticks as you cross so you don’t press into the flatter face' : 'it’s the line into the ramp that decides it'}`);
    const fx = seams[0];
    push({ kind: 'rampTech', i: first.a - 10, i2: Math.max(last.b, fx.r1.a + 8), focus: fx.r1.a, dv, target, ride: [A0, B0],
      title: `Bumpy ramp (${seams.length} face change${seams.length === 1 ? '' : 's'}): ${tech}`,
      body: `${seams.length} face change${seams.length === 1 ? '' : 's'} cost you ${f0(dvSum)} u/s. Re-ridden with the game’s physics, this line keeps ${f0(dv)} more ${capped ? 'usable ' : ''}energy, same exit.${capped ? ` (energy above the ${f0(R.capCeil)} u/s maxvel ceiling isn’t counted)` : ''}`,
      tips });
  }

  yield;
  // ---- alternative air paths, for checking advice against the map: same speed and height, a different turn
  function airPath(a, h0, sign, rate, total, end) {
    const pts = [[F.x[a], F.y[a], F.z[a]]], ref = [[F.x[a], F.y[a], F.z[a]]];
    let x = F.x[a], y = F.y[a], h = h0, turned = 0;
    for (let k = a + 1; k <= Math.min(end, a1, a + 250); k++) {
      if (T.kind[k] !== K.AIR) break;
      const tr = Math.min(rate * dt, total - turned); if (tr > 0) { h += sign * tr; turned += tr; }
      const v = T.spd[k], hr = h * Math.PI / 180; x += Math.cos(hr) * v * dt; y += Math.sin(hr) * v * dt;
      pts.push([x, y, F.z[k]]); ref.push([F.x[k], F.y[k], F.z[k]]);
    }
    return { pts, ref };
  }
  function yawBlocked(s, rate, fast) {
    const tot = wrapD(hd(s.b) - hd(s.a)), sign = Math.sign(tot) || (s.dir < 0 ? 1 : -1);
    // faster: keep turning at the new rate for the whole strafe; slower: the same total turn, spread over longer
    const total = fast ? Math.abs(tot) : Infinity, end = fast ? s.a + Math.ceil(Math.abs(tot) / Math.max(1, rate) / dt) + 10 : s.b + 20;
    const P = airPath(s.a, hd(s.a), sign, rate, total, end);
    return pathBlocked(geo, P.pts, P.ref);
  }
  // ---- strafe yaw speed: in free air the best turn rate is atan(30 / speed) per tick
  for (const s of R.strafes) {
    if (s.a <= a0 || s.b > a1 || s.ticks < 10 || s.air < s.ticks * 0.8) continue;
    const missed = s.airOptV - s.airUseV, yr = s.yawRatio;
    if (!(missed >= 12) || !isFinite(yr)) continue;
    let id = 0, n = 0; for (let i = s.a; i <= s.b; i++) if (isFinite(T.idealDyaw[i])) { id += T.idealDyaw[i]; n++; }
    if (!n) continue;
    const ideal = id / n / dt, actual = Math.abs(s.turn) / (s.ticks * dt), slow = yr < 0.75, fast = yr > 1.45;
    if (!slow && !fast) continue;
    // with the map loaded: does the suggested turn rate fit between the walls? If not, the nearest rate that does
    let rate = ideal, dvKeep = missed, walled = false;
    if (geo) {
      const fits = r => !yawBlocked(s, r, fast);
      if (!fits(ideal)) {
        walled = true; rate = null;
        for (const f of [0.25, 0.5, 0.75]) { const r = ideal + (actual - ideal) * f; if (fits(r)) { rate = r; dvKeep = missed * (1 - f); break; } }
        if (rate == null || dvKeep < 12) continue;   // the walls need the turn you made
      }
    }
    const key = s.dir < 0 ? 'A' : 'D', room = walled ? ' (the most the walls here leave room for)' : '';
    push({ kind: 'yaw', i: s.a, i2: s.b, dv: dvKeep, target: { yaw: rate, dir: s.dir < 0 ? 1 : -1 },
      title: slow ? `${key} strafe turned too slowly` : `${key} strafe turned too fast`,
      body: `At ${f0(T.spd[s.a])} u/s the most gain comes from turning at about cl_yawspeed ${yawspd(ideal)}. Through this strafe you turned at about cl_yawspeed ${yawspd(actual)} and missed ${f0(missed)} u/s.` + (walled ? ` The walls here don’t leave room for the full change; cl_yawspeed ${yawspd(rate)} fits and keeps ≈${f0(dvKeep)} u/s.` : geo ? ' The map leaves room for it.' : ''),
      tips: slow ? [`Turn faster while holding ${key}: about cl_yawspeed ${yawspd(rate)}${room}`, `If the line can’t take that much turn, hold ${key} for less time instead of turning slower`]
        : [`Turn slower, about cl_yawspeed ${yawspd(rate)}${room}: past the ideal rate, ${key} stops adding speed and only steers`, `Spread the turn over a longer strafe, or split it into two`] });
  }

  yield;
  // ---- unused air: no strafe key and a still mouse while gain was possible (slow line-holding turns don't count)
  { let s0 = -1;
    for (let i = a0 + 1; i <= a1 + 1; i++) {
      const idle = i <= a1 && T.kind[i] === K.AIR && T.smE[i] === 0 && Math.abs(T.dyaw[i]) < 0.15;
      if (idle && s0 < 0) s0 = i;
      if (idle || s0 < 0) continue;
      const len = i - s0, v = T.spd[s0];
      if (len >= 16 && v < R.maxvel * 0.97 && v > 300) {
        const per = Math.sqrt(v * v + 900) - v, idealDeg = Math.atan2(30, v) * 180 / Math.PI;
        const usable = Math.max(0, Math.min(len - 4, Math.floor(8 / idealDeg)));      // at most ~8° of extra turn keeps the line
        const dv = Math.min(usable * per, R.maxvel - v);
        // with the map loaded, the extra turn has to fit: try both directions
        if (geo && dv >= 10 && [1, -1].every(sg => { const P = airPath(s0, hd(s0), sg, idealDeg / dt, usable * idealDeg, i - 1); return pathBlocked(geo, P.pts, P.ref); })) { s0 = -1; continue; }
        if (dv >= 10) push({ kind: 'afk', i: s0, i2: i - 1, dv, target: { yaw: idealDeg / dt, dir: 0 },
          title: `${(len * dt).toFixed(2)} s in the air without strafing`,
          body: `You flew ${(len * dt).toFixed(2)} s at ${f0(v)} u/s with no strafe key and almost no mouse movement. Free air is free speed when you aren’t lining up a board.`,
          tips: [`A short strafe toward your next ramp at cl_yawspeed ${yawspd(idealDeg / dt)} for ${(usable * dt).toFixed(2)} s adds ≈${f0(dv)} u/s and barely moves your line`, `If the line can’t take any turn, alternate two small strafes (A then D) so you gain without drifting`] });
      }
      s0 = -1;
    }
  }

  // ---- hard boards
  for (const r of ramps) {
    if (!r.slam || r.reboard) continue;
    const dv = r.slamE / Math.max(100, T.spd3[Math.max(0, r.a - 1)]);
    if (dv < 20) continue;
    push({ kind: 'slam', i: r.a - 20, i2: r.a + 8, focus: r.a, dv,
      title: `Hard board: ${r.impact.toFixed(1)}° into the ramp`,
      body: `You met this ramp ${r.impact.toFixed(1)}° into its surface (clean boards stay under ${R.opt.slamDeg}°). The impact cost ${f0(dv)} u/s.`,
      tips: [r.approachPitch > Math.abs(r.surfacePitch) + 3 ? `You were falling at ${r.approachPitch.toFixed(0)}° while the ramp only drops ${Math.abs(r.surfacePitch).toFixed(0)}° along your path: board higher up the ramp, or start the drop earlier so you arrive flatter` : `Line up with the ramp before landing: you came in ${Math.abs(90 - r.headingVsFall).toFixed(0)}° off its riding direction`, `Touch the ramp the way you’ll ride it, not across it`] });
  }

  // ---- collisions
  // headhits are usually on purpose (they cut the line short), and a bhop touches the floor by design
  const bhopAt = i => { let jump = false; for (let k = i - 3; k <= i + 2; k++) if (F.buttons[k] & KSF.IN.JUMP) jump = true; if (!jump) return false; let g = 0; for (let k = i; k < i + 8 && k <= a1; k++) if (T.kind[k] === K.GROUND || T.kind[k] === K.FLOOR) g++; return g <= 3; };
  for (const l of R.losses) {
    if (l.i <= a0 || l.i > a1 || !/Wall/.test(l.kind)) continue;
    const dv = Math.max(0, l.v0 - l.v1); if (dv < 40) continue;
    push({ kind: 'wall', i: l.i - 30, i2: l.i2 + 6, focus: l.i, dv,
      title: `${l.kind} hit: −${f0(dv)} u/s`,
      body: `You touched ${l.kind === 'Ceiling' ? 'the ceiling' : 'a wall'} at ${f0(l.v0)} u/s and came out at ${f0(l.v1)} u/s.`,
      tips: ['Take a slightly wider line here; a few units of room is enough', 'Watch this section in first person to see where the edge comes from'] });
  }

  // ---- slopes and floors: part of the map (slopes, autobhop zones), so never a "hit" or a mistake in itself.
  // Touching one always costs the part of your velocity pointing into it (on a flat floor: all your vertical speed);
  // that's the map, not you. What's yours is the rest: speed lost along the surface, i.e. friction from staying on it.
  for (const L of R.landings || []) {
    // only ticks standing on it (the game's on-ground state) have friction; sliding along a slope is used like a ramp,
    // and climbing one turns speed into height, which isn't lost: so the loss is measured as energy on the ground ticks
    if (L.i <= a0 || L.i > a1 || L.ground < 2) continue;   // one tick on the ground = a clean hop
    if (R.stages.some(z => L.i <= z.a && z.a - L.i < 400)) continue;   // standing in a stage start before the prestrafe
    const slope = L.slopeDeg >= 3, what = slope ? `the ${L.slopeDeg.toFixed(0)}° slope` : 'the floor', hop = bhopAt(L.i) || L.jumped;
    const unavoidable = Math.max(0, L.v0 - L.vPlane), dv = Math.max(0, -L.groundE) / Math.max(100, L.vOut);
    if (dv < 30) continue;
    const tips = [`You stood on ${what} for ${L.ground} ticks (${(L.ground * dt).toFixed(3)} s) and ground friction took ${f0(dv)} u/s: ${L.jumped ? 'hop on the first tick you touch it — hold jump through the landing (autobhop zones do the rest)' : 'hold jump as you land so you leave on the first tick'}`];
    if (unavoidable >= 20) tips.push(`The ${f0(unavoidable)} u/s that pointed into the ${slope ? 'slope' : 'floor'} on contact isn’t counted: no landing keeps that part`);
    tips.push(`Energy (as KSF shows it) went from ${f0(L.eK0)} to ${f0(L.eK1)} through this ${slope ? 'slope' : hop ? 'hop' : 'landing'}`);
    push({ kind: 'slope', i: L.i - 30, i2: L.out + 6, focus: L.i, dv,
      title: `${hop && !slope ? 'Bhop' : slope ? 'Slope' : 'Landing'}: ${L.ground} ticks on the ground, −${f0(dv)} u/s`,
      body: `${slope ? `This ${L.slopeDeg.toFixed(0)}° slope` : hop ? 'This bhop' : 'This floor'} is part of the map, so using it isn’t a mistake. Standing on it ${L.ground} ticks instead of one cost ${f0(dv)} u/s to friction.`,
      tips });
  }

  // ---- ladders. Learned from the top 10 on surf_water_run_ksf (and true of CS:S ladders anywhere):
  //  · the climb: W plus a strafe key while looking well up (45–65°) climbs at ~390 u/s; everyone fast does this
  //  · the exit decides the section: leaving the top sideways (the ladder strafe: keep the strafe key, the ladder carries
  //    you off to the side) with ~250–270 u/s horizontal and little left going up; leaving mostly upward cost ~0.2 s
  for (const L of R.ladders || []) {
    if (L.a <= a0 || L.a > a1 || !L.up || L.climbTicks < 5) continue;
    const tips = []; let dv = 0;
    const CLIMB = 390, side = L.sideShare >= 0.6, looking = L.pitch <= -35, off = Math.abs(L.yawOff), faced = !isFinite(off) || (off >= 45 && off <= 75);
    if (L.climbRate < CLIMB * 0.95 || !side || !looking) {
      dv += Math.max(0, CLIMB - L.climbRate);
      const away = L.key === 'A' ? 'right' : 'left';
      tips.push(`Climb: you went up at ${f0(L.climbRate)} u/s${!side ? ' holding only W' : ''}${!looking ? `, looking only ${f0(-L.pitch)}° up` : ''}${side && !faced ? `, facing ${f0(off)}° off the ladder` : ''}. Fast climbs hold W and a strafe key together, look 45–65° up, and face about 55–65° off the ladder, turned away from the strafe key (holding ${L.key}: look ${away} of it): that climbs at about ${CLIMB} u/s`);
    }
    const exitGood = L.leaveVh >= 245;
    if (!exitGood) {
      dv += Math.max(0, 260 - L.leaveVh);
      tips.push(`Exit: you left the top at ${f0(L.leaveVh)} u/s sideways with ${f0(Math.max(0, L.leaveVz))} u/s still going up. Fast runs leave at 250–270 u/s sideways with only ~120–160 going up: near the top keep the strafe key held and turn toward the side you’ll leave on, so the ladder carries you off sideways (ladder strafe) instead of popping you straight up`);
    }
    if (dv < 15) continue;
    tips.push(`On the ladder ${((L.out - L.a) * dt).toFixed(2)} s, ${f0(L.dz)} units climbed${L.exitTicks ? `, ${L.exitTicks} ticks moving sideways at the top` : ''}${L.jumped ? ', jumped as you came off' : ''}`);
    push({ kind: 'ladder', i: L.a - 20, i2: L.out + 30, focus: L.a, dv,
      title: `Ladder: ${!exitGood ? `left the top at ${f0(L.leaveVh)} u/s sideways` : `climbed at ${f0(L.climbRate)} u/s`}`,
      body: `Ladders are part of the map: grabbing one stops you, and from there your keys set your speed. What decides the time is how fast you climb and how you leave the top.`,
      tips });
  }

  // ---- staged maps: the prestrafe out of each stage start decides a lot
  {
    const peers = (A.map ? idx().byMap.get(A.map.name) || [] : []).filter(r => r.file !== A.name && r.s && r.s.zones && r.s.zones.length === R.stages.length && !logFlag(r));
    R.stages.forEach((z, k) => {
      if (!R.staged && k > 0) return;   // linear maps: only the start zone has a prestrafe
      const first = k === 0;            // the timer starts at the zone edge: time spent before it is free
      const ex = z.a; let j = ex - 1;
      while (j > 0 && T.kind[j] !== K.GROUND && ex - j < 200) j--;
      if (T.kind[j] !== K.GROUND) return;
      let g0 = j; while (g0 > 0 && T.kind[g0 - 1] === K.GROUND && j - g0 < 400) g0--;
      const vEx = T.spd[ex], vJump = T.spd[j];
      let vMax = 0; for (let i = g0; i <= j; i++) vMax = Math.max(vMax, T.spd[i]);
      let reach = j; for (let i = g0; i <= j; i++) if (T.spd[i] >= vMax * 0.97) { reach = i; break; }
      const ps = peers.map(r => r.s.zones[k][1]).filter(v => v > 0).sort((p, q) => q - p);
      const top = ps.length >= 3 ? ps[2] : NaN;   // the 3rd-best logged exit: fast, but not a one-off
      const tips = [];
      if (vJump < vMax * 0.97) tips.push(`You jumped at ${f0(vJump)} u/s after peaking at ${f0(vMax)}: jump at the top of the run-up, not after it fades`);
      if (!first && (reach - g0) * dt > 0.45) tips.push(`It took ${((reach - g0) * dt).toFixed(2)} s on the ground to reach full speed: prestrafe with the strafe key and a steady mouse turn, or start further back`);
      const airT = (ex - j) * dt; if (airT > 0.1 && vEx - vJump < 8) tips.push(first ? `Strafe out of the jump before the zone edge: the timer hasn’t started, so every unit you gain there is free` :`You spent ${airT.toFixed(2)} s in the air before the zone edge without gaining: strafe out of the jump`);
      const gap = isFinite(top) ? top - vEx : 0;
      if (gap < 8 && !tips.length) return;
      if (!tips.length) tips.push('Fast runs carry more speed out of this start: begin the run-up further back and jump at full speed');
      push({ kind: 'pre', i: Math.max(g0, ex - 70), i2: ex + 12, focus: ex, dv: Math.max(0, gap), target: { exit: top },
        title: `${z.name} start: left at ${f0(vEx)} u/s`,
        body: (first ? `The timer starts when you leave the start zone, so the run-up and jump can take as long as you like: only the speed you cross the edge with counts. You crossed it at ${f0(vEx)} u/s (jumped at ${f0(vJump)}).` : `Run-up ${((j - g0) * dt).toFixed(2)} s over ${f0(T.dist[j] - T.dist[g0])} units, jumped at ${f0(vJump)} u/s, crossed the zone edge at ${f0(vEx)} u/s.`) + (isFinite(top) ? ` Fast logged runs leave this start at about ${f0(top)} u/s.` : ''),
        tips });
    });
  }

  // ---- the line to follow for more off-grid speed: re-ride the same faces from the same spot with the same physics
  // (gravity, surface clip, per-axis cap), easing the heading toward the diagonal at a turn a human can hold, and only
  // keep a change that still lands on the next ramp where you boarded it.
  // The hull touches a ramp with its lowest corner, which sits 16·(|nx|+|ny|) below the origin along the normal.
  const contact = (p, n) => [p[0] - 16 * Math.sign(n[0]), p[1] - 16 * Math.sign(n[1]), p[2]];
  // memoised on a 2 u grid (faceMemo): the physics search asks about the same spots of a face thousands of times
  function onRealFace(c, n) {
    const mk = Math.round(c[0] / 2) + ',' + Math.round(c[1] / 2) + ',' + Math.round(c[2] / 2) + ',' + Math.round(n[0] * 500) + ',' + Math.round(n[1] * 500) + ',' + Math.round(n[2] * 500);
    let ok = faceMemo.get(mk); if (ok === undefined) faceMemo.set(mk, ok = onRealFace0(c, n));
    return ok;
  }
  function onRealFace0(c, n) {
    const P = geoM.pos, I = geoM.idx, Nn = geo.Nn; let ok = false;
    geo.near(c, 32, t => {
      if (ok || Math.abs(Nn[t * 3] * n[0] + Nn[t * 3 + 1] * n[1] + Nn[t * 3 + 2] * n[2]) < 0.985) return;
      const a = I[t * 3] * 3, d = (c[0] - P[a]) * Nn[t * 3] + (c[1] - P[a + 1]) * Nn[t * 3 + 1] + (c[2] - P[a + 2]) * Nn[t * 3 + 2]; if (Math.abs(d) > 12) return;
      const b = I[t * 3 + 1] * 3, cc = I[t * 3 + 2] * 3, q = [c[0] - d * Nn[t * 3], c[1] - d * Nn[t * 3 + 1], c[2] - d * Nn[t * 3 + 2]];
      if (triDist(q, [P[a], P[a + 1], P[a + 2]], [P[b], P[b + 1], P[b + 2]], [P[cc], P[cc + 1], P[cc + 2]]) <= 24) ok = true;
    });
    return ok;
  }
  // Are the faces you really rode in the map model? An older model (before prop ramps were read), a prop over the
  // budget or a stock model leaves them out; then the face checks fall back to the distance from your own line
  // instead of rejecting every suggestion on that ramp.
  function facesKnown(a, b) {
    if (!geo) return false;
    const mk = a + ':' + b; if (knownMemo.has(mk)) return knownMemo.get(mk);
    let n = 0, ok = 0;
    for (let k = a; k <= b; k += Math.max(1, (b - a) >> 3)) if (T.kind[k] === K.RAMP) { n++; if (onRealFace([F.x[k] - 16 * Math.sign(T.nx[k]), F.y[k] - 16 * Math.sign(T.ny[k]), F.z[k]], [T.nx[k], T.ny[k], T.nz[k]])) ok++; }
    const r = n > 0 && ok >= n * 0.75; knownMemo.set(mk, r); return r;
  }
  function nextBoard(f) {
    const end = T.kind[f] === K.RAMP ? (rideEnd(f) ?? f) : f;
    return R.ramps.find(r => r.a > end + 1 && r.a <= a1) || null;
  }
  function gridSim(f, sign, delta, nb) {
    const g = R.opt.gravity || 800, rate = delta / 0.15 * dt, hT = Math.atan2(F.vy[f], F.vx[f]) * 180 / Math.PI + sign * delta;
    let x = F.x[f], y = F.y[f], z = F.z[f], vx = F.vx[f], vy = F.vy[f], vz = F.vz[f];
    let n = T.kind[f] === K.RAMP ? [T.nx[f], T.ny[f], T.nz[f]] : null, pd = n ? n[0] * x + n[1] * y + n[2] * z : 0, off = 0, rode = !!n;
    const pts = [[x, y, z]], face = [n], spd = [Math.hypot(vx, vy)];
    const nN = nb ? [T.nx[nb.a], T.ny[nb.a], T.nz[nb.a]] : null, Q = nb ? [F.x[nb.a], F.y[nb.a], F.z[nb.a]] : null;
    const stop = nb ? Math.min(a1, nb.a + 40) : Math.min(a1, f + 220);
    let cross = null, maxDw = 0, offFace = false; const faceGeo = n && facesKnown(f, rideEnd(f) ?? f);
    for (let k = f + 1; k <= stop; k++) {
      // the real ride decides which face you're on; once it leaves the ramp the simulated one flies too
      if (rode && T.kind[k] === K.RAMP && (!nb || k < nb.a)) { const nn = [T.nx[k], T.ny[k], T.nz[k]]; if (!n || nn[0] * n[0] + nn[1] * n[1] + nn[2] * n[2] < 0.9995) { n = nn; pd = n[0] * x + n[1] * y + n[2] * z; } off = 0; }
      else if (n && ++off > 2) { n = null; rode = false; }
      if (T.kind[k] === K.TELEPORT || T.kind[k] === K.GROUND || T.kind[k] === K.WALL) break;
      const h = Math.atan2(vy, vx) * 180 / Math.PI, d = ((hT - h) % 360 + 540) % 360 - 180, turn = Math.max(-rate, Math.min(rate, d)) * Math.PI / 180;
      const hv = Math.hypot(vx, vy), an = Math.atan2(vy, vx) + turn; vx = Math.cos(an) * hv; vy = Math.sin(an) * hv;
      vz -= g * dt;
      if (n) { const into = vx * n[0] + vy * n[1] + vz * n[2]; if (into < 0) { vx -= into * n[0]; vy -= into * n[1]; vz -= into * n[2]; } }
      vx = Math.max(-mv, Math.min(mv, vx)); vy = Math.max(-mv, Math.min(mv, vy)); vz = Math.max(-mv, Math.min(mv, vz));
      x += vx * dt; y += vy * dt; z += vz * dt;
      if (n) { const sd = n[0] * x + n[1] * y + n[2] * z - pd; if (sd < 0) { x -= sd * n[0]; y -= sd * n[1]; z -= sd * n[2]; } }
      pts.push([x, y, z]); face.push(n); spd.push(Math.hypot(vx, vy));
      // how far up/down the face the line has drifted from where you rode it (a face is only so tall)
      if (n && T.kind[k] === K.RAMP) {
        if (faceGeo) { if (!offFace && (k - f) % 3 === 0 && !onRealFace([x - 16 * Math.sign(n[0]), y - 16 * Math.sign(n[1]), z], n)) offFace = true; }
        else {
          const hl = Math.hypot(n[0], n[1]) || 1, ux = -n[1] / hl, uy = n[0] / hl, wx = -n[2] * uy, wy = n[2] * ux, wz = n[0] * uy - n[1] * ux;
          maxDw = Math.max(maxDw, Math.abs((x - F.x[k]) * wx + (y - F.y[k]) * wy + (z - F.z[k]) * wz));
        }
      }
      if (nN && !n && (x - Q[0]) * nN[0] + (y - Q[1]) * nN[1] + (z - Q[2]) * nN[2] <= 0 && vx * nN[0] + vy * nN[1] + vz * nN[2] < 0) { cross = { k: pts.length - 1, p: [x, y, z] }; break; }
    }
    return { f, pts, face, spd, cross, nN, Q, maxDw, offFace, flight: nb ? (nb.a - (rideEnd(f) ?? f)) * dt : Infinity };
  }
  // does the changed line still land on the next ramp close to where you boarded it? (along the ramp is fine, up/down it isn't)
  function lands(L) {
    // on the face: the real face when the map is loaded, otherwise no more than ~128 u up or down from your ride
    if (L.offFace || L.maxDw > 128) return false;
    // a long flight leaves plenty of air control to line up the next ramp; only short hops have to land as they are
    if (!L.nN || L.flight > 0.5) return true;
    if (!L.cross) return false;
    const n = L.nN, D = [L.cross.p[0] - L.Q[0], L.cross.p[1] - L.Q[1], L.cross.p[2] - L.Q[2]];
    const hl = Math.hypot(n[0], n[1]) || 1, u = [-n[1] / hl, n[0] / hl, 0], w = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
    const du = D[0] * u[0] + D[1] * u[1], dw = D[0] * w[0] + D[1] * w[1] + D[2] * w[2];
    return Math.abs(dw) <= 128 && Math.abs(du) <= 1200;
  }
  // The suggested line as a change to YOUR ride. On the ramp: your ride plus the effect of easing toward the diagonal
  // (simulated with and without the turn). After leaving it: you re-aim in the air, so the line ends exactly where you
  // boarded the next ramp, and the re-aim has to be one you could make in the time you have in the air.
  function perturbed(f, L0, Ld, nb) {
    const n = Math.min(L0.pts.length, Ld.pts.length);
    const onRamp = T.kind[f] === K.RAMP, exitK = onRamp ? Math.min(n - 1, (rideEnd(f) ?? f) - f) : 0;
    const endK = nb ? Math.min(n - 1, nb.a - f) : n - 1;
    if (endK < 2) return { ok: false, why: 'too short' };
    const off = k => [Ld.pts[k][0] - L0.pts[k][0], Ld.pts[k][1] - L0.pts[k][1], Ld.pts[k][2] - L0.pts[k][2]];
    const dS = k => Ld.spd[k] - L0.spd[k];
    let offAt, spdAt;
    if (onRamp) {
      const oe = off(exitK), se = dS(exitK), span = Math.max(1, endK - exitK);
      offAt = k => k <= exitK ? off(k) : oe.map(v => v * (1 - (k - exitK) / span));
      spdAt = k => k <= exitK ? dS(k) : se * (1 - (k - exitK) / span);
      // can the air time absorb the re-aim? (~800 u/s² of sideways control from air strafing at speed)
      const flightT = span * dt, need = Math.hypot(oe[0], oe[1]);
      if (nb && need > 0.5 * 800 * flightT * flightT) return { ok: false, why: 'no room to re-aim' };
    } else {
      // turning in the air: ease toward the diagonal, then come back onto the line to the same board
      const oe = off(endK);
      offAt = k => { const o = off(k), s2 = k / endK; return [o[0] - oe[0] * s2, o[1] - oe[1] * s2, o[2] - oe[2] * s2]; };
      spdAt = k => dS(k) * (1 - k / endK);
      let bulge = 0; for (let k = 0; k <= endK; k += 3) bulge = Math.max(bulge, Math.hypot(...offAt(k).slice(0, 2)));
      if (bulge > 160) return { ok: false, why: 'bulge' };
    }
    const pts = [], face = [], spd = [];
    for (let k = 0; k <= endK; k++) {
      const q = f + k, o = offAt(k);
      pts.push([F.x[q] + o[0], F.y[q] + o[1], F.z[q] + o[2]]);
      face.push(T.kind[q] === K.RAMP && (!onRamp || k <= exitK) ? [T.nx[q], T.ny[q], T.nz[q]] : null);
      spd.push(T.spd[q] + spdAt(k));
    }
    // the part on the ramp stays on the face you rode: the real face when the map is loaded, else within ~64 u of your line
    const faceGeo = onRamp && facesKnown(f, f + exitK);
    for (let k = 0; k <= exitK && onRamp; k += 2) {
      const nn = face[k]; if (!nn) continue;
      if (faceGeo) { if (!onRealFace([pts[k][0] - 16 * Math.sign(nn[0]), pts[k][1] - 16 * Math.sign(nn[1]), pts[k][2]], nn)) return { ok: false, why: 'off face' }; }
      else {
        const hl = Math.hypot(nn[0], nn[1]) || 1, ux = -nn[1] / hl, uy = nn[0] / hl, wx = -nn[2] * uy, wy = nn[2] * ux, wz = nn[0] * uy - nn[1] * ux, q = f + k;
        if (Math.abs((pts[k][0] - F.x[q]) * wx + (pts[k][1] - F.y[q]) * wy + (pts[k][2] - F.z[q]) * wz) > 64) return { ok: false, why: 'drift' };
      }
    }
    if (geo && pathBlocked(geo, pts, pts.map((_, k) => [F.x[f + k], F.y[f + k], F.z[f + k]]))) return { ok: false, why: 'wall' };
    const L = { f, pts, face, spd, cross: null, nN: null, ok: true, exitK };
    if (nb) { L.nN = [T.nx[nb.a], T.ny[nb.a], T.nz[nb.a]]; L.cross = { k: endK, p: pts[endK] }; }
    return L;
  }
  yield;
  // ---- maxvel: the cap is per axis, so riding further off the grid (toward a diagonal) carries more speed at the cap
  { let s0 = -1;
    for (let i = a0 + 1; i <= a1 + 1; i++) {
      const on = i <= a1 && T.kind[i] !== K.GROUND && T.kind[i] !== K.TELEPORT && capAxis(i);
      if (on && s0 < 0) s0 = i;
      if (on || s0 < 0) continue;
      const len = i - s0;
      if (len >= 25) {
        let th = 0, n = 0; for (let k = s0; k < i; k++) { const ax = Math.abs(F.vx[k]), ay = Math.abs(F.vy[k]); th += Math.atan2(Math.min(ax, ay), Math.max(ax, ay)) * 180 / Math.PI; n++; }
        th /= n;   // 0 = along an axis, 45 = diagonal
        const f = s0 + 10, mid = (s0 + i) >> 1, h = Math.atan2(F.vy[mid], F.vx[mid]) * 180 / Math.PI, diag = Math.atan2(Math.sign(F.vy[mid]) || 1, Math.sign(F.vx[mid]) || 1) * 180 / Math.PI;
        const dir = wrapD(diag - h) > 0 ? 'left' : 'right', axis = Math.abs(F.vx[mid]) >= Math.abs(F.vy[mid]) ? 'X' : 'Y', other = axis === 'X' ? 'Y' : 'X';
        const sign = dir === 'left' ? 1 : -1, nb = nextBoard(f);
        // the biggest turn toward the diagonal (up to 6°) that still lands on the next ramp
        // the suggested turn as a change to YOUR ride: simulate with and without it, add the difference to your real path
        yield;
        let delta = 0, line = null; const L0 = gridSim(f, sign, 0, nb);
        for (let d = Math.floor(Math.min(6, 45 - th)); d >= 1; d--) {
          const L = perturbed(f, L0, gridSim(f, sign, d, nb), nb);
          if (!L.ok) { (A._gridDbg = A._gridDbg || []).push({ f, d, why: L.why }); continue; }
          delta = d; line = L; break;
        }
        const now = mv / Math.cos(th * Math.PI / 180), better = mv / Math.cos((th + delta) * Math.PI / 180), dv = better - now;
        if (line && dv >= 25) push({ kind: 'grid', i: s0, i2: Math.min(i - 1, s0 + 60), focus: f, dv, target: { grid: th + delta, diag, line },
          title: `Off-grid maxvel: ${f0(now)} → ${f0(better)} u/s`,
          body: `You held the ${f0(mv)} cap on the ${axis} axis for ${(len * dt).toFixed(1)} s, riding close to the grid (${f0(now)} u/s). The cap is per axis, so the more diagonal you ride, the more speed you keep: ${delta}° more off-grid here is worth ≈${f0(dv)} u/s${nb ? ' and still lands on the next ramp' : ''}.`,
          tips: [`Follow the pink line on the ramp: this ride with ${delta}° more toward the diagonal${nb ? ', ending where it boards the next ramp (pink ring)' : ''}. The pink dot is where you would be`, `Ease ${dir} as you reach the cap: +${dir} at cl_yawspeed ${yawspd(delta / 0.15)} for about 0.15 s`, `While you’re capped on ${axis}, strafe toward the diagonal: the strafe adds speed on ${other}, which isn’t capped`, 'While you’re at the cap a harder board costs little: most of the speed it takes would be removed by the cap anyway'] });
      }
      s0 = -1;
    }
  }

  yield;
  // ---- maxvel incline tech (seen in .x's surf_the_gloaming WR, 13–15 s): when a ramp keeps pushing into an axis that's
  // already at the cap, the cap deletes that push every tick. Dropping lower on the ramp and riding back up it at an angle
  // lets the slope feed the OTHER horizontal axis instead, which isn't capped, so the extra speed is kept.
  // Detected from physics on any map: a maxvel downhill into a maxvel uphill, one horizontal axis held at the cap, almost no speed on the other,
  // vertical speed not capped, the cap actively removing energy, and a ramp that slopes across the other axis.
  { let s0 = -1, E = 0;
    for (let i = a0 + 1; i <= a1 + 1; i++) {
      const ax = Math.abs(F.vx[i]), ay = Math.abs(F.vy[i]), va = Math.max(ax, ay), vb = Math.min(ax, ay), th = Math.atan2(vb, va) * 180 / Math.PI;
      const on = i <= a1 && (T.kind[i] === K.RAMP || T.kind[i] === K.OTHER) && va >= mv - 1.5 && th < 6 && Math.abs(F.vz[i]) < mv - 2;
      // energy the ramp gave you that vanished: speed²/2 + g·height should stay constant on a smooth ramp, so what disappears on these ticks went to the cap
      if (on) { if (s0 < 0) { s0 = i; E = 0; } E += Math.max(0, T.E[i - 1] - T.E[i]); continue; }
      if (s0 < 0) continue;
      const len = i - s0, s1 = i - 1; s0 = s0;
      if (len >= 10 && E > 15000) {
        // the ramp under it, and whether it slopes across the uncapped axis
        let n = null; for (let k = s0 - 10; k <= s1 + 5 && !n; k++) if (T.kind[k] === K.RAMP) n = [T.nx[k], T.ny[k], T.nz[k]];
        const capX = Math.abs(F.vx[s0]) >= Math.abs(F.vy[s0]), nb = n ? (capX ? n[1] : n[0]) : 0, hl = n ? Math.hypot(n[0], n[1]) : 0;
        // it needs a maxvel downhill feeding into a maxvel uphill on the same ride: the drop builds the speed the cap
        // throws away, and the climb back up is where the incline keeps it on the other axis
        const onR = k => T.kind[k] === K.RAMP || T.kind[k] === K.OTHER, vaOf = k => Math.max(Math.abs(F.vx[k]), Math.abs(F.vy[k]));
        let kd = -1, upHill = false;   // the climb has to come after the drop
        for (let k = Math.max(a0, s0 - 40); k <= s1 && kd < 0; k++) if (onR(k) && vaOf(k) >= mv - 25 && F.vz[k] <= -300) kd = k;
        const down = kd >= 0;
        for (let k = Math.max(s0, kd + 1); down && k <= Math.min(a1, s1 + 60) && !upHill; k++) if (onR(k) && vaOf(k) >= mv - 25 && F.vz[k] >= 100) upHill = true;
        if (n && hl > 0.1 && Math.abs(nb) / hl >= 0.35 && down && upHill) {
          // only part of it can really be turned sideways: calibrated on surf_the_gloaming, where the same waste on t doggy's
          // run (≈650 u/s worth) is what .x turned into ≈100 u/s by using the incline
          const vSide = Math.sqrt(2 * E), raw = Math.sqrt(mv * mv + vSide * vSide) - mv, gain = Math.min(raw * 0.15, mv * 0.04), axis = capX ? 'X' : 'Y', other = capX ? 'Y' : 'X';
          // up the slope (level part), and the 45° line to ride back up on
          const up = [-n[0] / hl, -n[1] / hl], along = capX ? [Math.sign(F.vx[s0]), 0] : [0, Math.sign(F.vy[s0])];
          const d = [along[0] + (capX ? 0 : up[0]), along[1] + (capX ? up[1] : 0)], dl = Math.hypot(d[0], d[1]) || 1;
          const diag = Math.atan2(d[1] / dl, d[0] / dl) * 180 / Math.PI;
          if (gain >= 15) push({ kind: 'incline', i: Math.max(a0, s0 - 60), i2: s1, focus: s0, dv: gain, target: { diag, grid: 0 },
            title: `Maxvel incline: ≈${f0(gain)} u/s to take here`,
            body: `For ${(len * dt).toFixed(2)} s you sat at the ${f0(mv)} cap on ${axis} with almost no ${other} speed while the ramp kept pushing into ${axis}, so the cap deleted that push (energy worth ${f0(raw)} u/s). The ramp also slopes across ${other}: riding it at an angle lets the slope feed ${other} instead. Top runs that use this keep about 15% of such waste, so ≈${f0(gain)} u/s here.`,
            tips: [`Drop lower on this ramp before the cap kicks in, then ride back up it at an angle (toward the pink arrow): the slope turns your height into ${other} speed, which isn’t capped, while ${axis} stays at ${f0(mv)}`,
              `That’s ≈${f0(mv + gain)} u/s here instead of ${f0(mv)}. The usual rule “stay as high as possible at maxvel” misses this`,
              'It trades height for speed: check the next ramp is still reachable from lower down (for an example of the tech, watch .x’s surf_the_gloaming WR at 13–15 s)'] });
        }
      }
      s0 = -1;
    }
  }

  // keep it watchable: the most valuable moments, at least 1.5 s apart, at most 8, played in order
  const pick = [];
  for (const m of out.slice().sort((p, q) => q.dv * (q.kind === 'pre' ? 1.5 : 1) - p.dv * (p.kind === 'pre' ? 1.5 : 1))) {
    if (pick.length >= 8) break;
    if (pick.some(p => Math.abs(p.focus - m.focus) < 100)) continue;
    m.i = Math.max(0, m.i); m.i2 = Math.min(N - 1, Math.max(m.i2, m.focus));
    pick.push(m);
  }
  pick.sort((p, q) => p.focus - q.focus);
  return ({ moments: pick, found: out.length, absorbed, total: pick.reduce((p, m) => p + m.dv, 0), worth: pick.reduce((p, m) => p + m.worth, 0) });
}
const coachTag = k => `<span class="ctag" style="border-color:${COACH_KIND[k][1]};color:${COACH_KIND[k][1]}">${COACH_KIND[k][0]}</span>`;
// ---------- learning from the best: for each split where you lose time to the logged top runs, load the run that's
// fastest there, line it up with yours by position, find where the gap opens and say what that run does differently.
// Only splits where they're actually faster count, so the advice is always about time, not just speed.
function coachCompare(A) { return A._cmpP || (A._cmpP = coachCompareRun(A)); }
// the top runs it loads, shared between splits and between runs of the same map (often the same run is fastest in
// several splits): one download each, the last 6 kept
const CMPRUNS = new Map();
function cmpRun(c) {
  const have = S.runs.find(x => x.name === c.file) || S.ghosts.find(x => x.name === c.file); if (have) return Promise.resolve(have);
  let p = CMPRUNS.get(c.file);
  if (p) CMPRUNS.delete(c.file);
  else { p = fetchRec(c.file).then(b => loadRun(b, c.file, { map: c.map, player: c.player })); p.catch(() => CMPRUNS.delete(c.file)); }
  CMPRUNS.set(c.file, p); while (CMPRUNS.size > 6) CMPRUNS.delete(CMPRUNS.keys().next().value);
  return p;
}
async function coachCompareRun(A) {
  A._cmp = [];
  const R = A.R, T = R.T, F = R.rec.frames, dt = R.opt.dt, mv = R.maxvel, K = R.KIND;
  if (!A.map || !R.stages.length) return A._cmp;
  const mine = A.meta.player;
  const cands = bestPerPlayer((idx().byMap.get(A.map.name) || []).filter(r => r.file !== A.name && r.player !== mine && hasRec(r) && !logFlag(r) && r.s && r.s.zones && r.s.zones.length === R.stages.length)).slice(0, 10);
  if (!cands.length) return A._cmp;
  const zones = R.stages.map((z, k) => {
    const my = z.b - z.a; let best = null;
    for (const c of cands) { const t = c.s.zones[k][0]; if (t > 0 && (!best || t < best.t)) best = { c, t }; }
    return { k, z, my, best, loss: best ? (my - best.t) * dt : 0 };
  }).filter(x => x.best && x.loss >= 0.014).sort((p, q) => q.loss - p.loss).slice(0, 3);   // even one tick matters near the top
  const thOf = (vx, vy) => { const ax = Math.abs(vx), ay = Math.abs(vy); return Math.atan2(Math.min(ax, ay), Math.max(ax, ay)) * 180 / Math.PI; };
  for (const Z of zones) {
    let B;
    try { B = await cmpRun(Z.best.c); } catch (e) { continue; }
    const zb = B.R.stages[Z.k]; if (!zb) continue;
    const RB = B.R, TB = RB.T, FB = RB.rec.frames, name = B.meta.player;
    // line the runs up by position: for each of your ticks, their nearest tick (moving forward only)
    const za = Z.z, map = new Int32Array(za.b - za.a + 1); let j = zb.a;
    for (let i = za.a; i <= za.b; i++) {
      let bestJ = j, bd = Infinity;
      for (let q = j; q <= Math.min(zb.b, j + 60); q++) { const d = (FB.x[q] - F.x[i]) ** 2 + (FB.y[q] - F.y[i]) ** 2 + (FB.z[q] - F.z[i]) ** 2; if (d < bd) { bd = d; bestJ = q; } }
      j = bestJ; map[i - za.a] = j;
    }
    const gap = i => (i - za.a) - (map[i - za.a] - zb.a);   // ticks you're behind at this point
    // ---- skips: a stretch of your run that passes nowhere near their route (> 400 u, at most > 600 u away) while they
    // get from where they leave your route to where they rejoin it much faster. That's a different route, not a worse line.
    const skips = [];
    {
      const C = 256, H = new Map(), key = (x, y, z) => Math.floor(x / C) + ',' + Math.floor(y / C) + ',' + Math.floor(z / C);
      for (let q = zb.a; q <= zb.b; q++) { const k = key(FB.x[q], FB.y[q], FB.z[q]); if (!H.has(k)) H.set(k, []); H.get(k).push(q); }
      const near = i => { let bd = Infinity, bj = -1; const cx = Math.floor(F.x[i] / C), cy = Math.floor(F.y[i] / C), cz = Math.floor(F.z[i] / C);
        for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) for (let c = -2; c <= 2; c++) { const L = H.get((cx + a) + ',' + (cy + b) + ',' + (cz + c)); if (!L) continue; for (const q of L) { const d = (FB.x[q] - F.x[i]) ** 2 + (FB.y[q] - F.y[i]) ** 2 + (FB.z[q] - F.z[i]) ** 2; if (d < bd) { bd = d; bj = q; } } }
        return [Math.sqrt(bd), bj]; };
      let s0 = -1, mx = 0;
      for (let i = za.a; i <= za.b; i++) {
        const [d, q] = near(i);
        if (d > 400) { if (s0 < 0) { s0 = i; mx = 0; } mx = Math.max(mx, d); continue; }
        if (s0 >= 0) {
          const ql = near(s0 - 1)[1], my = (i - s0) * dt, their = (q - ql) * dt;
          if (mx > 600 && ql >= 0 && q > ql && my - their >= 0.75 && my / Math.max(0.1, their) >= 1.4) skips.push({ a: s0, b: i, ql, qr: q, my, their, saves: my - their });
          s0 = -1;
        }
      }
    }
    for (const sk of skips) {
      // the camera pulls back to show both routes: frame them together
      let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
      const grow = (x, y, z) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); z0 = Math.min(z0, z); x1 = Math.max(x1, x); y1 = Math.max(y1, y); z1 = Math.max(z1, z); };
      for (let i = sk.a; i <= sk.b; i++) grow(F.x[i], F.y[i], F.z[i]);
      for (let q = sk.ql; q <= sk.qr; q++) grow(FB.x[q], FB.y[q], FB.z[q]);
      const view = { c: [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2], r: Math.max(400, Math.hypot(x1 - x0, y1 - y0, z1 - z0) / 2), ang: Math.atan2(F.vy[sk.a], F.vx[sk.a]) + Math.PI * 0.8 };
      const f = Math.max(za.a, sk.a - 40), qf = Math.max(zb.a, sk.ql - (sk.a - f)), pts = [], face = [], spd = [], yaw = [], pitch = [];
      for (let q = qf; q <= Math.min(zb.b, sk.qr + 60); q++) { pts.push([FB.x[q], FB.y[q], FB.z[q]]); face.push(TB.kind[q] === K.RAMP ? [TB.nx[q], TB.ny[q], TB.nz[q]] : null); spd.push(TB.spd[q]); yaw.push(FB.yaw[q]); pitch.push(FB.pitch[q]); }
      const tAt = i => (T.t[i] - T.t[R.startI]).toFixed(2);
      A._cmp.push({ kind: 'skip', i: f, i2: sk.b + 20, focus: sk.a, dv: 0, sec: sk.saves, worth: sk.saves, who: name, zone: za.name, t: T.t[sk.a] - T.t[R.startI],
        target: { line: { f, pts, face, spd, yaw, pitch, cross: null, nN: null, gold: true }, who: name, skip: { view, mine: [sk.a, sk.b], theirs: [sk.ql - qf, sk.qr - qf] } },
        title: `${za.name}: ${name} skips this part (${sk.saves.toFixed(2)} s faster)`,
        body: `From ${tAt(sk.a)} s to ${tAt(sk.b)} s you ride a part of the map ${name} never goes near: they leave your route here and rejoin it ${sk.their.toFixed(2)} s later, where it takes you ${sk.my.toFixed(2)} s. That’s a different route (a skip), not a worse line on the same ramps.`,
        tips: [`Side by side: your view on the left, ${name}’s on the right, at the same moment`, `${name} leaves your route at ${f0(TB.spd[sk.ql])} u/s, ${f0(FB.z[sk.ql] - F.z[sk.a - 1])} units ${FB.z[sk.ql] >= F.z[sk.a - 1] ? 'higher' : 'lower'} than you were when you went the other way`, `Learn the skip from ${name}’s replay: open it from the map page and watch from ${((sk.ql - RB.startI) * dt).toFixed(2)} s`] });
    }
    const W = Math.min(za.b - za.a, Math.round(1.2 / dt)); let i0 = za.a, gw = -Infinity;
    for (let i = za.a; i + W <= za.b; i += 2) { const g = gap(i + W) - gap(i); if (g > gw) { gw = g; i0 = i; } }
    const i1 = i0 + W, j0 = map[i0 - za.a], j1 = map[i1 - za.a];
    if (gw < 1 || skips.some(sk => i0 <= sk.b && i1 >= sk.a)) continue;   // that gap is the skip, already explained
    // what's different in that stretch
    const avg = (a, b, f) => { let s = 0, n = 0; for (let k = a; k <= b; k++) { const v = f(k); if (isFinite(v)) { s += v; n++; } } return n ? s / n : NaN; };
    const spdA = avg(i0, i1, k => T.spd[k]), spdB = avg(j0, j1, k => TB.spd[k]);
    // energy measured against the same height for both runs (yours), so a higher, slower line and a lower, faster one compare fairly
    const gE = R.opt.gravity || 800, zr = R.zRef, eu = (v, z) => Math.min(R.capCeil || Infinity, Math.sqrt(Math.max(0, v * v + 2 * gE * (z - zr))));   // usable: capped at the maxvel ceiling
    const enA = avg(i0, i1, k => eu(T.spd3[k], F.z[k])), enB = avg(j0, j1, k => eu(TB.spd3[k], FB.z[k]));
    const distA = T.dist[i1] - T.dist[i0], distB = TB.dist[j1] - TB.dist[j0];
    const dz = avg(i0, i1, k => FB.z[map[k - za.a]] - F.z[k]);
    const capA = avg(i0, i1, k => Math.max(Math.abs(F.vx[k]), Math.abs(F.vy[k])) >= mv - 1.5 ? thOf(F.vx[k], F.vy[k]) : NaN), capB = avg(j0, j1, k => Math.max(Math.abs(FB.vx[k]), Math.abs(FB.vy[k])) >= mv - 1.5 ? thOf(FB.vx[k], FB.vy[k]) : NaN);
    const jumps = (TT, FF, a, b) => { let n = 0; for (let k = a + 1; k <= b; k++) if ((TT.kind[k - 1] === K.GROUND || TT.kind[k - 1] === K.FLOOR) && TT.kind[k] === K.AIR && FF.buttons[k] & KSF.IN.JUMP) n++; return n; };
    const ceil = (TT, a, b) => { for (let k = a; k <= b; k++) if (TT.kind[k] === K.CEIL) return true; return false; };
    const strafes = (RR, a, b) => RR.strafes.filter(s => s.a >= a && s.b <= b).length;
    const tips = [];
    if (distB < distA * 0.97) tips.push(`${name} takes a tighter line: ${f0(distA - distB)} units shorter through here`);
    if (enB > enA + 15) tips.push(`${name} carries ${f0(enB - enA)} u/s more usable energy through here (speed and height together, up to the maxvel ceiling: ${f0(enB)} against your ${f0(enA)})${spdB < spdA ? `, even though you’re ${f0(spdA - spdB)} u/s faster: ${name} keeps it as height` : ''}`);
    else if (spdB > spdA * 1.015) tips.push(`${name} is ${f0(spdB - spdA)} u/s faster through here, but your energy is ${enA >= enB ? 'the same or higher' : 'within ' + f0(enB - enA) + ' u/s'}: you’re higher up, so that speed is still yours to take on the way down`);
    if (isFinite(capA) && isFinite(capB) && capB > capA + 3) tips.push(`At the cap ${name} rides ${capB.toFixed(0)}° off the grid (you ${capA.toFixed(0)}°): that's ${f0(mv / Math.cos(capB * Math.PI / 180) - mv / Math.cos(capA * Math.PI / 180))} u/s more for free`);
    if (Math.abs(dz) > 64) tips.push(`${name} rides about ${f0(Math.abs(dz))} units ${dz > 0 ? 'higher' : 'lower'} through here`);
    const jb = jumps(TB, FB, j0, j1), ja = jumps(T, F, i0, i1); if (jb > ja) tips.push(`${name} bhops here (${jb} jump${jb === 1 ? '' : 's'}${ja ? `, you ${ja}` : ''}) instead of riding it out`);
    if (ceil(TB, j0, j1) && !ceil(T, i0, i1)) tips.push(`${name} headhits on purpose here: touching the ceiling cuts the line short`);
    const sa = strafes(R, i0, i1), sb = strafes(RB, j0, j1); if (Math.abs(sa - sb) >= 2) tips.push(`${name} uses ${sb} strafe${sb === 1 ? '' : 's'} here, you use ${sa}`);
    if (!tips.length) tips.push(`Watch ${name}'s line (gold) against yours: the gap opens here without one big difference, so it's the small stuff: boards, timing and line`);
    // their path, time-synced from the start of the stretch, drawn gold on the surfaces they touch
    const f = Math.max(za.a, i0 - 30), jf = map[f - za.a], pts = [], face = [], spd = [];
    for (let k = 0; jf + k <= Math.min(RB.rec.n - 1, j1 + 60); k++) { const q = jf + k; pts.push([FB.x[q], FB.y[q], FB.z[q]]); face.push(TB.kind[q] === K.RAMP ? [TB.nx[q], TB.ny[q], TB.nz[q]] : null); spd.push(TB.spd[q]); }
    A._cmp.push({ kind: 'cmp', i: f, i2: i1, focus: i0, dv: Math.max(0, isFinite(enB - enA) ? enB - enA : spdB - spdA), sec: gw * dt, worth: gw * dt, who: name, zone: za.name, t: T.t[i0] - T.t[R.startI],
      target: { line: { f, pts, face, spd, cross: null, nN: null, gold: true }, who: name },
      title: `${za.name}: ${name} gains ${(gw * dt).toFixed(2)} s on you here`,
      body: `Over this ${(W * dt).toFixed(1)} s ${name} (the fastest logged run through ${za.name}) pulls ${(gw * dt).toFixed(2)} s ahead of you; you lose ${Z.loss.toFixed(2)} s on them over the whole split.`, tips });
  }
  // how the fastest logged run rides the same bumpy ramps
  try {
    const top = cands[0], C = await coachAnalyseAsync(A), rt = C.moments.filter(m => m.kind === 'rampTech' && m.ride);
    const W = rt.length ? await cmpRun(top) : null, FW = W && W.R.rec.frames, TW = W && W.R.T;   // only downloaded when there's a ramp to compare
    for (const m of rt) {
      const [a, b] = m.ride, near = i => { let bj = -1, bd = Infinity; for (let j = W.R.startI; j <= W.R.endI; j++) { const d = (FW.x[j] - F.x[i]) ** 2 + (FW.y[j] - F.y[i]) ** 2 + (FW.z[j] - F.z[i]) ** 2; if (d < bd) { bd = d; bj = j; } } return bd < 300 * 300 ? bj : -1; };
      const ja = near(a), jb = near(b); if (ja < 0 || jb <= ja) continue;
      if (!m.tips.some(t => t.startsWith('How ' + W.meta.player))) m.tips.push(`How ${W.meta.player} (fastest logged) rides it: ${inputPattern(FW, TW, ja, jb)}, leaving at ${f0(TW.spd3[jb])} u/s (you ${f0(T.spd3[b])})`);
    }
  } catch (e) { /* the comparison is a bonus */ }
  return A._cmp;
}
// a run's keys and turns over a stretch, e.g. "A 0.30 s → D 0.06 s (turned 4° right) → A 0.21 s"
function inputPattern(F, T, a, b) {
  const parts = []; let cur = null;
  for (let i = a; i < b; i++) {
    const sm = F.sm[i], k = sm < 0 ? 'A' : sm > 0 ? 'D' : '–';
    if (!cur || cur.k !== k) { cur = { k, n: 0, turn: 0 }; parts.push(cur); }
    cur.n++; cur.turn += T.dyaw[i + 1] || 0;
  }
  const txt = parts.slice(0, 9).map(p => `${p.k === '–' ? 'no key' : p.k} ${(p.n * 0.015).toFixed(2)} s${Math.abs(p.turn) >= 1 ? ` (+${p.turn > 0 ? 'left' : 'right'} at ≈cl_yawspeed ${yawspd(Math.abs(p.turn) / (p.n * 0.015))})` : ''}`);
  return txt.join(' → ') + (parts.length > 9 ? ' → …' : '');
}
// developer hook for checking the coach from the browser console
window.KSFDEBUG = () => ({ S, RV, idx, coachAnalyse, coachAnalyseAsync, coachReset, mapIndex, coachCompare, bestPerPlayer, hasRec, logFlag, MAPS3D, loadRun, fetchRec });
function coachPanel(C) {
  if (!C) return panel('Coach', '', '<div style="color:#aaa">Analysing the run…</div>');
  if (!C.moments.length) return panel('Coach', '', `<div style="color:#aaa">${C.cmpPending ? 'Comparing with the top runs on this map… ' : ''}Nothing stood out in the physics: no big seam losses, idle air, yaw-speed or off-grid maxvel problems in this run.${C.absorbed ? ` ${C.absorbed} speed loss${C.absorbed === 1 ? ' was' : 'es were'} ignored because you stayed at the maxvel cap through ${C.absorbed === 1 ? 'it' : 'them'}.` : ''}</div>`);
  return panel('Coach', `${C.moments.length} thing${C.moments.length === 1 ? '' : 's'} to work on · ≈${f0(C.total)} u/s on the table${C.absorbed ? ` · ${C.absorbed} loss${C.absorbed === 1 ? '' : 'es'} ignored because you stayed at the maxvel cap` : ''} · click one to watch it`,
    `<table class="coachtab"><tbody>${C.moments.map((m, k) => `<tr data-cine="${k}"><td class="num" style="color:#aaa">${tfmt(m.t)}</td><td style="color:#999">${esc(m.zone)}</td><td>${coachTag(m.kind)}</td><td>${esc(m.title)}</td><td class="r num" style="color:#2bdd66">${m.kind === 'cmp' || m.kind === 'skip' ? '−' + m.sec.toFixed(2) + ' s' : '+' + f0(m.dv) + ' u/s'}</td><td class="r num" style="color:#888">${m.worth >= 0.005 ? '≈' + m.worth.toFixed(2) + ' s' : ''}</td></tr>`).join('')}</tbody></table>`);
}
V.replay = () => {
  const R = S.A.R;
  return `<style>.rv{position:relative;height:min(62vh,600px);background:#05070d;border:1px solid #222}.rv canvas{width:100%!important;height:100%!important}
  .hud{position:absolute;pointer-events:none;color:#fff;text-shadow:0 1px 2px #000;font:12px Verdana}
  .hud .spd{font:bold 34px Arial;text-align:center}
  .cinebtn{background:linear-gradient(#3a2a00,#1d1500);border-color:#ffb100;color:#ffd36b}
  .lbx{position:absolute;left:0;right:0;height:0;background:#000;transition:height .6s ease;z-index:3;pointer-events:none}.lbx.t{top:0}.lbx.b{bottom:0}.rv.cine .lbx{height:9%}
  .rv.cine #hud-c,.rv.cine #hud-r,.rv.cine #hud-g,.rv.cine #rv-msg,.rv.cine #rv-labels{opacity:0;transition:opacity .4s}
  #cine-title{position:absolute;left:50%;top:42%;transform:translate(-50%,-50%) scale(.96);text-align:center;opacity:0;transition:opacity .5s,transform .8s;z-index:4;pointer-events:none;text-shadow:0 2px 12px #000}
  #cine-title.on{opacity:1;transform:translate(-50%,-50%) scale(1)}#cine-title .ct-n{color:#bbb;font:11px Verdana;letter-spacing:2px;text-transform:uppercase;margin-bottom:8px}
  .ct-h{font:bold 28px Arial;color:#fff;margin-top:8px}.ctag{display:inline-block;border:1px solid;padding:1px 7px;border-radius:2px;font:bold 10px Verdana;letter-spacing:1px;text-transform:uppercase;background:#000a}
  #rv-split{position:absolute;inset:0;pointer-events:none}#rv-split div{position:absolute;transform:translateX(-50%);white-space:nowrap;top:calc(9% + 8px);font:bold 13px Verdana;color:#fff;text-shadow:0 1px 2px #000;background:#0009;padding:3px 8px;border-radius:3px}
  .rv.split::after{content:'';position:absolute;left:50%;top:0;bottom:0;width:2px;margin-left:-1px;background:#e5cc80aa;pointer-events:none}
  .rv.split #cine-card{top:auto;bottom:calc(9% + 8px);right:2%;width:min(420px,46%);max-height:34%}
  #cine-card{position:absolute;right:2%;top:12%;width:min(370px,44%);max-height:74%;overflow:auto;background:linear-gradient(160deg,#0b1626ee,#05080fee);border:1px solid #1f3b5b;border-left:3px solid #ffb100;padding:12px 14px;color:#ddd;font-size:12px;line-height:1.5;opacity:0;transform:translateX(16px);transition:opacity .45s,transform .45s;z-index:4;pointer-events:none;overscroll-behavior:contain}#cine-card.on{pointer-events:auto}
  #cine-card.on{opacity:1;transform:none}.cc-h{font:bold 16px Arial;color:#fff;margin:6px 0 4px}.cc-b{color:#c4cfdc}.cc-try{margin-top:8px;color:#ffb100;font:bold 10px Verdana;letter-spacing:1px;text-transform:uppercase}
  #cine-card ul{margin:4px 0 0;padding-left:18px}#cine-card li{margin:3px 0}.cc-v{display:flex;gap:10px;margin-top:8px;font:bold 12px Arial}.cc-v span:first-child{color:#2bdd66}.cc-v span+span{color:#9fb3c8}
  #cine-meter{position:absolute;left:3%;bottom:12%;z-index:4;min-width:200px;color:#fff;text-shadow:0 1px 3px #000;pointer-events:none}.cm-l{font:10px Verdana;color:#aaa;text-transform:uppercase;letter-spacing:1px}.cm-v{font:bold 26px Arial}
  .cm-bar{position:relative;height:8px;background:#0008;border:1px solid #444;margin-top:4px}.cm-bar i{position:absolute;left:0;top:0;bottom:0;background:#3db0ff}.cm-bar b{position:absolute;top:-4px;bottom:-4px;width:3px;margin-left:-1px;background:#ff3df0}.cm-s{font:10.5px Verdana;color:#ff9df5;margin-top:3px}
  .rv.cine #hud-l,.rv.cine #hud-r{top:calc(9% + 8px)!important}.rv.cine #hud-c,.rv.cine #hud-g,.rv.cine #rv-msg{bottom:calc(9% + 10px)!important}.rv.cine #rv-msg{display:none}
  #cine-ctl{position:absolute;left:0;right:0;bottom:0;height:9%;display:flex;align-items:center;justify-content:center;gap:8px;z-index:5}.rv:not(.cine) #cine-ctl{display:none}
  #cine-ctl button{background:#111;border:1px solid #444;color:#ddd;font:bold 11px Arial;padding:3px 9px;cursor:pointer;border-radius:2px}#cine-ctl button:hover{border-color:#ffb100;color:#fff}
  .cdots{display:flex;gap:5px;margin:0 8px}.cdots i{width:10px;height:10px;border-radius:50%;border:1px solid var(--c);cursor:pointer;background:#000}.cdots i.done{background:var(--c);opacity:.5}.cdots i.on{background:var(--c);box-shadow:0 0 8px var(--c)}
  #cine-out{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:min(520px,80%);background:#05080ff2;border:1px solid #1f3b5b;padding:16px 18px;z-index:6;display:none;color:#ddd}#cine-out.on{display:block}
  #cine-out .co-s{color:#9fb3c8;margin:4px 0 10px}#cine-out ol{padding-left:20px;margin:0 0 12px}#cine-out li{cursor:pointer;margin:4px 0}#cine-out li:hover{color:#fff}#cine-out li span{color:#2bdd66;font-weight:bold;margin-left:6px}.co-b{display:flex;gap:8px}
  #rv-help{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);background:#05080ff2;border:1px solid #1f3b5b;padding:14px 18px;z-index:7;display:none;color:#ccd;font-size:12px;cursor:pointer}#rv-help.on{display:block}#rv-help td{padding:2px 10px 2px 0}#rv-help .ct-n{color:#999;font:10px Verdana;letter-spacing:1px;text-transform:uppercase}
  #rv-help kbd{display:inline-block;min-width:16px;padding:1px 6px;border:1px solid #445;border-bottom-width:2px;border-radius:3px;background:#111822;color:#fff;font:bold 11px Arial;white-space:nowrap}
  .coachtab td{padding:4px 8px}.coachtab tr{cursor:pointer}.coachtab tr:hover td{background:#141a24}.ctl{display:flex;gap:6px;align-items:center;flex-wrap:wrap;padding:6px 0}</style>
  <div class="ctl"><button class="btn on" id="rv-play" style="min-width:74px">▶ Play</button><select class="btn" id="rv-speed" aria-label="Playback speed"><option value=".25">0.25×</option><option value=".5">0.5×</option><option value="1" selected>1×</option><option value="2">2×</option><option value="4">4×</option></select><button class="btn cinebtn" id="rv-coach" title="A slow-motion walk through the parts of this run you could improve">🎬 Coach this run</button>
   <span style="color:#999;margin-left:6px">Camera</span>${['pov', 'chase', 'orbit', 'top'].map(c => `<button class="btn ${c === 'chase' ? 'on' : ''}" data-cam="${c}">${{ pov: 'First person', chase: 'Chase', orbit: 'Orbit', top: 'Top down' }[c]}</button>`).join('')}<button class="btn" id="rv-keys" title="Keyboard shortcuts (?)" aria-label="Keyboard shortcuts">?</button>
   <span style="flex:1"></span><span id="rv-mapctl">${mapCtl()}</span><label class="btn" for="fileMap" title="Load the map from a .bsp or a ksf.surf map .zip on your computer">${S.mapGeo ? 'Map: ' + esc(S.mapGeo.name) : 'Map file…'}</label><input type="file" id="fileMap" accept=".bsp,.zip" hidden></div>
  <div class="ctl" id="botbar"><span style="color:#999">Bots in this replay:</span><span class="bot" style="border-color:#ffb100"><i style="background:#ffb100"></i>${esc(S.A.meta.player)} ${tfmt(S.A.sum.ticks * .015)}</span>${ghostList().map((g, k) => `<span class="bot" style="border-color:${GHOST_COL[k % GHOST_COL.length]}"><i style="background:${GHOST_COL[k % GHOST_COL.length]}"></i>${esc(g.meta.player)} ${tfmt(g.sum.ticks * .015)} <b data-rmghost="${k}" title="Remove from replay" role="button" aria-label="Remove ${esc(g.meta.player)}">✕</b></span>`).join('')}<span class="btn dd" id="addGhost">+ Add a run</span><input type="file" id="fileGhost" accept=".rec" multiple hidden></div>
  <div class="rv" id="rv"><div class="hud" style="left:50%;bottom:14px;transform:translateX(-50%);text-align:center" id="hud-c"></div><div class="hud" style="left:12px;top:10px" id="hud-l"></div><div class="hud" style="right:12px;top:10px;text-align:right" id="hud-r"></div><div class="hud" style="right:12px;bottom:12px;text-align:right" id="hud-g"></div><div id="rv-labels" style="position:absolute;inset:0;pointer-events:none;overflow:hidden"></div>
   <div class="hud" id="rv-msg" style="left:12px;bottom:12px;color:#aaa;font-size:10.5px;max-width:46%"></div><div id="rv-split"></div>
   <div class="lbx t"></div><div class="lbx b"></div><div id="cine-title"></div><div id="cine-card"></div><div id="cine-meter"></div><div id="cine-out"></div><div id="cine-ctl"></div>
   <div id="rv-help" role="dialog" aria-label="Keyboard shortcuts"><div class="ct-h" style="font-size:16px;margin:0 0 8px">Keyboard</div><table>${[['Space', 'play / pause'], ['← →', 'one tick back / forward (Shift: one second)'], [', .', 'pause and step one tick'], ['Home End', 'start / finish of the run'], ['[ ]', 'slower / faster playback'], ['1 2 3 4', 'first person, chase, orbit, top down'], ['Drag · wheel', 'orbit around the player · zoom'], ['C', 'coach this run'], ['?', 'this list']].map(r => `<tr><td><kbd>${r[0]}</kbd></td><td>${r[1]}</td></tr>`).join('')}</table>
   <div class="ct-n" style="margin:10px 0 4px">In the coach walkthrough</div><table>${[['Space', 'pause / resume'], ['← →', 'previous / next moment'], ['Esc', 'leave the walkthrough']].map(r => `<tr><td><kbd>${r[0]}</kbd></td><td>${r[1]}</td></tr>`).join('')}</table></div></div>
  <input type="range" id="rv-slider" min="0" max="${R.rec.n - 1}" value="${S.cursor}" style="width:100%;margin:6px 0" aria-label="Replay position">
  <div id="coachbox">${coachPanel(S.A._coach)}</div>
  ${panel('Timeline', 'the playhead follows the replay — click anywhere on it to seek', mount('rv-tl', el => { RVT = mountTimeline(el, { range: [0, R.rec.n - 1], noRange: true, onSeek: () => RV && RV.seek(S.cursor) }); }))}
  ${mount('rv-m', () => { initReplay(); bindGhostBar(); })}`;
};
// ---------- extra bots ("ghosts") in the replay: other runs of the same map, synced from the start zone
const GHOST_COL = ['#3db0ff', '#ff5ad6', '#2bdd66', '#ffffff', '#ff7d3a', '#b48cff'];
const ghostList = () => S.ghosts.filter(g => g !== S.A && (!S.A.map || !g.map || g.map === S.A.map)).slice(0, 6);
function addGhost(run) {
  if (run === S.A || S.ghosts.some(g => g.name === run.name)) return;
  if (S.A.map && run.map && run.map !== S.A.map) { flash('That run is on ' + run.map.name + ', not ' + S.A.map.name, true); return; }
  if (ghostList().length >= 6) { flash('Up to 6 extra bots at once', true); return; }
  S.ghosts.push(run); renderAll();
}
async function addGhostFile(file, meta) {
  try { const have = S.runs.find(r => r.name === file) || S.ghosts.find(r => r.name === file); addGhost(have || loadRun(await fetchRec(file), file, meta)); }
  catch (e) { flash(e.message, true); }
}
function bindGhostBar() {
  const add = $('#addGhost'); if (!add) return;
  add.onclick = e => {
    const A = S.A, items = [];
    S.runs.filter(r => r !== A && (!A.map || r.map === A.map) && !S.ghosts.includes(r)).forEach(r => items.push({ label: `${esc(r.meta.player)} · ${tfmt(r.sum.ticks * .015)} <span style="color:#888">loaded</span>`, act: () => addGhost(r) }));
    if (A.map) (idx().byMap.get(A.map.name) || []).filter(r => r.file !== A.name && hasRec(r) && !S.ghosts.some(g => g.name === r.file)).sort((x, y) => x.time - y.time).slice(0, 40)
      .forEach(r => items.push({ label: `${esc(r.player)} · ${tfmt(r.time)} <span style="color:${QCOL(logParse(r).time.p)}">${isFinite(logParse(r).time.p) ? Math.floor(logParse(r).time.p) : ''}</span>`, act: () => addGhostFile(r.file, { map: r.map, player: r.player }) }));
    items.push({ label: '<span style="color:#3db0ff">Upload a .rec to add…</span>', act: () => $('#fileGhost').click() });
    openMenu(e.currentTarget, items);
  };
  $('#fileGhost').onchange = async e => { for (const f of e.target.files) { try { addGhost(loadRun(await unpackAB(await f.arrayBuffer()), f.name)); } catch (err) { flash(err.message, true); } } e.target.value = ''; };
  document.querySelectorAll('[data-rmghost]').forEach(b => b.onclick = () => { const g = ghostList()[+b.dataset.rmghost]; S.ghosts = S.ghosts.filter(x => x !== g); if (S.B === g) S.B = null; renderAll(); });
}
let RVT = null;
function initReplay() {
  const A = S.A, R = A.R, F = R.rec.frames, T = R.T, N = R.rec.n, host = $('#rv');
  // without 3D (library blocked, no WebGL) the coach list and the timeline still work
  const no3D = msg => {
    $('#rv-msg').textContent = msg;
    coachAnalyseAsync(A).then(C => { const box = S.A === A && $('#coachbox'); if (box) box.innerHTML = coachPanel(C).replace(/ · click one to watch it/, ''); }).catch(e => console.warn('coach', e));
  };
  if (!window.THREE) return no3D('The 3D library could not load; the coach and the timeline still work.');
  const THREE = window.THREE;
  let renderer; try { renderer = new THREE.WebGLRenderer({ antialias: true }); } catch (e) { return no3D('WebGL isn’t available in this browser, so there is no 3D view; the coach and the timeline still work.'); }
  renderer.setPixelRatio(Math.min(2, devicePixelRatio || 1));
  host.prepend(renderer.domElement);
  const scene = new THREE.Scene(); scene.background = new THREE.Color(0x05070d);
  const cam = new THREE.PerspectiveCamera(90, 1, 4, 200000);   // near 4 (the eye is 64 u up the hull): twice the depth precision of 2 on big maps
  scene.add(new THREE.HemisphereLight(0xcfe3ff, 0x202020, .85)); const dl = new THREE.DirectionalLight(0xffffff, .55); dl.position.set(.4, 1, .25); scene.add(dl);
  const V3 = (x, y, z) => new THREE.Vector3(x, z, -y); // Source (z-up) → three (y-up)
  // path coloured by speed
  let maxS = 1; for (let i = 0; i < N; i++) maxS = Math.max(maxS, T.spd3[i]);
  const pp = [], pc2 = [], col = new THREE.Color();
  for (let i = 1; i < N; i++) { if (T.kind[i] === 6) continue; const c = RAMP[Math.min(RAMP.length - 1, Math.floor(T.spd3[i] / maxS * RAMP.length))]; for (const j of [i - 1, i]) { const v = V3(F.x[j], F.y[j], F.z[j] + 4); pp.push(v.x, v.y, v.z); col.set(c); pc2.push(col.r, col.g, col.b); } }
  const pg = new THREE.BufferGeometry(); pg.setAttribute('position', new THREE.Float32BufferAttribute(pp, 3)); pg.setAttribute('color', new THREE.Float32BufferAttribute(pc2, 3));
  scene.add(new THREE.LineSegments(pg, new THREE.LineBasicMaterial({ vertexColors: true })));
  if (S.B && S.B !== A && !S.ghosts.includes(S.B) && (!A.map || S.B.map === A.map)) S.ghosts.unshift(S.B);
  const GH = ghostList().map((g, k) => {
    const FB = g.rec.frames, gp = [], c = GHOST_COL[k % GHOST_COL.length];
    for (let i = Math.max(1, g.R.startI); i < g.rec.n; i++) { if (g.R.T.kind[i] === 6) continue; for (const j of [i - 1, i]) { const v = V3(FB.x[j], FB.y[j], FB.z[j] + 4); gp.push(v.x, v.y, v.z); } }
    const g2 = new THREE.BufferGeometry(); g2.setAttribute('position', new THREE.Float32BufferAttribute(gp, 3));
    scene.add(new THREE.LineSegments(g2, new THREE.LineBasicMaterial({ color: c, transparent: true, opacity: .3 })));
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(32, 72, 32), new THREE.MeshBasicMaterial({ color: c, wireframe: true, transparent: true, opacity: .85 })); scene.add(mesh);
    const lab = document.createElement('div'); lab.textContent = g.meta.player; lab.style.cssText = `position:absolute;transform:translate(-50%,-100%);font:bold 11px Verdana;color:${c};text-shadow:0 1px 2px #000;white-space:nowrap`; $('#rv-labels').appendChild(lab);
    return { g, mesh, lab, c };
  });
  // ribbons lie on the surface where the hull's lowest corner touches it (16·(|nx|+|ny|) below the origin)
  const onFace = (p, n, lift) => { const c = [p[0] - 16 * Math.sign(n[0]), p[1] - 16 * Math.sign(n[1]), p[2]]; return [c[0] + n[0] * lift, c[1] + n[1] * lift, c[2] + n[2] * lift]; };
  function strip(segs, width, lift, cols, colOf) {   // segs: [[point, normal], ...] consecutive points on faces
    const pos = [];
    for (let k = 1; k < segs.length; k++) {
      const [a, na] = segs[k - 1], [b, nb] = segs[k]; if (!na || !nb) continue;
      const A = onFace(a, na, lift), B = onFace(b, nb, lift), dx = B[0] - A[0], dy = B[1] - A[1], dz = B[2] - A[2];
      // across = normal × direction, so the strip lies in the surface
      let sx = na[1] * dz - na[2] * dy, sy = na[2] * dx - na[0] * dz, sz = na[0] * dy - na[1] * dx; const l = Math.hypot(sx, sy, sz); if (l < 1e-3) continue;
      sx *= width / l; sy *= width / l; sz *= width / l;
      const q = [[A[0] + sx, A[1] + sy, A[2] + sz], [A[0] - sx, A[1] - sy, A[2] - sz], [B[0] + sx, B[1] + sy, B[2] + sz], [B[0] - sx, B[1] - sy, B[2] - sz]].map(v => V3(v[0], v[1], v[2]));
      for (const v of [q[0], q[1], q[2], q[1], q[3], q[2]]) { pos.push(v.x, v.y, v.z); if (cols) cols.push(...colOf(k)); }
    }
    return pos;
  }
  // map: the stored 3D model (textures where the map ships them); without it, a floor grid for scale
  // surfaces the player touched: drawn on the surface itself, red where a board was too steep
  const fallback = [], touched = [];
  {
    const tp = [], tc = [];
    for (const r of R.ramps) {
      const segs = [];
      for (let i = r.a; i <= r.b; i++) segs.push([[F.x[i], F.y[i], F.z[i]], T.kind[i] === R.KIND.RAMP ? [T.nx[i], T.ny[i], T.nz[i]] : [r.nx, r.ny, r.nz]]);
      strip(segs, 48, 0.6, tc, k => r.slam && k < 6 ? [.95, .3, .3] : [.1, .85, .75]);
      tp.push(...strip(segs, 48, 0.6));
    }
    const tg = new THREE.BufferGeometry(); tg.setAttribute('position', new THREE.Float32BufferAttribute(tp, 3)); tg.setAttribute('color', new THREE.Float32BufferAttribute(tc, 3));
    touched.push(new THREE.Mesh(tg, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: .55, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 })));
    touched.forEach(o => scene.add(o));
    const grid = new THREE.GridHelper(40000, 80, 0x1a2a40, 0x101826); let minZ = Infinity; for (let i = 0; i < N; i++) minZ = Math.min(minZ, F.z[i]); grid.position.y = minZ - 200; fallback.push(grid);
    fallback.forEach(o => scene.add(o));
  }
  let mapMesh = null, texMats = null, flatMat = null, faceHi = null, allTex = [], mapErr = null, dead = false, mapModel = null;
  // keep cameras out of the walls: pull the camera in front of the first map surface between the player and it.
  // Uses the map's grid index (a few dozen triangles per query) rather than a raycast over every triangle, which
  // cost 15+ ms a frame on a big map; until the index is built in the background the camera isn't clipped.
  const _d = new THREE.Vector3();
  function unblock(from, to) {
    if (!mapMesh || !mapMesh.visible || !mapModel._ix) return to;
    _d.subVectors(to, from); const len = _d.length(); if (len < 1) return to;
    const hit = mapModel._ix.seg([from.x, -from.z, from.y], [to.x, -to.z, to.y]);
    return hit ? from.clone().addScaledVector(_d, Math.max(8, hit.d * len - 24) / len) : to;
  }
  // build the index in slices after the map shows, then draw the faces you rode on it
  let ixTimer = 0;
  function indexMap(M) {
    const b = mapIndexBuild(M);
    const go = () => {
      ixTimer = 0; if (dead) return;
      if (!b.step(8)) { ixTimer = setTimeout(go, 0); return; }
      try { faceHi = touchedFaces(M); if (faceHi) scene.add(faceHi); } catch (e) { console.warn('touched faces', e); }
      applyMapView(); if (!RV.playing && !RV.cine) frame();
    };
    ixTimer = setTimeout(go, 30);
  }
  const mapMsg = () => {
    const el = $('#rv-msg'); if (!el) return;
    if (mapMesh) el.textContent = `${S.mapGeo.name}: ${Math.round(S.mapGeo.tris).toLocaleString()} triangles${MAPVIEW.tex ? ` · ${S.mapGeo.tex.length ? S.mapGeo.tex.length + ' textures from the map, other surfaces in their average colour' : 'surfaces in their average texture colour (this map ships no textures of its own)'}` : ' · teal = surfable ramps'}`;
    else if (mapErr) el.textContent = `Couldn’t load the 3D map (${mapErr}): showing the ramp surfaces rebuilt from the replay instead.`;
    else el.innerHTML = A.map && MAPS3D[A.map.name.toLowerCase()] ? 'Loading the map…' :`Ramp surfaces rebuilt from the replay (where the player touched them).${A.map ? ' <b>⬇ Download map</b> above adds the real map for everyone.' : ''}`;
  };
  function applyMapView() {
    for (const o of fallback) o.visible = !mapMesh || !MAPVIEW.geo;
    for (const o of touched) o.visible = MAPVIEW.touch && !(faceHi && MAPVIEW.geo);
    if (faceHi) faceHi.visible = MAPVIEW.touch && MAPVIEW.geo;
    if (mapMesh) { mapMesh.visible = MAPVIEW.geo; mapMesh.material = MAPVIEW.tex ? texMats : flatMat; }
    mapMsg();
  }
  // the map faces the player rode: found from the hull's contact points, then spread over each whole flat face
  // (faces split by the compiler and model ramps included), red where the board was too steep
  function touchedFaces(M) {
    if (A._fh && A._fh.M === M) return faceMesh(A._fh);   // worked out once per run and map
    const ix = mapIndex(M), P = M.pos, I = M.idx, Nn = ix.Nn, seeds = new Map();
    for (const r of R.ramps) for (let i = r.a; i <= r.b; i += 2) {
      const n = T.kind[i] === R.KIND.RAMP ? [T.nx[i], T.ny[i], T.nz[i]] : [r.nx, r.ny, r.nz];
      const c = [F.x[i] - 16 * Math.sign(n[0]), F.y[i] - 16 * Math.sign(n[1]), F.z[i]], slam = r.slam && i - r.a < 6;
      ix.near(c, 40, t => {
        if (Math.abs(Nn[t * 3] * n[0] + Nn[t * 3 + 1] * n[1] + Nn[t * 3 + 2] * n[2]) < 0.985) return;   // Source winds faces clockwise: either sign
        const a = I[t * 3] * 3, d = (c[0] - P[a]) * Nn[t * 3] + (c[1] - P[a + 1]) * Nn[t * 3 + 1] + (c[2] - P[a + 2]) * Nn[t * 3 + 2]; if (Math.abs(d) > 8) return;
        // on the triangle, with ~24 u of slack for the hull's footprint?
        const b = I[t * 3 + 1] * 3, cc = I[t * 3 + 2] * 3, q = [c[0] - d * Nn[t * 3], c[1] - d * Nn[t * 3 + 1], c[2] - d * Nn[t * 3 + 2]];
        if (triDist(q, [P[a], P[a + 1], P[a + 2]], [P[b], P[b + 1], P[b + 2]], [P[cc], P[cc + 1], P[cc + 2]]) > 24) return;
        seeds.set(t, (seeds.get(t) || 0) | (slam ? 2 : 1));
      });
    }
    if (!seeds.size) return null;
    // spread over each flat face: neighbours share a vertex position and the same plane (found through the grid, so
    // no adjacency table over the whole map is needed)
    const mark = new Map(), stack = [];
    for (const [t, f] of seeds) { if (!mark.has(t)) { mark.set(t, f); stack.push(t); } else mark.set(t, mark.get(t) | f); }
    let guard = 0;
    while (stack.length && guard++ < 400000) {
      const t = stack.pop(), f = mark.get(t), a = I[t * 3] * 3, pd = Nn[t * 3] * P[a] + Nn[t * 3 + 1] * P[a + 1] + Nn[t * 3 + 2] * P[a + 2];
      for (let j = 0; j < 3; j++) {
        const v = I[t * 3 + j] * 3, vx = P[v], vy = P[v + 1], vz = P[v + 2];
        ix.near([vx, vy, vz], 1, u => {
          if (mark.has(u) || Math.abs(Nn[u * 3] * Nn[t * 3] + Nn[u * 3 + 1] * Nn[t * 3 + 1] + Nn[u * 3 + 2] * Nn[t * 3 + 2]) < 0.9995) return;
          const b = I[u * 3] * 3; if (Math.abs(Nn[t * 3] * P[b] + Nn[t * 3 + 1] * P[b + 1] + Nn[t * 3 + 2] * P[b + 2] - pd) > 1) return;
          let share = false; for (let m = 0; m < 3 && !share; m++) { const w = I[u * 3 + m] * 3; share = Math.abs(P[w] - vx) < 0.5 && Math.abs(P[w + 1] - vy) < 0.5 && Math.abs(P[w + 2] - vz) < 0.5; }
          if (share) { mark.set(u, f & 1 ? 1 : f); stack.push(u); }
        });
      }
    }
    const pos = [], col = [];
    for (const [t, f] of mark) {
      const c = f & 2 && !(f & 1) ? [.95, .3, .3] : [.1, .85, .75];
      const up = Nn[t * 3 + 2] < 0 ? -1 : 1;
      for (let j = 0; j < 3; j++) { const v = I[t * 3 + j] * 3, w = V3(P[v] + Nn[t * 3] * 0.8 * up, P[v + 1] + Nn[t * 3 + 1] * 0.8 * up, P[v + 2] + Nn[t * 3 + 2] * 0.8 * up); pos.push(w.x, w.y, w.z); col.push(...c); }
    }
    A._fh = { M, pos: new Float32Array(pos), col: new Float32Array(col) };
    return faceMesh(A._fh);
  }
  function faceMesh(fh) {
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(fh.pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(fh.col, 3));
    return new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: .4, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }));
  }
  function buildMap(M) {
    if (mapMesh) return;
    const nV = M.pos.length / 3, pos = new Float32Array(nV * 3), nr = new Float32Array(nV * 3), cl = new Float32Array(nV * 3);
    const KC2 = [[.42, .42, .44], [.22, .55, .62], [.3, .3, .33], [.2, .2, .22]];
    for (let v = 0; v < nV; v++) {
      pos[v * 3] = M.pos[v * 3]; pos[v * 3 + 1] = M.pos[v * 3 + 2]; pos[v * 3 + 2] = -M.pos[v * 3 + 1];
      const nx = M.nrm[v * 3] / 127, ny = M.nrm[v * 3 + 1] / 127, nz = M.nrm[v * 3 + 2] / 127; nr[v * 3] = nx; nr[v * 3 + 1] = nz; nr[v * 3 + 2] = -ny;
      const c = KC2[nz >= 0.7 ? 0 : nz > 0.05 ? 1 : Math.abs(nz) <= 0.05 ? 2 : 3]; cl[v * 3] = c[0]; cl[v * 3 + 1] = c[1]; cl[v * 3 + 2] = c[2];
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nr, 3)); g.setAttribute('color', new THREE.BufferAttribute(cl, 3)); g.setAttribute('uv', new THREE.BufferAttribute(M.uv, 2));
    g.setIndex(new THREE.BufferAttribute(M.idx, 1));
    M.groups.forEach((gr, k) => g.addGroup(gr.start, gr.n, k));
    flatMat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
    const texs = M.tex.map(() => null);
    texMats = M.groups.map(gr => new THREE.MeshLambertMaterial({ color: new THREE.Color(gr.c[0] / 255, gr.c[1] / 255, gr.c[2] / 255), side: THREE.DoubleSide, transparent: gr.a === 2, opacity: gr.a === 2 ? .6 : 1, depthWrite: gr.a !== 2, alphaTest: gr.a === 1 ? .5 : 0 }));
    // decoded once per model (kept on it), uploaded once per viewer
    const bmps = M._bmp || (M._bmp = M.tex.map(t => createImageBitmap(t.blob)));
    bmps.forEach((p, k) => p.then(bmp => {
      if (dead) return;
      const tx = new THREE.Texture(bmp); tx.flipY = false; tx.wrapS = tx.wrapT = THREE.RepeatWrapping; tx.anisotropy = 4;
      if ('colorSpace' in tx && THREE.SRGBColorSpace) tx.colorSpace = THREE.SRGBColorSpace; tx.needsUpdate = true; texs[k] = tx;
      M.groups.forEach((gr, j) => { if (gr.t === k) { texMats[j].map = tx; texMats[j].color.setRGB(1, 1, 1); texMats[j].needsUpdate = true; } });
      if (!RV.playing && !RV.cine) frame();
    }).catch(() => {}));
    allTex = texs;
    mapMesh = new THREE.Mesh(g, texMats); mapModel = M; scene.add(mapMesh);
    applyMapView(); indexMap(M);
  }
  const mapName = A.map ? A.map.name.toLowerCase() : null;
  if (S.mapGeo && (!mapName || S.mapGeo.name.toLowerCase() === mapName)) buildMap(S.mapGeo);
  const RV_mapReady = () => { if (!mapMesh && !mapLoading && mapName && MAPS3D[mapName]) fetchMap(); };
  let mapLoading = false;
  function fetchMap() { mapLoading = true; mapMsg(); getMapModel(mapName).then(M => {
    if (S.A && S.A.map && S.A.map.name.toLowerCase() === mapName) S.mapGeo = M;
    if (dead || S.A !== A) return;
    buildMap(M); const c = $('#rv-mapctl'); if (c) c.innerHTML = mapCtl(); bindMapTog(); if (!RV.playing && !RV.cine) frame();
    if (!A._coachGeo) { coachReset(A); loadCoach(); }   // redo the coach with the walls known, in place (a running walkthrough keeps its list)
  }).catch(e => { if (dead) return; mapErr = e.message; mapMsg(); }); }
  if (!(S.mapGeo && (!mapName || S.mapGeo.name.toLowerCase() === mapName)) && mapName && MAPS3D[mapName]) fetchMap();
  mapMsg();
  // player hull + ghost
  const hull = new THREE.Mesh(new THREE.BoxGeometry(32, 72, 32), new THREE.MeshBasicMaterial({ color: 0xffb100, wireframe: true })); scene.add(hull);
  const vArrow = new THREE.ArrowHelper(new THREE.Vector3(1, 0, 0), new THREE.Vector3(), 120, 0x00e0b0); scene.add(vArrow);
  const wArrow = new THREE.ArrowHelper(new THREE.Vector3(1, 0, 0), new THREE.Vector3(), 90, 0xffb100); scene.add(wArrow);
  RV = { renderer, playing: false, speed: 1, cam: 'chase', orbit: { yaw: .8, pitch: .45, dist: 900 }, acc: 0, last: 0, raf: 0, mapReady: () => RV_mapReady() };
  let vw = 1, vh = 1, ready = false; const _lab = new THREE.Vector3();
  const resize = () => { const w = vw = host.clientWidth || 1, h = vh = host.clientHeight || 1; renderer.setSize(w, h, false); cam.aspect = w / h; cam.updateProjectionMatrix(); if (ready && !RV.playing && !RV.cine) frame(); };   // a resize clears the canvas: redraw when paused
  const ro = new ResizeObserver(resize); ro.observe(host); resize();
  const IN = KSF.IN;
  // positions are drawn between ticks (RV.tf is the fractional tick), so slow motion and slow playback stay smooth
  const lerpA = (A, i, f) => i + 1 < A.length && f > 0 ? A[i] + (A[i + 1] - A[i]) * f : A[i];
  const lerpYaw = (A, i, f) => i + 1 < A.length && f > 0 ? A[i] + (((A[i + 1] - A[i]) % 360 + 540) % 360 - 180) * f : A[i];
  // HUD nodes, looked up once; a node is only rewritten when its text changes (most frames between ticks, paused
  // or in slow motion, change nothing)
  const E = { c: $('#hud-c'), l: $('#hud-l'), r: $('#hud-r'), g: $('#hud-g'), meter: $('#cine-meter'), slider: $('#rv-slider') };
  const setH = (el, html) => { if (el._h !== html) { el._h = html; el.innerHTML = html; } };
  function frame() {
    if (dead) return;
    const tf = RV.tf != null && Math.floor(RV.tf) === S.cursor ? RV.tf : S.cursor, fr = tf - S.cursor;
    const i = S.cursor, ducked = F.flags[i] & 2, hh = ducked ? 54 : 72;
    const o = V3(lerpA(F.x, i, fr), lerpA(F.y, i, fr), lerpA(F.z, i, fr)); hull.scale.y = hh / 72; hull.position.set(o.x, o.y + hh / 2, o.z);
    const yaw = lerpYaw(F.yaw, i, fr) * Math.PI / 180, pit = lerpA(F.pitch, i, fr) * Math.PI / 180;
    const vel = V3(lerpA(F.vx, i, fr), lerpA(F.vy, i, fr), lerpA(F.vz, i, fr)); if (vel.length() > 1) { vArrow.position.copy(hull.position); vArrow.setDirection(vel.clone().normalize()); vArrow.setLength(Math.min(400, 60 + vel.length() / 12)); }
    const sm = T.smE[i], fm = T.fmE[i]; if (sm || fm) { const yr = yaw; const wx = Math.cos(yr) * fm + Math.sin(yr) * sm, wy = Math.sin(yr) * fm - Math.cos(yr) * sm; const wv = V3(wx, wy, 0).normalize(); wArrow.visible = true; wArrow.position.copy(hull.position); wArrow.setDirection(wv); } else wArrow.visible = false;
    // bots: same time since leaving the start zone; before the start they wait at their start position
    const gRows = [];
    for (const G of GH) {
      const B = G.g, j = Math.max(0, Math.min(B.rec.n - 1, B.R.startI + (i - R.startI))), FB = B.rec.frames, gd = FB.flags[j] & 2, gh = gd ? 54 : 72;
      const gpos = V3(lerpA(FB.x, j, fr), lerpA(FB.y, j, fr), lerpA(FB.z, j, fr)); G.mesh.scale.y = gh / 72; G.mesh.position.set(gpos.x, gpos.y + gh / 2, gpos.z);
      // split gap at the last checkpoint/stage both runs have passed
      let gap = null; const done = R.stages.filter(z => z.b <= i).length;
      if (done && B.R.stages[done - 1]) gap = (R.stages[done - 1].b - R.startI - (B.R.stages[done - 1].b - B.R.startI)) * R.opt.dt;
      const fin = j >= B.R.endI;
      gRows.push(`<div style="color:${G.c}">${esc(B.meta.player)} <span class="num" style="color:#ddd">${fin ? 'finished ' + tfmt(B.sum.ticks * .015) : f0(B.R.T.spd[j]) + ' u/s · <span style="color:#3db0ff">E ' + f0(B.R.T.Ek[j]) + '</span>'}</span>${gap !== null ? ` <span class="num" style="color:${gap > 0 ? '#2bdd66' : gap < 0 ? '#ff6b6b' : '#aaa'}">${gap > 0 ? 'ahead ' : gap < 0 ? 'behind ' : ''}${gap ? (gap > 0 ? '−' : '+') + f3(Math.abs(gap)) : '±0'}</span>` : ''}</div>`);
    }
    const eye = new THREE.Vector3(o.x, o.y + (ducked ? 46 : 64), o.z);
    const look = new THREE.Vector3(Math.cos(pit) * Math.cos(yaw), -Math.sin(pit), -Math.cos(pit) * Math.sin(yaw));
    hull.visible = !!RV.cine || RV.cam !== 'pov';
    if (RV.cine) {
      cineCamera(o, i);
      const m = RV.cine.list[RV.cine.k], live = m && RV.cine.phase !== 'outro' && i >= m.i - 10 && i <= m.i2 + 20, d = live ? sugDir(m, i) : null;
      sug.visible = !!d; if (d) { sug.position.copy(hull.position); sug.setDirection(V3(d[0], d[1], d[2]).normalize()); }
      showLine(live && m.target && m.target.line ? m : null, i, fr);
      showSeams(live && m.target && m.target.seams ? m : null);
      setH(E.meter, live && RV.cine.phase === 'play' ? cineMeter(m, i) : '');
    }
    else if (RV.cam === 'pov') { cam.fov = 90; cam.position.copy(eye); cam.lookAt(eye.clone().add(look)); }
    else if (RV.cam === 'chase') { cam.fov = 75; const back = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw)); cam.position.copy(unblock(eye, eye.clone().add(back.multiplyScalar(-260)).add(new THREE.Vector3(0, 90, 0)))); cam.lookAt(eye.clone().add(new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw)).multiplyScalar(300))); }
    else if (RV.cam === 'orbit') { cam.fov = 60; const ob = RV.orbit; cam.position.copy(unblock(eye, new THREE.Vector3(o.x + ob.dist * Math.cos(ob.pitch) * Math.cos(ob.yaw), o.y + ob.dist * Math.sin(ob.pitch), o.z + ob.dist * Math.cos(ob.pitch) * Math.sin(ob.yaw)))); cam.lookAt(o); }
    else { cam.fov = 60; cam.position.set(o.x, o.y + RV.orbit.dist * 4, o.z + 1); cam.lookAt(o); }
    // a skip: side by side, your view (left) and the skipper's (right) at the same moment; a roofed map hides any
    // outside shot, so this shows the two routes the way you'd see them
    const skm = RV.cine && RV.cine.list[RV.cine.k], splitOn = !!(skm && skm.kind === 'skip' && RV.cine.phase !== 'outro' && i >= skm.i - 10 && i <= skm.i2 + 20);
    host.classList.toggle('split', splitOn);
    if (splitOn) {
      const L = skm.target.line, k = Math.max(0, Math.min(L.pts.length - 1, i - L.f)), w2 = Math.floor(vw / 2), asp = w2 / vh;
      const pov = (ex, ey, ez, yw, pt) => { const y = yw * Math.PI / 180, p = pt * Math.PI / 180, e = V3(ex, ey, ez + 64); cam.fov = 80; cam.aspect = asp; cam.up.set(0, 1, 0); cam.position.copy(e); cam.lookAt(e.clone().add(new THREE.Vector3(Math.cos(p) * Math.cos(y), -Math.sin(p), -Math.cos(p) * Math.sin(y)))); cam.updateProjectionMatrix(); };
      const hv = hull.visible; hull.visible = false; lineDot.visible = false;
      renderer.setScissorTest(true);
      renderer.setViewport(0, 0, w2, vh); renderer.setScissor(0, 0, w2, vh); pov(lerpA(F.x, i, fr), lerpA(F.y, i, fr), lerpA(F.z, i, fr), yaw * 180 / Math.PI, pit * 180 / Math.PI); renderer.render(scene, cam);   // view blended between ticks too
      // the skipper's view, blended between ticks like yours (slow motion would otherwise step at the tick rate)
      const k2 = Math.min(L.pts.length - 1, k + 1), t = Math.max(0, Math.min(1, fr)), P = L.pts[k], Q = L.pts[k2], mix = (a, b) => a + (b - a) * t;
      const yawB = L.yaw[k] + (((L.yaw[k2] - L.yaw[k] + 540) % 360) - 180) * t;
      renderer.setViewport(w2, 0, vw - w2, vh); renderer.setScissor(w2, 0, vw - w2, vh); pov(mix(P[0], Q[0]), mix(P[1], Q[1]), mix(P[2], Q[2]), yawB, mix(L.pitch[k], L.pitch[k2])); renderer.render(scene, cam);
      renderer.setScissorTest(false); renderer.setViewport(0, 0, vw, vh); cam.aspect = vw / vh; hull.visible = hv;
      setH($('#rv-split'), `<div style="left:25%">${esc(A.meta.player)} · ${f0(T.spd[i])} u/s</div><div style="left:75%;color:#e5cc80">${esc(skm.who)} · ${f0(L.spd[k])} u/s</div>`);
    } else { setH($('#rv-split'), ''); cam.updateProjectionMatrix(); renderer.render(scene, cam); }
    for (const G of GH) { const sp = _lab.copy(G.mesh.position).setY(G.mesh.position.y + 50).project(cam), w = vw, hgt = vh; if (sp.z < 1 && Math.abs(sp.x) < 1.2 && Math.abs(sp.y) < 1.2) { G.lab.style.display = ''; G.lab.style.left = ((sp.x + 1) / 2 * w) + 'px'; G.lab.style.top = ((1 - sp.y) / 2 * hgt) + 'px'; } else G.lab.style.display = 'none'; }
    setH(E.g, GH.length ? `<div style="color:#ffb100">${esc(A.meta.player)} <span class="num" style="color:#ddd">${f0(T.spd[i])} u/s · <span style="color:#3db0ff">E ${f0(T.Ek[i])}</span></span></div>` + gRows.join('') + `<div style="color:#888;font-size:10px">ahead / behind ${esc(A.meta.player)} at the last ${A.map && !A.map.linear ? 'stage' : 'checkpoint'}</div>` : '');
    // HUD
    const b = F.buttons[i], key = (l, m) => `<span class="key ${b & m ? 'on' : ''}">${l}</span>`;
    const dev = T.angDev[i], win = T.kind[i] === 0 && T.spd[i - 1] > 30 ? Math.asin(30 / T.spd[i - 1]) * 180 / Math.PI : 1, pos = isFinite(dev) ? Math.max(-1, Math.min(1, dev / (win * 2))) : 0;
    setH(E.c, `<div class="spd num">${f0(T.spd[i])}</div><div class="num" style="color:#3db0ff;font:bold 15px Arial" title="Energy, as KSF shows it: speed²/2g plus your height above where you left the zone or last jumped, in units of height">${f0(T.Ek[i])}</div><div style="display:grid;grid-template-columns:repeat(3,30px);gap:3px;justify-content:center;margin:6px 0">${'<span></span>' + key('W', IN.FORWARD) + '<span></span>' + key('A', IN.MOVELEFT) + key('S', IN.BACK) + key('D', IN.MOVERIGHT)}</div><div style="display:flex;gap:3px;justify-content:center">${key('CTL', IN.DUCK)}${key('SPC', IN.JUMP)}${key('◀', IN.LEFT)}${key('▶', IN.RIGHT)}${key('M1', IN.ATTACK)}</div>
      <div style="width:220px;height:10px;margin:8px auto 0;background:linear-gradient(90deg,#5a1515,#151a22 25%,#0f4a2e 50%,#151a22 75%,#5a1515);position:relative;border:1px solid #333"><div style="position:absolute;left:${50 + pos * 50}%;top:-3px;bottom:-3px;width:3px;margin-left:-1px;background:${isFinite(dev) ? '#ffb100' : '#555'}"></div></div><div style="font-size:10px;color:#ccc">${isFinite(dev) ? 'angle error ' + sgn(dev, f2) + '°' : KSF.KIND_NAMES[T.kind[i]]}${T.sync[i] < 0 ? ' · <span style="color:#ff6b6b">desync</span>' : ''}</div>`);
    const zi = R.stages.findIndex(z => i >= z.a && i <= z.b);
    setH(E.l, `<div style="font:bold 15px Arial">${tfmt(Math.max(0, relT(i)))}</div><div style="color:#ccc">${zi >= 0 ? esc(R.stages[zi].name) : i < R.startI ? 'Start zone' : 'Finished'}</div>${R.stages.filter(z => z.b <= i).map((z, k) => `<div style="color:#9f9">${esc(z.name.split(' → ')[1] || z.name)} ${tfmt(relT(z.b))}${A.parses.zones[k] ? ` <span style="color:${QCOL(A.parses.zones[k].p)}">${Math.floor(A.parses.zones[k].p)}</span>` : ''}</div>`).join('')}`);
    setH(E.r, `<div>3D ${f0(T.spd3[i])} u/s</div><div style="color:#3db0ff" title="Energy, as KSF shows it: speed²/2g plus your height above where you left the zone or last jumped, in units of height">energy ${f0(T.Ek[i])}</div><div style="color:#aaa" title="Run energy: speed and height as one speed, measured from this run's lowest surface. It never resets, so it compares across the whole run; the coach uses it.${isFinite(R.capCeil) ? ' Red: above the ' + f0(R.capCeil) + ' u/s maxvel ceiling, where it can only be kept as height (turned into speed, the cap deletes it).' : ''}">run energy <span style="color:${T.Eu[i] > R.capCeil ? '#ff6b6b' : '#aaa'}">${f0(T.Eu[i])}</span> u/s</div><div style="color:#aaa">z ${f0(F.z[i])} · ${KSF.KIND_NAMES[T.kind[i]]}</div><div style="color:#aaa">yaw ${f2(F.yaw[i])}° pitch ${f2(F.pitch[i])}°</div><div style="color:#aaa">${f0(T.mouse[i])} mouse counts</div>`);
    E.slider.value = i; if (RVT) RVT.follow();
  }
  // seeking during the walkthrough moves the walkthrough's own clock (it would snap back otherwise)
  RV.seek = i => { S.cursor = i; RV.tf = null; if (cine) { cine.t = i; if (cine.phase === 'title') { cine.phase = 'play'; $('#cine-title').classList.remove('on'); } } frame(); };
  // during the walkthrough the play button pauses and resumes the walkthrough instead of starting a second loop
  const play = on => { if (on && cine) { cinePause(); return; } RV.playing = on; $('#rv-play').textContent = on ? '❚❚ Pause' : '▶ Play'; if (on) { RV.last = performance.now(); RV.raf = requestAnimationFrame(step); } };
  function step(now) { if (!RV || !RV.playing) return; RV.acc += (now - RV.last) / 1000 * RV.speed / R.opt.dt; RV.last = now; const adv = Math.floor(RV.acc); if (adv > 0) { RV.acc -= adv; S.cursor = Math.min(N - 1, S.cursor + adv); if (S.cursor >= N - 1) { RV.tf = null; frame(); return play(false); } } RV.tf = S.cursor + RV.acc; frame(); RV.raf = requestAnimationFrame(step); }
  $('#rv-play').onclick = () => play(!RV.playing);
  $('#rv-speed').onchange = e => RV.speed = +e.target.value;
  $('#rv-slider').oninput = e => RV.seek(+e.target.value);
  const setCam = c => { RV.cam = c; document.querySelectorAll('[data-cam]').forEach(x => x.classList.toggle('on', x.dataset.cam === c)); frame(); };
  document.querySelectorAll('[data-cam]').forEach(bn => bn.onclick = () => setCam(bn.dataset.cam));
  $('#fileMap').onchange = async e => { const f = e.target.files[0]; if (!f) return; try {
    const M = (await KSFBSP.loadMapFile(f)).model;
    // the file is picked for this replay: use it even when its name differs (e.g. a _fix build)
    if (A.map && M.name.toLowerCase() !== A.map.name.toLowerCase()) { flash(`Showing ${M.name} as ${A.map.name}`); M.name = A.map.name; }
    S.mapGeo = M; coachReset(A); renderAll();
  } catch (err) { const el = $('#rv-msg'); if (el) el.textContent = err.message; } e.target.value = ''; };
  function bindMapTog() { document.querySelectorAll('[data-rvtog]').forEach(bn => bn.onclick = () => { const k = bn.dataset.rvtog; MAPVIEW[k] = !MAPVIEW[k]; try { localStorage.setItem('ksflogs.mapview', JSON.stringify(MAPVIEW)); } catch (e) {} bn.classList.toggle('on', MAPVIEW[k]); applyMapView(); frame(); }); }
  bindMapTog();
  // ---------- coach cinematic: slow motion through each moment with the advice on screen
  const sug = new THREE.ArrowHelper(new THREE.Vector3(1, 0, 0), new THREE.Vector3(), 170, 0xff3df0, 34, 18); sug.visible = false; scene.add(sug);
  // the optimal line (off-grid maxvel moments): a ribbon on the surface, and a marker riding it in time with you
  const lineMesh = new Map(), lineDot = new THREE.Mesh(new THREE.SphereGeometry(11, 16, 12), new THREE.MeshBasicMaterial({ color: 0xff3df0 })); lineDot.visible = false; scene.add(lineDot);
  function ribbon(L) {
    const grp = new THREE.Group(), segs = L.pts.map((p, k) => [p, L.face[k]]);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(strip(segs, 9, 1.5), 3));
    const col = L.gold ? 0xe5cc80 : 0xff3df0;
    grp.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: .75, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 })));
    // the flight to the next ramp: a thin line from leaving the face to boarding, then a ring where it boards
    const air = []; for (let k = 0; k < L.pts.length; k++) if (!L.face[k] && (!L.cross || k <= L.cross.k)) { const p = L.pts[k]; air.push(V3(p[0], p[1], p[2] + 8)); }
    if (air.length > 1) grp.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(air), new THREE.LineDashedMaterial({ color: col, dashSize: 40, gapSize: 25 })).computeLineDistances());
    if (L.cross) {
      const ring = new THREE.Mesh(new THREE.RingGeometry(26, 36, 32), new THREE.MeshBasicMaterial({ color: 0xff3df0, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 }));
      const c = onFace(L.cross.p, L.nN, 2); ring.position.copy(V3(c[0], c[1], c[2])); ring.lookAt(ring.position.clone().add(V3(L.nN[0], L.nN[1], L.nN[2]))); grp.add(ring);
    }
    scene.add(grp); return grp;
  }
  // ramp seams of a ramp-technique moment: a strip along each seam line on the surface (bright where to rampstrafe)
  const seamMesh = new Map();
  function showSeams(m) {
    for (const [k, mesh] of seamMesh) mesh.visible = m && k === m;
    if (!m) return;
    if (!seamMesh.has(m)) {
      const grp = new THREE.Group();
      for (const sm of m.target.seams) {
        if (m.target.seamsExact && !sm.a) continue;   // with the map loaded, only slits found in it (no guesses)
        // the slit from the map (exact, clipped to the ramp) or, without the map, ±150 u around the crossing
        let A, B; const [ex, ey, ez] = sm.e;
        if (sm.a) { A = sm.a; B = sm.b; } else { const [px, py, pz] = sm.p; A = [px - ex * 150, py - ey * 150, pz - ez * 150]; B = [px + ex * 150, py + ey * 150, pz + ez * 150]; }
        const nl = Math.hypot(...sm.n) || 1, nx = sm.n[0] / nl, ny = sm.n[1] / nl, nz = sm.n[2] / nl;
        const dx = B[0] - A[0], dy = B[1] - A[1], dz = B[2] - A[2], len = Math.hypot(dx, dy, dz) || 1, ux = dx / len, uy = dy / len, uz = dz / len;
        let ax = ny * uz - nz * uy, ay = nz * ux - nx * uz, az = nx * uy - ny * ux; const al = Math.hypot(ax, ay, az) || 1; ax /= al; ay /= al; az /= al;
        // tap seams: bold 10 u black/white dashes; the others: a thin, quieter dashed line
        const W = sm.tap ? 5 : 3, lift = sm.a ? 0.8 : 3, dash = sm.tap ? 14 : 10, pos = [[], []];
        const pt = (s, w) => V3(A[0] + ux * s + ax * w + nx * lift, A[1] + uy * s + ay * w + ny * lift, A[2] + uz * s + az * w + nz * lift);
        for (let s0 = 0, k = 0; s0 < len; s0 += dash, k++) {
          const s1 = Math.min(len, s0 + dash), q = [pt(s0, -W), pt(s1, -W), pt(s1, W), pt(s0, -W), pt(s1, W), pt(s0, W)];
          for (const v of q) pos[k & 1].push(v.x, v.y, v.z);
        }
        const mk = (arr, color, op) => { if (!arr.length) return; const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
          const mat = new THREE.MeshBasicMaterial({ color, transparent: op < 1, opacity: op, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6, depthTest: !!sm.a });
          const mesh = new THREE.Mesh(g, mat); mesh.renderOrder = 9; grp.add(mesh); };
        mk(pos[0], 0xffffff, sm.tap ? 1 : 0.75); mk(pos[1], 0x0b0b0b, sm.tap ? 1 : 0.6);
      }
      scene.add(grp); seamMesh.set(m, grp);
    }
  }
  function showLine(m, i, fr) {
    for (const [k, mesh] of lineMesh) mesh.visible = m && k === m;
    lineDot.visible = false; if (!m) return;
    const L = m.target.line; if (!lineMesh.has(m)) lineMesh.set(m, ribbon(L)); lineDot.material.color.set(L.gold ? 0xe5cc80 : 0xff3df0);
    const k = i - L.f; if (k < 0 || k >= L.pts.length) return;
    const a = L.pts[k], b = L.pts[Math.min(L.pts.length - 1, k + 1)], v = V3(a[0] + (b[0] - a[0]) * fr, a[1] + (b[1] - a[1]) * fr, a[2] + (b[2] - a[2]) * fr + 36);
    lineDot.position.copy(v); lineDot.visible = true;
  }
  // the coach analyses in the background (coachAnalyseAsync) and fills the panel when it's done
  let COACH = null;
  function showCoach(C) {
    if (dead || S.A !== A) return;
    COACH = C;
    const box = $('#coachbox'); if (box) { box.innerHTML = coachPanel(C); box.querySelectorAll('[data-cine]').forEach(tr => tr.onclick = () => cineStart(+tr.dataset.cine)); }
  }
  function loadCoach() {
    coachAnalyseAsync(A).then(C => {
      if (dead || S.A !== A) return;
      // add what the top runs do better as it arrives (it loads their replays)
      if (!C._cmp) { C._cmp = true; C.cmpPending = true;
        coachCompare(A).then(list => {
          C.cmpPending = false;
          if (list.length) { C.moments.push(...list); C.moments.sort((p, q) => p.focus - q.focus); }
          if (COACH === C) showCoach(C);
        }).catch(e => { C.cmpPending = false; console.warn('compare', e); if (COACH === C) showCoach(C); });
      }
      showCoach(C);
    }).catch(e => { console.warn('coach', e); const box = $('#coachbox'); if (box && !dead) box.innerHTML = panel('Coach', '', '<div style="color:#aaa">The coach couldn’t analyse this run.</div>'); });
  }
  loadCoach();
  let cine = null, camPos = null;
  function cineCamera(o, i) {
    const m = cine.list[cine.k] || cine.list[cine.list.length - 1], slow = cine.slowMix;
    const v = Math.hypot(F.vx[i], F.vy[i]) > 30 ? Math.atan2(F.vy[i], F.vx[i]) : F.yaw[i] * Math.PI / 180;
    let a, dist, h;
    if (m.kind === 'ramp' || m.kind === 'rampHold' || m.kind === 'rampTech' || m.kind === 'slam') {
      // look at the player against the ramp, from the open side of the surface
      const r = (m.target && m.target.ramp) || R.ramps.find(r => m.focus >= r.a - 10 && m.focus <= r.b + 10);
      a = (r ? Math.atan2(r.ny, r.nx) : v + Math.PI / 2) + 0.35 * Math.sin(cine.clock * 0.25); dist = 440 - 130 * slow; h = 140;
    } else if (m.kind === 'pre') { a = v + Math.PI * 0.78 + cine.clock * 0.12; dist = 360 - 60 * slow; h = 170; }
    else if (m.kind === 'grid') { a = v + Math.PI + 0.3 * Math.sin(cine.clock * 0.2); dist = 260; h = 520 - 80 * slow; }   // high and behind: shows the heading against the grid
    else { a = v + Math.PI * 0.82 + 0.5 * Math.sin(cine.clock * 0.2); dist = 390 - 120 * slow; h = 130 + 40 * slow; }
    const fr = cine.t - i, px = lerpA(F.x, i, fr), py = lerpA(F.y, i, fr), pz = lerpA(F.z, i, fr);
    const target = unblock(V3(px, py, pz + 48), V3(px + Math.cos(a) * dist, py + Math.sin(a) * dist, pz + h));
    if (!camPos || cine.cut) { camPos = target.clone(); cine.cut = false; } else camPos.lerp(target, 1 - Math.exp(-(cine.ms || 16) / 220));
    cam.fov = 62; cam.position.copy(camPos);
    cam.lookAt(V3(px + lerpA(F.vx, i, fr) * 0.06, py + lerpA(F.vy, i, fr) * 0.06, pz + 40));
  }
  // the direction the advice points at: the best strafe direction, or the new ramp face's riding direction
  function sugDir(m, i) {
    if (m.kind === 'yaw' || m.kind === 'afk') {
      const vd = Math.atan2(F.vy[i], F.vx[i]), side = T.smE[i] < 0 ? 1 : T.smE[i] > 0 ? -1 : (m.target.dir || 1);
      const th = vd + side * (isFinite(T.angOpt[i]) ? T.angOpt[i] : 90) * Math.PI / 180;
      return [Math.cos(th), Math.sin(th), 0];
    }
    if ((m.kind === 'ramp' || m.kind === 'rampTech') && m.target.seam) return m.target.seam;
    if (m.kind === 'grid' || m.kind === 'incline') { const d = m.target.diag * Math.PI / 180; return [Math.cos(d), Math.sin(d), 0]; }
    return null;
  }
  const cbar = (v, tgt, max, label) => `<div class="cm-bar"><i style="width:${Math.max(0, Math.min(100, v / max * 100))}%"></i><b style="left:${Math.min(100, tgt / max * 100)}%"></b></div><div class="cm-s">${label}</div>`;
  function cineMeter(m, i) {
    if (m.kind === 'cmp' || m.kind === 'skip') { const L = m.target.line, k = i - L.f, ls = k >= 0 && k < L.spd.length ? L.spd[k] : NaN; return `<div class="cm-l">Speed</div><div class="cm-v">${f0(T.spd[i])} u/s${isFinite(ls) ? ` <span style="font-size:14px;color:#e5cc80">· ${esc(m.who)} ${f0(ls)}</span>` : ''}</div><div class="cm-s" style="color:#e5cc80">gold line and dot: ${esc(m.who)} at the same moment</div>`; }
    if (m.kind === 'pre') return `<div class="cm-l">Speed</div><div class="cm-v">${f0(T.spd[i])} u/s</div>` + (isFinite(m.target.exit) ? cbar(T.spd[i], m.target.exit, m.target.exit * 1.15, `fast runs leave at ${f0(m.target.exit)}`) : '');
    if (m.kind === 'grid') {
      const ax = Math.abs(F.vx[i]), ay = Math.abs(F.vy[i]), th = Math.atan2(Math.min(ax, ay), Math.max(ax, ay)) * 180 / Math.PI;
      const L = m.target.line, k = L ? i - L.f : -1, ls = k >= 0 && k < L.spd.length ? L.spd[k] : NaN;
      return `<div class="cm-l">Speed at the cap</div><div class="cm-v">${f0(T.spd[i])} u/s${isFinite(ls) ? ` <span style="font-size:14px;color:#ff9df5">· pink line ${f0(ls)}</span>` : ''}</div>` + cbar(th, m.target.grid, 45, `off-grid: ${th.toFixed(0)}° now, ${m.target.grid.toFixed(0)}° keeps ${f0(R.maxvel / Math.cos(m.target.grid * Math.PI / 180))} u/s`);
    }
    if (m.target && m.target.yaw) {
      let s = 0, n = 0; for (let k = Math.max(1, i - 4); k <= i; k++) { s += Math.abs(T.dyaw[k]); n++; }
      const yr = s / n / R.opt.dt;
      return `<div class="cm-l">Turn rate (cl_yawspeed)</div><div class="cm-v">${yawspd(yr)}</div>` + cbar(yr, m.target.yaw, Math.max(m.target.yaw * 2, yr * 1.1), `target ≈ cl_yawspeed ${yawspd(m.target.yaw)}`);
    }
    return `<div class="cm-l">Speed</div><div class="cm-v">${f0(T.spd3[i])} u/s</div>`;
  }
  function cineCtl() {
    $('#cine-ctl').innerHTML = `<button data-cact="prev" title="Previous (←)" aria-label="Previous moment">⏮</button><button data-cact="pause" title="Pause (space)" aria-label="Pause or resume">${cine.paused ? '▶' : '❚❚'}</button><button data-cact="next" title="Next (→)" aria-label="Next moment">⏭</button>
      <span class="cdots">${cine.list.map((m, k) => `<i class="${k === cine.k && cine.phase !== 'outro' ? 'on' : k < cine.k || cine.phase === 'outro' ? 'done' : ''}" data-cgo="${k}" title="${esc(m.title)}" style="--c:${COACH_KIND[m.kind][1]}"></i>`).join('')}</span><button data-cact="exit" title="Exit (Esc)" aria-label="Exit coach">✕ Exit coach</button>`;
  }
  function showCard() {
    const m = cine.list[cine.k];
    $('#cine-card').innerHTML = `${coachTag(m.kind)}<div class="cc-h">${esc(m.title)}</div><div class="cc-b">${esc(m.body)}</div><div class="cc-try">Try this</div><ul>${m.tips.map(t => `<li>${esc(t)}</li>`).join('')}</ul><div class="cc-v"><span>${m.kind === 'cmp' ? '−' + m.sec.toFixed(2) + ' s to find' : '+' + f0(m.dv) + ' u/s'}</span>${m.worth >= 0.005 ? `<span>worth up to ≈${m.worth.toFixed(2)} s</span>` : ''}</div>`;
    $('#cine-card').classList.add('on');
  }
  function cineGo(k) {
    if (k >= cine.list.length) return cineOutro();
    k = Math.max(0, k);
    const m = cine.list[k];
    Object.assign(cine, { k, paused: false, phase: 'title', phaseT: 0, t: Math.max(0, m.focus - 75), slowA: Math.max(0, m.i - 15), slowB: m.i2 + 25, end: Math.min(N - 1, m.i2 + 70), cut: true, card: false, slowMix: 0 });
    $('#cine-out').classList.remove('on'); $('#cine-card').classList.remove('on');
    $('#cine-title').innerHTML = `<div class="ct-n">${k + 1} of ${cine.list.length} · ${esc(m.zone)} · ${tfmt(m.t)}</div>${coachTag(m.kind)}<div class="ct-h">${esc(m.title)}</div>`;
    $('#cine-title').classList.add('on');
    S.cursor = Math.round(cine.t); cineCtl(); frame();
  }
  function cineOutro() {
    cine.phase = 'outro'; cine.k = cine.list.length;
    const phys = cine.list.filter(m => m.kind !== 'cmp' && m.kind !== 'skip'), wt = cine.list.reduce((p, m) => p + (m.worth || 0), 0);
    $('#cine-card').classList.remove('on'); $('#cine-title').classList.remove('on'); setH(E.meter, '');
    $('#cine-out').innerHTML = `<div class="ct-h">That’s the run</div><div class="co-s">${cine.list.length} thing${cine.list.length === 1 ? '' : 's'} to work on${phys.length ? ` · ≈${f0(phys.reduce((p, m) => p + m.dv, 0))} u/s you could carry` : ''}${wt >= 0.01 ? ` · worth up to ≈${wt.toFixed(2)} s` : ''}</div>
      <ol>${cine.list.map((m, k) => `<li data-cgo="${k}">${coachTag(m.kind)} ${esc(m.title)} <span>${m.kind === 'cmp' || m.kind === 'skip' ? '−' + m.sec.toFixed(2) + ' s' : '+' + f0(m.dv) + ' u/s'}</span></li>`).join('')}</ol><div class="co-b"><button class="btn on" data-cgo="0">Watch again</button><button class="btn" data-cact="exit">Close</button></div>`;
    $('#cine-out').classList.add('on'); cineCtl();
  }
  function cineStep(now) {
    if (!cine) return;
    if (!document.body.contains(host)) { cine = null; return; }
    const ms = Math.min(100, now - cine.last); cine.last = now;
    if (!cine.paused) {
      cine.clock += ms / 1000;
      if (cine.phase === 'title') { cine.phaseT += ms; if (cine.phaseT > 1800) { cine.phase = 'play'; $('#cine-title').classList.remove('on'); } }
      else if (cine.phase === 'play') {
        const inSlow = cine.t >= cine.slowA && cine.t <= cine.slowB;
        cine.slowMix += ((inSlow ? 1 : 0) - cine.slowMix) * Math.min(1, ms / 300);
        cine.t = Math.min(N - 1, cine.t + ms / 1000 / R.opt.dt * (1 - 0.8 * cine.slowMix));   // 1× easing down to 0.2× around the moment
        if (!cine.card && cine.t >= cine.slowA - 8) { cine.card = true; showCard(); }
        if (cine.t >= cine.end) cineGo(cine.k + 1);
      }
      if (cine) { S.cursor = Math.floor(cine.t); RV.tf = cine.t; cine.ms = ms; frame(); }
    }
    if (cine) cine.raf = requestAnimationFrame(cineStep);
  }
  function cinePause() { cine.paused = !cine.paused; cineCtl(); }
  function cineStart(k) {
    if (!COACH) { flash('The coach is still analysing this run: one moment'); return; }
    if (!COACH.moments.length) { flash(COACH.cmpPending ? 'Nothing stood out in the physics; still comparing with the top runs on this map' : 'Nothing to coach in this run: no big seam losses, idle air, yaw-speed or maxvel problems'); return; }
    if (RV.playing) play(false);
    if (cine) cancelAnimationFrame(cine.raf);
    cine = { list: COACH.moments.slice(), coach: COACH, k: 0, clock: 0, last: performance.now(), paused: false, slowMix: 0 };
    RV.cine = cine; host.classList.add('cine'); $('#rv-coach').textContent = '✕ Exit coach';
    cineGo(k || 0);
    cine.raf = requestAnimationFrame(cineStep);
    host.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
  function cineStop() {
    if (!cine) return;
    cancelAnimationFrame(cine.raf); cine = null; RV.cine = null; camPos = null;
    host.classList.remove('cine'); ['#cine-title', '#cine-card', '#cine-out'].forEach(s => $(s).classList.remove('on')); setH(E.meter, ''); $('#cine-ctl').innerHTML = '';
    $('#rv-coach').textContent = '🎬 Coach this run'; sug.visible = false; showLine(null); showSeams(null); host.classList.remove('split'); frame();
  }
  host.addEventListener('click', e => {
    if (!cine) return;
    const g = e.target.closest('[data-cgo]'), act = e.target.closest('[data-cact]');
    if (g) cineGo(+g.dataset.cgo);
    else if (act) { const a = act.dataset.cact; if (a === 'exit') cineStop(); else if (a === 'pause') cinePause(); else if (a === 'next') cineGo(cine.k + 1); else if (a === 'prev') cineGo(cine.k - 1); }
  });
  RV.cineStart = cineStart;
  // keyboard (the list is in the ? overlay): returns true when the key was used
  const help = $('#rv-help'), showHelp = on => help.classList.toggle('on', on);
  help.onclick = () => showHelp(false); $('#rv-keys').onclick = () => showHelp(!help.classList.contains('on'));
  const SPEEDS = [.25, .5, 1, 2, 4];
  RV.key = e => {
    const k = e.key;
    if (k === '?') { showHelp(!help.classList.contains('on')); return true; }
    if (k === 'Escape' && help.classList.contains('on')) { showHelp(false); return true; }
    if (cine) {
      if (k === 'Escape') cineStop(); else if (k === ' ') cinePause(); else if (k === 'ArrowRight') cineGo(cine.k + 1); else if (k === 'ArrowLeft') cineGo(cine.k - 1);
      else if (k === 'c' || k === 'C') cineStop(); else return false;
      return true;
    }
    const to = i => RV.seek(Math.max(0, Math.min(N - 1, i)));
    if (k === ' ') play(!RV.playing);
    else if (k === 'ArrowRight' || k === 'ArrowLeft') to(S.cursor + (k === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? Math.round(1 / R.opt.dt) : 1));
    else if (k === ',' || k === '.') { if (RV.playing) play(false); to(S.cursor + (k === '.' ? 1 : -1)); }
    else if (k === 'Home') to(R.startI); else if (k === 'End') to(R.endI);
    else if (k === '[' || k === ']') { const j = Math.max(0, Math.min(SPEEDS.length - 1, SPEEDS.indexOf(RV.speed) + (k === ']' ? 1 : -1))); RV.speed = SPEEDS[j]; $('#rv-speed').value = String(SPEEDS[j]); flash(`Playback ${SPEEDS[j]}×`); }
    else if (k >= '1' && k <= '4') setCam(['pov', 'chase', 'orbit', 'top'][+k - 1]);
    else if (k === 'c' || k === 'C') cineStart(0);
    else return false;
    return true;
  };
  $('#rv-coach').onclick = () => cine ? cineStop() : cineStart(0);
  document.querySelectorAll('[data-cine]').forEach(tr => tr.onclick = () => cineStart(+tr.dataset.cine));
  let dr = null; const cvs = renderer.domElement; cvs.style.touchAction = 'none';
  cvs.onpointerdown = e => { dr = { x: e.clientX, y: e.clientY }; cvs.setPointerCapture(e.pointerId); };
  cvs.onpointermove = e => { if (!dr) return; RV.orbit.yaw += (e.clientX - dr.x) * .008; RV.orbit.pitch = Math.max(-1.4, Math.min(1.5, RV.orbit.pitch + (e.clientY - dr.y) * .008)); dr = { x: e.clientX, y: e.clientY }; if (RV.cam !== 'orbit' && RV.cam !== 'top') { RV.cam = 'orbit'; document.querySelectorAll('[data-cam]').forEach(x => x.classList.toggle('on', x.dataset.cam === 'orbit')); } frame(); };
  cvs.onpointerup = () => dr = null;
  cvs.addEventListener('wheel', e => { e.preventDefault(); RV.orbit.dist = Math.max(80, Math.min(60000, RV.orbit.dist * (e.deltaY < 0 ? .87 : 1.15))); frame(); }, { passive: false });
  // leaving the viewer (any re-render): stop every loop and free the GPU memory, including the WebGL context itself
  RV.dispose = () => {
    if (dead) return; dead = true;
    if (cine) { cancelAnimationFrame(cine.raf); cine = null; }
    clearTimeout(ixTimer);
    ro.disconnect();
    const mats = new Set([flatMat, ...(texMats || [])]);
    scene.traverse(o => { if (o.geometry) o.geometry.dispose(); for (const m of [].concat(o.material || [])) mats.add(m); });
    for (const m of mats) if (m) m.dispose();
    for (const t of allTex) if (t) t.dispose();
    renderer.dispose(); renderer.forceContextLoss(); renderer.domElement.remove();
  };
  ready = true;
  frame();
}
addEventListener('keydown', e => {
  const ae = document.activeElement;
  if (S.mode !== 'replay' || !RV || !RV.key || e.ctrlKey || e.metaKey || e.altKey || ae && (/INPUT|SELECT|TEXTAREA/.test(ae.tagName) && ae.type !== 'range' || ae.isContentEditable)) return;
  if (RV.key(e)) e.preventDefault();
});

// ------------------------------------------------------------------ log format
V.format = () => {
  const rec = S.A.rec, h = rec.header, F = rec.frames, i = Math.min(rec.n - 1, S.cursor || 0);
  const fields = [[0, 'u32', 'buttons', 'IN_* bitmask (ATTACK 1, JUMP 2, DUCK 4, FORWARD 8, BACK 16, USE 32, LEFT 128, RIGHT 256, MOVELEFT 512, MOVERIGHT 1024, ATTACK2 2048, RELOAD 8192, SPEED 131072)', F.buttons[i]], [4, 'f32×3', 'origin', 'position after the tick', `${f2(F.x[i])}, ${f2(F.y[i])}, ${f2(F.z[i])}`], [16, 'f32×3', 'view angles', 'pitch, yaw, roll', `${f3(F.pitch[i])}, ${f3(F.yaw[i])}, ${f3(F.roll[i])}`], [28, 'f32×3', 'velocity', 'after the tick', `${f2(F.vx[i])}, ${f2(F.vy[i])}, ${f2(F.vz[i])}`], [40, 'u32', 'flags', 'FL_ONGROUND 1, FL_DUCKING 2', F.flags[i]], [44, 'u32', 'server tick', '', F.tick[i]], [48, 'u32', 'tick (2)', '', F.tick2[i]], [52, 'f32', 'forwardmove', '±400, applied next tick', F.fm[i]], [56, 'f32', 'sidemove', '±400 (− = A), applied next tick', F.sm[i]], [60, 'i32', 'sequence', 'purpose unconfirmed', F.seq[i]], [64, 'i32', 'unknown', '', F.f16[i]], [68, 'i32', 'unknown', '', F.f17[i]]];
  return panel('KSF .rec replay format', `${esc(rec.filename)} · ${rec.bytes.toLocaleString()} bytes · 184-byte header → ${h.eventCount} zone events × 524 → ${h.frameCount} frames × 72 · ${rec.layoutOk ? 'layout exact' : 'layout recovered'}`, `<div class="scroll"><table><thead><tr><th>Offset</th><th>Type</th><th>Field</th><th>Notes</th><th>Tick ${i}</th></tr></thead><tbody>${fields.map(r => `<tr><td>+${r[0]}</td><td>${r[1]}</td><td><b>${r[2]}</b></td><td style="white-space:normal">${r[3]}</td><td class="num">${esc(r[4])}</td></tr>`).join('')}</tbody></table></div>
    <div class="note">Filename: replay_css_&lt;zone id&gt;_&lt;zone&gt;_&lt;playerID&gt;_&lt;unix time&gt;.rec · header: version ${h.version}, m_yaw ${f3(h.m_yaw)}, m_pitch ${f3(h.m_pitch)}, sensitivity ${f3(h.sensitivity)} · events: type 3 = left start, 1 = checkpoint/stage (index), 2 idx 99 = finish.</div>`) +
    panel('Zone events', '', `<table><thead><tr><th class="r">Tick</th><th class="r">Type</th><th class="r">Index</th><th>Name</th></tr></thead><tbody>${rec.events.map(e => `<tr><td class="r">${e.tick}</td><td class="r">${e.type}</td><td class="r">${e.index}</td><td>${esc(e.name)}</td></tr>`).join('')}</tbody></table>`) +
    panel('Model', 'CS:S CGameMovement, from the decompilation at css.dafyddjon.es', `<ol style="margin:0;padding-left:18px;line-height:1.7"><li>Previous velocity − half gravity (6 u/s).</li><li>Wish direction from this tick's yaw and last tick's forward/side move; AirAccelerate with sv_airaccelerate 150 and the 30 u/s projection cap.</li><li>Compare with the recorded velocity: exact match = free air; otherwise the removed component is ClipVelocity's surface normal (0 &lt; nz &lt; 0.7 = surf ramp). Per-axis sv_maxvelocity clamps (map value, e.g. 3500/5000/10000) are separated out as energy.</li><li>Ramp boards: impact = angle between incoming velocity and the surface. Only energy beyond a clean ${S.A.R.opt.slamDeg}° board counts as a slam loss; riding and steering a ramp are booked as “spent”, not lost.</li><li>Linear maps are split into checkpoints, staged maps into stages, using the map list from ksf.surf.</li></ol>`);
};

// ------------------------------------------------------------------ hosted replay library + shareable links
let LIB = null;
async function loadLibrary() {
  if (LIB) return LIB;
  try { const r = await fetch('replays/index.json', { cache: 'no-cache' }); LIB = r.ok ? await r.json() : []; } catch (e) { LIB = []; }
  return LIB;
}
const safeRec = f => /^[A-Za-z0-9_.\-() ]+\.rec$/.test(f || '') ? f : null;
async function openLibraryReplay(file, meta) {
  const f = safeRec(file); if (!f) throw new Error('Not a replay file name');
  if (!LIB) await loadLibrary();
  const run = loadRun(await fetchRec(f), f, Object.assign({ lib: true }, meta || {}));
  addRun(run, true);
  presetMine(run);
  renderTitle();
}
function shareLink(run) { return location.origin + location.pathname + '#' + logHash(run.name, S.page ? 'tables-summary' : viewPart(), run.map && run.map.name); }
// a report can be shared when anyone can fetch its replay: hosted on this site or stored on the KSFlogs API
const canShare = run => !!run && ((LIB && LIB.some(e => e.file === run.name)) || (API && HOSTED.has(run.name)));
V.library = () => {
  const rows = (LIB || []);
  return panel('Replay library', 'replays hosted on this site · open one to get a report you can share as a link', rows.length ? `<table id="libtbl"><thead><tr><th>Map</th><th>Player</th><th class="r">Time</th><th class="r">Rank</th><th></th><th></th></tr></thead><tbody>${rows.map((e, k) => `<tr><td>${mapLink(e.map)}</td><td>${e.file && pidOf(e.file) ? `<a href="#player/${enc(pidOf(e.file))}">${esc(e.player)}</a>` : esc(e.player)}</td><td class="r num">${tfmt(e.time)}</td><td class="r">${e.rank ? '#' + esc(e.rank) : ''}</td><td><span class="dd" data-open="${k}" style="color:#3db0ff">Open report</span></td><td>${e.source ? `<a href="${esc(e.source)}">source ↗</a>` : ''}</td></tr>`).join('')}</tbody></table>` : '<div style="color:#888">No replays are hosted with this copy of the site. <a href="#uploads">Upload a .rec</a> to get a report.</div>') +
    mount('m-lib', () => { const t = $('#libtbl'); if (t) t.onclick = async e => { const d = e.target.closest('[data-open]'); if (!d) return; const en = LIB[+d.dataset.open]; try { S.page = null; await openLibraryReplay(en.file, { map: en.map, player: en.player }); S.mode = 'analyze'; S.view = 'tables'; S.type = 'summary'; history.pushState(null, '', location.pathname + '#log/' + enc(en.file) + '/tables-summary'); renderAll(); } catch (err) { flash(err.message, true); } }; });
};


// ------------------------------------------------------------------ pages: maps, map rankings, player breakdown, profiles, global rankings
const enc = x => encodeURIComponent(x).replace(/%3A/gi, ':'); // keep Steam IDs readable in links
const mapLink = (name, label, thumb) => `<a href="#map/${enc(name)}" class="mlink">${thumb ? mapThumb(MAPS.get(name), thumb) : ''}${esc(label || name)}</a>`;
const median = a => { const v = a.filter(isFinite).sort((x, y) => x - y); return v.length ? v[v.length >> 1] : NaN; };
const mean = a => { const v = a.filter(isFinite); return v.length ? v.reduce((x, y) => x + y, 0) / v.length : NaN; };
const PAGES = {};
function pills(o, k, opts) { return `<div class="pills">${opts.map(([v, l]) => `<span data-set="${o}.${k}" data-val="${v}" class="${String(S[o][k]) === String(v) ? 'on' : ''}">${l}</span>`).join('')}</div>`; }
document.addEventListener('click', e => {
  const d = e.target.closest('[data-set]'); if (!d) return;
  const [o, k] = d.dataset.set.split('.'), v = d.dataset.val;
  S[o][k] = /^\d+$/.test(v) ? +v : v === 'true' ? true : v === 'false' ? false : v;
  if (o === 'mf' && k === 'tier') history.replaceState(null, '', '#maps' + (S.mf.tier ? '/t' + S.mf.tier : ''));
  renderAll();
});
document.addEventListener('click', e => { const d = e.target.closest('[data-showall]'); if (!d) return; document.querySelectorAll(`#${d.dataset.showall} tr[hidden]`).forEach(t => t.hidden = false); d.remove(); });
document.addEventListener('click', async e => {
  const d = e.target.closest('[data-openfile]'); if (!d || e.ctrlKey || e.metaKey || e.shiftKey || e.button) return; e.preventDefault();
  const file = d.dataset.openfile, to = d.dataset.to || 'tables';
  // opening a log is a normal navigation: the hash router loads the run, and back returns here
  const h = '#' + logHash(file, to === 'replay' ? 'replay' : to + '-summary', d.dataset.map);
  if (location.search) history.pushState(null, '', location.pathname + h); else if (location.hash !== h) { location.hash = h; return; }
  readHash(); renderAll(); scrollTo(0, 0);
});
const ksfReplay = r => `https://ksf.surf/replays/${enc(r.map)}/${enc(r.file)}`;
// a log's name opens its full report when the replay is stored, otherwise the player's breakdown on that map
const logNameLink = (r, color, cls) => hasRec(r) ? `<a href="${recHref(r, 'tables')}" class="${cls || 'plink'}" data-openfile="${esc(r.file)}" data-to="tables" data-map="${esc(r.map)}" data-player="${esc(r.player)}" style="color:${color}" title="Open the full report">${esc(r.player)}</a>` : `<a class="${cls || 'plink'}" href="#map/${enc(r.map)}/${enc(r.pid)}" style="color:${color}">${esc(r.player)}</a>`;
// a metric value coloured by its parse, with the comparison on hover
function metricCell(r, k) {
  const sk = logParse(r).skill, x = sk.metrics[k], m = METRICS.find(q => q.k === k);
  if (!x || !isFinite(x.v)) return '<span style="color:#555">—</span>';
  return `<span class="num${isFinite(x.p) && x.n < FEW ? ' few' : ''}" style="color:${isFinite(x.p) ? QCOL(x.p) : '#ddd'}"${tipAttr(metricTip(m, x))}>${m.f(x.v)}</span>`;
}
const isSnapshot = r => !!r.rank && !r.hosted && !r.local && !HOSTED.has(r.file);
const hasRec = r => S.runs.some(x => x.name === r.file) || HOSTED.has(r.file) || LOCALREC.has(r.file) || (LIB && LIB.some(e => e.file === r.file));
// a real address for every "open report" link, so ctrl/middle-click and "copy link" work; a plain click stays in the page
const recHref = (r, to) => esc('#' + logHash(r.file, to === 'replay' ? 'replay' : (to || 'tables') + '-summary', r.map));
const openLink = (r, to, label, cls) => `<a href="${recHref(r, to)}" class="${cls || ''}" data-openfile="${esc(r.file)}" data-to="${to}" data-map="${esc(r.map)}" data-player="${esc(r.player)}">${label}</a>`;
function reportCell(r) {
  if (hasRec(r)) return openLink(r, 'tables', 'Report') + ' · ' + openLink(r, 'replay', '▶ Replay');
  if (r.local) return `<span style="color:#777"${tipAttr('Upload this .rec again to reopen its full report')}>uploaded</span>`;
  return (API ? `<span class="getrec" data-getrec="${esc(r.file)}"${tipAttr('Fetch this run’s replay from ksf.surf and add it to KSFlogs, with its full report and 3D replay. Needs a Steam sign-in.')}>${GETTING.has(r.file) ? 'Fetching…' : '▶ Get replay'}</span> · ` : '') +
    `<a href="${ksfReplay(r)}" target="_blank" rel="noopener" style="color:#888"${tipAttr('This run comes from the ksf.surf records snapshot. Opens its replay on ksf.surf.')}>on ksf.surf ↗</a>`;
}
// Fetch a top time's replay from ksf.surf (through our API, which caches it), analyse it here, then have the API store it.
// The API downloads the bytes from ksf.surf itself, so the stored replay is the genuine one.
const GETTING = new Set();
// Fetch a ksf.surf replay through the API, analyse it here, and have the API store it (packed: the API checks the
// packed copy against the genuine file). who: {name, steamID} from ksf.surf when known, kept with the log so players
// who aren't in our player list still get their name. Returns 'stored' or 'exists'; throws on failure.
async function importKsfRun(file, meta, who) {
  const res = await fetch(`${API}/api/ksf/${encodeURIComponent(file)}`);
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'HTTP ' + res.status);
  const buf = await res.arrayBuffer(), run = loadRun(buf, file, meta);
  if (!run.map) throw new Error('Unknown map for this replay');
  const e = logEntry(run), tok = adminToken() || ME.tok;
  if (who && who.name) learnPlayer(file, who.name, who.steamID);
  const summary = Object.assign({}, e.s, who && who.name ? { pn: String(who.name).slice(0, 64), ps: String(who.steamID || '').slice(0, 32) } : {});
  const fd = new FormData();
  fd.append('meta', JSON.stringify({ map: e.map, time: e.time, ticks: e.s.ticks, summary }));
  const packed = await KSFZ.packDeflate(new Uint8Array(buf)).catch(() => null);
  if (packed) fd.append('rec', new Blob([packed]), file);
  const up = await fetch(`${API}/api/import/${encodeURIComponent(file)}`, { method: 'POST', headers: { Authorization: 'Bearer ' + tok }, body: fd });
  const j = await up.json().catch(() => ({}));
  if (!up.ok) throw new Error(j.error || 'HTTP ' + up.status);
  HOSTED.set(file, Object.assign({}, e, { s: summary, hosted: 1, local: 0, unv: false }));
  if (!S.runs.some(x => x.name === file)) S.runs.push(run);
  return j.status;
}
// a player ksf.surf named who isn't in the bundled player list (new players)
function learnPlayer(file, name, steam) {
  const fp = fileParts(file); if (!fp || !name) return;
  const p = PLAYER_BY_ID.get(fp.playerId);
  if (!p) { const q = { id: fp.playerId, steam: steam || '', name }; PLAYER_BY_ID.set(fp.playerId, q); if (steam && !PLAYER_BY_STEAM.has(steam)) PLAYER_BY_STEAM.set(steam, q); }
  else if (!p.name) p.name = name;
}
async function requestLog(file) {
  if (GETTING.has(file)) return;
  if (!ME && !adminToken()) { flash('Sign in through Steam (top right) to add ksf.surf replays to KSFlogs', true); return; }
  const r0 = allRefRuns().find(r => r.file === file) || {};
  const label = t => document.querySelectorAll(`[data-getrec="${CSS.escape(file)}"]`).forEach(el => el.textContent = t);
  GETTING.add(file); label('Fetching…'); flash('Fetching the replay from ksf.surf…');
  try {
    await importKsfRun(file, { map: r0.map, player: r0.player });
    dataChanged(); flash(`Added ${r0.player || 'the run'} on ${r0.map || 'this map'} to KSFlogs`);
    renderAll();
  } catch (err) { flash('Couldn’t get that replay: ' + err.message, true); label('▶ Get replay'); }
  finally { GETTING.delete(file); }
}
// ---------- updates from ksf.surf: a map's public page lists its top 10 with replay files. Checking a map adds the
// replays KSFlogs doesn't have yet and brings the map's WR time up to date (one request per map; the API caches it
// for an hour). Anyone signed in can check a map; moderators can check every map.
const KSFCHK = new Map();   // map → {state, added, at, msg}
const KSFWR = (() => { try { return JSON.parse(localStorage.getItem('ksflogs.wr') || '{}'); } catch (e) { return {}; } })();
function applyKsfWr(name, wr) {
  const map = MAPS.get(name); if (!map || !(wr > 0)) return false;
  if (map.wr > 0 && Math.abs(map.wr - wr) < 0.0005) return false;
  map.wr = wr; KSFWR[name] = wr; try { localStorage.setItem('ksflogs.wr', JSON.stringify(KSFWR)); } catch (e) { }
  return true;
}
for (const [n, w] of Object.entries(KSFWR)) { const m = MAPS.get(n); if (m && w > 0 && !(m.wr > 0 && m.wr <= w)) m.wr = w; }   // newer than the bundled list
async function checkKsfMap(name, quiet) {
  const st = { state: 'checking', added: 0 }; KSFCHK.set(name, st); if (!quiet) renderAll();
  try {
    const r = await fetch(`${API}/api/ksfmap/${encodeURIComponent(name)}`), j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status);
    const wrChanged = applyKsfWr(name, j.wr);
    const todo = (j.records || []).filter(x => x.file && !HOSTED.has(x.file));
    const canStore = !!(ME || adminToken());
    for (const x of canStore ? todo : []) {
      if (GETTING.has(x.file)) continue;
      GETTING.add(x.file);
      try { if (await importKsfRun(x.file, { map: name }, x) === 'stored') st.added++; }
      catch (e) { st.msg = e.message; if (/Daily limit|storage|full/i.test(e.message)) break; }
      finally { GETTING.delete(x.file); }
    }
    Object.assign(st, { state: 'done', at: Date.now(), missing: canStore ? 0 : todo.length, wrChanged });
    if (st.added || wrChanged) dataChanged();
    if (!quiet) flash(st.added ? `Added ${st.added} new run${st.added === 1 ? '' : 's'} on ${name} from ksf.surf` : !canStore && todo.length ? `${todo.length} new run${todo.length === 1 ? '' : 's'} on ksf.surf: sign in through Steam to add ${todo.length === 1 ? 'it' : 'them'}` : st.msg ? 'Couldn’t add a run: ' + st.msg : `${name} is up to date with ksf.surf`, !!st.msg && !st.added);
  } catch (e) { Object.assign(st, { state: 'error', msg: e.message }); if (!quiet) flash('Couldn’t check ksf.surf: ' + e.message, true); }
  if (!quiet) renderAll();
  return st;
}
const ksfCheckBtn = name => { const st = KSFCHK.get(name); return st && st.state === 'checking' ? '<span style="color:#888">checking ksf.surf…</span>' : `<span class="getrec" data-ksfcheck="${esc(name)}"${tipAttr('Look on ksf.surf for runs and replays newer than KSFlogs has, and add them')}>⟳ ${st && st.state === 'done' ? (st.added ? `added ${st.added} · check again` : 'up to date · check again') : 'check ksf.surf for new runs'}</span>`; };
let KSFALL = null;   // the check-every-map job: {i, n, added, stop}
async function checkAllKsf() {
  if (KSFALL) { KSFALL.stop = true; return; }
  const names = [...MAPS.keys()], job = KSFALL = { i: 0, n: names.length, added: 0, wr: 0, err: 0, stop: false };
  renderAll();
  for (const name of names) {
    if (job.stop) break;
    const st = await checkKsfMap(name, true); job.i++;
    job.added += st.added || 0; if (st.wrChanged) job.wr++; if (st.state === 'error') job.err++;
    if (/Daily limit|storage/i.test(st.msg || '')) { flash('Stopped: ' + st.msg, true); break; }
    const el = $('#ksfAll'); if (el) el.textContent = `■ stop (${job.i}/${job.n} maps · ${job.added} added)`;
    if (job.i % 25 === 0) dataChanged();
    await new Promise(r => setTimeout(r, 700));   // gentle on ksf.surf
  }
  KSFALL = null; dataChanged();
  flash(`ksf.surf check: ${job.i} maps, ${job.added} new run${job.added === 1 ? '' : 's'} added, ${job.wr} WR time${job.wr === 1 ? '' : 's'} updated${job.err ? `, ${job.err} maps couldn’t be read` : ''}`, job.err > job.i / 2);
  renderAll();
}
document.addEventListener('click', e => {
  const g = e.target.closest('[data-ksfcheck]'); if (g) { e.preventDefault(); e.stopPropagation(); checkKsfMap(g.dataset.ksfcheck); return; }
  const a = e.target.closest('#ksfAll'); if (a) { e.preventDefault(); checkAllKsf(); }
}, true);
// ---------- maps: download from ksf.surf once, keep the compact 3D model on KSFlogs for everyone
// one download of a stored map model per page, shared by every viewer of that map (a failed one can be retried later)
const MAPGET = new Map();
function getMapModel(name) {
  const key = name.toLowerCase();
  if (!MAPGET.has(key)) MAPGET.set(key, fetch(`${API}/api/map/${encodeURIComponent(key)}`).then(r => r.ok ? r.arrayBuffer() : Promise.reject(new Error('HTTP ' + r.status))).then(b => KSFBSP.unpack(b)).catch(e => { MAPGET.delete(key); throw e; }));
  return MAPGET.get(key);
}
const map3d = name => !!name && !!MAPS3D[name.toLowerCase()];
// stored by an older map reader (e.g. before models were drawn): anyone signed in can rebuild it
const map3dOld = name => { const e = name && MAPS3D[name.toLowerCase()]; return !!e && (Array.isArray(e) ? e[1] : 1) < KSFBSP.MODEL_VER; };
function mapCtl() {
  const A = S.A, name = A && A.map ? A.map.name : null, have = S.mapGeo && (!name || S.mapGeo.name.toLowerCase() === name.toLowerCase());
  const touch = `<button class="btn ${MAPVIEW.touch ? 'on' : ''}" data-rvtog="touch" title="Ramp surfaces you touched (red where a board was too steep)">Touched</button>`;
  if (name && map3dOld(name) && (ME || adminToken())) return mapGetBtn(name, 'btn') + `<button class="btn ${MAPVIEW.geo ? 'on' : ''}" data-rvtog="geo" title="Show or hide the map">Geometry</button><button class="btn ${MAPVIEW.tex ? 'on' : ''}" data-rvtog="tex">Textures</button>` + touch;
  if (have || map3d(name)) return `<button class="btn ${MAPVIEW.geo ? 'on' : ''}" data-rvtog="geo" title="Show or hide the map">Geometry</button><button class="btn ${MAPVIEW.tex ? 'on' : ''}" data-rvtog="tex" title="Textures from the map (stock surfaces in their average colour), or flat colours with teal ramps">Textures</button>` + touch;
  return (name ? mapGetBtn(name, 'btn') : '') + touch;
}
function mapGetBtn(name, cls) { const st = GETTINGMAP.get(name.toLowerCase()); const old = map3dOld(name); return `<span class="${cls || 'getrec'}" data-getmap="${esc(name)}" title="${old ? 'This map was stored before models (prop ramps) were drawn: rebuild it from ksf.surf' : `Downloads ${esc(name)} from ksf.surf and keeps its 3D model on KSFlogs, so every replay of this map shows it`}">${st ? esc(st) + '…' : old ? '⟳ Update 3D map' : '⬇ Download map'}</span>`; }
function mapBadge(map) { return map3d(map.name) && !map3dOld(map.name) ? ' · <span style="color:#2bdd66" title="Replays of this map show the real map">3D map ✓</span>' : ' · ' + mapGetBtn(map.name); }
async function downloadMap(name) {
  const key = name.toLowerCase(); if (GETTINGMAP.has(key)) return;
  if (!ME && !adminToken()) { flash('Sign in through Steam (top right) to add maps to KSFlogs', true); return; }
  const step = t => { GETTINGMAP.set(key, t); document.querySelectorAll(`[data-getmap="${CSS.escape(name)}"]`).forEach(el => el.textContent = t + '…'); };
  try {
    step('Downloading');
    const res = await fetch(`${API}/api/mapzip/${encodeURIComponent(name)}`);
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'HTTP ' + res.status);
    const zip = new Uint8Array(await res.arrayBuffer());
    const { gz, model } = await KSFBSP.fromZipOrBsp(zip, name + '.zip', t => step(t[0].toUpperCase() + t.slice(1)));
    model.name = name;
    step('Saving');
    const up = await fetch(`${API}/api/map/${encodeURIComponent(name)}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'X-Model-Version': String(KSFBSP.MODEL_VER), Authorization: 'Bearer ' + (adminToken() || ME.tok) }, body: gz });
    const j = await up.json().catch(() => ({}));
    if (!up.ok) throw new Error(j.error || 'HTTP ' + up.status);
    MAPS3D[key] = [gz.byteLength, KSFBSP.MODEL_VER]; MAPGET.set(key, Promise.resolve(model)); S.mapGeo = model; if (S.A) coachReset(S.A);
    flash(`${name} is on KSFlogs now: ${Math.round(model.tris).toLocaleString()} triangles, ${model.tex.length} textures, ${(gz.byteLength / 1e6).toFixed(1)} MB`);
  } catch (err) { flash('Couldn’t add the map: ' + err.message, true); }
  finally { GETTINGMAP.delete(key); renderAll(); }
}
document.addEventListener('click', e => { const g = e.target.closest('[data-getmap]'); if (g) { e.preventDefault(); e.stopPropagation(); downloadMap(g.dataset.getmap); } }, true);
document.addEventListener('click', e => { const g = e.target.closest('[data-getrec]'); if (g) { e.preventDefault(); e.stopPropagation(); requestLog(g.dataset.getrec); } }, true);
function playerRank(r) {
  const arr = mapBests(r.map);
  const others = arr.filter(([pid]) => pid !== r.pid);
  return { rank: 1 + others.filter(([, t]) => t < r.time - 0.0005).length, of: others.length + 1 };
}
const rankCell = r => { if (logFlag(r)) return '<span style="color:#666">—</span>'; const lp = logParse(r), pr = playerRank(r), T = lp.time, lb = T.rank; return `<span${tipAttr(`<div class="tt-h">Rank</div>Leaderboard <b>${T.rankTxt}</b> of ${T.comp.toLocaleString()} players who have completed ${esc(r.map)}${T.rank ? '' : T.upper ? '' : ' (estimated)'}<br><b>#${pr.rank}</b> of ${pr.of} players with logs on ${esc(r.map)}`)}>${lb ? `<b style="color:${lb === 1 ? '#e5cc80' : lb <= 10 ? '#ff8000' : '#fff'}">#${lb}</b>` : T.upper ? `<span style="color:#999">&gt;#${T.comp > 20 ? 20 : T.comp}</span>` : `<span style="color:#ccc">≈#${T.est.toLocaleString()}</span>`}</span>`; };
function bestPerPlayer(runs) { const m = new Map(); for (const r of runs) { const c = m.get(r.pid); if (!c || r.time < c.time) m.set(r.pid, r); } return [...m.values()].sort((x, y) => x.time - y.time); }
function zoneNames(map, n) { return Array.from({ length: n }, (_, k) => map && !map.linear ? 'Stage ' + (k + 1) : (k === 0 ? 'Start' : 'CP' + k) + ' → ' + (k === n - 1 ? 'End' : 'CP' + (k + 1))); }
function mapHeader(map, title) {
  return `<div class="chead">${mapThumb(map, 56, 256)}<div><h1 class="big">${title || esc(map.name)}</h1><div class="sub">Tier ${map.tier} · ${map.linear ? 'Linear · ' + Math.max(0, map.cps - 1) + ' checkpoints' : 'Staged · ' + map.cps + ' stages'} · WR ${tfmt(map.wr)} · maxvel ${map.maxvel}/axis · <a href="https://ksf.surf/maps/${enc(map.name)}/records?zone=0" target="_blank" rel="noopener">records on ksf.surf ↗</a>${API ? ' · ' + ksfCheckBtn(map.name) : ''}${mapBadge(map)}</div></div></div>`;
}
const MB_SORT = [['time', 'Time'], ['skill', 'Skill'], ['sync', 'Sync'], ['acc', 'Strafe Angle %'], ['airEff', 'Gain'], ['impMed', 'Boarding Angle']];
function flaggedRows(map) {
  const fl = (idx().flaggedByMap.get(map.name) || []).slice().sort((x, y) => (logFlag(x).level === 'red' ? 0 : 1) - (logFlag(y).level === 'red' ? 0 : 1) || x.time - y.time);
  if (!fl.length) return '';
  return `<tr class="sechdr"><td colspan="12">Flagged logs <span style="font-weight:normal;color:#999">· not ranked and left out of parses · hover the flag for why</span></td></tr>` + fl.map(r => `<tr${rowFlagCls(r)}><td class="r">—</td><td>${logNameLink(r, '#ddd')}${flagIcon(r)}</td><td class="r num">${tfmt(r.time)}</td><td class="r" style="color:#999">${shortDate(recDate(r.file))}</td><td colspan="7" style="color:#bbb">${esc(logFlag(r).why[0])}</td><td>${reportCell(r)}</td></tr>`).join('');
}
function mapBoard(map, limit, A, sortBy) {
  const I = idx(), all = I.byMap.get(map.name) || [];
  let runs = S.mbAll ? all.slice() : bestPerPlayer(all);
  if (!runs.length && !(I.flaggedByMap.get(map.name) || []).length) return `<div style="color:#888;padding:10px 0">No logs for this map yet. <a href="#uploads">Upload a replay</a> of it and it gets ranked here${API ? '' : ' (uploads are kept in this browser)'}.</div>`;
  const key = sortBy || 'time', M = METRICS.find(m => m.k === key);
  const val = r => key === 'time' ? r.time : key === 'skill' ? logParse(r).skill.skill : dv(r.s)[key];
  const asc = key === 'time' || (M && !M.hi);
  runs.sort((x, y) => { const p = val(x), q2 = val(y); if (!isFinite(p)) return 1; if (!isFinite(q2)) return -1; return asc ? p - q2 : q2 - p; });
  const nz = expectedZones(map), names = zoneNames(map, nz);
  const id = 'mb' + Math.random().toString(36).slice(2, 7);
  const chip = (z, nm) => `<span class="chip" style="border-color:${QCOL(z.p)};color:${QCOL(z.p)}"${tipAttr(`<div class="tt-h">${esc(nm)}</div>${tfmt(z.ticks * .015)} · ${isFinite(z.p) ? Math.floor(z.p) + ' parse' : 'no parse'}<div class="tt-n">${isFinite(z.best) ? 'Best ' + tfmt(z.best * .015) + (z.bestBy ? ' by ' + esc(z.bestBy.player) : '') + ' · ' : ''}${z.n} logs compared</div>`)}>${isFinite(z.p) ? Math.floor(z.p) : '–'}</span>`;
  return `<div class="scroll"><table class="mbt"><thead><tr><th class="r">Rank</th><th>Name</th><th class="r">Time</th><th class="r">Date</th><th class="r">Parse</th><th class="r">Skill</th><th>${map.linear ? 'Checkpoint' : 'Stage'} parses</th><th class="r">Sync</th><th class="r">Angle %</th><th class="r">Gain</th><th class="r">Board°</th><th>Log</th></tr></thead><tbody id="${id}">${runs.map((r, k) => {
    const lp = logParse(r), me = (A && A.name === r.file) || isMe(r.pid);
    return `<tr${k >= limit ? ' hidden' : ''} style="${me ? 'outline:1px solid #ffb100' : ''}"><td class="r">${key === 'time' ? (lp.time.rank || k + 1) : k + 1}</td><td>${logNameLink(r, QCOL(lp.time.p))}${flagIcon(r)}${r.local ? ' <span style="color:#777">(upload)</span>' : ''} <a href="#map/${enc(map.name)}/${enc(r.pid)}" class="pprof" title="Splits and parses on this map">≡</a> <a href="#player/${enc(r.pid)}" class="pprof" title="Profile">▸</a></td><td class="r num">${tfmt(r.time)}</td><td class="r" style="color:#aaa">${shortDate(recDate(r.file))}</td><td class="r">${parseCell(lp.time.p, lp.time.tip, lp.time.n)}</td><td class="r">${parseCell(lp.skill.skill, skillTip(lp.skill))}</td><td style="white-space:nowrap">${lp.skill.zonesOk ? lp.skill.zones.map((z, j) => chip(z, names[j] || 'Zone ' + (j + 1))).join('') : `<span class="chip" style="border-color:#444;color:#777;min-width:auto;padding:0 6px"${tipAttr(`This log has ${r.s.zones.length} ${map.linear ? 'legs' : 'stages'} instead of ${expectedZones(map)}, so its splits can’t be compared. ${r.s.v >= 2 ? 'The replay itself is missing zone events (the map’s zones may have changed since).' : 'It was analysed by an older version and needs re-analysing.'}`)}>${r.s.v >= 2 ? 'no splits' : 're-analyse'}</span>`}</td><td class="r">${metricCell(r, 'sync')}</td><td class="r">${metricCell(r, 'acc')}</td><td class="r">${metricCell(r, 'airEff')}</td><td class="r">${metricCell(r, 'impMed')}</td><td>${reportCell(r)}</td></tr>`;
  }).join('')}${flaggedRows(map)}</tbody></table></div>${runs.length > limit ? `<div style="padding:6px 0"><span class="dd" data-showall="${id}" style="color:#3db0ff">Show all ${S.mbAll ? 'logs' : 'players'}</span></div>` : ''}`;
}
PAGES.map = pg => {
  const map = MAPS.get(pg.map) || MAPS.get(String(pg.map).toLowerCase().trim());
  if (!map) return panel('Map not found', '', `There is no KSF map called ${esc(pg.map)}. <a href="#maps">Browse maps</a>`);
  if (pg.pid) return playerOnMap(map, pg.pid);
  const runs = idx().byMap.get(map.name) || [];
  const nz = expectedZones(map), names = zoneNames(map, nz), okRuns = runs.filter(r => zonesOk(r.s, map));
  const splits = names.map((n, k) => { const peers = okRuns; let best = null; peers.forEach(r => { if (!best || r.s.zones[k][0] < best.s.zones[k][0]) best = r; }); return { n, best, med: median(peers.map(r => r.s.zones[k][0])), cnt: peers.length }; });
  const sob = splits.reduce((p, z, k) => p + (z.best ? z.best.s.zones[k][0] : 0), 0);
  const sortBy = S.mb.sort;
  const dd = (label, items) => `<span class="dd mbdd" data-items="${esc(JSON.stringify(items))}">${label}</span>`;
  return mapHeader(map) + `<div class="mbbar">${dd(MB_SORT.find(x => x[0] === sortBy)[1], MB_SORT.map(([k, l]) => ['mb.sort', k, l]))}${dd(S.mbAll ? 'All logs' : 'Best per player', [['mbAll', 'false', 'Best per player'], ['mbAll', 'true', 'All logs']])}<span class="sp"></span><a href="#maps">All maps</a></div>
    ${meStrip(map)}
    ${panel('Rankings', 'click a name for the full report · ≡ splits on this map · ▸ profile · hover any parse', mapBoard(map, 100, null, sortBy))}
    ${nz > 1 && okRuns.length ? panel(map.linear ? 'Best checkpoint splits' : 'Best stage times', '', `<table><thead><tr><th>${map.linear ? 'Checkpoint' : 'Stage'}</th><th class="r">Best</th><th>Held by</th><th class="r">Median</th></tr></thead><tbody>${splits.map((z, k) => `<tr><td>${esc(z.n)}</td><td class="r num">${z.best ? tfmt(z.best.s.zones[k][0] * .015) : '—'}</td><td>${z.best ? `<a href="#map/${enc(map.name)}/${enc(z.best.pid)}">${esc(z.best.player)}</a>` : ''}</td><td class="r num"${tipAttr(`Median of ${z.cnt} logs`)}>${tfmt(z.med * .015)}</td></tr>`).join('')}<tr><td><b>Sum of best</b></td><td class="r num"><b>${tfmt(sob * .015)}</b></td><td colspan=2 style="color:#888">WR ${tfmt(map.wr)}</td></tr></tbody></table>`) : ''}` +
    mount('m-mbdd', () => document.querySelectorAll('.mbdd').forEach(el => el.onclick = e => openMenu(el, JSON.parse(el.dataset.items).map(([k, v, l]) => ({ label: esc(l), on: k === 'mb.sort' ? S.mb.sort === v : String(S.mbAll) === v, act: () => { if (k === 'mb.sort') S.mb.sort = v; else S.mbAll = v === 'true'; renderAll(); } })))));
};
function playerOnMap(map, pid) {
  const all = idx().byMap.get(map.name) || [], P = idx().players.get(pid);
  // ranked logs first; a player whose only logs here are flagged or unverified still gets their breakdown
  let runs = all.filter(r => r.pid === pid).sort((x, y) => x.time - y.time);
  if (!runs.length && P) runs = P.runs.filter(r => r.map === map.name).sort((x, y) => x.time - y.time);
  const back = `<a href="#map/${enc(map.name)}" title="Back to the map rankings" style="font-size:14px;color:#888;margin-left:8px">✖</a>`;
  if (!runs.length) return mapHeader(map, `<a href="#player/${enc(pid)}">${esc(pidName(pid))}</a>${back}`) + panel('No logs', '', `${esc(pidName(pid))} has no logs on ${esc(map.name)} yet. <a href="#map/${enc(map.name)}">See the map rankings</a>`);
  const r = runs[Math.min(runs.length - 1, S.pom && S.pom.pid === pid && S.pom.map === map.name ? S.pom.i : 0)], lp = logParse(r), sk = lp.skill, M = sk.metrics;
  const names = zoneNames(map, r.s.zones.length);
  const med = k => median(all.filter(x => x !== r).map(x => dv(x.s)[k]));
  const tile = (l, v, d, p, tip) => `<div${tipAttr(tip)}><div class="l">${l}</div><div class="v num" style="color:${isFinite(p) ? QCOL(p) : '#fff'}">${v}</div><div class="d">${d}</div></div>`;
  const mt = k => metricTip(METRICS.find(m => m.k === k), M[k]);
  const fl = logFlag(r), offBoard = fl ? `<div class="flagban ${fl.level}"><b>${fl.level === 'red' ? '⚑ Suspected cheat' : '! Bad or outdated log'}</b> · ${fl.why.map(esc).join(' · ')}. This log doesn’t count towards parses or rankings.</div>`
    : r.unv ? `<div class="flagban yellow"><b>Unverified</b> · uploaded by a player and not yet verified against KSF’s replays, so it doesn’t count towards rankings.</div>` : '';
  return mapHeader(map, `<a href="#player/${enc(pid)}" style="color:${QCOL(lp.time.p)}" title="Open ${esc(r.player)}’s profile">${esc(r.player)}</a> <span style="font-size:16px;color:#aaa;font-weight:normal">on</span> <a href="#map/${enc(map.name)}" style="font-size:18px">${esc(map.name)}</a>${back}`) + offBoard +
    (runs.length > 1 ? `<div class="frow"><span style="color:#888">Logs on this map:</span>${runs.map((x, i) => `<span class="lnk ${x === r ? 'on' : ''}" data-pom="${i}">${tfmt(x.time)}</span>`).join('')}</div>` : '') +
    `<div class="kp">${tile('Time', tfmt(r.time), lp.time.note || '', lp.time.p, lp.time.tip)}${tile('Skill', isFinite(sk.skill) ? Math.floor(sk.skill) : '—', 'median parse', sk.skill, skillTip(sk))}
      ${tile('Avg speed', f0(r.s.avg), 'u/s', M.avg.p, ptip('Average Speed Performance Comparison', M.avg.p, M.avg.scope, M.avg.n))}${tile('Sync', pc(r.s.sync), 'mouse with key', M.sync.p, mt('sync'))}${tile('Strafe angle %', pc(r.s.acc), 'gaining ticks', M.acc.p, mt('acc'))}
      ${tile('Gain', !isFinite(dv(r.s).airEff) ? '—' : pc(r.s.airEff), 'of possible strafe gain', M.airEff.p, mt('airEff'))}${tile('Boarding angle', r.s.impMed == null ? '—' : f1(r.s.impMed) + '°', `${r.s.boards} boards · ${r.s.slams} slams`, M.impMed.p, mt('impMed'))}</div>
    <div class="abar">${hasRec(r) ? openLink(r, 'replay', '▶ Replay with key timeline', 'btn on') + openLink(r, 'timelines', 'Input timeline', 'btn') + openLink(r, 'tables', 'Full report', 'btn') + openLink(r, 'events', 'Events', 'btn')
      : `<span style="color:#aaa">This run comes from the ksf.surf records snapshot, so its replay isn’t on KSFlogs yet. <a href="${ksfReplay(r)}" target="_blank" rel="noopener">Watch it on ksf.surf ↗</a>${runs.some(x => x !== r && hasRec(x)) ? ' · their other logs on this map above have full reports' : ''}</span>`}</div>
    <div class="grid2">${panel(map.linear ? 'Checkpoints' : 'Stages', 'hover a parse for the comparison', `<table><thead><tr><th>Zone</th><th class="r">Parse</th><th class="r">Time</th><th class="r">Best</th><th class="r">Δ best</th></tr></thead><tbody>${sk.zones.map((z, k) => `<tr><td>${esc(names[k])}</td><td class="r">${parseCell(z.p, zoneTip(z, names[k]))}</td><td class="r num">${tfmt(z.ticks * .015)}</td><td class="r num"${tipAttr(z.bestBy ? 'Held by ' + esc(z.bestBy.player) : '')}>${isFinite(z.best) ? tfmt(Math.min(z.best, z.ticks) * .015) : '—'}</td><td class="r num ${z.ticks > z.best ? 'neg' : 'pos'}">${isFinite(z.best) ? (z.ticks > z.best ? '+' + f3((z.ticks - z.best) * .015) : 'best') : ''}</td></tr>`).join('')}</tbody></table>`)}
    ${panel('Parses', 'hover a parse for the comparison', `<table><thead><tr><th>Metric</th><th class="r">Parse</th><th class="r">Value</th><th class="r">Map median</th></tr></thead><tbody>${METRICS.map(m => `<tr><td${tipAttr(esc(m.d))}>${m.n}</td><td class="r">${parseCell(M[m.k].p, metricTip(m, M[m.k]))}</td><td class="r num">${m.f(M[m.k].v)}</td><td class="r num" style="color:#999">${isFinite(med(m.k)) ? m.f(med(m.k)) : '—'}</td></tr>`).join('')}</tbody></table>`)}</div>` +
    mount('m-pom', () => document.querySelectorAll('[data-pom]').forEach(x => x.onclick = () => { S.pom = { pid, map: map.name, i: +x.dataset.pom }; renderAll(); }));
}
// display name for a profile key: never "unknown", falls back to the KSF player number or the uploaded file's name
const pidName = pid => {
  const P = idx().players.get(pid); if (P && P.name) return P.name;
  const kp = /^STEAM_/.test(pid || '') ? PLAYER_BY_STEAM.get(pid) : /^id:\d+$/.test(pid || '') ? PLAYER_BY_ID.get(+pid.slice(3)) : null;
  return kp && kp.name ? kp.name : /^id:\d+$/.test(pid || '') ? 'Player #' + pid.slice(3) : String(pid || 'Player').replace(/^n:/, '');
};
function playerRows(P, f, withUnverified) {
  const byMap = new Map(); for (const r of P.runs) { if ((r.unv || logFlag(r)) && !withUnverified) continue; if (!byMap.has(r.map)) byMap.set(r.map, []); byMap.get(r.map).push(r); }
  return [...byMap].map(([mn, rs]) => { const map = MAPS.get(mn); rs.sort((x, y) => (logFlag(x) ? 1 : 0) - (logFlag(y) ? 1 : 0) || x.time - y.time); const best = rs[0], lp = logParse(best); return { map, mn, best, lp, n: rs.length, sk: median(rs.map(r => logParse(r).skill.skill)), skObj: lp.skill }; })
    .filter(x => x.map && (f.type === 'all' || (f.type === 'linear') === x.map.linear) && (!f.tier || x.map.tier === f.tier));
}
function playerIdLine(pid) {
  const st = /^STEAM_/.test(pid) ? pid : null, kp = st ? PLAYER_BY_STEAM.get(st) : /^id:\d+$/.test(pid) ? PLAYER_BY_ID.get(+pid.slice(3)) : null, s64 = steam64(st);
  return [st ? esc(st) : '', kp ? 'KSF ID ' + kp.id : '', st ? `<a href="https://ksf.surf/players/${enc(st)}" target="_blank" rel="noopener">ksf.surf profile ↗</a>` : '', s64 ? `<a href="https://steamcommunity.com/profiles/${s64}" target="_blank" rel="noopener">Steam ↗</a>` : ''].filter(Boolean).join(' · ') || 'Uploaded logs';
}
// profile map table: columns sort within each tier; tiers can be collapsed or hidden (remembered in this browser)
const PF_COLS = [
  ['map', 'Map', x => x.mn, 1], ['best', 'Best %', x => logFlag(x.best) ? -1 : x.lp.time.p, -1], ['time', 'Fastest', x => x.best.time, 1],
  ['rank', 'Rank', x => logFlag(x.best) ? 1e12 : (x.lp.time.rank || x.lp.time.est || 1e9), 1], ['logs', 'Logs', x => x.n, -1],
  ['skill', 'Skill', x => x.sk, -1], ['sync', 'Sync', x => x.best.s && x.best.s.sync, -1]];
const PF_TIERS = (() => { try { return JSON.parse(localStorage.getItem('ksflogs.pfTiers') || '{}'); } catch (e) { return {}; } })(); // tier -> 'collapsed' | 'hidden'
const savePfTiers = () => { try { localStorage.setItem('ksflogs.pfTiers', JSON.stringify(PF_TIERS)); } catch (e) { /* ignore */ } };
function pfSort(rows) {
  const c = PF_COLS.find(c => c[0] === S.pf.sort) || PF_COLS[0], dir = S.pf.dir || c[3];
  return rows.slice().sort((x, y) => {
    const a = c[2](x), b = c[2](y);
    if (typeof a === 'string') return dir * a.localeCompare(b);
    const fa = isFinite(a), fb = isFinite(b); if (fa !== fb) return fa ? -1 : 1;   // missing values last either way
    return fa ? dir * (a - b) || x.mn.localeCompare(y.mn) : x.mn.localeCompare(y.mn);
  });
}
PAGES.player = pg => {
  let P = idx().players.get(pg.pid);
  if (!P) {
    const kp = /^STEAM_/.test(pg.pid) ? PLAYER_BY_STEAM.get(pg.pid) : /^id:\d+$/.test(pg.pid || '') ? PLAYER_BY_ID.get(+pg.pid.slice(3)) : null;
    if (!kp) return panel('Player not found', '', `There's no KSF player with that ID. <a href="#players">See the rankings</a>`);
    return `<div class="chead"><div class="ticon" style="width:48px;height:48px;font-size:20px">${esc(kp.name.slice(0, 1).toUpperCase())}</div><div><h1 class="big">${esc(kp.name)}</h1><div class="sub">${playerIdLine(pg.pid)}</div></div></div>` + panel('Map parses', '', `<div style="color:#888">No logs for ${esc(kp.name)} yet. Upload one of their replays and it shows up here.</div>`);
  }
  const I = idx(), f = S.pf;
  const allRows = playerRows(P, { type: 'all', tier: 0 }, true), clean = allRows.filter(x => !logFlag(x.best) && !x.best.unv);
  const rows = playerRows(P, f, true).sort((x, y) => x.map.tier - y.map.tier || x.mn.localeCompare(y.mn));
  const rowsClean = rows.filter(x => !logFlag(x.best) && !x.best.unv);
  const best = mean(clean.map(x => x.lp.time.p)), med = median(clean.map(x => x.lp.time.p)), sk = mean(clean.map(x => x.sk));
  const wrs = clean.filter(x => x.lp.time.rank === 1).length, logs = P.runs.length;
  // standing among players (points = sum of best time parses), per map type
  const standing = type => { const list = rankedPlayers(type), k = list.findIndex(x => x.P === P); return k < 0 ? null : { rank: k + 1, of: list.length, x: list[k] }; };
  const tile = (title, st, type) => `<div class="ptile"><div class="pt-h">${title}</div>${st ? `<div class="pt-v" style="color:${QCOL(st.x.best)}"${tipAttr(`<div class="tt-h">${title}</div>Best Perf. Avg over ${st.x.n} ${type} maps<br>Ranked by Performance <b>${f1(st.x.perf)}</b>: the average adjusted for map count`)}>${f1(st.x.best)}</div><div class="pt-s">${st.rank <= 3 ? medal(st.rank - 1).replace('width="22" height="22"', 'width="16" height="16" style="vertical-align:-3px"') + ' ' : ''}Rank <b style="color:${st.rank <= 10 ? '#e5cc80' : st.rank <= 100 ? '#ff8000' : '#fff'}">#${st.rank}</b> of ${st.of.toLocaleString()}</div>` : '<div class="pt-v" style="color:#555">—</div><div class="pt-s">no logs</div>'}</div>`;
  const lin = standing('linear'), stg = standing('staged');
  // parse distribution of best-per-map parses
  const buckets = [[100, 101, '100', '#e5cc80'], [99, 100, '99', '#e268a8'], [95, 99, '95–98', '#ff8000'], [75, 95, '75–94', '#a335ee'], [50, 75, '50–74', '#0070ff'], [25, 50, '25–49', '#1eff00'], [0, 25, '0–24', '#666']];
  const ps = clean.map(x => x.lp.time.p).filter(isFinite), counts = buckets.map(([lo, hi]) => ps.filter(p => p >= lo && p < hi).length);
  const distBar = ps.length ? `<div class="dbar">${buckets.map((bk, k) => counts[k] ? `<div style="flex:${counts[k]};background:${bk[3]}"${tipAttr(`<b style="color:${bk[3]}">${counts[k]}</b> map${counts[k] === 1 ? '' : 's'} with a best parse of ${bk[2]}`)}>${counts[k] / ps.length > 0.06 ? counts[k] : ''}</div>` : '').join('')}</div><div class="dleg">${buckets.map((bk, k) => counts[k] ? `<span><i style="background:${bk[3]}"></i>${bk[2]}: <b>${counts[k]}</b></span>` : '').join('')}</div>` : '';
  // strengths: average parse per skill metric across their best logs
  const str = METRICS.map(m => ({ m, p: mean(clean.map(x => x.lp.skill.metrics[m.k].p)), v: mean(clean.map(x => x.lp.skill.metrics[m.k].v)) })).filter(x => isFinite(x.p)).sort((a, b) => b.p - a.p);
  const strengths = str.map((x, k) => `<div class="sbar"${tipAttr(`<div class="tt-h">${esc(x.m.n)}</div>${esc(x.m.d)}<br>Average parse <b style="color:${QCOL(x.p)}">${Math.floor(x.p)}</b> across ${clean.length} maps · typical value ${x.m.f(x.v)}`)}><span class="sl">${esc(x.m.n)}${k < 3 ? ' <span class="tag good">strength</span>' : k >= str.length - 2 ? ' <span class="tag work">work on</span>' : ''}</span><span class="st"><i style="width:${Math.max(2, x.p)}%;background:${QCOL(x.p)}"></i></span><b style="color:${QCOL(x.p)}">${Math.floor(x.p)}</b></div>`).join('');
  const logCard = x => { const r = x.best || x, lp = logParse(r); return `<div class="lcard">${mapThumb(MAPS.get(r.map), 44)}<div class="lc-b"><div>${mapLink(r.map)}</div><div class="lc-s">${tfmt(r.time)} · ${lp.time.rank ? 'rank #' + lp.time.rank : isFinite(lp.time.est) && !lp.time.upper ? 'rank ≈#' + lp.time.est.toLocaleString() : agoShort(recDate(r.file))}${flagIcon(r)}</div><div>${hasRec(r) ? openLink(r, 'tables', 'Report') + ' · ' + openLink(r, 'replay', '▶ Replay') : reportCell(r)}</div></div><div class="lc-p" style="color:${QCOL(lp.time.p)}"${tipAttr(lp.time.tip)}>${isFinite(lp.time.p) ? Math.floor(lp.time.p) : '—'}</div></div>`; };
  const top = clean.slice().sort((a, b) => (b.lp.time.p - a.lp.time.p) || (a.lp.time.rank || 1e9) - (b.lp.time.rank || 1e9)).slice(0, 6);
  const recent = P.runs.slice().sort((a, b) => recDate(b.file) - recDate(a.file)).slice(0, 6);
  const tiers = [...new Set(rows.map(x => x.map.tier))], hiddenTiers = tiers.filter(t => PF_TIERS[t] === 'hidden');
  const body = tiers.filter(t => PF_TIERS[t] !== 'hidden').map(t => { const tr = pfSort(rows.filter(x => x.map.tier === t)), trc = tr.filter(x => !logFlag(x.best) && !x.best.unv), col = PF_TIERS[t] === 'collapsed';
    return `<tr class="tierhdr"><td colspan=8><span class="tgl" data-tier="${t}" title="${col ? 'Expand' : 'Collapse'} tier ${t}">${col ? '▸' : '▾'}</span> <span style="color:${tierCol(t)}">Tier ${t}</span> <span style="font-weight:normal;color:#aaa;margin-left:8px">${tr.length} map${tr.length === 1 ? '' : 's'} · best perf. avg</span> <span style="color:${QCOL(mean(trc.map(x => x.lp.time.p)))}">${isFinite(mean(trc.map(x => x.lp.time.p))) ? f1(mean(trc.map(x => x.lp.time.p))) : '—'}</span><span class="thide" data-hide="${t}" title="Hide tier ${t}">hide</span></td></tr>` + (col ? '' : tr.map(x => `<tr${rowFlagCls(x.best)}><td><a href="#map/${enc(x.mn)}/${enc(P.pid)}" class="mlink">${mapThumb(x.map, 22)}${esc(x.mn)}</a> <span style="color:#777;font-size:10px">${x.map.linear ? 'linear' : 'staged'}</span>${flagIcon(x.best)}${x.best.unv ? ` <span style="color:#ffb100;font-size:10px"${tipAttr('Uploaded by a player, not yet verified against KSF’s replays. Unverified logs don’t count in rankings.')}>unverified</span>` : ''}</td><td class="r">${logFlag(x.best) ? '<span style="color:#666">—</span>' : parseCell(x.lp.time.p, x.lp.time.tip, x.lp.time.n)}</td><td class="r num">${tfmt(x.best.time)}</td><td class="r">${rankCell(x.best)}</td><td class="r num">${x.n}</td><td class="r">${parseCell(x.sk, skillTip(x.skObj))}</td><td class="r">${metricCell(x.best, 'sync')}</td><td>${reportCell(x.best)}</td></tr>`).join('')); }).join('');
  const sortTh = (k, l, r) => `<th class="${r ? 'r ' : ''}sortable${S.pf.sort === k ? ' on' : ''}" data-psort="${k}" title="Sort by ${l} within each tier">${l}${S.pf.sort === k ? (S.pf.dir === 1 ? ' ▲' : ' ▼') : ''}</th>`;
  const pfMount = mount('m-pf', el => {
    const tbl = el.nextElementSibling; if (!tbl) return;
    tbl.addEventListener('click', e => {
      const th = e.target.closest('[data-psort]'), tg = e.target.closest('[data-tier]'), hd = e.target.closest('[data-hide]'), sh = e.target.closest('[data-show]');
      if (th) { const c = PF_COLS.find(c => c[0] === th.dataset.psort); S.pf.dir = S.pf.sort === c[0] ? -S.pf.dir : c[3]; S.pf.sort = c[0]; renderAll(); }
      else if (tg) { const t = tg.dataset.tier; PF_TIERS[t] = PF_TIERS[t] === 'collapsed' ? undefined : 'collapsed'; if (!PF_TIERS[t]) delete PF_TIERS[t]; savePfTiers(); renderAll(); }
      else if (hd) { PF_TIERS[hd.dataset.hide] = 'hidden'; savePfTiers(); renderAll(); }
      else if (sh) { if (sh.dataset.show === 'all') Object.keys(PF_TIERS).forEach(k => delete PF_TIERS[k]); else delete PF_TIERS[sh.dataset.show]; savePfTiers(); renderAll(); }
    });
  });
  const hiddenBar = hiddenTiers.length || Object.values(PF_TIERS).includes('collapsed') ? `<div class="hidbar">${hiddenTiers.length ? 'Hidden: ' + hiddenTiers.map(t => `<span class="chip" data-show="${t}" title="Show tier ${t} again">T${t} ×</span>`).join(' ') : ''}<span class="chip" data-show="all">Show all tiers</span></div>` : '';
  return `<div class="phead"><div class="pav" style="border-color:${QCOL(best)};color:${QCOL(best)}${isMe(P.pid) && ME.avatar ? ';padding:0;overflow:hidden' : ''}">${isMe(P.pid) && ME.avatar ? avatarHtml(64) : esc(((P.name.match(/[\p{L}\p{N}]/u) || ['?'])[0]).toUpperCase())}</div><div class="pid"><h1 class="big" style="color:${QCOL(best)}">${esc(P.name)}${isMe(P.pid) ? ' <span class="youtag" style="font-size:11px;vertical-align:middle">you</span>' : ''}</h1><div class="sub">${playerIdLine(P.pid)}</div></div>
      <div class="ptiles">${tile('Linear maps', lin, 'linear')}${tile('Staged maps', stg, 'staged')}<div class="ptile"><div class="pt-h">World records</div><div class="pt-v" style="color:${wrs ? '#e5cc80' : '#555'}">${wrs}</div><div class="pt-s">${clean.length} maps · ${logs} logs</div></div></div></div>
    <div class="grid2" style="grid-template-columns:minmax(0,1.1fr) minmax(0,1fr)">
      ${panel('Performance', '', `<div class="perf"><div><div class="pl2">Best Perf. Avg</div><div class="pv" style="color:${QCOL(best)}"${tipAttr('Average of the best time parse on each map (flagged logs excluded)')}>${isFinite(best) ? f1(best) : '—'}</div></div><div style="font-size:12.5px;line-height:1.9"><div>Median Perf.: <b style="color:${QCOL(med)}">${isFinite(med) ? f1(med) : '—'}</b></div><div>Skill Avg: <b style="color:${QCOL(sk)}"${tipAttr('Average of the median skill parse on each map')}>${isFinite(sk) ? f1(sk) : '—'}</b></div><div>World records: <b style="color:#e5cc80">${wrs}</b></div></div></div>${distBar}`)}
      ${panel('Strengths', 'average parse per skill across their best runs · hover for details', strengths || '<div style="color:#888">Not enough logs yet.</div>')}
    </div>
    <div class="grid2">${panel('Best logs', '', `<div class="lcards">${top.map(logCard).join('') || '<div style="color:#888">No clean logs yet.</div>'}</div>`)}${panel('Recent logs', '', `<div class="lcards">${recent.map(logCard).join('')}</div>`)}</div>` +
    panel(`<span style="margin-right:auto">Map parses</span>`, '', `<div class="frow" style="padding-top:0">${pills('pf', 'type', [['all', 'All maps'], ['linear', 'Linear'], ['staged', 'Staged']])}${pills('pf', 'tier', [[0, 'All tiers']].concat([1, 2, 3, 4, 5, 6, 7, 8].map(t => [t, 'T' + t])))}<span style="color:#888;margin-left:auto">${rowsClean.length} maps · best perf. avg <b style="color:${QCOL(mean(rowsClean.map(x => x.lp.time.p)))}">${isFinite(mean(rowsClean.map(x => x.lp.time.p))) ? f1(mean(rowsClean.map(x => x.lp.time.p))) : '—'}</b></span></div>
      ${rows.length ? `${pfMount}<div class="scroll pftab">${hiddenBar}<table><thead><tr>${sortTh('map', 'Map')}${sortTh('best', 'Best %', 1)}${sortTh('time', 'Fastest', 1)}${sortTh('rank', 'Rank', 1)}${sortTh('logs', 'Logs', 1)}${sortTh('skill', 'Skill', 1)}${sortTh('sync', 'Sync', 1)}<th>Log</th></tr></thead><tbody>${body}</tbody></table></div>` : '<div style="color:#888">No logs match these filters.</div>'}`);
};
// players ranked by points (sum of best time parses), cached per data set
function rankedPlayers(type) {
  const I = idx(); I.ranked = I.ranked || {};
  return I.ranked[type] || (I.ranked[type] = playerStats(type).filter(x => x.n).sort((a, b) => b.perf - a.perf));
}
PAGES.players = pg => {
  const B = BOARDS.find(x => x.k === (pg.board === 'pts' ? 'perf' : pg.board || 'perf')) || BOARDS[1], type = ['linear', 'staged'].includes(pg.type) ? pg.type : 'all';
  const list = rankBoard(playerStats(type), B); list.forEach((x, k) => x.rank = k + 1);
  const opt = (k, t) => `#players/${k}/${t}`;
  const mine = ME ? list.find(x => isMe(x.P.pid)) : null;
  const strip = !ME ? '' : `<div class="mestrip">${avatarHtml(22)}<span>${mine ? `You are <b style="color:${QCOL(B.par(mine))}">#${mine.rank}</b> of ${list.length.toLocaleString()} on this board · ${esc(B.n.replace(' (All Stars)', ''))} <b>${B.fmt(B.val(mine))}</b>` : `You’re not on this board yet${B.min ? ` (it needs ${B.min}+ maps)` : ''}.`}</span><span class="sp"></span><a href="#player/${enc(ME.pid)}">My profile</a></div>`;
  return `<div class="chead"><div><h1 class="big">${B.n}</h1><div class="sub">${esc(B.d)} · ${type === 'all' ? 'all maps' : type + ' maps'}</div></div></div>` + strip +
    panel('Rankings', '', `<div class="frow" style="padding-top:0"><div class="pills">${BOARDS.map(x => `<a href="${opt(x.k, type)}"><span class="${x === B ? 'on' : ''}">${x.n}</span></a>`).join('')}</div>
      <div class="pills">${[['all', 'All maps'], ['linear', 'Linear'], ['staged', 'Staged']].map(([t, l]) => `<a href="${opt(B.k, t)}"><span class="${t === type ? 'on' : ''}">${l}</span></a>`).join('')}</div></div>${list.length ? '<div class="scroll"><table id="t-pl"></table></div>' : '<div style="color:#888">Nobody qualifies yet.</div>'}`) +
    mount('m-pl', () => list.length && sortable($('#t-pl'), list, [
      { h: 'Rank', r: 1, f: x => x.rank, v: x => -x.rank }, { h: 'Player', f: x => `<a class="plink" href="#player/${enc(x.P.pid)}" style="color:${QCOL(B.par(x))}">${esc(x.P.name)}</a>${isMe(x.P.pid) ? ' <span class="youtag">you</span>' : ''}`, v: x => -x.rank },
      { h: B.n.replace(' (All Stars)', ''), r: 1, f: x => `<b>${B.fmt(B.val(x))}</b>`, v: x => B.lo ? -B.val(x) : B.val(x) },
      { h: 'Best Perf. Avg', r: 1, f: x => parseCell(x.best, `<div class="tt-h">Best Perf. Avg</div>Average best time parse over ${x.n} maps`), v: x => x.best },
      { h: 'Skill Avg', r: 1, f: x => parseCell(x.sk, `<div class="tt-h">Skill Avg</div>Average skill parse over ${x.n} maps`), v: x => x.sk },
      { h: 'Maps', r: 1, f: x => x.n, v: x => x.n }, { h: 'Logs', r: 1, f: x => x.logs, v: x => x.logs }, { h: 'WRs', r: 1, f: x => x.wrs ? `<span style="color:#e5cc80">${x.wrs}</span>` : '0', v: x => x.wrs }
    ]));
};
PAGES.maps = () => {
  const f = S.mf, I = idx();
  const list = [...MAPS.values()].filter(m => (!f.tier || m.tier === f.tier) && (f.type === 'all' || (f.type === 'linear') === m.linear) && (!f.logged || I.byMap.has(m.name)))
    .map(m => { const runs = I.byMap.get(m.name) || [], top = runs.length ? runs.reduce((p, r) => r.time < p.time ? r : p) : null; return { m, logs: runs.length, top }; })
    .sort((x, y) => y.logs - x.logs || y.m.completions - x.m.completions);
  return `<div class="chead"><div><h1 class="big">Maps${f.tier ? ` · <span style="color:${tierCol(f.tier)}">Tier ${f.tier}</span>` : ''}</h1><div class="sub">Every map in the KSF map list · click a column to sort${API && isMod() ? ` · <span class="getrec" id="ksfAll"${tipAttr('Check every map’s ksf.surf page for new top-10 runs and WR times, and add the new replays (about 12 minutes; one request per map)')}>${KSFALL ? `■ stop (${KSFALL.i}/${KSFALL.n} maps · ${KSFALL.added} added)` : '⟳ check all maps on ksf.surf'}</span>` : ''}</div></div></div>` +
    panel('Maps', '', `<div class="frow" style="padding-top:0">${pills('mf', 'tier', [[0, 'All tiers']].concat([1, 2, 3, 4, 5, 6, 7, 8].map(t => [t, 'T' + t])))}${pills('mf', 'type', [['all', 'All'], ['linear', 'Linear'], ['staged', 'Staged']])}${pills('mf', 'logged', [[true, 'With logs'], [false, 'All maps']])}</div>
      ${list.length ? '<div class="scroll"><table id="t-maps"></table></div>' : '<div style="color:#888">No maps match these filters.</div>'}`) +
    mount('m-maps', () => list.length && sortable($('#t-maps'), list, [
      { h: 'Map', f: x => mapLink(x.m.name, null, 22), v: x => -x.m.id }, { h: 'Tier', r: 1, f: x => `<span style="color:${tierCol(x.m.tier)}">T${x.m.tier}</span>`, v: x => x.m.tier },
      { h: 'Type', f: x => x.m.linear ? 'Linear' : 'Staged', v: x => +x.m.linear }, { h: 'Zones', r: 1, f: x => x.m.linear ? Math.max(0, x.m.cps - 1) + ' CPs' : x.m.cps + ' stages', v: x => x.m.cps },
      { h: 'Completions', r: 1, f: x => f0(x.m.completions), v: x => x.m.completions }, { h: 'WR', r: 1, f: x => tfmt(x.m.wr), v: x => x.m.wr },
      { h: 'Logs', r: 1, f: x => x.logs || '—', v: x => x.logs }, { h: 'Fastest log', f: x => x.top ? `<a href="#map/${enc(x.m.name)}/${enc(x.top.pid)}">${esc(x.top.player)}</a> ${tfmt(x.top.time)}` : '', v: x => x.top ? -x.top.time : -1e9 }
    ]));
};
PAGES.library = () => {
  const f = S.lg, ql = f.q.trim().toLowerCase();
  let rows = allRefRuns().filter(r => !ql || r.player.toLowerCase().includes(ql) || r.map.includes(ql));
  if (f.kind === 'full') rows = rows.filter(hasRec); else if (f.kind === 'snapshot') rows = rows.filter(isSnapshot); else if (f.kind === 'flagged') rows = rows.filter(r => logFlag(r));
  rows.sort((x, y) => recDate(y.file) - recDate(x.file));
  const per = 100, pages = Math.max(1, Math.ceil(rows.length / per)), page = Math.min(f.page, pages - 1), shown = rows.slice(page * per, page * per + per);
  const pager = pages > 1 ? `<div class="frow"><span class="btn${page ? '' : ' off'}" data-lgp="${page - 1}">‹ Newer</span><span style="color:#aaa">Page ${page + 1} of ${pages}</span><span class="btn${page < pages - 1 ? '' : ' off'}" data-lgp="${page + 1}">Older ›</span></div>` : '';
  return `<div class="chead"><div><h1 class="big">Logs</h1><div class="sub">Every log on KSFlogs, newest first · click a name for the full report</div></div></div>` +
    panel('All logs', '', `<div class="frow" style="padding-top:0"><input id="lgq" placeholder="Filter by player or map" value="${esc(f.q)}" style="background:#111;border:1px solid #333;color:#fff;padding:5px 8px;width:240px" aria-label="Filter logs by player or map">${pills('lg', 'kind', [['all', 'All'], ['full', 'Full reports'], ['snapshot', 'ksf.surf snapshot'], ['flagged', 'Flagged']])}<span style="color:#888">${rows.length.toLocaleString()} logs</span></div>${pager}
      <div class="scroll"><table><thead><tr><th>When</th><th>Player</th><th>Map</th><th class="r">Time</th><th class="r">Parse</th><th class="r">Skill</th><th class="r">Sync</th><th>Log</th></tr></thead><tbody>${shown.map(r => { const lp = logParse(r); return `<tr${rowFlagCls(r)}><td style="color:#999;white-space:nowrap">${shortDate(recDate(r.file))}</td><td>${logNameLink(r, QCOL(lp.time.p))}${flagIcon(r)}${r.unv ? ' <span style="color:#ffb100;font-size:10px">unverified</span>' : ''}</td><td>${mapLink(r.map, null, 18)}</td><td class="r num">${tfmt(r.time)}</td><td class="r">${logFlag(r) ? '<span style="color:#666">—</span>' : parseCell(lp.time.p, lp.time.tip, lp.time.n)}</td><td class="r">${parseCell(lp.skill.skill, skillTip(lp.skill))}</td><td class="r">${metricCell(r, 'sync')}</td><td>${reportCell(r)}</td></tr>`; }).join('') || `<tr><td colspan=8 style="color:#888">${HOSTED_READY ? 'No logs match this filter.' : 'Loading logs…'}</td></tr>`}</tbody></table></div>${pager}`) +
    mount('m-lg', () => {
      const i = $('#lgq'); let t = 0; i.oninput = () => { clearTimeout(t); t = setTimeout(() => { S.lg.q = i.value; S.lg.page = 0; renderAll(); const j = $('#lgq'); j.focus(); j.setSelectionRange(j.value.length, j.value.length); }, 250); };
      document.querySelectorAll('[data-lgp]').forEach(b => b.onclick = () => { if (b.classList.contains('off')) return; S.lg.page = +b.dataset.lgp; renderAll(); scrollTo(0, 0); });
    });
};
PAGES.uploads = () => {
  const rows = UP.rows.slice().reverse();
  return `<div class="chead"><div><h1 class="big">Upload logs</h1><div class="sub">Drop .rec files, a folder or a .zip anywhere on this page${API ? ' · each log is stored on KSFlogs permanently' : ' · no server is configured, so logs stay in this browser'}</div></div></div>
    <div class="abar"><label class="btn on" for="fileA">Choose .rec / .zip files</label><label class="btn" for="fileDir">Choose a folder</label>${API ? `<span class="btn" id="tokBtn"${tipAttr('Uploads made with the admin key count as verified and enter the rankings. Others are stored as unverified.')}>${adminToken() ? 'Admin key set ✓' : 'Admin key…'}</span>` : ''}</div>
    ${API && !ME && !adminToken() ? `<div class="mestrip off">${STEAM_ICON}<span><a href="${esc(signInUrl())}">Sign in through Steam</a> to store your logs on KSFlogs. Signed out, replays are analysed in your browser and kept only there.</span></div>` : ''}
    ${UP.total ? panel('Progress', '', `<div id="upstat">${upStatHtml()}</div>`) : ''}
    ${rows.length ? panel('Results', 'newest first', `<div class="scroll" style="max-height:60vh"><table><thead><tr><th>File</th><th>Status</th><th>Player</th><th>Map</th><th class="r">Time</th></tr></thead><tbody>${rows.map(x => `<tr><td style="color:#999">${esc(x.name)}</td><td style="color:${x.status === 'added' ? '#2bdd66' : x.status === 're-analysed' ? '#3db0ff' : x.status === 'already logged' ? '#aaa' : '#ff5a5a'}">${esc(x.status)}${x.err ? ' · ' + esc(x.err) : ''}</td><td>${x.r ? (pidOf(x.r.file) ? `<a href="#player/${enc(pidOf(x.r.file))}">${esc(x.r.player)}</a>` : esc(x.r.player)) : ''}</td><td>${x.r ? mapLink(x.r.map) : ''}</td><td class="r num">${x.r ? tfmt(x.r.time) : ''}</td></tr>`).join('')}</tbody></table></div>`) : ''}` +
    mount('m-up', () => { const b = $('#tokBtn'); if (b) b.onclick = () => { const v = prompt('Admin key for verified uploads (leave empty to clear). It is stored in this browser only.', ''); if (v === null) return; try { v ? localStorage.setItem('ksflogs:adminToken', v.trim()) : localStorage.removeItem('ksflogs:adminToken'); } catch (e) { } renderAll(); }; });
};

// ------------------------------------------------------------------ front page
// leaderboards across players (home page cards + rankings page)
const BOARDS = [
  { k: 'wrs', n: 'World Records', d: 'number of world-record logs', val: x => x.wrs, fmt: v => f0(v), par: x => x.best },
  { k: 'perf', n: 'Performance', d: 'average best time parse over your maps, adjusted for how many maps you have: everyone starts with 5 maps at a parse of 50, so one-map specialists can’t top the board and more maps only help until your average shows', val: x => x.perf, fmt: f1, par: x => x.best },
  { k: 'pace', n: 'WR Pace', d: 'how close your best times are to the world records: WR time ÷ your time, averaged over your maps and adjusted the same way (everyone starts with 5 maps at 95%). 100% is WR pace everywhere, so slow and fast maps count the same', min: 3, val: x => x.pace, fmt: v => (v * 100).toFixed(2) + '%', par: x => x.best },
  { k: 'exec', n: 'Execution', d: 'average skill parse over your maps, adjusted the same way as Performance (everyone starts with 5 maps at 50)', val: x => x.exec, fmt: f1, par: x => x.sk },
  { k: 'sync', n: 'Sync', m: 'sync' }, { k: 'airEff', n: 'Gain', m: 'airEff' }, { k: 'acc', n: 'Strafe Angle %', m: 'acc' },
  { k: 'impMed', n: 'Boarding Angle', m: 'impMed' }, { k: 'keepPct', n: 'Speed Kept', m: 'keepPct' }, { k: 'logs', n: 'Most Logs', home: false, d: 'logs uploaded', val: x => x.logs, fmt: f0, par: x => x.best }
];
// skill boards rank the average parse (each run compared only with others on its own map), adjusted for map count like Performance
BOARDS.forEach(B => { if (!B.m) return; const M = METRICS.find(m => m.k === B.m); B.d = `average ${M.n} parse: each of your best runs is compared only with other runs on the same map, so maps with harder boards or angles don’t hold you back. Adjusted for map count (everyone starts with 5 maps at 50) · ${M.d}`; B.min = 3; B.val = x => x.ma[B.m]; B.fmt = f1; B.lo = false; B.par = x => x.ma[B.m]; });
// Leaderboard averages are confidence-adjusted: everyone starts with ADJ_K phantom maps at an average result, so a
// player with one or two great maps can't top a board, while players with many maps converge on their real average.
const ADJ_K = 5, adjAvg = (vals, prior) => { const v = vals.filter(isFinite); return v.length ? (v.reduce((p, x) => p + x, 0) + ADJ_K * prior) / (v.length + ADJ_K) : NaN; };
function playerStats(type) { // cached per data version (home cards and the rankings page ask for it on every render)
  const f = { type, tier: 0 }, I = idx(); I.pstats = I.pstats || {}; if (I.pstats[type]) return I.pstats[type];
  return I.pstats[type] = [...I.players.values()].map(P => {
    const rows = playerRows(P, f); if (!rows.length) return null;
    const mv = {}, mp = {};
    const ma = {};
    METRICS.forEach(m => { mv[m.k] = mean(rows.map(x => dv(x.best.s)[m.k])); const ps = rows.map(x => x.lp.skill.metrics[m.k].p); mp[m.k] = mean(ps.filter(isFinite)); ma[m.k] = adjAvg(ps, 50); });
    const tp = rows.map(x => x.lp.time.p), sp = rows.map(x => x.lp.skill.skill), paces = rows.map(x => { const m = MAPS.get(x.best.map); return m && m.wr > 0 ? Math.min(1, m.wr / x.best.time) : NaN; });
    return { P, n: rows.length, logs: rows.reduce((p, x) => p + x.n, 0), perf: adjAvg(tp, 50), exec: adjAvg(sp, 50),
      pace: adjAvg(paces, 0.95), paceRaw: mean(paces.filter(isFinite)),
      best: mean(rows.map(x => x.lp.time.p)), sk: mean(rows.map(x => x.lp.skill.skill)), wrs: rows.filter(x => x.lp.time.rank === 1).length, mv, mp, ma };
  }).filter(Boolean);
}
function rankBoard(list, B) { return list.filter(x => x.n >= (B.min || 1) && isFinite(B.val(x)) && (B.k !== 'wrs' || x.wrs > 0)).sort((x, y) => B.lo ? B.val(x) - B.val(y) : B.val(y) - B.val(x)); }
const MEDAL = ['#e5cc80', '#c0c0c0', '#cd7f32'];
const medal = k => `<svg width="22" height="22" viewBox="0 0 22 22" style="flex:none"><circle cx="11" cy="11" r="9" fill="${MEDAL[k]}" opacity=".9"/><circle cx="11" cy="11" r="6" fill="none" stroke="#0006" stroke-width="1.5"/><text x="11" y="14.5" text-anchor="middle" font-size="9" font-weight="bold" fill="#000">${k + 1}</text></svg>`;
function card(B, list, type) {
  const top = rankBoard(list, B).slice(0, 3);
  return `<div class="hcard"><h4${tipAttr(esc(B.d))}>${B.n}</h4>${top.map((x, k) => `<div class="hrow">${medal(k)}<div style="flex:1"><a class="plink" href="#player/${enc(x.P.pid)}" style="color:${QCOL(B.par(x))}">${esc(x.P.name)}</a><div class="hsub">${x.n} map${x.n === 1 ? '' : 's'} · ${x.logs} log${x.logs === 1 ? '' : 's'}</div></div><div class="num">${B.fmt(B.val(x))}</div></div>`).join('') || `<div class="hsub" style="padding:8px 0">${B.k === 'airEff' ? 'Fills in as logs are re-analysed with the current engine' : 'No logs yet'}</div>`}<a class="hmore" href="#players/${B.k}/${type}">View More…</a></div>`;
}
const RECDATE = new Map(); // file name -> date, memoized: list pages sort thousands of logs by it
const recDate = f => { let d = RECDATE.get(f); if (d === undefined) { const m = /_(\d{9,11})\.rec$/.exec(f || ''); d = m ? +m[1] : 0; RECDATE.set(f, d); } return d; };
const ago = t => { if (!t) return ''; const d = (Date.now() / 1000 - t) / 86400; return d < 1 ? 'today' : d < 2 ? 'yesterday' : d < 30 ? Math.floor(d) + ' days ago' : d < 365 ? pl(Math.floor(d / 30.4), 'month') : pl(Math.floor(d / 365), 'year'); };
const pl = (n, w) => n + ' ' + w + (n === 1 ? '' : 's') + ' ago';
const DF_SHORT = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: '2-digit' }); // cached: toLocaleDateString with options is slow per call
const shortDate = t => t ? DF_SHORT.format(new Date(t * 1000)) : '';
function logRow(r) { const lp = logParse(r); return `<tr${rowFlagCls(r)}><td class="ell">${logNameLink(r, QCOL(lp.time.p))}${flagIcon(r)}</td><td class="ell">${mapLink(r.map, null, 18)}</td><td class="r num">${tfmt(r.time)}</td><td class="r">${logFlag(r) ? '<span style="color:#666">—</span>' : parseCell(lp.time.p, lp.time.tip, lp.time.n)}</td><td class="r" style="color:#888;white-space:nowrap" title="${esc(shortDate(recDate(r.file)))}">${agoShort(recDate(r.file))}</td></tr>`; }
const agoShort = t => { if (!t) return ''; const d = (Date.now() / 1000 - t) / 86400; return d < 1 ? 'today' : d < 30 ? Math.floor(d) + 'd ago' : d < 365 ? Math.floor(d / 30.4) + 'mo ago' : Math.floor(d / 365) + 'y ago'; };
const logTable = rows => `<table class="ltab"><colgroup><col style="width:27%"><col style="width:35%"><col style="width:14%"><col style="width:10%"><col style="width:14%"></colgroup><thead><tr><th>Player</th><th>Map</th><th class="r">Time</th><th class="r">Parse</th><th class="r">When</th></tr></thead><tbody>${rows.map(logRow).join('')}</tbody></table>`;
PAGES.home = () => {
  const runs = allRefRuns();
  const latest = runs.slice().sort((x, y) => recDate(y.file) - recDate(x.file)).slice(0, 10);
  const wrs = runs.filter(r => !r.unv && !logFlag(r) && logParse(r).time.rank === 1).sort((x, y) => recDate(y.file) - recDate(x.file)).slice(0, 10);
  const zone = (type, title, icon) => { const list = playerStats(type); return `<div class="hzone"><div class="hzh"><div class="hzi" style="background:${icon}">${type === 'linear' ? 'L' : type === 'staged' ? 'S' : 'O'}</div><b>${title}</b><span class="sp"></span><a href="#maps" data-set2="mf.type=${type}">All Maps</a><a href="#players/perf/${type}">Rankings</a></div><div class="hgrid">${BOARDS.filter(B => B.home !== false).map(B => card(B, list, type)).join('')}</div></div>`; };
  return `<style>.hwrap{max-width:1180px;margin:14px auto 0}.ltab{table-layout:fixed;width:100%}.ltab td,.ltab th{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.ltab .mlink{max-width:100%;overflow:hidden}.hzone{border:1px solid #2a2a2a;background:#0a0a0a;margin-bottom:16px}
    .hzh{display:flex;align-items:center;gap:12px;background:linear-gradient(#1a1a1a,#0f0f0f);border-bottom:1px solid #2a2a2a;padding:0 10px 0 0;height:30px;font-size:15px}.hzh .sp{flex:1}.hzh a{font-size:11px;color:#fff;font-weight:bold}
    .hzi{width:44px;height:30px;display:grid;place-items:center;font:bold 16px Arial;color:#fff}
    .hgrid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;padding:8px 8px 8px 56px}@media(max-width:900px){.hgrid{grid-template-columns:repeat(2,minmax(0,1fr));padding-left:8px}}@media(max-width:600px){.hgrid{grid-template-columns:1fr}}
    .hcard{border:1px solid #3a3a3a;background:#000;padding:8px 10px 6px;display:flex;flex-direction:column}.hcard h4{margin:0 0 6px;font:bold 14px Arial;color:#fff}
    .hrow{display:flex;align-items:center;gap:8px;padding:3px 0;font-size:11px}.hrow .num{color:#ddd}.hsub{color:#888;font-size:10px}.hmore{text-align:center;font-size:11px;margin-top:auto;padding-top:6px}
    .hsearch{display:flex;max-width:1180px;margin:16px auto 0}.hsearch input{flex:1;font-size:14px;padding:9px 12px;background:#111;border:1px solid #3a3a3a;border-right:0}.hsearch button{background:#2a6fcf;border:0;padding:0 16px;color:#fff;font-weight:bold;cursor:pointer}
    .hcta{display:flex;gap:8px;max-width:1180px;margin:8px auto 0;flex-wrap:wrap}.hcta a,.hcta label{padding:6px 12px;border:1px solid #3d6a99;background:#10203a;color:#fff;cursor:pointer;font-size:11.5px}.hcta .pri{background:#c98a00;border-color:#ffb100;color:#000;font-weight:bold}</style>
  ${homeHero()}
  <div class="hsearch"><input id="hq" placeholder="Search a map or player, e.g. surf_lovetunnel" aria-label="Search a map or player" autocomplete="off"><button id="hqb">Search</button></div>
  <div class="hcta"><a class="pri" href="#uploads">Upload logs</a><a href="#library">All logs</a><a href="#maps">Browse maps</a><a href="#players">Player rankings</a></div>
  <div class="hwrap">${zone('all', 'Overall', 'linear-gradient(135deg,#5a2a8a,#140b26)')}${zone('linear', 'Linear Maps', 'linear-gradient(135deg,#1d5a8a,#0b1626)')}${zone('staged', 'Staged Maps', 'linear-gradient(135deg,#7a4a1d,#1a0f05)')}
  <div class="grid2" style="grid-template-columns:repeat(auto-fit,minmax(min(100%,500px),1fr))">${panel('Latest logs', '<a href="#library">all logs</a>', latest.length ? logTable(latest) : `<div style="color:#888">${HOSTED_READY ? 'No logs yet. <a href="#uploads">Upload the first one</a>.' : 'Loading logs…'}</div>`)}${panel('Recent world records', '', wrs.length ? logTable(wrs) : `<div style="color:#888">${HOSTED_READY ? 'No world-record logs yet.' : 'Loading logs…'}</div>`)}</div></div>` +
  mount('m-home', () => {
    const hq = $('#hq'), run = () => { if (hq.value.trim().length < 2) { hq.focus(); return; } suggAnchor = hq; q.value = hq.value; q.dispatchEvent(new Event('input')); const d = sugg.querySelector('[data-m],[data-p]'); if (d) pickSuggestion(d); else flash('Nothing found for “' + hq.value + '”', true); };
    hq.onkeydown = e => { if (suggNav(e)) return; if (e.key === 'Enter') { const on = suggPicked(); if (on) pickSuggestion(on); else run(); } }; $('#hqb').onclick = run;
    hq.oninput = () => { suggAnchor = hq; q.value = hq.value; q.dispatchEvent(new Event('input')); };
    document.querySelectorAll('[data-set2]').forEach(a => a.onclick = () => { const [k, v] = a.dataset.set2.split('='); S.mf.type = v; S.mf.tier = 0; });
  });
};
// ------------------------------------------------------------------ Steam sign-in
// The API signs a token holding the public Steam ID, name and avatar; the site keeps it in this browser only.
const ACCT_KEY = 'ksflogs.session';
const steamFrom64 = id => { try { const v = BigInt(id) - 76561197960265728n; return `STEAM_0:${v % 2n}:${v / 2n}`; } catch (e) { return null; } };
function readSession() {
  try { const x = JSON.parse(localStorage.getItem(ACCT_KEY) || 'null'); return x && x.exp > Date.now() / 1000 && x.pid ? x : null; } catch (e) { return null; }
}
let ME = readSession();
const isMe = pid => !!(ME && pid && pid === ME.pid);
function myName() { if (!ME) return ''; const kp = PLAYER_BY_STEAM.get(ME.pid), P = idx().players.get(ME.pid); return (P && P.name) || (kp && kp.name) || ME.name || 'You'; }
function signInUrl() { return API + '/api/auth/steam?return=' + encodeURIComponent(location.origin + location.pathname); }
function acceptSignIn(tok) {
  try {
    const p = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(tok.split('.')[0].replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0))));
    const pid = steamFrom64(p.sid); if (!pid) throw new Error('bad Steam ID');
    ME = { tok, sid: p.sid, pid, name: p.name, avatar: p.avatar, exp: p.exp };
    try { localStorage.setItem(ACCT_KEY, JSON.stringify(ME)); } catch (e) { /* private mode: signed in for this visit only */ }
    flash('Signed in as ' + myName());
    return ME;
  } catch (e) { flash('Sign-in failed: ' + e.message, true); return null; }
}
function signOut() { ME = null; try { localStorage.removeItem(ACCT_KEY); } catch (e) { /* ignore */ } renderAcct(); renderAll(); flash('Signed out'); }
async function checkSession() {
  if (!ME || !API) return;
  try { const r = await fetch(API + '/api/me', { headers: { Authorization: 'Bearer ' + ME.tok } }); if (r.ok) { const j = await r.json().catch(() => ({})); if (!!j.mod !== !!ME.mod) { ME.mod = !!j.mod; if (ME.mod) renderAll(); } } if (r.status === 401) { ME = null; try { localStorage.removeItem(ACCT_KEY); } catch (e) { /* ignore */ } renderAcct(); renderAll(); flash('Your Steam sign-in expired. Sign in again to upload logs.', true); } }
  catch (e) { /* offline: keep the session */ }
}
const STEAM_ICON = '<svg width="16" height="16" viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="15" fill="#fff"/><circle cx="20.5" cy="11.5" r="4.2" fill="none" stroke="#171a21" stroke-width="2"/><circle cx="20.5" cy="11.5" r="1.8" fill="#171a21"/><circle cx="11" cy="21" r="3.2" fill="none" stroke="#171a21" stroke-width="2"/><path d="M2 17l8 3.4M13.5 19.5l5-5.5" stroke="#171a21" stroke-width="2.2"/></svg>';
function avatarHtml(size) {
  const n = myName(), ch = esc(((n.match(/[\p{L}\p{N}]/u) || ['?'])[0]).toUpperCase());
  const letter = `<span class="acav" style="width:${size}px;height:${size}px;font-size:${Math.round(size * .5)}px">${ch}</span>`;
  // falls back to the initial if Steam's image host can't be reached
  return ME && ME.avatar ? `<span class="avwrap" style="width:${size}px;height:${size}px"><img src="${esc(ME.avatar)}" width="${size}" height="${size}" alt="" referrerpolicy="no-referrer" onerror="this.replaceWith(this.nextElementSibling.content.cloneNode(true))"><template>${letter}</template></span>` : letter;
}
function renderAcct() {
  const el = $('#acct'); if (!el) return;
  if (!ME) {
    el.innerHTML = API ? `<a class="steambtn" href="${esc(signInUrl())}" title="Sign in with your Steam account to see your own parses everywhere">${STEAM_ICON}<span>Sign in through Steam</span></a>` : '';
    return;
  }
  el.innerHTML = `<button class="acbtn" id="acbtn" aria-haspopup="menu">${avatarHtml(26)}<span class="acn">${esc(myName())}</span></button>`;
  $('#acbtn').onclick = e => openMenu(e.currentTarget, [
    { label: '<b>My profile</b>', act: () => go('#player/' + enc(ME.pid)) },
    { label: 'My logs', act: () => { S.lg.q = myName(); S.lg.kind = 'all'; S.lg.page = 0; go('#library'); } },
    { label: 'Upload logs', act: () => go('#uploads') },
    { label: '<span style="color:#ff6b6b">Sign out</span>', act: signOut }
  ]);
}
// the signed-in player's best clean log on a map
function myBest(mapName) {
  if (!ME) return null;
  const mine = (idx().byMap.get(mapName) || []).filter(r => r.pid === ME.pid);
  return mine.sort((x, y) => x.time - y.time)[0] || null;
}
// a strip shown above map rankings and on reports: where you stand on this map
function meStrip(map, vsTime) {
  if (!ME) return `<div class="mestrip off">${STEAM_ICON}<span><a href="${esc(signInUrl())}">Sign in through Steam</a> to see where you stand on ${esc(map.name)} at a glance.</span></div>`;
  const b = myBest(map.name);
  if (!b) return `<div class="mestrip">${avatarHtml(22)}<span>You have no logs on <b>${esc(map.name)}</b> yet. <a href="#uploads">Upload your replay</a> to get your parse.</span></div>`;
  const lp = logParse(b), T = lp.time, pr = playerRank(b);
  const lb = (REF.recs[map.name] || []).slice().sort((x, y) => x - y), above = lb.filter(x => x < b.time - 0.0005);
  const gap = T.rank === 1 ? ' · <b style="color:#e5cc80">World record</b>' : (isFinite(map.wr) ? ` · <span class="neg">+${(b.time - map.wr).toFixed(3)}</span> to WR` : '') + (above.length && above.length < lb.length + 1 && T.rank > 2 ? ` · <span class="neg">+${(b.time - above[above.length - 1]).toFixed(3)}</span> to #${above.length}` : '');
  const vs = isFinite(vsTime) && Math.abs(vsTime - b.time) > 0.0005 ? ` · this run is <b class="${vsTime < b.time ? 'pos' : 'neg'}">${vsTime < b.time ? (b.time - vsTime).toFixed(3) + 's faster' : (vsTime - b.time).toFixed(3) + 's slower'}</b> than your best` : '';
  return `<div class="mestrip">${avatarHtml(22)}<span>Your best: <a href="#map/${enc(map.name)}/${enc(ME.pid)}"><b>${tfmt(b.time)}</b></a> · parse <b style="color:${QCOL(T.p)}"${tipAttr(T.tip)}>${isFinite(T.p) ? Math.floor(T.p) : '—'}</b> · leaderboard <b>${T.rankTxt}</b> of ${T.comp.toLocaleString()}${gap} · <b>#${pr.rank}</b> of ${pr.of} on KSFlogs${vs}</span><span class="sp"></span>${hasRec(b) && b.file !== (S.A && S.A.name) ? openLink(b, 'tables', 'Open your log') : ''}</div>`;
}
// when you open someone else's report, put your own best run next to it as a replay bot and the comparison run
async function presetMine(run) {
  if (!ME || !run || !run.map || runPid(run) === ME.pid) return;
  const b = myBest(run.map.name); if (!b || !hasRec(b) || S.ghosts.some(g => g.name === b.file)) return;
  try {
    const mine = loadRun(await fetchRec(b.file), b.file, { map: b.map, player: b.player, lib: true });
    if (S.A !== run) return;
    if (!S.B) S.B = mine;
    if (ghostList().length < 6) S.ghosts.push(mine);
    renderAll();
  } catch (e) { console.warn('could not load your best log', e); }
}

function homeHero() {
  if (!ME) return `<div class="hero"><div class="hero-t"><h1>Your KSF runs, parsed.</h1><p>Every surf replay gets a Warcraft Logs-style report: a parse against the whole leaderboard, per-stage splits, sync, strafe and boarding analysis, and a 3D replay you can race against other players.</p>
    <div class="hero-b">${API ? `<a class="steambtn big" href="${esc(signInUrl())}">${STEAM_ICON}<span>Sign in through Steam</span></a>` : ''}<a class="hbtn" href="#uploads">Upload a replay</a><a class="hbtn" href="#about">How parses work</a></div></div>
    <div class="hero-s">${heroStat(allRefRuns().length.toLocaleString(), 'logs analysed')}${heroStat(idx().players.size.toLocaleString(), 'players')}${heroStat([...idx().byMap.keys()].length.toLocaleString(), 'maps')}</div></div>`;
  const P = idx().players.get(ME.pid);
  if (!P) return `<div class="hero"><div class="hero-t"><h1>Welcome, ${esc(myName())}</h1><p>We don’t have any of your logs yet. Upload your .rec replays and your parses, ranks and profile appear here.</p><div class="hero-b"><a class="hbtn pri" href="#uploads">Upload your replays</a><a class="hbtn" href="#about">How parses work</a></div></div></div>`;
  const st = type => { const list = rankedPlayers(type), k = list.findIndex(x => x.P === P); return k < 0 ? null : { rank: k + 1, of: list.length, x: list[k] }; };
  const all = st('all'), lin = st('linear'), stg = st('staged');
  const recent = P.runs.slice().sort((a, b) => recDate(b.file) - recDate(a.file)).slice(0, 3);
  const t = (l, x) => `<div class="hstat"><div class="hs-v" style="color:${x ? QCOL(x.x.best) : '#555'}">${x ? f1(x.x.best) : '—'}</div><div class="hs-l">${l}</div><div class="hs-s">${x ? `rank <b>#${x.rank}</b> of ${x.of.toLocaleString()}` : 'no maps yet'}</div></div>`;
  return `<div class="hero me"><div class="hero-t"><div style="display:flex;gap:12px;align-items:center">${avatarHtml(48)}<div><h1 style="margin:0">Welcome back, ${esc(myName())}</h1><p style="margin:2px 0 0">Your latest: ${recent.map(r => `<a href="#map/${enc(r.map)}/${enc(P.pid)}">${esc(r.map)}</a> <b style="color:${QCOL(logParse(r).time.p)}">${isFinite(logParse(r).time.p) ? Math.floor(logParse(r).time.p) : '—'}</b>`).join(' · ')}</p></div></div>
    <div class="hero-b"><a class="hbtn pri" href="#player/${enc(P.pid)}">Open my profile</a><a class="hbtn" href="#uploads">Upload new logs</a></div></div>
    <div class="hero-s">${t('Overall Best Perf. Avg', all)}${t('Linear Best Perf. Avg', lin)}${t('Staged Best Perf. Avg', stg)}</div></div>`;
}
const heroStat = (v, l) => `<div class="hstat"><div class="hs-v">${v}</div><div class="hs-l">${l}</div></div>`;
PAGES.about = () => `<div class="doc"><h1>About KSFlogs</h1>
  <p>KSFlogs turns Counter-Strike: Source surf replays from the KSF servers into detailed run reports, the way Warcraft Logs does for raids. Finish a run, upload the .rec file, and see how it stacks up.</p>
  <h2>Parses</h2>
  <p>A parse is a number from 0 to 100 showing how a run compares with everyone else. The colours follow Warcraft Logs:
  <span class="qrow">${[[100, '100'], [99, '99'], [95, '95–98'], [75, '75–94'], [50, '50–74'], [25, '25–49'], [0, '0–24']].map(([p, l]) => `<b style="color:${QCOL(p)}">${l}</b>`).join(' ')}</span></p>
  <p><b>Time parse</b>: where the time would place on the map’s full leaderboard, out of every player who has completed it. A parse of 90 means the time beats 90% of them. The top 20 and the completion count come from ksf.surf; below the top 20 the place is estimated from logged players’ best times, and the hover says so. Estimates based on fewer than 10 players are underlined with dots and marked “provisional”.</p>
  <p><b>Skill parses</b> (sync, gain, strafe angle, boarding and so on) compare the run only with other logged runs on the same map, because some maps have much harder boards and angles than others. With fewer than 10 other logs on a map they are marked provisional. The <b>Skill</b> number is the median of them, and the skill leaderboards rank each player’s average skill parse, adjusted for how many maps they have.</p>
  <p><b>Stage and checkpoint parses</b> compare each split with the same split in other logs of the map.</p>
  <h2>Flags</h2>
  <p><span class="flag red">⚑</span> <b>Suspected cheat</b>: the replay shows something a player can’t do, such as speed gained in mid-air that strafing can’t explain, top speed above the map’s cap, or machine-perfect strafing. <span class="flag yellow">!</span> <b>Bad or outdated</b>: usually a run on an older version of the map (faster than the current WR) or one whose stages don’t match the map. Flagged logs are shown but never count towards parses or rankings. Hover a flag to see why.</p>
  <h2>Signing in</h2>
  <p>Sign in through Steam and the site knows which runs are yours: your row is highlighted on every map, your best run is loaded next to any report you open so you can race it, and your profile is one click away. See <a href="#privacy">privacy</a> for what is stored.</p>
  <h2>Uploading</h2>
  <p>Drop .rec files, a folder or a .zip on the <a href="#uploads">upload page</a>. Files are named <code>replay_css_&lt;map&gt;_&lt;zone&gt;_&lt;player&gt;_&lt;time&gt;.rec</code>, which is how a log is matched to its map and player.</p>
  <h2>FAQ</h2>
  <p><b>Why is my parse underlined with dots?</b> It is provisional: too few players or logs are behind it yet. It firms up as more replays of the map are uploaded.</p>
  <p><b>My run isn’t on the site.</b> Only uploaded replays have reports. Upload the .rec from your replays folder and it appears on the map, your profile and the rankings.</p>
  <p><b>Why does my parse differ from my leaderboard place?</b> The time parse is a percentile of everyone who has completed the map, so rank #50 on a map with 5,000 completions is a 99. Hover any parse for the exact comparison.</p>
  <p><b>Can I watch a run without uploading anything?</b> Yes. Open any report and switch to <b>Replay</b> for the 3D viewer, or press <b>Coach this run</b> for a guided walk through the moments that cost time.</p>
  <p><b>Keyboard shortcuts</b>: in the replay, <code>Space</code> plays and pauses, <code>←</code>/<code>→</code> step a tick (hold <code>Shift</code> for a second), and <code>Esc</code> leaves the coach. Menus open with <code>Enter</code>, move with the arrow keys and close with <code>Esc</code>.</p>
  <p class="muted">KSFlogs is a fan project. It is not affiliated with KSF, Valve or Warcraft Logs. Steam and the Steam logo are trademarks of Valve Corporation.</p></div>`;
PAGES.privacy = () => `<div class="doc"><h1>Privacy</h1>
  <p><b>Signing in</b> uses Steam’s official OpenID sign-in on steamcommunity.com. KSFlogs never sees your Steam password. Steam tells us only your public Steam ID; we look up your public profile name and avatar.</p>
  <p>That information is put in a signed token that stays in your browser (local storage) for 30 days, or until you sign out. Nothing about your account is stored on our servers.</p>
  <p><b>Uploaded replays</b> are stored and shown publicly, together with the player name and Steam ID from the KSF player list, the same information ksf.surf already shows.</p>
  <p>The site uses no ads, trackers or third-party cookies. Questions or removal requests: open an issue on <a href="https://github.com/etuckerman/KSFlogs/issues" target="_blank" rel="noopener">GitHub</a>.</p></div>`;
PAGES.notfound = () => `<div class="doc" style="text-align:center"><h1>Page not found</h1><p>That link doesn’t lead anywhere on KSFlogs.</p><p><a class="hbtn pri" href="#home">Go to the home page</a> <a class="hbtn" href="#maps">Browse maps</a></p></div>`;

// ------------------------------------------------------------------ boot
(async () => {
  const q = new URLSearchParams(location.search), want = safeRec(q.get('rec'));
  if (want) {
    // old share links (?rec=…#tables-summary / #replay) open that report; a stray ?rec on any other page is just dropped
    const old = location.hash.slice(1), isView = !old || MODES.some(m => m[0] === old) || VIEWS.some(v => v[0] === old.split('-')[0]);
    history.replaceState(null, '', isView ? cleanUrl(logHash(want, old || 'tables-summary', q.get('map'))) : location.pathname + location.hash);
  } else if (location.search) history.replaceState(null, '', location.pathname + location.hash);
  renderAcct(); checkSession();
  // a report needs the full log list first, for its parses and to find the replay
  const dataReady = DATA_READY = Promise.all([loadLocalStore(), loadHosted(), loadLibrary()]);
  dataReady.then(renderAcct);
  readHashOnce();
  if (!S.page && !LOADING && !S.A) { history.replaceState(null, '', cleanUrl('home')); readHash(); }
  renderAll();
  dataReady.then(() => renderAll());
})();
dbInfo();
}
