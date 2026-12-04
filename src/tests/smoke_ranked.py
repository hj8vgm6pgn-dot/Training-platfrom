"""Leaderboard smoke test: python src/tests/smoke_ranked.py /abs/path/index.html /tmp/shot.png
Starts src/tests/dev_server.js (the real server code with an in-memory database), feeds the page a fake
live price that follows the same formula as the dev server, and plays an account end to end in real time:
join, buy, limit, cancel, sell, reload, sign out, sign back in with the code. Needs Node.js (or NODE=path)."""
import sys, asyncio, os, pathlib, subprocess, socket, shutil, re, math, time, json
from playwright.async_api import async_playwright
page_path, shot = sys.argv[1], sys.argv[2]
here = pathlib.Path(__file__).resolve().parent
NODE = os.environ.get('NODE') or shutil.which('node') or r'C:\Program Files\nodejs\node.exe'

# Same price formula as dev_server.js, sent as Binance trade messages
WS = """window.WebSocket = class {
  constructor() { setTimeout(() => { this.onopen && this.onopen();
    this.timer = setInterval(() => { const t = Math.floor(Date.now() / 1000);
      this.onmessage && this.onmessage({ data: JSON.stringify({ p: String(100000 * (1 + 0.0003 * Math.sin(t / 40))) }) }); }, 200); }, 50); }
  send() {} close() { clearInterval(this.timer); }
};"""

async def main():
    s = socket.socket(); s.bind(('127.0.0.1', 0)); port = s.getsockname()[1]; s.close()
    srv = subprocess.Popen([NODE, str(here / 'dev_server.js'), str(port)], stdout=subprocess.PIPE, text=True)
    srv.stdout.readline()
    try:
        async with async_playwright() as p:
            chrome = os.environ.get('CHROME_PATH', '/usr/bin/google-chrome')
            b = await p.chromium.launch(executable_path=chrome if os.path.exists(chrome) else None, args=['--no-sandbox'])
            ctx = await b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2)
            page = await ctx.new_page(); errs = []
            page.on('pageerror', lambda e: errs.append(str(e)))
            page.on('console', lambda m: errs.append(m.text) if m.type == 'error' and 'ERR_' not in m.text else None)
            async def on_resp(r):
                if '/api/btc5' in r.url and r.status >= 400:
                    try: errs.append(f'{r.status} {r.url.split("?")[1]}: {await r.text()}')
                    except Exception: pass
            page.on('response', on_resp)
            await page.add_init_script(WS)
            await page.add_init_script(f"window.BTC5_CONFIG = {{ api: 'http://127.0.0.1:{port}/api/btc5' }};")
            # exchange history in the same made-up prices, so the app's price to beat matches the server's
            price = lambda t: 100000 * (1 + 0.0003 * math.sin(t / 40))
            async def klines(route):
                q = dict(x.split('=') for x in route.request.url.split('?')[1].split('&'))
                now = int(time.time())
                if q['interval'] == '5m':
                    starts = [now // 300 * 300 - 300 * i for i in range(int(q['limit']))][::-1]
                    body = [[st * 1000, str(price(st - 1)), '0', '0', str(price(min(now, st + 299))), '0', st * 1000 + 299999] for st in starts]
                else:
                    body = [[t * 1000, str(price(t - 1)), '0', '0', str(price(t)), '0', t * 1000 + 999] for t in range(now - int(q['limit']) + 1, now + 1)]
                await route.fulfill(status=200, content_type='application/json', body=json.dumps(body))
            await page.route('**/api.binance.com/api/v3/klines**', klines)
            await page.route('**/api.exchange.coinbase.com/**', lambda route: route.abort())
            t = lambda sel: page.inner_text(sel)
            async def wait_text(sel, text, timeout=8000):
                try: await page.wait_for_function('([s, x]) => document.querySelector(s) && document.querySelector(s).textContent.includes(x)', arg=[sel, text], timeout=timeout)
                except Exception:
                    raise AssertionError(f'{sel} never showed {text!r}; it shows {await page.inner_text(sel)!r}; msg {await page.inner_text("#tradeMsg")!r}; errors {errs}')

            await page.goto(pathlib.Path(page_path).resolve().as_uri())
            await wait_text('#feed', 'Live')
            await wait_text('#lb', 'No results this week yet')
            # make sure the whole test fits in one round (trading stops 5 s before the close)
            cd = await t('#countdown')
            if cd.lower() == 'closing' or int(cd.split(':')[0]) * 60 + int(cd.split(':')[1]) < 45:
                print('waiting for the next round'); await page.wait_for_function("document.querySelector('#countdown').innerText.startsWith('4:5')", timeout=60000)

            await page.fill('#joinName', 'Tester'); await page.click('#acctBox form button')
            await wait_text('#acctBox', 'Playing as')
            code = await t('#acctCode'); assert re.fullmatch(r'([A-Z0-9]{4}-){3}[A-Z0-9]{4}', code), code
            assert await t('#balance') == '$1,000.00' and 'Tester' in await t('#inPlay')
            await page.click('#lbTab-all'); await wait_text('#lb', 'Tester')
            print('joined:', code[:4] + '-…', '| board', (await t('#lb')).replace('\n', ' '))

            await page.click('#upBtn'); await wait_text('#tradeMsg', 'Bought UP')
            assert await t('#balance') == '$990.00', await t('#balance')
            assert await page.locator('#positions .row').count() == 1
            print('buy:', await t('#tradeMsg'))

            await page.click('#modeBtn'); await page.click('#modeMenu button[data-mode=limit]')
            await page.click('#downBtn'); await page.fill('#limitPrice', '2'); await page.click('#placeLimit')
            await wait_text('#tradeMsg', 'Limit placed')
            assert await t('#balance') == '$980.00', await t('#balance')
            await page.click('#positions button:has-text("Cancel")'); await wait_text('#tradeMsg', 'cancelled')
            assert await t('#balance') == '$990.00', await t('#balance')
            print('limit and cancel ok')

            await page.click('#sell-up'); await wait_text('#tradeMsg', 'Sold UP')
            assert await page.locator('#history .row').count() == 1 and await page.is_visible('#stats')
            bal = await t('#balance'); print('sell:', await t('#tradeMsg'), '| bal', bal)
            assert await page.locator('#trades .trade-row.mine').count() == 2
            await page.wait_for_function("!document.querySelector('#lb').textContent.includes('$0.00')", timeout=8000)   # the sale counts on the board
            await page.screenshot(path=shot)
            await page.locator('#lbSec').scroll_into_view_if_needed(); await page.screenshot(path=shot.replace('.png', '-board.png'))

            await page.reload(); await wait_text('#feed', 'Live'); await wait_text('#acctBox', 'Playing as Tester')
            await page.wait_for_function("document.querySelector('#history .row') !== null", timeout=8000)
            assert await t('#balance') == bal, (await t('#balance'), bal)
            print('after reload: still signed in, bal', bal)

            await page.click('#acctBox button:has-text("Sign out")'); await page.click('#acctBox button:has-text("Tap again")')
            await wait_text('#inPlay', 'Practice money')
            assert await t('#balance') == '$1,000.00' and await page.locator('#history .row').count() == 0
            await page.click('#acctBox button.link'); await page.fill('#loginCode', code.lower())
            await page.click('#acctBox form button'); await wait_text('#acctBox', 'Playing as Tester')
            assert await t('#balance') == bal
            print('signed out and back in with the code')

            # daily reward on the leaderboard: the server adds it to the leaderboard balance, not to profit
            await wait_text('#rewardCard', 'leaderboard balance')
            money = lambda s: float(s.replace('$', '').replace(',', ''))
            await page.click('#rewardBtn'); await wait_text('#tradeMsg', 'play money added')
            assert abs(money(await t('#balance')) - (money(bal) + 25)) < 0.006, (await t('#balance'), bal)
            assert not await page.is_visible('#rewardCard') and '$50' in await t('#dailyLine')
            print('leaderboard daily reward ok:', await t('#balance'))

            # deleting the account: two taps, back to practice money, gone from the board
            await page.click('#acctBox button:has-text("Delete account")'); await page.click('#acctBox button:has-text("Tap again")')
            await wait_text('#inPlay', 'Practice money'); await wait_text('#tradeMsg', 'deleted')
            await page.wait_for_function("!document.querySelector('#lb').textContent.includes('Tester')", timeout=8000)
            print('account deleted')

            # anonymous usage counts: putting the app in the background sends them; the stats show this phone
            await page.evaluate("Object.defineProperty(document, 'hidden', {value: true, configurable: true}); document.dispatchEvent(new Event('visibilitychange'))")
            st = None
            for _ in range(40):
                st = await page.evaluate(f"fetch('http://127.0.0.1:{port}/api/btc5?a=stats').then(r => r.json())")
                if st['days'][0]['trades']: break
                await asyncio.sleep(0.25)
            d = st['days'][0]; print('stats today:', {k: d[k] for k in ('players', 'new', 'back', 'web', 'opens', 'trades', 'rewards', 'joins')})
            assert d['players'] == 1 and d['new'] == 1 and d['web'] == 1 and d['opens'] >= 1 and d['trades'] >= 2 and d['rewards'] == 1 and d['joins'] == 1, d
            assert await page.evaluate("JSON.parse(localStorage.getItem('btc5.mq'))") == {}, 'sent counts are cleared'
            print('errors', errs)
            assert not errs, errs
            await b.close()
    finally:
        srv.kill()
asyncio.run(main())
