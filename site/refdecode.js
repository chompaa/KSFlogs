/* decoder for the compact reference set in refdata_raw.js */
(function () {
  const raw = window.KSF_REF_RAW || { runs: '', recs: '' };
  const runs = [], recs = {}, stage = {};
  for (const block of raw.runs.split(';')) {
    if (!block) continue;
    const [map, zid, list] = block.split('~');
    stage[zid] = map;
    for (const r of list.split('^')) {
      const p = r.split('|'); if (p.length < 17) continue;
      const opt = (v, d) => v === '' ? null : +v / d;
      const s = { ticks: +p[4], sync: +p[5] / 1000, acc: +p[6] / 1000, airEff: opt(p[7], 1000), angDev: opt(p[8], 1000), yaw: opt(p[9], 1000),
        avg: +p[10], boards: +p[11], impMed: opt(p[12], 1), slams: +p[13], lostE: +p[14], dead: +p[15], zones: p[16].split(':').map(z => [+z]) };
      runs.push({ map, rank: +p[0], player: p[1], time: +p[2], file: `replay_css_${zid}_0_${p[3]}.rec`, s });
    }
  }
  for (const block of (raw.recs || '').split(';')) { if (!block) continue; const [map, t] = block.split('~'); if (t) recs[map] = t.split(',').map(Number); }
  window.KSF_REF = { runs, recs, stage };
})();
