// Engine invariants: node tests/engine_test.js
// Parses every .rec in samples/, site/replays/ and tests/fixtures/ (plus any paths given on the command line),
// checks summaries and per-tick arrays for NaN, sane tick ranges, the energy budget, determinism, and that
// malformed / truncated files fail with a clear Error instead of hanging or yielding NaN summaries.
'use strict';
const K = require('../site/engine.js'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const ROOT = path.join(__dirname, '..');

let fails = 0, checks = 0;
function ok(cond, msg) { checks++; if (!cond) { fails++; console.log('  FAIL ' + msg); } }
const ab = b => b.buffer.slice(b.byteOffset, b.byteOffset + b.length);

const files = [];
for (const d of ['samples', 'site/replays', 'tests/fixtures']) {
  const dir = path.join(ROOT, d);
  if (fs.existsSync(dir)) for (const f of fs.readdirSync(dir).sort()) if (f.endsWith('.rec')) files.push(path.join(dir, f));
}
files.push(...process.argv.slice(2));

// T arrays that are NaN by design on ticks where they don't apply
const NAN_OK = new Set(['ang', 'yawRatio', 'angOpt', 'angDev', 'eff', 'idealDyaw']);
const APP_T = ['kind', 'nx', 'ny', 'nz', 'gainV', 'optV', 'idealDyaw', 'yawRatio', 'angOpt', 'dyaw', 'smE', 'fmE', 'capped', 'capE', 'dEclip', 'dEtot', 'spd', 'spd3', 'dist', 'E', 't', 'mouse', 'sync', 'angDev'];
const APP_F = ['x', 'y', 'z', 'vx', 'vy', 'vz', 'yaw', 'pitch', 'buttons', 'flags', 'fm', 'sm', 'tick'];

function finiteDeep(v, where, out) {
  if (v === null || typeof v === 'boolean' || typeof v === 'string') return;
  if (typeof v === 'number') { if (!Number.isFinite(v)) out.push(where + '=' + v); return; }
  if (Array.isArray(v)) { v.forEach((x, i) => finiteDeep(x, where + '[' + i + ']', out)); return; }
  if (typeof v === 'object') for (const k of Object.keys(v)) finiteDeep(v[k], where + '.' + k, out);
}

function hashRun(R) {
  const h = crypto.createHash('sha1');
  for (const k of Object.keys(R.T).sort()) h.update(k).update(Buffer.from(R.T[k].buffer));
  h.update(JSON.stringify([R.ramps, R.strafes, R.losses, R.stages, R.segments, R.startI, R.endI, R.maxvel]));
  return h.digest('hex');
}

function checkRun(name, rec, R) {
  const T = R.T, F = rec.frames, N = rec.n, mv = R.maxvel;
  ok(N >= 2 && rec.frames.x.length === N, name + ': frame count ' + N);
  for (const k of APP_F) ok(F[k] && F[k].length === N, name + ': rec.frames.' + k);
  for (const k of APP_T) ok(T[k] && T[k].length === N, name + ': T.' + k);
  for (const k of ['ramps', 'strafes', 'losses', 'stages', 'segments']) ok(Array.isArray(R[k]), name + ': R.' + k);
  ok(R.KIND && R.KIND.OTHER === 5 && typeof R.staged === 'boolean' && R.opt && R.opt.maxvel === mv, name + ': R.KIND/staged/opt');
  ok(Number.isInteger(R.startI) && Number.isInteger(R.endI) && R.startI >= 0 && R.startI < R.endI && R.endI <= N - 1, name + ': startI ' + R.startI + ' endI ' + R.endI + ' n ' + N);
  ok(mv >= 2000 && mv <= 100000, name + ': maxvel ' + mv);
  // per-tick arrays: no NaN except the by-design ones
  for (const k of Object.keys(T)) {
    if (NAN_OK.has(k)) continue;
    const a = T[k]; let bad = -1;
    for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i])) { bad = i; break; }
    ok(bad < 0, name + ': T.' + k + '[' + bad + '] = ' + a[bad]);
  }
  // kinds and the cap
  let otherAtCap = 0, otherBooked = 0;
  for (let i = 1; i < N; i++) {
    ok(T.kind[i] <= 7, name + ': kind ' + T.kind[i] + ' at ' + i);
    if (T.capE[i] > 1e-6) { ok(false, name + ': capE > 0 at ' + i + ' (' + T.capE[i] + ')'); break; }
    if (T.capE[i] < 0 && !T.capped[i]) { ok(false, name + ': capE without capped at ' + i); break; }
    if (T.kind[i] === K.KIND.OTHER && (Math.abs(Math.abs(F.vx[i]) - mv) < 0.01) !== (Math.abs(Math.abs(F.vy[i]) - mv) < 0.01) && T.dEtot[i] <= 2000) {
      otherAtCap++; if (T.capped[i] && T.capE[i] < 0) otherBooked++;
    }
  }
  if (otherAtCap) ok(otherBooked > 0, name + ': OTHER ticks at the cap book cap energy (' + otherBooked + '/' + otherAtCap + ')');
  // strafes / ramps / losses / stages inside the replay
  for (const s of R.strafes) ok(s.a >= 1 && s.a <= s.b && s.b < N && Number.isFinite(s.gain), name + ': strafe ' + s.id);
  for (const r of R.ramps) ok(r.a >= 1 && r.a <= r.b && r.b < N && Number.isFinite(r.impact) && Number.isFinite(r.slope) && Number.isFinite(r.dE), name + ': ramp ' + r.id);
  for (const l of R.losses) ok(l.i >= 1 && l.i2 >= l.i && l.i2 < N && Number.isFinite(l.dE), name + ': loss at ' + l.i);
  for (const z of R.stages) ok(z.a >= 0 && z.a <= z.b && z.b < N, name + ': stage ' + z.name + ' ' + z.a + '..' + z.b);
  // energy budget over the run: entries sum to the kinetic-energy change, and the unexplained free-air part is small
  const S = R.stats(R.startI, R.endI), B = S.budget;
  const sum = Object.values(B).reduce((x, y) => x + y, 0), flow = Object.values(B).reduce((x, y) => x + Math.abs(y), 0);
  ok(Math.abs(sum - S.dKE) <= 1e-4 * flow + 10, name + ': budget sums to ' + sum.toFixed(0) + ', ΔKE ' + S.dKE.toFixed(0));
  ok(Math.abs(B.other) <= 0.01 * flow, name + ': unexplained air energy ' + B.other.toFixed(0) + ' of ' + flow.toFixed(0));
  ok(B.cap <= 0, name + ': cap energy ' + B.cap);
  const bad = []; finiteDeep(S.budget, 'budget', bad); ok(!bad.length, name + ': budget ' + bad.join(', '));
  // summary
  const sum4 = K.summarize(R), nan = [];
  finiteDeep(sum4, 'summary', nan);
  ok(!nan.length, name + ': summary not finite: ' + nan.join(', '));
  ok(sum4.v === K.SUMMARY_VERSION && K.SUMMARY_VERSION === 4, name + ': SUMMARY_VERSION ' + sum4.v);
  ok(sum4.ticks === R.endI - R.startI && sum4.ticks > 0, name + ': summary ticks ' + sum4.ticks);
  ok(sum4.zones.length === R.stages.length, name + ': summary zones');
  for (const f of ['sync', 'acc']) ok(sum4[f] >= 0 && sum4[f] <= 1, name + ': summary ' + f + ' ' + sum4[f]);
  ok(sum4.top >= sum4.avg && sum4.avg > 0, name + ': summary avg/top ' + sum4.avg + '/' + sum4.top);
  return sum4;
}

// ---------------- real replays ----------------
ok(files.length > 0, 'found replays');
const parsed = [];
for (const f of files) {
  const name = path.basename(f), buf = fs.readFileSync(f);
  const t0 = process.hrtime.bigint();
  let rec, R;
  try { rec = K.parse(ab(buf), name); R = K.analyze(rec); }
  catch (e) { ok(false, name + ': ' + e.message); continue; }
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  const s = checkRun(name, rec, R);
  // determinism: a second parse + analyze gives identical arrays, structures and summary
  const rec2 = K.parse(ab(buf), name), R2 = K.analyze(rec2);
  ok(hashRun(R) === hashRun(R2), name + ': deterministic arrays');
  ok(JSON.stringify(K.summarize(R2)) === JSON.stringify(s), name + ': deterministic summary');
  // a node Buffer / typed array is accepted as input too
  ok(JSON.stringify(K.summarize(K.analyze(K.parse(buf, name)))) === JSON.stringify(s), name + ': parse(Buffer)');
  console.log(`${name}: v${rec.header.version} ${rec.n} frames, run ${R.startI}..${R.endI}, maxvel ${R.maxvel}, ${R.stages.length} zones, ${ms.toFixed(0)} ms`);
  parsed.push({ name, buf, rec, R, s });
}

// ---------------- malformed input ----------------
// every case must either throw an Error with a readable message or analyse to a finite summary, quickly
function tryBad(label, bytes, mustThrow) {
  const t0 = Date.now();
  let err = null, s = null;
  try { const rec = K.parse(bytes instanceof ArrayBuffer ? bytes : ab(Buffer.from(bytes)), 'bad.rec'); s = K.summarize(K.analyze(rec)); }
  catch (e) { err = e; }
  const ms = Date.now() - t0;
  ok(ms < 5000, label + ': took ' + ms + ' ms');
  if (err) ok(err instanceof Error && /^Invalid replay|^analyze:/.test(err.message), label + ': unclear error: ' + (err && err.stack));
  else { const nan = []; finiteDeep(s, 'summary', nan); ok(!nan.length, label + ': NaN summary ' + nan.join(', ')); }
  if (mustThrow) ok(!!err, label + ': expected an error');
  return err;
}
tryBad('empty', new ArrayBuffer(0), true);
tryBad('10 bytes', Buffer.alloc(10), true);
tryBad('zeros 5000', Buffer.alloc(5000), true);
const rnd = Buffer.alloc(8000); let seed = 12345; for (let i = 0; i < rnd.length; i++) { seed = (seed * 1103515245 + 12345) >>> 0; rnd[i] = seed >>> 24; }
tryBad('random bytes', rnd, true);
ok(K.parse.length >= 1 && (() => { try { K.parse(null); } catch (e) { return /^Invalid replay/.test(e.message); } return false; })(), 'parse(null) throws a clear error');
ok((() => { try { K.analyze({ n: 1, frames: {}, header: {}, events: [] }); } catch (e) { return /^analyze:/.test(e.message); } return false; })(), 'analyze of a 1-frame replay throws');

for (const p of parsed) {
  const b = p.buf, L = b.length, v2 = !!p.rec.v2, FS = v2 ? 40 : 72, H = v2 ? 16 : 184;
  const evEnd = H + p.rec.events.length * 524;
  // truncations: header only, inside the events, mid-frame and at frame boundaries
  for (const cut of [20, H, H + 100, evEnd + 5, evEnd + FS + 3, (L >> 1) + 7, L - 1, L - 37]) tryBad(p.name + ' cut at ' + cut, b.subarray(0, cut), false);
  const boundary = tryBad(p.name + ' cut at frame boundary', b.subarray(0, L - FS * 100), false);
  if (!v2) ok(!boundary, p.name + ': a file cut at a frame boundary still analyses (frames found by walking back)');
  // NaN / huge values in a frame
  for (const [off, val, label] of [[4, NaN, 'NaN x'], [28, Infinity, 'inf vx'], [12, 3e30, 'huge z']]) {
    const c = Buffer.from(b); c.writeFloatLE(val, evEnd + FS * 50 + off);
    const e = tryBad(p.name + ' ' + label, c, true);
    ok(e && /frame 50/.test(e.message), p.name + ' ' + label + ': error names the frame (' + (e && e.message) + ')');
  }
  // events pointing outside the replay
  if (p.rec.events.length) {
    const c = Buffer.from(b); c.writeInt32LE(-500, H); tryBad(p.name + ' negative event tick', c, false);
    const d = Buffer.from(b); for (let e = 0; e < p.rec.events.length; e++) d.writeInt32LE(p.rec.n + 1000 + e, H + e * 524); tryBad(p.name + ' event ticks past the end', d, false);
  }
  // header lies about the event count
  const c = Buffer.from(b); c.writeInt32LE(5000, 12); tryBad(p.name + ' event count 5000', c, false);
  const n2 = Buffer.from(b); n2.writeInt32LE(-1, 8); tryBad(p.name + ' frame count -1', n2, false);
}

// ---------------- v2 ⇄ v3 consistency: rebuild a v2 file from a v3 replay ----------------
const v3 = parsed.find(p => !p.rec.v2);
if (v3) {
  const F = v3.rec.frames, N = v3.rec.n, E = v3.rec.events.length;
  const out = Buffer.alloc(16 + E * 524 + N * 40);
  out.writeInt32LE(2, 0); out.writeInt32LE(N, 8); out.writeInt32LE(E, 12);
  v3.buf.copy(out, 16, 184, 184 + E * 524);
  for (let i = 0; i < N; i++) {
    const o = 16 + E * 524 + i * 40;
    out.writeUInt32LE(F.buttons[i], o);
    ['x', 'y', 'z', 'pitch', 'yaw', 'roll', 'vx', 'vy', 'vz'].forEach((k, j) => out.writeFloatLE(F[k][i], o + 4 + j * 4));
  }
  const r2 = K.parse(ab(out), v3.name);
  ok(r2.v2 && r2.n === N && r2.events.length === E, 'v2 rebuild: parsed as v2');
  ok(r2.frames.x[N - 1] === F.x[N - 1] && r2.frames.vz[7] === F.vz[7] && r2.frames.yaw[N >> 1] === F.yaw[N >> 1], 'v2 rebuild: same frames');
  const R2 = K.analyze(r2);
  checkRun(v3.name + ' (as v2)', r2, R2);
  ok(R2.endI === v3.R.endI && R2.startI === v3.R.startI, 'v2 rebuild: same run range');
}

// ---------------- performance: a 12k-tick replay ----------------
if (v3) {
  const N0 = v3.rec.n, reps = Math.ceil(12000 / N0), E = v3.rec.events.length, fo = 184 + E * 524;
  const out = Buffer.alloc(fo + N0 * reps * 72);
  v3.buf.copy(out, 0, 0, fo); out.writeInt32LE(N0 * reps, 8);
  for (let r = 0; r < reps; r++) {
    v3.buf.copy(out, fo + r * N0 * 72, fo, fo + N0 * 72);
    for (let i = 0; i < N0; i++) { const o = fo + (r * N0 + i) * 72; out.writeUInt32LE(r * N0 + i + 1000, o + 44); }
  }
  const t0 = process.hrtime.bigint();
  const rec = K.parse(ab(out), 'long.rec'), R = K.analyze(rec), s = K.summarize(R);
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  console.log(`long replay: ${rec.n} frames analysed in ${ms.toFixed(0)} ms`);
  ok(ms < 3000, 'long replay analysis time ' + ms.toFixed(0) + ' ms');
  const nan = []; finiteDeep(s, 'summary', nan); ok(!nan.length, 'long replay summary ' + nan.join(', '));
}

console.log(`${checks - fails}/${checks} checks passed`);
if (fails) { console.log(`ENGINE TEST FAILED (${fails})`); process.exit(1); }
console.log('ENGINE TEST OK');
