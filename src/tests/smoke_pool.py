import sys, asyncio
from playwright.async_api import async_playwright
page_path, shot = sys.argv[1], sys.argv[2]
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
        ctx = await b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2)
        page = await ctx.new_page(); errs = []
        page.on('pageerror', lambda e: errs.append(str(e)))
        await page.clock.install()
        await page.goto('file://' + page_path); await page.clock.run_for(1000)
        t = lambda sel: page.inner_text(sel)
        await page.click('#prodPool')
        # move to the start of the next round so entries are open
        cd = await t('#countdown'); m, s = (cd.split(':') + ['0'])[:2] if ':' in cd else ('0', '5')
        await page.clock.run_for((int(m) * 60 + int(s) + 3) * 1000)
        print('timer:', await t('#potTimer'), '| pot', await t('#potTotal'), '| up', await t('#upPx'), await t('#upWin'), '| modeWrap hidden', await page.is_hidden('#modeWrap'))
        await page.click('#amounts .amt:nth-child(2)'); await page.click('#upBtn'); await page.click('#downBtn')
        print('msg:', await t('#tradeMsg')); print('bal', await t('#balance'), await t('#inPlay'))
        await page.clock.run_for(60000)
        print('mid:', await t('#potTimer'), '| pot', await t('#potTotal'), await t('#potUp'), await t('#potDown'), '|', (await t('#positions')).replace('\n', ' / ')[-160:])
        await page.screenshot(path=shot)
        await page.clock.run_for(70000)
        print('closed:', await t('#potTimer'), '| up btn disabled', await page.is_disabled('#upBtn'), '|', await t('#upWin'))
        await page.click('#upBtn', force=True); print('msg:', await t('#tradeMsg'))
        await page.clock.run_for(180000)
        print('settled: bal', await t('#balance'), await t('#inPlay'), '|', await t('#histSummary'), '|', (await t('#history')).replace('\n', ' ')[:150])
        await page.click('#prodMarket'); await page.clock.run_for(500)
        print('market again:', await t('#upPx'), await t('#upWin'), '| modeWrap hidden', await page.is_hidden('#modeWrap'))
        await page.reload(); await page.clock.run_for(800)
        print('reload: product pool pressed =', await page.get_attribute('#prodPool', 'aria-pressed'), '| bal', await t('#balance'))
        print('errors', errs); await b.close()
asyncio.run(main())
