import sys, asyncio, os, pathlib
from playwright.async_api import async_playwright
page_path, shot = sys.argv[1], sys.argv[2]
async def main():
    async with async_playwright() as p:
        # Use the system Chrome where it exists (Linux CI); otherwise Playwright's own Chromium (Windows, Mac).
        chrome = os.environ.get('CHROME_PATH', '/usr/bin/google-chrome')
        b = await p.chromium.launch(executable_path=chrome if os.path.exists(chrome) else None, args=['--no-sandbox'])
        ctx = await b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2)
        page = await ctx.new_page(); errs = []
        page.on('pageerror', lambda e: errs.append(str(e)))
        # Keep the test on the simulated price: if a live exchange connected mid-test, the app would
        # (correctly) return every practice trade made on the simulated price and the checks would break.
        await page.add_init_script("window.WebSocket = class { constructor() { setTimeout(() => this.onerror && this.onerror(), 0); } send() {} close() {} };")
        # No BTC5 server in these tests: the leaderboard shows as not switched on.
        await page.route('**/api/btc5**', lambda route: route.fulfill(status=200, content_type='application/json', body='{"off": true}'))
        await page.clock.install()
        # Pool is hidden unless the partner config turns it on (see CLAUDE.md), so turn it on for this test.
        await page.add_init_script('window.BTC5_CONFIG = { pool: true };')
        await page.goto(pathlib.Path(page_path).resolve().as_uri()); await page.clock.run_for(1000)
        t = lambda sel: page.inner_text(sel)
        await page.click('#prodPool')
        assert await page.is_hidden('#bookSec') and await page.is_hidden('#tradesSec') and await page.is_hidden('#oddsBox'), 'book should hide in Pool mode'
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
        assert not await page.is_hidden('#bookSec') and not await page.is_hidden('#tradesSec') and not await page.is_hidden('#oddsBox'), 'book should show in Market mode'
        await page.reload(); await page.clock.run_for(800)
        print('reload: product pool pressed =', await page.get_attribute('#prodPool', 'aria-pressed'), '| bal', await t('#balance'))
        print('errors', errs); await b.close()
asyncio.run(main())
