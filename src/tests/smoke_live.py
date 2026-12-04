"""Live Activity smoke test: python src/tests/smoke_live.py /abs/path/index.html
Pretends to be the iPhone app (a fake Capacitor with a recording BTC5LiveActivity plugin) on a fake live price
feed, with a fake clock, and checks what the page asks the lock-screen Live Activity to show: start on the first
trade, updates every ~3 s, removal after selling out, and the result at the close."""
import sys, asyncio, os, pathlib, json
from playwright.async_api import async_playwright
page_path = sys.argv[1]

FAKES = """
window.WebSocket = class {
  constructor() { setTimeout(() => { this.onopen && this.onopen();
    this.timer = setInterval(() => { const t = Date.now() / 1000;
      this.onmessage && this.onmessage({ data: JSON.stringify({ p: String(100000 * (1 + 0.0004 * Math.sin(t / 30))) }) }); }, 200); }, 50); }
  send() {} close() { clearInterval(this.timer); }
};
window.__live = [];
window.Capacitor = {
  getPlatform: () => 'ios',
  registerPlugin: name => ({
    show: a => { window.__live.push(['show', name, a]); return Promise.resolve({ shown: true }); },
    end: a => { window.__live.push(['end', name, a]); return Promise.resolve(); }
  })
};
"""

async def main():
    async with async_playwright() as p:
        chrome = os.environ.get('CHROME_PATH', '/usr/bin/google-chrome')
        b = await p.chromium.launch(executable_path=chrome if os.path.exists(chrome) else None, args=['--no-sandbox'])
        page = await (await b.new_context(viewport={'width': 390, 'height': 844})).new_page()
        errs = []
        page.on('pageerror', lambda e: errs.append(str(e)))
        page.on('console', lambda m: errs.append(m.text) if m.type == 'error' and 'ERR_' not in m.text else None)
        await page.add_init_script(FAKES)
        await page.route('**/api/btc5**', lambda r: r.fulfill(status=200, content_type='application/json', body='{"off": true}'))
        await page.route('**/klines**', lambda r: r.abort())
        await page.route('**/api.exchange.coinbase.com/**', lambda r: r.abort())
        await page.clock.install()
        await page.goto(pathlib.Path(page_path).resolve().as_uri())
        await page.clock.run_for(3000)
        t = lambda sel: page.inner_text(sel)
        assert 'live' in (await t('#feed')).lower(), await t('#feed')
        live = lambda: page.evaluate('window.__live')
        cd = await t('#countdown')
        if cd.lower() == 'closing' or int(cd.split(':')[0]) * 60 + int(cd.split(':')[1]) < 60:
            await page.clock.run_for(70000)
        assert await live() == [], 'nothing should show before a trade'

        await page.click('#upBtn')
        calls = await live(); kind, name, a = calls[-1]
        print('first trade ->', kind, json.dumps({k: a[k] for k in ('side', 'stake', 'start', 'end', 'beat')}))
        assert name == 'BTC5LiveActivity' and kind == 'show' and a['side'] == 'up' and a['stake'] == 10
        assert a['end'] - a['start'] == 300 and a['beat'] > 0 and a['price'] > 0 and 1 <= len(a['history']) <= 40

        n = len(calls); await page.clock.run_for(10000)
        updates = len(await live()) - n
        print('updates in 10 s:', updates)
        assert 2 <= updates <= 5, 'expected an update about every 3 s'

        await page.click('#sell-up')
        kind, _, a = (await live())[-1]
        assert kind == 'end' and a == {}, ('selling out should remove it', kind, a)
        n = len(await live()); await page.clock.run_for(5000)
        assert len(await live()) == n, 'no updates after selling out'

        await page.click('#downBtn'); await page.click('#upBtn')
        kind, _, a = (await live())[-1]
        assert kind == 'show' and a['side'] == 'both' and a['stake'] == 20, a

        cd = await t('#countdown'); left = (int(cd.split(':')[0]) * 60 + int(cd.split(':')[1])) * 1000
        await page.clock.run_for(left + 2500)
        ends = [c for c in await live() if c[0] == 'end']
        kind, _, a = ends[-1]
        print('at the close ->', kind, json.dumps(a))
        assert a['result'] in ('up', 'down') and isinstance(a['net'], (int, float)) and a['close'] > 0
        banner = await t('#bannerResult'); print('banner', banner)
        assert ('won' in banner and a['net'] > 0) or ('lost' in banner and a['net'] < 0) or 'even' in banner
        n = len(await live()); await page.clock.run_for(5000)
        assert len(await live()) == n, 'nothing new until the next trade'
        print('errors', errs); assert not errs, errs
        await b.close()
    print('live activity smoke test passed')
asyncio.run(main())
