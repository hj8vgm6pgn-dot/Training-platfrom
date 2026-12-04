"""Invite bonus smoke test: python src/tests/smoke_invite.py /abs/path/index.html /tmp/shot.png
Two phones against src/tests/dev_server.js (real server code, in-memory database, fake live prices), in real time:
Host joins and gets an invite link; Pal opens the link, sees "Host invited you", joins with $1,500, buys and sells;
Host's next load adds $500 and shows "1 joined · 1 played". Needs Node.js (or NODE=path). About 20 s."""
import sys, asyncio, os, pathlib, subprocess, socket, shutil, math, time, json, re
from playwright.async_api import async_playwright
page_path, shot = sys.argv[1], sys.argv[2]
here = pathlib.Path(__file__).resolve().parent
NODE = os.environ.get('NODE') or shutil.which('node') or r'C:\Program Files\nodejs\node.exe'

WS = """window.WebSocket = class {
  constructor() { setTimeout(() => { this.onopen && this.onopen();
    this.timer = setInterval(() => { const t = Math.floor(Date.now() / 1000);
      this.onmessage && this.onmessage({ data: JSON.stringify({ p: String(100000 * (1 + 0.0003 * Math.sin(t / 40))) }) }); }, 200); }, 50); }
  send() {} close() { clearInterval(this.timer); }
};"""
price = lambda t: 100000 * (1 + 0.0003 * math.sin(t / 40))   # keep in step with dev_server.js

async def klines(route):
    q = dict(x.split('=') for x in route.request.url.split('?')[1].split('&'))
    now = int(time.time())
    if q['interval'] == '5m':
        starts = [now // 300 * 300 - 300 * i for i in range(int(q['limit']))][::-1]
        body = [[st * 1000, str(price(st - 1)), '0', '0', str(price(min(now, st + 299))), '0', st * 1000 + 299999] for st in starts]
    else:
        body = [[t * 1000, str(price(t - 1)), '0', '0', str(price(t)), '0', t * 1000 + 999] for t in range(now - int(q['limit']) + 1, now + 1)]
    await route.fulfill(status=200, content_type='application/json', body=json.dumps(body))

async def main():
    s = socket.socket(); s.bind(('127.0.0.1', 0)); port = s.getsockname()[1]; s.close()
    srv = subprocess.Popen([NODE, str(here / 'dev_server.js'), str(port)], stdout=subprocess.PIPE, text=True)
    srv.stdout.readline()
    try:
        async with async_playwright() as p:
            chrome = os.environ.get('CHROME_PATH', '/usr/bin/google-chrome')
            b = await p.chromium.launch(executable_path=chrome if os.path.exists(chrome) else None, args=['--no-sandbox'])
            errs = []
            async def phone():
                ctx = await b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2)
                page = await ctx.new_page()
                page.on('pageerror', lambda e: errs.append(str(e)))
                page.on('console', lambda m: errs.append(m.text) if m.type == 'error' and 'ERR_' not in m.text and '404' not in m.text else None)
                await page.add_init_script(WS)
                await page.add_init_script(f"window.BTC5_CONFIG = {{ api: 'http://127.0.0.1:{port}/api/btc5' }};")
                await page.route('**/api.binance.com/api/v3/klines**', klines)
                await page.route('**/api.exchange.coinbase.com/**', lambda route: route.abort())
                return page
            async def wait_text(page, sel, text, timeout=8000):
                try: await page.wait_for_function('([s, x]) => document.querySelector(s) && document.querySelector(s).textContent.includes(x)', arg=[sel, text], timeout=timeout)
                except Exception:
                    raise AssertionError(f'{sel} never showed {text!r}; it shows {await page.inner_text(sel)!r}; msg {await page.inner_text("#tradeMsg")!r}; errors {errs}')
            uri = pathlib.Path(page_path).resolve().as_uri()

            host = await phone()
            await host.goto(uri); await wait_text(host, '#feed', 'Live')
            # the trades below must fit in one round (trading stops 5 s before the close)
            cd = await host.inner_text('#countdown')
            if cd.lower() == 'closing' or int(cd.split(':')[0]) * 60 + int(cd.split(':')[1]) < 40:
                print('waiting for the next round'); await host.wait_for_function("document.querySelector('#countdown').innerText.startsWith('4:5')", timeout=60000)
            await wait_text(host, '#lb', 'Be the first')
            assert not await host.is_visible('#inviteCard'), 'no invite card without a link'
            await host.fill('#joinName', 'Host'); await host.click('#acctBox form button[type=submit]')
            await wait_text(host, '#acctBox', 'Invite friends')
            link = await host.inner_text('#inviteLink')
            m = re.fullmatch(r'https://btc5training\.vercel\.app/\?ref=([A-Z0-9]{6})', link); assert m, link
            ref = m.group(1); print('invite link:', link)

            # Pal follows the link (the page is the same app, opened with ?ref=)
            pal = await phone()
            await pal.goto(uri + '?ref=' + ref.lower()); await wait_text(pal, '#feed', 'Live')
            await wait_text(pal, '#inviteTitle', 'Host invited you')
            assert '?ref' not in pal.url, 'the code is taken out of the address'
            print('invite card:', (await pal.inner_text('#inviteCard')).replace('\n', ' | '))
            await pal.click('#introBtn')
            await pal.click('#inviteBtn')
            assert await pal.input_value('#joinRef') == ref
            await pal.wait_for_function("document.activeElement && document.activeElement.id === 'joinName'", timeout=3000)
            await pal.fill('#joinName', 'Pal'); await pal.click('#acctBox form button[type=submit]')
            await wait_text(pal, '#tradeMsg', 'Host invited you')
            assert await pal.inner_text('#balance') == '$1,500.00', await pal.inner_text('#balance')
            assert not await pal.is_visible('#inviteCard')
            print('pal joined:', await pal.inner_text('#tradeMsg'))

            # host sees the join before Pal has played
            await host.reload(); await wait_text(host, '#acctBox', '1 joined · 0 played')
            assert await host.inner_text('#balance') == '$1,000.00'

            # Pal's first finished trade (a sale counts) pays the host
            await pal.click('#upBtn'); await wait_text(pal, '#tradeMsg', 'Bought UP')
            await pal.click('#sell-up'); await wait_text(pal, '#tradeMsg', 'Sold UP')
            await host.reload(); await wait_text(host, '#tradeMsg', 'A friend you invited finished a first trade: $500')
            assert await host.inner_text('#balance') == '$1,500.00', await host.inner_text('#balance')
            await wait_text(host, '#acctBox', '1 joined · 1 played · $500 earned')
            await host.locator('#acctBox .invite').scroll_into_view_if_needed()
            await host.screenshot(path=shot)
            print('host paid:', await host.inner_text('#balance'))

            # a wrong code still joins, without a bonus
            other = await phone()
            await other.goto(uri); await wait_text(other, '#feed', 'Live'); await wait_text(other, '#lb', 'Pal')
            await other.fill('#joinName', 'Solo'); await other.fill('#joinRef', 'NOPE99'); await other.click('#acctBox form button[type=submit]')
            await wait_text(other, '#tradeMsg', 'not found, so there is no bonus')
            assert await other.inner_text('#balance') == '$1,000.00'
            print('errors', errs); assert not errs, errs
            await b.close()
    finally:
        srv.kill()
    print('invite smoke test passed')
asyncio.run(main())
