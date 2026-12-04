"""Welcome card and daily reward smoke test: python src/tests/smoke_daily.py /abs/path/index.html
Simulated price, fake clock, no BTC5 server. Checks: a new player sees the welcome card (and not the reward until it
is closed), collecting the reward adds $25 once, the next UTC day offers $50, and a reload remembers all of it."""
import sys, asyncio, os, pathlib
from playwright.async_api import async_playwright
page_path = sys.argv[1]

async def main():
    async with async_playwright() as p:
        chrome = os.environ.get('CHROME_PATH', '/usr/bin/google-chrome')
        b = await p.chromium.launch(executable_path=chrome if os.path.exists(chrome) else None, args=['--no-sandbox'])
        page = await (await b.new_context(viewport={'width': 390, 'height': 844})).new_page()
        errs = []
        page.on('pageerror', lambda e: errs.append(str(e)))
        page.on('console', lambda m: errs.append(m.text) if m.type == 'error' and 'ERR_' not in m.text and 'WebSocket' not in m.text else None)
        await page.add_init_script("window.WebSocket = class { constructor() { setTimeout(() => this.onerror && this.onerror(), 0); } send() {} close() {} };")
        await page.route('**/api/btc5**', lambda r: r.fulfill(status=200, content_type='application/json', body='{"off": true}'))
        await page.clock.install(time=1800000000 * 1000 + 3600 * 1000)   # 01:00 UTC
        await page.goto(pathlib.Path(page_path).resolve().as_uri())
        await page.clock.run_for(1500)
        vis = lambda sel: page.is_visible(sel)
        t = lambda sel: page.inner_text(sel)

        assert await vis('#introCard'), 'a new player sees the welcome card'
        assert not await vis('#rewardCard'), 'the reward waits until the welcome card is closed'
        await page.click('#introBtn')
        assert not await vis('#introCard')
        assert await vis('#rewardCard'), 'reward offered after the welcome card'
        print('reward card:', (await t('#rewardCard')).replace('\n', ' | '))
        assert await t('#rewardBtn') == 'Collect $25'
        assert await page.locator('#rewardSteps .rstep').count() == 7

        bal = await t('#balance'); assert bal == '$1,000.00', bal
        await page.click('#rewardBtn')
        assert await t('#balance') == '$1,025.00', await t('#balance')
        print('msg', await t('#tradeMsg'))
        assert '$25' in await t('#tradeMsg') and '$50' in await t('#tradeMsg')
        assert not await vis('#rewardCard')
        assert await vis('#dailyLine') and '$50' in await t('#dailyLine'), await t('#dailyLine')

        # a reload: still collected, welcome card stays closed, balance kept
        await page.reload(); await page.clock.run_for(1500)
        assert not await vis('#introCard') and not await vis('#rewardCard')
        assert await t('#balance') == '$1,025.00', await t('#balance')

        # the next UTC day: day 2 pays $50
        await page.clock.fast_forward('24:00:00'); await page.clock.run_for(31000)
        assert await vis('#rewardCard'), 'a new day brings a new reward'
        assert await t('#rewardBtn') == 'Collect $50' and '2 days in a row' in (await t('#rewardDay')).lower()
        await page.click('#rewardBtn')
        assert await t('#balance') == '$1,075.00', await t('#balance')
        assert '$75' in await t('#dailyLine')

        # leaderboard account controls are not shown while the leaderboard is off; practice reset still there
        assert await page.locator('#resetBtn').count() == 1
        print('errors', errs); assert not errs, errs
        await b.close()
    print('daily reward smoke test passed')
asyncio.run(main())
