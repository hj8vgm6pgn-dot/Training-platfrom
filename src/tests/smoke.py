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
        # Keep the test on the simulated price: if a live exchange connected mid-test, the app would
        # (correctly) return every practice trade made on the simulated price and the checks would break.
        await page.add_init_script("window.WebSocket = class { constructor() { setTimeout(() => this.onerror && this.onerror(), 0); } send() {} close() {} };")
        # No BTC5 server in these tests: the leaderboard shows as not switched on.
        await page.route('**/api/btc5**', lambda route: route.fulfill(status=200, content_type='application/json', body='{"off": true}'))
        await page.clock.install()
        await page.goto(pathlib.Path(page_path).resolve().as_uri())
        await page.clock.run_for(1500)
        t = lambda sel: page.inner_text(sel)
        print('feed', await t('#feed'), '| price', await t('#price'), '| cd', await t('#countdown'), '| open', await t('#open'))
        print('results chips', await page.locator('#results .chip').count())
        cd = await t('#countdown')
        if cd.lower() == 'closing' or (':' in cd and int(cd.split(':')[0]) == 0 and int(cd.split(':')[1]) < 40):
            await page.clock.run_for(45000)
        await page.click('#upBtn'); print('msg', await t('#tradeMsg')); print('bal', await t('#balance'), await t('#inPlay'))
        await page.click('#amounts .amt:nth-child(2)'); await page.click('#downBtn'); print('bal', await t('#balance'), await t('#inPlay'))
        await page.click('#modeBtn'); await page.click('#modeMenu button[data-mode=limit]')
        await page.click('#upBtn'); print('limit btn', await t('#placeLimit'), '| upWin', await t('#upWin'))
        await page.fill('#limitPrice', '2')   # far below the market, so it stays waiting for the checks below
        await page.click('#placeLimit'); print('msg', await t('#tradeMsg')); print('bal', await t('#balance'), await t('#inPlay'))
        print('rows', await page.locator('#positions .row').count())
        # order book (UP tab) shows the waiting limit order as a real bid marked You; trade history shows our trades
        bk, mine_bk = await page.locator('#book .book-row').count(), await page.locator('#book .book-row.mine').count()
        tr, mine_tr = await page.locator('#trades .trade-row').count(), await page.locator('#trades .trade-row.mine').count()
        print('book rows', bk, '| mine', mine_bk, '| trades', tr, '| mine', mine_tr, '| mid', await t('#book .book-mid'))
        assert bk >= 4 and mine_bk == 1, 'limit order missing from the order book'
        assert tr >= 8 and mine_tr == 2, 'own trades missing from trade history'
        await page.clock.run_for(3000)
        await page.screenshot(path=shot)
        await page.click('#amounts .edit'); await page.fill('#preset0', '5'); await page.click('#editForm button'); print('amts', await t('#amounts'))
        await page.click('#sell-down'); print('msg', await t('#tradeMsg'))
        await page.clock.run_for(300); assert await page.locator('#trades .trade-row.mine').count() == 3, 'sale missing from trade history'
        # the DOWN tab has no limit order of ours (scrolls to the bottom, so it runs after the Sell tap)
        await page.click('#bookTab-down'); assert await page.locator('#book .book-row.mine').count() == 0
        await page.click('#bookTab-up'); assert await page.locator('#book .book-row.mine').count() == 1
        # odds line under the chart shows the current UP chance
        odds = await t('#oddsNow'); print('odds', odds)
        assert odds.startswith('UP ') and odds.endswith('%'), 'UP chance missing'
        # run to just after the close: the result banner appears (we hold an UP position)
        cd = await t('#countdown'); m, sec = cd.split(':'); left = (int(m) * 60 + int(sec)) * 1000
        await page.clock.run_for(left + 2000)
        assert await page.is_visible('#roundBanner'), 'round-end banner missing'
        print('banner', (await t('#roundBanner')).replace('\n', ' | '))
        await page.screenshot(path=shot.replace('.png', '-banner.png'), animations='disabled')
        await page.click('#roundBanner'); assert not await page.is_visible('#roundBanner'), 'banner did not close on tap'
        await page.clock.run_for(max(0, 305000 - left - 2000))
        stats = await t('#stats'); print('stats', stats.replace('\n', ' '))
        assert 'win rate' in stats.lower() and 'best streak' in stats.lower(), 'stats missing'
        print('after round: bal', await t('#balance'), await t('#inPlay'), '| msg', await t('#tradeMsg'))
        print('history rows', await page.locator('#history .row').count(), '|', await t('#histSummary'), '| pos:', await t('#positions'))
        await page.reload(); await page.clock.run_for(1000)
        print('after reload: bal', await t('#balance'), '| amts', (await t('#amounts')).replace('\n', ' '))
        assert 'opens soon' in (await t('#lb')), 'leaderboard should say it is not on yet'
        print('errors', errs)
        await b.close()
asyncio.run(main())
