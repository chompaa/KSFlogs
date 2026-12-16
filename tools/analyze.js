// Analyse a .rec from the command line: node tools/analyze.js path/to/replay.rec [--staged]
const K = require('../site/engine.js'), fs = require('fs'), path = require('path');
const file = process.argv[2]; if (!file) { console.error('usage: node tools/analyze.js replay.rec [--staged]'); process.exit(1); }
const b = fs.readFileSync(file);
const rec = K.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.length), path.basename(file));
const R = K.analyze(rec, { linear: process.argv.includes('--staged') ? false : null });
console.log(JSON.stringify({ frames: rec.n, version: rec.header.version, zones: R.stages.map(z => [z.name, (z.b - z.a) * 0.015]), summary: K.summarize(R) }, null, 2));
