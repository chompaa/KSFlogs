// Analyse .rec replays from the command line: node tools/analyze.js path/to/replay.rec [more.rec ...] [--staged]
// Prints one JSON object per file (one file: the same output as before). Exits 1 if a file can't be read or
// parsed, 2 if a summary contains a non-finite number (NaN would poison stored logs and rankings).
const K = require('../site/engine.js'), fs = require('fs'), path = require('path');
const args = process.argv.slice(2), files = args.filter(a => !a.startsWith('--'));
if (!files.length) { console.error('usage: node tools/analyze.js replay.rec [more.rec ...] [--staged]'); process.exit(1); }
const nonFinite = (v, at, out) => {
  if (typeof v === 'number') { if (!Number.isFinite(v)) out.push(at); }
  else if (v && typeof v === 'object') for (const k of Object.keys(v)) nonFinite(v[k], at + '.' + k, out);
  return out;
};
let code = 0;
for (const file of files) {
  let out;
  try {
    const b = fs.readFileSync(file);
    const rec = K.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.length), path.basename(file));
    const R = K.analyze(rec, { linear: args.includes('--staged') ? false : null });
    out = { frames: rec.n, version: rec.header.version, zones: R.stages.map(z => [z.name, (z.b - z.a) * 0.015]), summary: K.summarize(R) };
  } catch (e) {
    console.error(file + ': ' + e.message);
    code = Math.max(code, 1);
    continue;
  }
  const bad = nonFinite(out.summary, 'summary', []);
  if (bad.length) { console.error(file + ': non-finite summary values: ' + bad.join(', ')); code = 2; }
  console.log(JSON.stringify(files.length > 1 ? Object.assign({ file }, out) : out, null, 2));
}
process.exit(code);
