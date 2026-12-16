// Rebuild site/refdata_raw.js from the scraped text dumps in data/ (p*.txt = runs, r*.txt = leaderboard times)
const fs = require('fs'), path = require('path'), dir = path.join(__dirname, '..', 'data');
const pick = re => fs.readdirSync(dir).filter(f => re.test(f)).sort().map(f => fs.readFileSync(path.join(dir, f), 'utf8').trim()).join(';');
const runs = pick(/^p\d+\.txt$/), recs = pick(/^r\d+\.txt$/);
fs.writeFileSync(path.join(__dirname, '..', 'site', 'refdata_raw.js'), '/* ksf.surf record replays analysed by KSFlogs: map~zoneId~rank|player|time|playerID_date|ticks|sync|acc|airEff|angDev|yaw(x1000)|avg|boards|impMed|slams|lostE(k)|dead|zone ticks */\nwindow.KSF_REF_RAW=' + JSON.stringify({ runs, recs }) + ';\n');
console.log('map blocks', runs.split(';').length);
