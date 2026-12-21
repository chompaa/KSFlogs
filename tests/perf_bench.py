# Load-time benchmark with a realistic ~9,500-log dataset (tests/gen_fakelogs.py) served from a mocked API.
# Run: THREE_JS=... JSZIP_JS=... python3 tests/perf_bench.py [runs]
# Prints, per page: cold time-to-content (navigation start -> the render after all logs have loaded) and the warm
# in-app render time (hash change -> render + layout, caches as the app keeps them), the median of [runs] runs.
# Then: render time of the 2nd visit to each page, and JS heap growth across 50 in-app page navigations.
import asyncio, json, os, statistics, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from playwright.async_api import async_playwright
import clickall as C
import gen_fakelogs
C.SITE = os.environ.get('SITE_DIR', C.SITE)  # e.g. a git archive of another commit, for before/after numbers

DATA = gen_fakelogs.gen(int(os.environ.get('FAKE_N', '9500')))
LOGS = DATA['logs']
PAGE = 5000  # the API pages /api/logs like this
CDN_DELAY = float(os.environ.get('CDN_DELAY_MS', '150')) / 1000  # simulated CDN latency for three.js / jszip
BIG_PLAYER = 'STEAM_0:0:509936386'  # ~630 logs in the synthetic set
BIG_MAP = 'surf_mesa_fixed'         # ~256 logs
PAGES = [('home', '#home'), ('maps', '#maps'), ('rankings', '#players'), ('profile', '#player/' + BIG_PLAYER),
         ('logs', '#library'), ('map', '#map/' + BIG_MAP)]
stats = {'cdn': 0}

async def route(r):
    u = r.request.url
    if u.endswith('/config.js'): return await r.fulfill(body="window.KSF_CONFIG={api:'https://fake.api'};", content_type='application/javascript')
    if u.startswith('https://fake.api/api/logs'):
        from urllib.parse import urlparse, parse_qs
        q = parse_qs(urlparse(u).query); after = int(q.get('after', ['0'])[0])
        chunk = [x for x in LOGS if x['id'] > after][:PAGE]
        nxt = chunk[-1]['id'] if len(chunk) == PAGE else None
        return await r.fulfill(body=json.dumps({'logs': chunk, 'next': nxt}), content_type='application/json', headers={'Access-Control-Allow-Origin': '*'})
    if u.startswith('https://fake.api/api/maps'): return await r.fulfill(body='{"maps":{}}', content_type='application/json', headers={'Access-Control-Allow-Origin': '*'})
    if u.startswith('https://fake.api/'): return await r.fulfill(status=404, body='{}', headers={'Access-Control-Allow-Origin': '*'})
    if u.endswith('three.min.js') or u.endswith('jszip.min.js'):
        stats['cdn'] += 1; await asyncio.sleep(CDN_DELAY)
    return await C.route(r)

# app.js keeps its functions in a block scope, so the benchmark watches the DOM: time-to-content is the first frame
# after #content is rewritten once #dbInfo shows the full log count (the render that uses all logs).
HOOK = """
addEventListener('DOMContentLoaded', () => {
  let ready = 0;
  const done = () => requestAnimationFrame(() => { if (!window.__ttc) window.__ttc = performance.now(); });
  new MutationObserver(() => { if (!ready && / logs · /.test(document.querySelector('#dbInfo').textContent)) ready = 1; }).observe(document.querySelector('#dbInfo'), { childList: true, characterData: true, subtree: true });
  new MutationObserver(() => { if (ready) done(); }).observe(document.querySelector('#content'), { childList: true });
});
"""
# in-app navigation: hash change -> #content rewritten -> next frame
WARM = """h => new Promise(res => { if (location.hash === h) return res(-1); const t = performance.now(), c = document.querySelector('#content');
  const mo = new MutationObserver(() => { mo.disconnect(); requestAnimationFrame(() => res(performance.now() - t)); }); mo.observe(c, { childList: true });
  location.hash = h; })"""

async def main():
    runs = int(sys.argv[1]) if len(sys.argv) > 1 else 3
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--enable-precise-memory-info', '--js-flags=--expose-gc'])
        errs = []; cold = {k: [] for k, _ in PAGES}; warm = {k: [] for k, _ in PAGES}; again = {k: [] for k, _ in PAGES}; scripts = []
        for i in range(runs):
            for k, h in PAGES:
                ctx = await b.new_context(viewport={'width': 1400, 'height': 900}); pg = await ctx.new_page()
                pg.on('pageerror', lambda e: errs.append(str(e)))
                await ctx.route('**/*', route); await pg.add_init_script(HOOK)
                stats['cdn'] = 0
                await pg.goto(C.BASE + 'index.html' + h)
                await pg.wait_for_function('window.__ttc', timeout=180000)
                cold[k].append(await pg.evaluate('window.__ttc'))
                if k == 'home': scripts.append(await pg.evaluate("performance.getEntriesByType('navigation')[0].domContentLoadedEventEnd") ); scripts.append(stats['cdn'])
                # warm: render this page again from another page, with the app's caches as they are after load
                await pg.evaluate(WARM, '#about'); warm[k].append(await pg.evaluate(WARM, h))
                await pg.evaluate(WARM, '#about'); again[k].append(await pg.evaluate(WARM, h))
                await ctx.close()
        print(f'dataset: {len(LOGS)} logs, {len(json.dumps(DATA)) // 1024} KB; CDN latency {CDN_DELAY * 1000:.0f} ms; median of {runs} runs')
        print(f"DOMContentLoaded (home): {statistics.median(scripts[0::2]):.0f} ms; CDN scripts requested on home: {scripts[1]}")
        print(f"{'page':10s} {'cold TTC ms':>12s} {'warm ms':>9s} {'again ms':>9s}")
        for k, _ in PAGES:
            print(f"{k:10s} {statistics.median(cold[k]):12.0f} {statistics.median(warm[k]):9.0f} {statistics.median(again[k]):9.0f}")
        # memory across 50 navigations
        ctx = await b.new_context(viewport={'width': 1400, 'height': 900}); pg = await ctx.new_page()
        pg.on('pageerror', lambda e: errs.append(str(e)))
        await ctx.route('**/*', route); await pg.add_init_script(HOOK)
        await pg.goto(C.BASE + 'index.html#home'); await pg.wait_for_function('window.__ttc', timeout=180000)
        heap = "() => { if (window.gc) gc(); return performance.memory.usedJSHeapSize / 1048576; }"
        seq = [h for _, h in PAGES] + ['#maps/t3', '#players/sync/staged', '#map/surf_aircontrol_ksf', '#about']
        for h in seq: await pg.evaluate(WARM, h)  # warm every cache once
        h0 = await pg.evaluate(heap); nodes0 = await pg.evaluate('document.getElementsByTagName("*").length')
        t = time.time()
        for i in range(50):
            await pg.evaluate(WARM, seq[i % len(seq)])
        dt = time.time() - t
        h1 = await pg.evaluate(heap)
        print(f'memory: JS heap {h0:.1f} MB -> {h1:.1f} MB after 50 navigations ({h1 - h0:+.1f} MB), {dt:.1f} s total')
        print('ERRORS', errs)
        await b.close()

if __name__ == "__main__": asyncio.run(main())
