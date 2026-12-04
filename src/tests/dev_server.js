/* A local BTC5 server for the ranked smoke test: node src/tests/dev_server.js <port>
   The real request handler and server logic, with an in-memory database and made-up prices that follow
   the same formula as the test's fake price feed (see smoke_ranked.py). Runs in real time. */
const http = require('http');
const path = require('path');
const { makeCore } = require(path.join(__dirname, '..', '..', 'api', '_lib', 'core.js'));
const { makeHandler } = require(path.join(__dirname, '..', '..', 'api', 'btc5.js'));
const fakeDb = require(path.join(__dirname, 'fake_db.js'));

const price = t => 100000 * (1 + 0.0003 * Math.sin(t / 40));   // keep in step with smoke_ranked.py
const market = {
  async seconds(from, to) {
    const out = [], end = Math.min(to, Math.floor(Date.now() / 1000));
    for (let t = from; t <= end; t++) out.push({ t, o: price(t - 1), c: price(t) });
    return out;
  },
  async round(start) {
    if (Date.now() / 1000 < start + 300) return null;
    return { open: price(start - 1), close: price(start + 299) };
  }
};
const handler = makeHandler(makeCore({ db: fakeDb().db, market }), () => true);
const port = Number(process.argv[2] || 8787);
http.createServer((req, res) => handler(req, res).catch(e => { res.statusCode = 500; res.end(String(e)); }))
  .listen(port, '127.0.0.1', () => console.log('dev server on', port));
