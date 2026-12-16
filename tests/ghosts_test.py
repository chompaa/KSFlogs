# Adds extra bots to a replay and screenshots it. Usage: python3 tests/ghosts_test.py <rec> <rec> ...
import asyncio, sys
from playwright.async_api import async_playwright
import clickall as C
async def main(files):
    errors = []
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--use-gl=swiftshader', '--enable-unsafe-swiftshader']); pg = await b.new_page(viewport={'width': 1400, 'height': 950})
        pg.on('pageerror', lambda e: errors.append(str(e))); await pg.route('**/*', C.route)
        await pg.goto(C.BASE + 'index.html?rec=replay_css_3737_0_712551_1797295436.rec#replay'); await pg.wait_for_timeout(2000)
        await pg.set_input_files('#fileGhost', files); await pg.wait_for_timeout(1500)
        print('BOTS:', (await pg.evaluate("document.querySelector('#botbar').innerText")).replace('\n', ' '))
        await pg.evaluate("(()=>{const s=document.querySelector('#rv-slider');s.value=1500;s.dispatchEvent(new Event('input'))})()"); await pg.wait_for_timeout(300)
        print('HUD:', (await pg.evaluate("document.querySelector('#hud-g').innerText")).replace('\n', ' | '))
        await pg.screenshot(path='ghosts.png')
        await pg.click('[data-rmghost="0"]'); await pg.wait_for_timeout(800)
        print('AFTER REMOVE:', (await pg.evaluate("document.querySelector('#botbar').innerText")).replace('\n', ' '))
        await pg.click('#addGhost'); await pg.wait_for_timeout(200); print('ADD MENU:', (await pg.evaluate("document.querySelector('#menu').innerText")).replace('\n', ' | ')[:300])
        await b.close()
    print('ERRORS', errors)
asyncio.run(main(sys.argv[1:]))
