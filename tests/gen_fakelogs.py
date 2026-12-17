# Deterministic synthetic /api/logs payload with a realistic shape: ~9,500 logs, Zipf-distributed over maps (top map ~250
# logs) and players (top player ~600 logs), real map/player IDs, zone counts matching each map, current summary version.
# Usage: python3 tests/gen_fakelogs.py [out.json] [n]
import json, os, random, re, sys
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
def gen(n=9500, seed=7):
    rnd = random.Random(seed)
    raw = re.search(r'KSF_MAPS_RAW\s*=\s*"([^"]*)"', open(os.path.join(ROOT, 'site/maps.js')).read()).group(1)
    maps = []
    for row in raw.split(';'):
        p = row.split(',')
        if len(p) < 9: continue
        mid, name, lin, tier, cps, _, mv, comp, wr = p[:9]
        if not float(wr or 0) > 0: continue
        maps.append(dict(id=int(mid), name=name, cps=max(1, int(cps)), wr=float(wr), comp=int(comp or 0)))
    maps.sort(key=lambda m: -m['comp'])
    ids = open(os.path.join(ROOT, 'site/ids.js')).read()
    pl = json.loads('"' + re.search(r'players:\s*"((?:[^"\\]|\\.)*)"', ids).group(1) + '"')
    pids = [int(l.split('\t')[0]) for l in pl.split('\n') if l.strip()]
    rnd.shuffle(pids); pids = pids[:3000]
    mw = [1 / (i + 1) ** 0.6 for i in range(len(maps))]; pw = [1 / (i + 1) ** 0.85 for i in range(len(pids))]
    logs, seen = [], set()
    for i in range(n):
        m = rnd.choices(maps, mw)[0]; pid = rnd.choices(pids, pw)[0]
        skill = rnd.random()
        time = round(m['wr'] * (1 + 0.002 + rnd.expovariate(6) * (1.2 - skill)), 3)
        ticks = int(time / 0.015)
        w = [rnd.uniform(0.6, 1.4) for _ in range(m['cps'])]; sw = sum(w)
        zones = [[int(ticks * x / sw), rnd.randint(300, 3500)] for x in w]
        f = f"replay_css_{m['id']}_0_{pid}_{1700000000 + i * 97}.rec"
        if f in seen: continue
        seen.add(f)
        s = dict(v=4, ux=0, uxMax=5, ticks=ticks, maxvel=3500, sync=round(0.7 + 0.25 * skill * rnd.random(), 4), acc=round(0.5 + 0.4 * rnd.random(), 4),
                 airEff=round(0.4 + 0.5 * rnd.random(), 4), airNet=round(0.3 + 0.6 * rnd.random(), 4), angDev=round(0.3 + rnd.random(), 3), yaw=round(0.8 + 0.4 * rnd.random(), 3),
                 avg=rnd.randint(1500, 3500), top=rnd.randint(2500, 3400), boards=rnd.randint(5, 60), impMed=round(rnd.uniform(1, 6), 1), slams=rnd.randint(0, 8),
                 lostE=rnd.randint(2000, 30000), dead=rnd.randint(0, 9), zones=zones)
        logs.append(dict(id=i + 1, file=f, map=m['name'], time=time, v=1, s=s))
    return dict(logs=logs, next=None)
if __name__ == '__main__':
    out = sys.argv[1] if len(sys.argv) > 1 else '/tmp/perf_logs.json'
    d = gen(int(sys.argv[2]) if len(sys.argv) > 2 else 9500)
    json.dump(d, open(out, 'w'), separators=(',', ':'))
    import collections
    L = d['logs']; print(out, len(L), 'logs', os.path.getsize(out), 'bytes',
        'top maps', collections.Counter(x['map'] for x in L).most_common(2), 'top players', collections.Counter(x['file'].split('_')[4] for x in L).most_common(2))
