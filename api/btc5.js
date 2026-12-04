/* BTC5 server entry point (a Vercel function at /api/btc5?a=<action>). Play money only.
   The logic lives in _lib/core.js; this file only reads the request and writes the answer. */
const { makeCore } = require('./_lib/core.js');
const { db, market, dbReady } = require('./_lib/services.js');


function send(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(body));
}

async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') { try { return JSON.parse(req.body); } catch (e) { return {}; } }
  let raw = '';
  for await (const chunk of req) { raw += chunk; if (raw.length > 10000) break; }
  try { return raw ? JSON.parse(raw) : {}; } catch (e) { return {}; }
}

/* makeHandler(core, ready) builds the request handler; the tests run it with a fake database and prices. */
const makeHandler = (core, ready) => async (req, res) => {
  // The iPhone app calls from its own origin, so allow cross-origin requests. No cookies are used.
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }

  const url = new URL(req.url, 'http://x');
  const action = url.searchParams.get('a') || '';
  if (!ready()) {   // no database connected yet: the app shows "The leaderboard opens soon"
    if (action === 'health') return send(res, 200, { ok: false, setup: 'database' });
    if (action === 'lb') return send(res, 200, { off: true });
    return send(res, 503, { error: 'The leaderboard is not switched on yet.' });
  }

  const auth = req.headers.authorization || '';
  const out = await core.handle({
    method: req.method,
    action,
    body: req.method === 'POST' ? await readBody(req) : null,
    token: auth.startsWith('Bearer ') ? auth.slice(7) : '',
    ip: String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()
  });
  send(res, out.status, out.body);
};

module.exports = makeHandler(makeCore({ db, market }), dbReady);
module.exports.makeHandler = makeHandler;
