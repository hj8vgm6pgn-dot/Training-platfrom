/* Server tests: node src/tests/test_server.js (run src/build.py first so api/_lib/engine.js exists).
   Runs the real server logic against an in-memory database and made-up prices; no network. */
const assert = require('assert');
const path = require('path');
const E = require(path.join(__dirname, '..', 'engine.js'));
const { makeCore, weekStart } = require(path.join(__dirname, '..', '..', 'api', '_lib', 'core.js'));
const near = (a, b, eps = 1e-6) => assert(Math.abs(a - b) <= eps, `${a} != ${b}`);

const fakeDb = require(path.join(__dirname, 'fake_db.js'));

/* ---------- made-up market: price(t) gives the price at each second ---------- */
const T0 = 1800000000;   // a round start (divisible by 300)
let nowMs = (T0 + 10) * 1000, price = () => 100000, marketDown = false;
const market = {
  async seconds(from, to) {
    if (marketDown) throw new Error('down');
    const out = [], end = Math.min(to, Math.floor(nowMs / 1000));
    for (let t = from; t <= end; t++) out.push({ t, o: price(t - 1), c: price(t) });
    return out;
  },
  async round(start) {
    if (marketDown) throw new Error('down');
    if (nowMs / 1000 < start + E.ROUND) return null;
    return { open: price(start - 1), close: price(start + E.ROUND - 1) };
  }
};
let seed = 1;
const randomBytes = n => Buffer.from(Array.from({ length: n }, () => (seed = (seed * 1103515245 + 12345) % 2147483648) % 256));
const F = fakeDb();
const core = makeCore({ db: F.db, market, now: () => nowMs, randomBytes });
const call = (action, body, token, method, ip) => core.handle({ method: method || (body ? 'POST' : 'GET'), action, body, token, ip: ip || '1.2.3.4' });
const at = sec => { nowMs = sec * 1000; };

(async () => {
  /* joining */
  assert.equal((await call('join', { name: 'x' })).status, 400);
  assert.equal((await call('join', { name: '<script>' })).status, 400);
  const j = await call('join', { name: '  Ana  ' });
  assert.equal(j.status, 200, JSON.stringify(j.body));
  const ana = j.body.code;
  assert.match(ana, /^[A-Z0-9]{16}$/);
  assert.equal(j.body.state.account.name, 'Ana'); assert.equal(j.body.state.account.balance, 1000);
  assert.deepStrictEqual(j.body.state.history, []);
  assert.equal((await call('join', { name: 'ANA' })).status, 409, 'names are unique ignoring case');
  const bob = (await call('join', { name: 'Bob' })).body.code;
  // signing in with the code, typed loosely
  const loose = ana.toLowerCase().match(/.{4}/g).join('-');
  assert.equal((await call('login', { code: loose })).body.state.account.name, 'Ana');
  assert.equal((await call('login', { code: 'NOPE' })).status, 401);
  assert.equal((await call('me', null, '')).status, 401);
  assert.equal((await call('buy', null, ana, 'GET')).status, 405);
  assert.equal((await call('nothing')).status, 404);
  console.log('join tests passed');

  /* instant buy at the server's own price; flat price means 50% fair, ask 51c */
  let r = await call('buy', { side: 'up', amount: 10, expect: 0.51 }, ana);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  near(r.body.fill.price, 0.51); near(r.body.fill.shares, E.instantShares(10, 0.51));
  near(r.body.account.balance, 990); near(r.body.round.positions.up.cost, 10); assert.equal(r.body.round.start, T0);
  // the price the player saw was too good: refused, nothing charged
  r = await call('buy', { side: 'up', amount: 10, expect: 0.45 }, ana);
  assert.equal(r.status, 409); assert.match(r.body.error, /moved to 51¢/);
  near((await call('me', null, ana)).body.account.balance, 990);
  assert.equal((await call('buy', { side: 'sideways', amount: 10 }, ana)).status, 400);
  assert.equal((await call('buy', { side: 'up', amount: 0.5 }, ana)).status, 400);
  assert.equal((await call('buy', { side: 'up', amount: '10' }, ana)).status, 400);
  assert.equal((await call('buy', { side: 'up', amount: 10.005 }, ana)).status, 400);
  assert.equal((await call('buy', { side: 'up', amount: 5000 }, ana)).status, 400, 'more than the balance');
  // the market is unreachable: refused with a clear message
  marketDown = true; r = await call('buy', { side: 'up', amount: 10 }, ana); marketDown = false;
  assert.equal(r.status, 503); assert.match(r.body.error, /live price/);
  // the price data is stale: refused
  const realSeconds = market.seconds;
  market.seconds = async (f, t) => (await realSeconds(f, t)).slice(0, -20);
  assert.equal((await call('buy', { side: 'up', amount: 10 }, ana)).status, 503);
  market.seconds = realSeconds;
  console.log('buy tests passed');

  /* the server quote matches what the app computes from the same prices */
  {
    price = t => 100000 * (1 + 0.00002 * Math.max(0, t - T0));   // rising through the round
    at(T0 + 60);
    const cands = await market.seconds(T0 - 600, T0 + 60);
    let v = E.SIGMA_DEFAULT ** 2;
    for (let i = 1; i < cands.length; i++) v = E.nextVariance(v, cands[i - 1].c, cands[i].c);
    const q = E.quote(E.fairUp(price(T0 + 60), price(T0 - 1), E.sigmaFrom(v), E.ROUND - 60));
    r = await call('buy', { side: 'down', amount: 10 }, bob);
    near(r.body.fill.price, q.down.ask);
  }

  /* selling early */
  r = await call('sell', { side: 'up', expect: 0.1 }, ana);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const upAsk = r.body.sale.price;
  near(r.body.sale.proceeds, E.sellProceeds(E.instantShares(10, 0.51), upAsk));
  assert.equal(r.body.round.positions.up, null); assert.equal(r.body.history.length, 1); assert(r.body.history[0].sold);
  assert.equal(r.body.account.trades, 1);
  assert.equal((await call('sell', { side: 'up' }, ana)).status, 404);
  console.log('sell tests passed');

  /* limit orders: refused at or above the ask; fill when the ask comes down; cancel returns the money */
  price = () => 100000;
  at(T0 + 100);
  r = await call('limit', { side: 'up', amount: 20, cents: 51 }, ana);
  assert.equal(r.status, 409, 'would fill right away');
  assert.equal((await call('limit', { side: 'up', amount: 20, cents: 0 }, ana)).status, 400);
  r = await call('limit', { side: 'down', amount: 20, cents: 30 }, ana);
  assert.equal(r.status, 200, JSON.stringify(r.body)); const orderId = r.body.order.id;
  r = await call('limit', { side: 'up', amount: 5, cents: 10 }, ana);
  const cancelId = r.body.order.id;
  const balBefore = r.body.account.balance;
  r = await call('cancel', { id: cancelId }, ana);
  assert(r.body.cancelled); near(r.body.account.balance, balBefore + 5);
  assert.equal((await call('cancel', { id: cancelId }, ana)).status, 404);
  // price climbs well above the open: DOWN gets cheap and the 30c order fills
  price = t => (t <= T0 + 110 ? 100000 : 100000 * (1 + 0.0004 * Math.min(t - T0 - 110, 20)));
  at(T0 + 140);
  r = await call('me', null, ana);
  assert.equal(r.body.fills.length, 1); assert.equal(r.body.fills[0].id, orderId);
  assert(r.body.fills[0].t > T0 + 110 && r.body.fills[0].t < T0 + 140);
  near(r.body.round.positions.down.shares, 20 / 0.30); assert.equal(r.body.round.orders.length, 0);
  // and a new order nowhere near the market stays waiting, to be returned at the close
  r = await call('limit', { side: 'up', amount: 7, cents: 1 }, ana);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  console.log('limit tests passed');

  /* no new orders in the last 5 seconds */
  at(T0 + E.ROUND - 3);
  r = await call('buy', { side: 'up', amount: 10 }, ana);
  assert.equal(r.status, 409); assert.match(r.body.error, /closing/);

  /* settlement: the round closed far above the open, so UP won. Ana held DOWN from the limit: a loss. */
  at(T0 + E.ROUND + 1);
  r = await call('me', null, ana);
  assert.equal(r.body.settled.length, 0, 'not settled until 2 s after the close'); assert.equal(r.body.pending, 1);
  at(T0 + E.ROUND + 3);
  const balPre = r.body.account.balance;
  r = await call('me', null, ana);
  assert.equal(r.body.settled.length, 1); const s = r.body.settled[0];
  assert.equal(s.result, 'up'); assert(s.had); near(s.net, -20); near(s.returned, 7);
  near(r.body.account.balance, balPre + 7);
  assert.equal(r.body.pending, 0); assert.equal(r.body.account.trades, 2); assert.equal(r.body.account.wins, 1, 'the early sale was at a profit'); assert.equal(r.body.account.streak, 0);
  assert.equal((await call('me', null, ana)).body.settled.length, 0, 'settles only once');
  r = await call('me', null, bob);
  assert.equal(r.body.settled[0].result, 'up'); near(r.body.settled[0].net, -10);
  console.log('settlement tests passed');

  /* a winning round for Bob, then the leaderboard */
  price = () => 100000;
  at(T0 + E.ROUND + 20);
  r = await call('buy', { side: 'up', amount: 50 }, bob);
  const bobShares = r.body.fill.shares;
  price = t => (t < T0 + E.ROUND + 30 ? 100000 : 100500);
  at(T0 + 2 * E.ROUND + 5);
  r = await call('me', null, bob);
  near(r.body.settled[0].net, bobShares - 50); assert.equal(r.body.account.wins, 1); assert.equal(r.body.account.best, 1);
  const lb = (await call('lb', null, bob)).body;
  assert.deepStrictEqual(lb.all.map(x => x.name), ['Bob', 'Ana']);
  assert(lb.all[0].me && !lb.all[1].me);
  assert.equal(lb.you.all.rank, 1); near(lb.you.all.net, Math.round((bobShares - 60) * 100) / 100, 0.006);
  assert.equal(lb.weekStart, weekStart(T0 + 2 * E.ROUND));
  assert.equal(new Date(lb.weekStart * 1000).getUTCDay(), 1, 'weeks start on Monday');
  const anon = (await call('lb')).body;
  assert.equal(anon.you, undefined); assert.equal(anon.week.length, 2);
  console.log('leaderboard tests passed');

  /* top-ups: only when nearly out of money, and never counted as profit */
  assert.equal((await call('topup', {}, ana)).status, 400);
  const id = F.kv.get('name:ana'); const acct = JSON.parse(F.kv.get('u:' + id)); acct.balance = 3; F.kv.set('u:' + id, JSON.stringify(acct));
  r = await call('topup', {}, ana);
  assert.equal(r.status, 200); assert.equal(r.body.account.balance, 1000); assert.equal(r.body.account.topups, 1);
  near(r.body.account.net, acct.net);
  console.log('top-up tests passed');

  /* the lock: a second request while one is running is refused, not doubled */
  F.kv.set('lock:' + id, '1');
  assert.equal((await call('buy', { side: 'up', amount: 10 }, ana)).status, 409);
  F.kv.delete('lock:' + id);
  assert.equal(F.kv.has('lock:' + id), false);

  /* deleting an account frees the name and takes it off the leaderboard */
  {
    const code = (await call('join', { name: 'Gone' })).body.code;
    r = await call('remove', {}, code);
    assert.equal(r.status, 200); assert(r.body.removed);
    assert.equal((await call('me', null, code)).status, 401);
    assert(!(await call('lb')).body.all.some(x => x.name === 'Gone'));
    assert.equal((await call('join', { name: 'gone' })).status, 200, 'the name is free again');
  }

  /* daily reward: once per UTC day, climbing on consecutive days, never counted as profit */
  {
    const code = (await call('join', { name: 'Daily' })).body.code;
    const day0 = Math.ceil(nowMs / 86400000) * 86400;   // next UTC midnight
    const saved = nowMs;
    at(day0 + 3600);
    r = await call('daily', {}, code);
    assert.equal(r.status, 200, JSON.stringify(r.body)); assert.deepStrictEqual(r.body.reward, { amount: 25, streak: 1 });
    near(r.body.account.balance, 1025); assert.equal(r.body.account.net, 0, 'a reward is not profit');
    assert.deepStrictEqual(r.body.account.daily, { day: day0 / 86400, streak: 1 });
    assert.equal((await call('daily', {}, code)).status, 409, 'once a day');
    assert.equal((await call('daily', null, code)).status, 405);
    at(day0 + 86400 + 60);
    r = await call('daily', {}, code); assert.deepStrictEqual(r.body.reward, { amount: 50, streak: 2 }); near(r.body.account.balance, 1075);
    at(day0 + 4 * 86400 + 60);   // skipped two days: back to the first step, nothing taken away
    r = await call('daily', {}, code); assert.deepStrictEqual(r.body.reward, { amount: 25, streak: 1 }); near(r.body.account.balance, 1100);
    assert(!(await call('lb')).body.all.some(x => x.name === 'Daily' && x.net !== 0));
    let last = null;
    for (let i = 0; i < 9; i++) last = E.daily(last && { day: i - 1, streak: last.streak }, i);
    assert.equal(last.amount, 300, 'the ladder stops at the top step');
    nowMs = saved;
    console.log('daily reward tests passed');
  }

  /* invite bonus: the friend starts with +$500, the inviter gets +$500 after the friend's first finished trade */
  {
    const saved = nowMs;
    const host = (await call('join', { name: 'Host' }, '', 'POST', '5.5.5.1')).body;
    const ref = host.state.account.invite.code;
    assert.match(ref, /^[A-Z0-9]{6}$/); assert.equal(host.invite, undefined);
    assert.deepStrictEqual((await call('invite', { code: ref.toLowerCase() })).body, { name: 'Host', bonus: 500 });
    assert.equal((await call('invite', { code: 'ZZZZZZ' })).status, 404);
    assert.equal((await call('invite', null, '', 'GET')).status, 405);
    const bad = (await call('join', { name: 'NoBonus', ref: 'ZZZZZZ' }, '', 'POST', '5.5.5.2')).body;
    assert.equal(bad.invite, false); near(bad.state.account.balance, 1000);
    const fr = (await call('join', { name: 'Friend', ref }, '', 'POST', '5.5.5.3')).body;
    assert.deepStrictEqual(fr.invite, { amount: 500, from: 'Host' });
    near(fr.state.account.balance, 1500); assert.equal(fr.state.account.net, 0, 'the bonus is not profit');
    let h = (await call('me', null, host.code)).body;
    assert.deepStrictEqual([h.account.invite.joined, h.account.invite.played, h.account.balance], [1, 0, 1000], 'nothing paid before the friend plays');
    // the friend trades; the round settles; the next time the host is loaded the bonus arrives, once
    const rs = Math.ceil(nowMs / 1000 / 300) * 300 + 600;
    at(rs + 30);
    assert.equal((await call('buy', { side: 'up', amount: 10, expect: 0.6 }, fr.code)).status, 200);
    assert.equal((await call('buy', { side: 'down', amount: 10, expect: 0.6 }, fr.code)).status, 200);
    at(rs + E.ROUND + 10);
    await call('me', null, fr.code);
    h = (await call('me', null, host.code)).body;
    assert.deepStrictEqual(h.inviteReward, { friends: 1, amount: 500 }); near(h.account.balance, 1500); assert.equal(h.account.net, 0);
    assert.deepStrictEqual([h.account.invite.joined, h.account.invite.played, h.account.invite.paid], [1, 1, 1]);
    h = (await call('me', null, host.code)).body;
    assert.equal(h.inviteReward, undefined); near(h.account.balance, 1500, 1e-6);
    // more finished trades by the same friend pay nothing more
    at(rs + E.ROUND + 30);
    await call('buy', { side: 'up', amount: 10, expect: 0.6 }, fr.code);
    at(rs + 2 * E.ROUND + 10); await call('me', null, fr.code);
    near((await call('me', null, host.code)).body.account.balance, 1500);
    // the cap: at most INVITE_MAX paid friends
    const hid = F.kv.get('tok:' + require('crypto').createHash('sha256').update(host.code).digest('hex'));
    F.kv.set('invc:' + hid, '99');
    h = (await call('me', null, host.code)).body;
    assert.deepStrictEqual(h.inviteReward, { friends: E.INVITE_MAX - 1, amount: (E.INVITE_MAX - 1) * 500 });
    assert.equal((await call('me', null, host.code)).body.inviteReward, undefined);
    // deleting the host frees the invite code
    await call('remove', {}, host.code);
    assert.equal((await call('invite', { code: ref })).status, 404);
    nowMs = saved;
    console.log('invite tests passed');
  }

  /* anonymous usage counts: per-day unique phones (new / returning, by app), event totals, nothing personal */
  {
    const saved = nowMs, day = Math.floor(nowMs / 86400000);
    const ping = (b, ip) => core.handle({ method: 'POST', action: 'ping', body: b, token: '', ip: ip || '9.9.9.9' });
    const A = 'a'.repeat(32), B = 'b'.repeat(32), C = 'c'.repeat(16);
    assert.equal((await call('ping', null, '', 'GET')).status, 405);
    assert.deepStrictEqual((await ping({ id: A, app: 'ios', first: day, n: { open: 1, trade: 3 } })).body, { ok: true });
    await ping({ id: A, app: 'ios', first: day, n: { trade: 2, daily: 1 } });                  // same phone again: still one player
    await ping({ id: B, app: 'web', first: day - 5, n: { open: 1, share: 1, bogus: 50 } });    // returning, unknown event ignored
    await ping({ id: C, app: 'toaster', first: day - 1, n: { open: 9999 } });                // unknown app -> web, count capped
    await ping({ id: 'not an id', n: { open: 1 } }); await ping({});                          // dropped quietly
    for (let i = 0; i < 125; i++) await ping({ id: 'd'.repeat(30) + String(i % 100).padStart(2, '0'), n: { open: 1 } }, '7.7.7.7');
    r = await call('stats');
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const s = r.body, t = s.days[0];
    assert.equal(s.days.length, 30); assert.equal(t.day, new Date(day * 86400000).toISOString().slice(0, 10));
    assert.equal(t.players, 3 + 100, 'one network is limited to 120 pings an hour, and the same id counts once');
    assert.equal(t.new, 1 + 100); assert.equal(t.back, 2); assert.equal(t.ios, 1); assert.equal(t.web, 102); assert.equal(t.android, 0);
    assert.equal(t.trades, 5); assert.equal(t.rewards, 1); assert.equal(t.shares, 1); assert.equal(t.opens, 1 + 1 + 200 + 120);
    assert.equal(s.players7, 103); assert.equal(s.players30, 103); assert(s.accounts >= 3);
    assert(!JSON.stringify(s).includes(A), 'ids never come back out');
    at(saved / 1000 + 86400);   // the next day: A comes back
    await ping({ id: A, app: 'ios', first: day, n: { open: 1 } });
    r = await call('stats');
    assert.equal(r.body.days[0].players, 1); assert.equal(r.body.days[0].back, 1); assert.equal(r.body.days[1].players, 103);
    assert.equal(r.body.players7, 103, 'a phone seen on two days counts once over the week');
    nowMs = saved;
    console.log('metrics tests passed');
  }

  /* too many new accounts from one network */
  let last;
  for (let i = 0; i < 12; i++) last = await call('join', { name: 'p' + i });
  assert.equal(last.status, 429);
  console.log('server tests passed');
})().catch(e => { console.error(e); process.exit(1); });
