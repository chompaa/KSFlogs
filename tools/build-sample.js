// Regenerate site/sample.js (the bundled demo replay) from samples/
const fs = require('fs'), path = require('path');
const name = 'replay_css_3737_0_712551_1797295436.rec', b = fs.readFileSync(path.join(__dirname, '..', 'samples', name));
const meta = { name, map: 'surf_lovetunnel', player: '.x', steam: 'STEAM_0:0:17175006', rank: '#1 (WR)', listed: '43.827', url: 'https://ksf.surf/replays/surf_lovetunnel/' + name };
fs.writeFileSync(path.join(__dirname, '..', 'site', 'sample.js'), 'window.KSF_SAMPLE=' + JSON.stringify(Object.assign(meta, { b64: b.toString('base64') })) + ';\n');
