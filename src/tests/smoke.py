import sys, re, asyncio, os, pathlib
from playwright.async_api import async_playwright
page_path, shot = sys.argv[1], sys.argv[2]
async def main():
    async with async_playwright() as p:
        # Use the system Chrome where it exists (Linux CI); otherwise Playwright's own Chromium (Windows, Mac).
        chrome = os.environ.get('CHROME_PATH', '/usr/bin/google-chrome')
        b = await p.chromium.launch(executable_path=chrome if os.path.exists(chrome) else None, args=['--no-sandbox'])
        ctx = await b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2)
        page = await ctx.new_page()
        errs = []
        page.on('pageerror', lambda e: errs.append(str(e)))
        page.on('console', lambda m: errs.append(m.text) if m.type == 'error' and 'ERR_' not in m.text and 'WebSocket' not in m.text else None)
        await page.clock.install()
        await page.goto(pathlib.Path(page_path).resolve().as_uri())
        await page.clock.run_for(1500)
        t = lambda sel: page.inner_text(sel)
        print('feed', await t('#feed'), '| price', await t('#price'), '| cd', await t('#countdown'), '| open', await t('#open'))
        print('results chips', await page.locator('#results .chip').count())
        cd = await t('#countdown')
        if cd == 'Closing' or (':' in cd and int(cd.split(':')[0]) == 0 and int(cd.split(':')[1]) < 40):
            await page.clock.run_for(45000)
        await page.click('#upBtn'); print('msg', await t('#tradeMsg')); print('bal', await t('#balance'), await t('#inPlay'))
        await page.click('#amounts .amt:nth-child(2)'); await page.click('#downBtn'); print('bal', await t('#balance'), await t('#inPlay'))
        await page.click('#modeBtn'); await page.click('#modeMenu button[data-mode=limit]')
        await page.click('#upBtn'); print('limit btn', await t('#placeLimit'), '| upWin', await t('#upWin'))
        await page.click('#placeLimit'); print('msg', await t('#tradeMsg')); print('bal', await t('#balance'), await t('#inPlay'))
        print('rows', await page.locator('#positions .row').count())
        await page.clock.run_for(3000)
        await page.screenshot(path=shot)
        await page.click('#amounts .edit'); await page.fill('#preset0', '5'); await page.click('#editForm button'); print('amts', await t('#amounts'))
        await page.click('#sell-down'); print('msg', await t('#tradeMsg'))
        await page.clock.run_for(305000)
        print('after round: bal', await t('#balance'), await t('#inPlay'), '| msg', await t('#tradeMsg'))
        print('history rows', await page.locator('#history .row').count(), '|', await t('#histSummary'), '| pos:', await t('#positions'))
        await page.reload(); await page.clock.run_for(1000)
        print('after reload: bal', await t('#balance'), '| amts', (await t('#amounts')).replace('\n', ' '))
        print('errors', errs)
        await b.close()
asyncio.run(main())
