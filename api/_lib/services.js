/* The real database (Upstash Redis over its REST API) and market data (Binance candles) for api/btc5.js.
   Vercel's Upstash integration sets KV_REST_API_URL / KV_REST_API_TOKEN; plain Upstash uses the UPSTASH_ names. */
const DB_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const DB_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
// Binance's market-data-only host first (not blocked by region), then the main API.
const HOSTS = ['https://data-api.binance.vision', 'https://api.binance.com'];

const dbReady = () => !!(DB_URL && DB_TOKEN);

/* db(commands, { tx }) -> results. A pipeline, or a transaction (all or nothing) when tx is set. */
async function db(cmds, opts = {}) {
  const r = await fetch(DB_URL + (opts.tx ? '/multi-exec' : '/pipeline'), {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + DB_TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify(cmds.map(c => c.map(String)))
  });
  if (!r.ok) throw new Error('database ' + r.status);
  const out = await r.json();
  return out.map(x => { if (x.error) throw new Error('database: ' + x.error); return x.result; });
}

async function getJson(path) {
  let last;
  for (const h of HOSTS) {
    try {
      const r = await fetch(h + path, { signal: AbortSignal.timeout(4000) });
      if (r.ok) return await r.json();
      last = new Error('market ' + r.status);
    } catch (e) { last = e; }
  }
  throw last;
}

const market = {
  /* 1-second candles from `from` to `to` (Unix seconds, at most 1000), oldest first: { t, o, c } */
  async seconds(from, to) {
    const k = await getJson(`/api/v3/klines?symbol=BTCUSDT&interval=1s&startTime=${from * 1000}&endTime=${to * 1000 + 999}&limit=1000`);
    return k.map(x => ({ t: x[0] / 1000, o: Number(x[1]), c: Number(x[4]) }));
  },
  /* The finished 5-minute candle that starts at `start`: { open, close }, or null if it has not closed yet. */
  async round(start) {
    const k = await getJson(`/api/v3/klines?symbol=BTCUSDT&interval=5m&startTime=${start * 1000}&limit=1`);
    const c = k[0];
    if (!c || c[0] / 1000 !== start || c[6] >= Date.now()) return null;
    return { open: Number(c[1]), close: Number(c[4]) };
  }
};

module.exports = { db, market, dbReady };
