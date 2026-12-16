# End-to-end upload test against a local API.
# Start the API first:  cd worker && npx wrangler d1 execute ksflogs --local --file schema.sql && npx wrangler dev --local --port 8787
# (worker/.dev.vars needs ADMIN_TOKEN=... and ALLOWED_ORIGINS=http://ksflogs.test)
# Usage: python3 tests/upload_test.py <folder with .rec/.zip files>
import asyncio, sys, os
from playwright.async_api import async_playwright
import clickall as C

API = 'http://localhost:8787'
C.BASE = 'http://localhost:8765/'  # same address space as the API, or Chrome blocks the calls

async def route(r):
    u = r.request.url
    if u.startswith(API):
        return await r.continue_()
    if '/config.js' in u:
        return await r.fulfill(body=f"window.KSF_CONFIG={{api:'{API}'}};", content_type='application/javascript')
    return await C.route(r)

async def text(pg, sel):
    return (await pg.evaluate(f"(document.querySelector('{sel}')||{{innerText:''}}).innerText")).replace('\n', ' | ')

async def main(folder):
    files = [os.path.join(folder, f) for f in sorted(os.listdir(folder))]
    errors = []
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--disable-features=LocalNetworkAccessChecks,PrivateNetworkAccessRespectPreflightResults,BlockInsecurePrivateNetworkRequests'])
        pg = await b.new_page(viewport={'width': 1300, 'height': 900})
        pg.on('pageerror', lambda e: errors.append(str(e)))
        await pg.route('**/*', route)
        await pg.goto(C.BASE + 'index.html#uploads'); await pg.wait_for_timeout(1200)
        await pg.set_input_files('#fileA', files)
        for _ in range(80):
            await pg.wait_for_timeout(500)
            if 'Finished' in await text(pg, '#upstat'):
                break
        print('STATUS:', await text(pg, '#upstat'))
        print('ROWS:\n' + await pg.evaluate("[...document.querySelectorAll('#content table tbody tr')].map(t=>t.innerText.replace(/\\t/g,' · ')).join('\\n')"))
        # the same files again: all duplicates
        await pg.set_input_files('#fileA', files[:3]); await pg.wait_for_timeout(2500)
        print('RERUN:', await text(pg, '#upstat'))
        # a fresh browser profile: everything must now come from the server
        ctx = await b.new_context(); pg2 = await ctx.new_page()
        pg2.on('pageerror', lambda e: errors.append(str(e)))
        await pg2.route('**/*', route)
        await pg2.goto(C.BASE + 'index.html#player/STEAM_0:0:17269471'); await pg2.wait_for_timeout(2500)
        print('NEW BROWSER, profile niyhM:', (await text(pg2, '#content'))[:300])
        await pg2.click('a[data-openfile][data-to="tables"]'); await pg2.wait_for_timeout(2500)
        print('OPENED FROM SERVER:', await pg2.evaluate('location.hash'), '|', (await text(pg2, '#rtitle'))[:120])
        await pg2.goto(C.BASE + 'index.html#map/surf_lovetunnel'); await pg2.wait_for_timeout(1500)
        print('LOVETUNNEL BOARD:', (await text(pg2, '#content'))[:400])
        await b.close()
    print('ERRORS', errors)

if __name__ == "__main__":
    asyncio.run(main(sys.argv[1]))
