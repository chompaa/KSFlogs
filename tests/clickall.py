import re
# Click-through test: every view x tab, every page, link, menu and filter. Run: pip install playwright && playwright install chromium && python3 tests/clickall.py
import asyncio, sys, json
from playwright.async_api import async_playwright
import os
ROOT=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SITE=os.path.join(ROOT,'site')
VEND={'three.min.js':os.environ.get('THREE_JS','node_modules/three/build/three.min.js'),'jszip.min.js':os.environ.get('JSZIP_JS','node_modules/jszip/dist/jszip.min.js')}
BASE='http://ksflogs.test/'
errors=[]; problems=[]
async def route(r):
    u=r.request.url
    for k,v in VEND.items():
        if u.endswith(k): return await r.fulfill(path=v, content_type='application/javascript')
    if u.startswith(BASE):
        path=u[len(BASE):].split('?')[0].split('#')[0] or 'index.html'
        import os
        fp=os.path.join(SITE,path)
        if os.path.isfile(fp):
            ct='text/html' if fp.endswith('.html') else 'application/javascript' if fp.endswith('.js') else 'application/json' if fp.endswith('.json') else 'application/octet-stream'
            return await r.fulfill(path=fp, content_type=ct)
        return await r.fulfill(status=404, body='nf')
    return await r.abort()
async def main():
    async with async_playwright() as p:
        b=await p.chromium.launch(args=['--use-gl=swiftshader','--enable-unsafe-swiftshader'])
        pg=await b.new_page(viewport={'width':1400,'height':900})
        pg.on('pageerror', lambda e: errors.append(str(e)))
        pg.on('console', lambda m: m.type=='error' and 'Failed to load resource' not in m.text and errors.append('console: '+m.text))
        await pg.route('**/*', route)
        async def check(label):
            t=await pg.evaluate("""()=>{const c=document.querySelector('#content');return {txt:c.innerText.slice(0,200),err:/Error\\n/.test(c.innerText)||c.innerText.includes('TypeError')||c.innerText.includes('ReferenceError'),len:c.innerText.length,hash:location.hash}}""")
            if t['err'] or t['len']<40: problems.append((label,t))
            return t
        await pg.goto(BASE+'index.html'); await pg.wait_for_timeout(1500)
        r=await check('home'); print('HOME', r['hash'], r['txt'][:80].replace('\n',' / '))
        cards=await pg.evaluate("document.querySelectorAll('.hcard').length"); rowsN=await pg.evaluate("document.querySelectorAll('.hcard .hrow').length"); print('HOME CARDS', cards, rowsN)
        if cards<10 or rowsN<20: problems.append(('home cards',cards,rowsN))
        await pg.click('.hcard a.hmore'); await pg.wait_for_timeout(400); r=await check('view more'); print('VIEW MORE ->', r['hash'])
        await pg.click('a[href="#home"]'); await pg.wait_for_timeout(400)
        await pg.click('.hcard a.plink'); await pg.wait_for_timeout(400); r=await check('card player'); print('CARD PLAYER ->', r['hash'])
        await pg.goto(BASE+'index.html#map/surf_mesa_fixed'); await pg.wait_for_timeout(1200)
        n=await pg.evaluate("document.querySelectorAll('.mbt tbody tr').length"); ch=await pg.evaluate("document.querySelectorAll('.mbt .chip').length"); print('MAP ROWS', n, 'CHIPS', ch)
        if n<3 or ch<9: problems.append(('map table',n,ch))
        await pg.hover('.mbt .chip'); await pg.wait_for_timeout(150); print('CHIP TIP', (await pg.evaluate("document.querySelector('#gtip').innerText")).replace('\n',' / '))
        await pg.click('.mbdd'); await pg.click('#menu div[data-k="1"]'); await pg.wait_for_timeout(300); await check('map sort skill')
        await pg.click('.mbdd >> nth=1'); await pg.click('#menu div[data-k="1"]'); await pg.wait_for_timeout(300); r=await check('map all logs')
        await pg.click('.mbt a.plink'); await pg.wait_for_timeout(300); r=await check('map name'); print('MAP NAME ->', r['hash'])
        await pg.go_back(); await pg.wait_for_timeout(300); await pg.click('.mbt a.pprof'); await pg.wait_for_timeout(300); r=await check('map profile'); print('MAP PROFILE ->', r['hash'])
        await pg.goto(BASE+'index.html#map/surf_lovetunnel/STEAM_0:0:17175006'); await pg.wait_for_timeout(1200)
        await pg.click('.abar a[data-to="replay"]'); await pg.wait_for_timeout(1500); r=await check('breakdown replay'); print('BREAKDOWN REPLAY ->', r['hash'])
        if not await pg.query_selector('#rv-play') or not await pg.query_selector('.tl-cv'): problems.append(('replay+timeline missing',''))
        await pg.click('#rv-play'); await pg.wait_for_timeout(800); cur=await pg.evaluate("document.querySelector('#rv-slider').value"); print('PLAYED TO TICK', cur)
        await pg.goto(BASE+'index.html#map/surf_lovetunnel/STEAM_0:0:17175006'); await pg.wait_for_timeout(1000)
        await pg.click('.abar a[data-to="timelines"]'); await pg.wait_for_timeout(1200); r=await check('breakdown timeline'); print('BREAKDOWN TL ->', r['hash'])
        await pg.goto(BASE+'index.html#map/surf_kloakk'); await pg.wait_for_timeout(1000); await pg.click('.mbt a.plink'); await pg.wait_for_timeout(600)
        print('NO-REC BAR:', (await pg.evaluate("document.querySelector('.abar').innerText"))[:120].replace('\n',' '))
        await pg.goto(BASE+'index.html'); await pg.wait_for_timeout(1200)
        if 'Latest logs' not in (await pg.evaluate("document.querySelector('#content').innerText")): problems.append(('home content',''))
        if await pg.evaluate("getComputedStyle(document.querySelector('#rep')).display")!='none': problems.append(('home shows report chrome',''))
        await pg.fill('#hq','kusche'); await pg.wait_for_timeout(200)
        vis=await pg.evaluate("getComputedStyle(document.querySelector('#sugg')).display+' '+document.querySelector('#sugg').getBoundingClientRect().top")
        print('HERO SUGG', vis); await pg.press('#hq','Enter'); await pg.wait_for_timeout(400); print('HERO SEARCH ->', await pg.evaluate('location.hash'))
        await pg.click('a[href="#home"]'); await pg.wait_for_timeout(400)
        await pg.goto(BASE+'index.html#tables-summary'); await pg.wait_for_timeout(1000); r=await check('report hash w/o log'); print('EMPTY REPORT ->', r['hash'])
        await pg.goto(BASE+'index.html#map/surf_lovetunnel'); await pg.wait_for_timeout(1000)
        await pg.click('a[data-openfile]'); await pg.wait_for_timeout(1500); r=await check('lovetunnel from map'); print('LT FROM MAP ->', r['hash'])
        await pg.click('a[href="#home"]'); await pg.wait_for_timeout(400)
        await pg.set_input_files('#fileA', os.path.join(ROOT,'samples')+'/replay_css_3737_0_712551_1797295436.rec'); await pg.wait_for_timeout(1500)
        r=await check('upload from home'); print('UPLOAD ->', r['hash'])
        await pg.goto(BASE+'index.html?rec=replay_css_3737_0_712551_1797295436.rec'); await pg.wait_for_timeout(1500); r=await check('share link'); print('SHARE ->', r['hash'])
        # a shared replay link must still open the replay when something re-renders while the run is loading
        await pg.goto(BASE+'index.html?rec=replay_css_3737_0_712551_1797295436.rec#replay', wait_until='commit')
        for _ in range(6):
            try: await pg.evaluate("dispatchEvent(new HashChangeEvent('hashchange'))")
            except Exception: pass
            await pg.wait_for_timeout(60)
        await pg.wait_for_timeout(2500)
        h=await pg.evaluate('location.hash'); print('SHARE #replay ->', h)
        if h.split('/')[2:3]!=['replay'] or not await pg.query_selector('#rv-play'): problems.append(('shared replay link lost its page',h))
        await pg.goto(BASE+'index.html?rec=replay_css_3737_0_712551_1797295436.rec'); await pg.wait_for_timeout(1500)
        views=['tables','timelines','events','queries']; types=['summary','gained','lost','strafes','ramps','angles','losses','resources','inputs']
        # click every view x type via the real buttons
        for v in views:
            await pg.click(f'#viewTabs .itab[data-k="{v}"]'); await pg.wait_for_timeout(150)
            if v=='queries': await check('queries'); continue
            for t in types:
                await pg.click(f'#typeTabs .ttab[data-k="{t}"]'); await pg.wait_for_timeout(200)
                r=await check(f'{v}/{t}')
                if not re.match(r'^#log/[^/]+\.rec/'+v+'-'+t+'(/|$)', r['hash']): problems.append((f'{v}/{t} hash',r['hash']))
                if v=='timelines':
                    n=await pg.evaluate("document.querySelectorAll('.tl-names > div').length")
                    if n<3: problems.append((f'{v}/{t} timeline rows',n))
                if v=='events':
                    n=await pg.evaluate("document.querySelectorAll('#ev-b tr').length")
                    if n<1: problems.append((f'{v}/{t} events rows',n))
        # segments via dropdown
        await pg.click('#viewTabs .itab[data-k="tables"]'); await pg.click('#typeTabs .ttab[data-k="summary"]')
        await pg.click('#zoneSel'); await pg.wait_for_timeout(100)
        items=await pg.evaluate("document.querySelectorAll('#menu div').length")
        if items<2: problems.append(('zone menu items',items))
        await pg.click('#menu div[data-k="1"]'); await pg.wait_for_timeout(200); await check('segment 1')
        await pg.click('#fSeg'); await pg.click('#menu div[data-k="0"]'); await pg.wait_for_timeout(200)
        # sortable header click + row click on summary zones
        await pg.click('#t-z th[data-k="2"]'); await pg.click('#t-z tbody tr'); await pg.wait_for_timeout(200); await check('zone row click')
        await pg.click('#segRow span[data-i="0"]'); await pg.wait_for_timeout(150)
        # tooltip
        await pg.hover('#t-p .parse'); await pg.wait_for_timeout(100)
        tip=await pg.evaluate("getComputedStyle(document.querySelector('#gtip')).display+' | '+document.querySelector('#gtip').innerText")
        if 'parses' not in tip: problems.append(('tooltip',tip))
        print('TOOLTIP:',tip.replace('\n',' / '))
        # modes
        for m in ['compare','rankings','replay','analyze']:
            await pg.click(f'#modeTabs .itab[data-k="{m}"]'); await pg.wait_for_timeout(600); await check('mode '+m)
        await pg.click('#modeTabs .itab[data-k="replay"]'); await pg.wait_for_timeout(500)
        await pg.click('#rv-play'); await pg.wait_for_timeout(600); await pg.click('#rv-play')
        for c in ['pov','orbit','top','chase']: await pg.click(f'[data-cam="{c}"]')
        await pg.select_option('#rv-speed','2')
        await pg.click('.tl-cv', position={'x':300,'y':50}); await check('replay seek')
        # events row -> replay
        await pg.goto(BASE+'index.html?rec=replay_css_3737_0_712551_1797295436.rec#events-summary'); await pg.wait_for_timeout(1200)
        await pg.click('#ev-f [data-t="Press"]'); await pg.click('#ev-b tr td:nth-child(3)'); await pg.wait_for_timeout(500)
        if not (await pg.evaluate('location.hash')).split('/')[2:3]==['replay']: problems.append(('events row->replay', await pg.evaluate('location.hash')))
        # boss menu, player name, X
        await pg.click('#modeTabs .itab[data-k="analyze"]')
        await pg.click('#boss'); await pg.wait_for_timeout(100); await pg.click('#menu div[data-k="0"]'); await pg.wait_for_timeout(500)
        r=await check('boss->map page'); print('MAP PAGE', r['hash'])
        await pg.go_back(); await pg.wait_for_timeout(400)
        await pg.click('#pX'); await pg.wait_for_timeout(500); r=await check('X -> map'); print('X ->', r['hash'])
        await pg.go_back(); await pg.wait_for_timeout(400)
        await pg.click('#pName'); await pg.wait_for_timeout(500); r=await check('name -> profile'); print('NAME ->', r['hash'])
        # profile filters and links
        for sel in ['[data-set="pf.type"][data-val="linear"]','[data-set="pf.type"][data-val="staged"]','[data-set="pf.type"][data-val="all"]','[data-set="pf.tier"][data-val="3"]','[data-set="pf.tier"][data-val="0"]']:
            await pg.click(sel); await pg.wait_for_timeout(150); await check('profile '+sel)
        await pg.click('#content table a[href^="#map/"]'); await pg.wait_for_timeout(400); r=await check('profile -> breakdown'); print('BREAKDOWN', r['hash'])
        await pg.click('#content .big a[href^="#map/"]'); await pg.wait_for_timeout(400); r=await check('breakdown X'); print('BREAKDOWN X ->', r['hash'])
        # map page player link
        await pg.click('#content a.plink'); await pg.wait_for_timeout(400); r=await check('map -> breakdown'); print('->', r['hash'])
        # header nav
        for sel in ['.hlinks a[href="#players"]','.hlinks a[href="#maps"]','.hlinks a[href="#library"]','.nav a[href="#maps"]','.nav a[href="#players"]']:
            await pg.click(sel); await pg.wait_for_timeout(500); await check(sel)
        await pg.click('#navTiers'); await pg.click('#menu div[data-k="4"]'); await pg.wait_for_timeout(400); r=await check('tier menu'); print('TIER ->', r['hash'])
        for sel in ['[data-set="mf.type"][data-val="staged"]','[data-set="mf.logged"][data-val="false"]','[data-set="mf.tier"][data-val="0"]']:
            await pg.click(sel); await pg.wait_for_timeout(300); await check('maps '+sel)
        await pg.click('#t-maps th[data-k="4"]'); await pg.wait_for_timeout(200)
        await pg.click('.nav a[href="#players"]'); await pg.wait_for_timeout(400)
        for h in ['#players/sync/staged','#players/wrs/linear','#players/impMed/all','#players/logs/all']:
            await pg.goto(BASE+'index.html'+h); await pg.wait_for_timeout(900); await check('players '+h)
            n=await pg.evaluate("document.querySelectorAll('#t-pl tbody tr').length")
            if n<3: problems.append(('players board rows',h,n))
        await pg.click('.pills a[href="#players/acc/all"]'); await pg.wait_for_timeout(300); await check('players board pill')
        await pg.click('.pills a[href="#players/acc/staged"]'); await pg.wait_for_timeout(300); await check('players type pill')
        await pg.click('#t-pl th[data-k="3"]'); await pg.click('#t-pl a.plink'); await pg.wait_for_timeout(400); r=await check('players -> profile'); print('PL ->', r['hash'])
        # search: player + map + enter + button
        await pg.fill('#q','levi'); await pg.wait_for_timeout(150); await pg.click('#sugg [data-p]'); await pg.wait_for_timeout(400); print('SEARCH P ->', await pg.evaluate('location.hash'))
        await pg.fill('#q','surf_mesa'); await pg.press('#q','Enter'); await pg.wait_for_timeout(400); print('SEARCH ENTER ->', await pg.evaluate('location.hash'))
        await pg.fill('#q','lovetunnel'); await pg.click('#qbtn'); await pg.wait_for_timeout(400); print('SEARCH BTN ->', await pg.evaluate('location.hash'))
        # open report from map page (hosted log)
        await pg.click('a[data-openfile]'); await pg.wait_for_timeout(1500); r=await check('open report from board'); print('OPEN ->', r['hash'], (await pg.evaluate("document.querySelector('#rtitle').innerText"))[:90])
        # library open
        await pg.click('.hlinks a[href="#library"]'); await pg.wait_for_timeout(500); await pg.fill('#lgq', 'lovetunnel'); await pg.wait_for_timeout(800); await pg.click('#content a[data-openfile]'); await pg.wait_for_timeout(1500); r=await check('library open'); print('LIB ->', r['hash'])
        await pg.click('#shareLnk') if await pg.query_selector('#shareLnk') else problems.append(('no share link',''))
        # report Rankings mode link to player breakdown
        await pg.click('#modeTabs .itab[data-k="rankings"]'); await pg.wait_for_timeout(400); await pg.click('#content a.plink'); await pg.wait_for_timeout(400); print('RANK->', await pg.evaluate('location.hash'))
        # history: every report tab is a step, back/forward walk them, and a reload of any step shows the same run
        F='replay_css_3737_0_712551_1797295436.rec'
        await pg.goto(BASE+'index.html#log/'+F+'/tables-summary'); await pg.wait_for_timeout(1800)
        await pg.click('#modeTabs .itab[data-k="replay"]'); await pg.wait_for_timeout(900)
        await pg.click('a[href="#maps"] >> nth=0'); await pg.wait_for_timeout(500)
        steps=[await pg.evaluate('location.hash')]
        await pg.go_back(); await pg.wait_for_timeout(900); steps.append(await pg.evaluate('location.hash'))
        rv=bool(await pg.query_selector('#rv-play'))
        await pg.go_back(); await pg.wait_for_timeout(900); steps.append(await pg.evaluate('location.hash'))
        tb=await pg.evaluate("getComputedStyle(document.querySelector('#rep')).display")!='none'
        await pg.go_forward(); await pg.wait_for_timeout(900); steps.append(await pg.evaluate('location.hash'))
        await pg.reload(); await pg.wait_for_timeout(2000); rel=await pg.evaluate("(KSFDEBUG().S.A||{}).name"); rvr=bool(await pg.query_selector('#rv-play'))
        print('HISTORY', steps, rv, tb, rel, rvr, 'search=', await pg.evaluate('location.search'))
        if steps[0]!='#maps' or steps[1].split('/')[2:3]!=['replay'] or not rv or '/tables-summary' not in steps[2] or not tb or steps[3].split('/')[2:3]!=['replay'] or rel!=F or not rvr or await pg.evaluate('location.search'): problems.append(('history walk',steps,rv,tb,rel,rvr))
        # back button returns to report
        await pg.go_back(); await pg.wait_for_timeout(500); print('BACK ->', await pg.evaluate('location.hash'), await pg.evaluate("getComputedStyle(document.querySelector('#rep')).display"))
        # unknown routes
        for h in ['#map/surf_nonexistent','#player/999999','#map/surf_lovetunnel/999']:
            await pg.goto(BASE+'index.html'+h); await pg.wait_for_timeout(900); await check(h)
        if 'Unknown player' in await pg.evaluate("document.querySelector('#content').innerText"): problems.append(('shows Unknown player',''))
        # route aliases (fresh load, no log open) and the not-found page
        for h, want in [('#logs','#library'),('#rankings','#players'),('#upload','#uploads'),('#leaderboards/wrs/linear','#players/wrs/linear')]:
            await pg.goto(BASE+'index.html?x=1'+h); await pg.wait_for_timeout(900); r=await check('alias '+h)
            if r['hash']!=want: problems.append(('alias',h,r['hash']))
        await pg.goto(BASE+'index.html'+'#no-such-page'); await pg.wait_for_timeout(600)
        if 'Page not found' not in await pg.evaluate("document.querySelector('#content').innerText") or await pg.evaluate('location.hash')!='#no-such-page': problems.append(('notfound page',await pg.evaluate('location.hash')))
        # the players route prints its map type: must not inject markup
        await pg.goto(BASE+'index.html#players/perf/%3Cimg%20src%3Dx%20onerror%3Dwindow.__xss%3D1%3E'); await pg.wait_for_timeout(900)
        if await pg.evaluate("!!window.__xss || !!document.querySelector('#content img[src=\"x\"]')"): problems.append(('players type xss',''))
        # any-case map names, and #maps clears the tier filter
        await pg.goto(BASE+'index.html#map/SURF_MESA_FIXED'); await pg.wait_for_timeout(900)
        if await pg.evaluate("document.querySelectorAll('.mbt tbody tr').length")<3: problems.append(('uppercase map route',''))
        if await pg.evaluate("document.title")!='surf_mesa_fixed · KSFlogs': problems.append(('doc title',await pg.evaluate("document.title")))
        await pg.goto(BASE+'index.html#maps/t3'); await pg.wait_for_timeout(500); await pg.goto(BASE+'index.html#maps'); await pg.wait_for_timeout(500)
        if 'Tier 3' in await pg.evaluate("document.querySelector('#content .big').innerText"): problems.append(('#maps kept tier filter',''))
        # report links are real addresses (ctrl/middle-click work)
        await pg.goto(BASE+'index.html#map/surf_lovetunnel'); await pg.wait_for_timeout(900)
        href=await pg.evaluate("document.querySelector('a[data-openfile]').getAttribute('href')"); print('REPORT HREF', href)
        if not re.match(r'^#log/[^/]+\.rec/tables-summary', href): problems.append(('report link href',href))
        # keyboard: "/" focuses the home search, arrows + Enter pick a suggestion
        await pg.goto(BASE+'index.html#home'); await pg.wait_for_timeout(900); await pg.click('.hero h1') if await pg.query_selector('.hero h1') else None
        await pg.keyboard.press('/'); await pg.wait_for_timeout(100)
        if await pg.evaluate("document.activeElement && document.activeElement.id")!='hq': problems.append(('slash focus',await pg.evaluate("document.activeElement && document.activeElement.id")))
        await pg.keyboard.type('surf_mesa'); await pg.wait_for_timeout(200); await pg.keyboard.press('ArrowDown'); await pg.keyboard.press('ArrowDown')
        pick=await pg.evaluate("(document.querySelector('#sugg .on')||{}).dataset"); await pg.keyboard.press('Enter'); await pg.wait_for_timeout(500)
        print('ARROW PICK', pick, '->', await pg.evaluate('location.hash'))
        if not pick or not (await pg.evaluate('location.hash')).startswith('#map/'+(pick.get('m') or 'x')): problems.append(('arrow pick',pick,await pg.evaluate('location.hash')))
        await pg.keyboard.press('Escape')
        await pg.screenshot(path='last.png')
        await b.close()
    print('ERRORS', json.dumps(errors[:20], indent=1)); print('PROBLEMS', json.dumps(problems, indent=1, default=str))
if __name__=="__main__": asyncio.run(main())
