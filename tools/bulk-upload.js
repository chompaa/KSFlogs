// Bulk-import a folder of KSF .rec replays into the KSFlogs API.
//
//   KSF_API=https://ksflogs-api.<you>.workers.dev KSF_ADMIN_TOKEN=... node tools/bulk-upload.js /path/to/recs
//
// Options:
//   --concurrency 6     parallel uploads (default 6)
//   --dry-run           analyse everything, upload nothing
//   --update            re-analyse every replay and send only the new summary for logs already stored
//                       (needed after the analysis engine changes); replays not stored yet are uploaded
//   --state file.txt    where finished files are remembered (default: <folder>/.ksflogs-uploaded.txt)
//
// Every replay is analysed here with the same engine the site uses, then sent with its summary.
// Finished files are appended to the state file, so the import can be stopped and restarted at any time.
// Uploads made with KSF_ADMIN_TOKEN are stored as verified and count in rankings.
const fs = require('fs'), path = require('path');
const K = require('../site/engine.js');

const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf('--' + name); return i >= 0 ? args[i + 1] : def; };
const folder = args.find(a => !a.startsWith('--') && !/^\d+$/.test(a) && a !== opt('state'));
if (!folder) { console.error('usage: KSF_API=... KSF_ADMIN_TOKEN=... node tools/bulk-upload.js <folder> [--concurrency 6] [--dry-run]'); process.exit(1); }
const API = (process.env.KSF_API || '').replace(/\/+$/, ''), TOKEN = process.env.KSF_ADMIN_TOKEN || '';
const UPDATE = args.includes('--update');
const DRY = args.includes('--dry-run'), CONC = Math.max(1, +opt('concurrency', 6));
if (!API && !DRY) { console.error('Set KSF_API to the deployed API address (or use --dry-run).'); process.exit(1); }
if (!TOKEN && !DRY) console.warn('No KSF_ADMIN_TOKEN set: uploads will be stored as unverified.');
if (UPDATE && !TOKEN) { console.error('--update needs KSF_ADMIN_TOKEN.'); process.exit(1); }

// map + player tables, loaded the same way the browser does
global.window = {};
for (const f of ['maps.js', 'ids.js']) new Function('window', fs.readFileSync(path.join(__dirname, '../site', f), 'utf8'))(global.window);
const MAPS = new Map();
for (const row of window.KSF_MAPS_RAW.split(';')) { const p = row.split(','); if (p.length >= 9) MAPS.set(p[1], { name: p[1], linear: p[2] === '1', maxvel: +p[6] || 3500 }); }
const MAP_BY_ID = window.KSF_IDS.maps;
const NAME = /^replay_css_(\d+)_(\d+)_(\d+)_(\d+)\.rec$/;

function* walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) yield* walk(p); else if (NAME.test(e.name)) yield p;
  }
}

const statePath = opt('state', path.join(folder, UPDATE ? `.ksflogs-updated-v${K.SUMMARY_VERSION}.txt` : '.ksflogs-uploaded.txt'));
const done = new Set(fs.existsSync(statePath) ? fs.readFileSync(statePath, 'utf8').split('\n').filter(Boolean) : []);
const stateOut = DRY ? null : fs.createWriteStream(statePath, { flags: 'a' });
const failLog = DRY ? null : fs.createWriteStream(path.join(path.dirname(statePath), '.ksflogs-failed.txt'), { flags: 'a' });

const files = [...walk(folder)];
const todo = files.filter(f => !done.has(path.basename(f)));
console.log(`${files.length.toLocaleString()} replays found, ${(files.length - todo.length).toLocaleString()} already uploaded, ${todo.length.toLocaleString()} to go.`);

const stats = { stored: 0, verified: 0, exists: 0, skipped: 0, failed: 0 };
const t0 = Date.now();
let n = 0;

function analyse(file) {
  const name = path.basename(file), m = NAME.exec(name);
  const mapName = MAP_BY_ID[+m[1]], map = MAPS.get(mapName);
  if (!map) throw new Error('unknown map ID ' + m[1]);
  if (+m[2] !== 0) return { skip: 'stage/bonus replay' };
  const b = fs.readFileSync(file);
  const rec = K.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.length), name);
  if (rec.n < 2) throw new Error('no frames');
  const R = K.analyze(rec, { linear: map.linear, maxvel: map.maxvel });
  const s = K.summarize(R);
  return { name, bytes: b, meta: { map: map.name, time: s.ticks * 0.015, ticks: s.ticks, summary: s } };
}

async function send(job, tries = 4) {
  for (let i = 1; ; i++) {
    try {
      if (UPDATE) {
        const u = await fetch(`${API}/api/logs/${encodeURIComponent(job.name)}/meta`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + TOKEN }, body: JSON.stringify(job.meta) });
        if (u.status >= 500 || u.status === 429) throw new Error('HTTP ' + u.status);
        if (u.ok) return { status: 'updated' };
        if (u.status !== 404) { const j = await u.json().catch(() => ({})); return { error: j.error || 'HTTP ' + u.status }; }
        // not stored yet: fall through to a normal upload
      }
      const fd = new FormData();
      fd.append('rec', new Blob([job.bytes], { type: 'application/octet-stream' }), job.name);
      fd.append('meta', JSON.stringify(job.meta));
      const r = await fetch(`${API}/api/logs/${encodeURIComponent(job.name)}`, { method: 'POST', body: fd, headers: TOKEN ? { Authorization: 'Bearer ' + TOKEN } : {} });
      const j = await r.json().catch(() => ({}));
      if (r.status >= 500 || r.status === 429) throw new Error(j.error || 'HTTP ' + r.status);
      if (!r.ok) return { error: j.error || 'HTTP ' + r.status };
      return j;
    } catch (e) {
      if (i >= tries) return { error: e.message };
      await new Promise(res => setTimeout(res, 1000 * 2 ** i));
    }
  }
}

function progress() {
  const secs = (Date.now() - t0) / 1000, rate = n / Math.max(1, secs), left = (todo.length - n) / Math.max(rate, 1e-9);
  process.stdout.write(`\r${n.toLocaleString()}/${todo.length.toLocaleString()}  stored ${stats.stored} (verified ${stats.verified})${UPDATE ? `  re-analysed ${stats.updated || 0}` : ''}  existed ${stats.exists}  skipped ${stats.skipped}  failed ${stats.failed}  ${rate.toFixed(1)}/s  ~${Math.round(left / 60)} min left   `);
}

(async () => {
  const inflight = new Set();
  for (const file of todo) {
    let job;
    try { job = analyse(file); }
    catch (e) { stats.failed++; n++; failLog && failLog.write(`${path.basename(file)}\t${e.message}\n`); continue; }
    if (job.skip) { stats.skipped++; n++; stateOut && stateOut.write(path.basename(file) + '\n'); continue; }
    if (DRY) { stats.stored++; n++; if (n % 50 === 0) progress(); continue; }
    while (inflight.size >= CONC) await Promise.race(inflight);
    const p = send(job).then(j => {
      n++;
      if (j.error) { stats.failed++; failLog.write(`${job.name}\t${j.error}\n`); }
      else { if (j.status === 'exists') stats.exists++; else if (j.status === 'updated') stats.updated = (stats.updated || 0) + 1; else stats.stored++; if (j.verified || j.status === 'verified') stats.verified++; stateOut.write(job.name + '\n'); }
      if (n % 20 === 0) progress();
    }).finally(() => inflight.delete(p));
    inflight.add(p);
  }
  await Promise.allSettled([...inflight]);
  progress(); console.log('\nDone.' + (stats.failed ? ` Failures are listed in ${path.join(path.dirname(statePath), '.ksflogs-failed.txt')}; run again to retry them.` : ''));
  // failed files aren't in the state file, so a rerun retries them
})();
