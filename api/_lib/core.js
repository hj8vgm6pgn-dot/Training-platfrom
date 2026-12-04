/* BTC5 server core: accounts, server-checked trades, settlement and the leaderboard. Play money only:
   nothing here takes deposits or pays out anything of value.

   The phone or browser shows prices from its own live feed, but every leaderboard trade is checked here
   against Binance's 1-second candles, so a changed app cannot invent fills or results.
   Storage and market data are passed in, so tests run with a fake database and made-up prices. */
const E = require('./engine.js');
const crypto = require('crypto');

const START = 1000;            // starting balance, and the top-up amount
const TOPUP_BELOW = 10;        // a top-up is allowed when balance plus money in play is under this
const HIST = 500;              // settled trades kept per player
const MAX_AMOUNT = 10000;
const SLIP = 0.05;             // how far the server price may be worse than the price the player saw (prices move fast near the close)
const WARMUP = 600;            // seconds of price history used to measure volatility before a round
const SETTLE_AFTER = 2;        // seconds after the close before a round is settled
const WEEK = 7 * 86400, MONDAY0 = 4 * 86400;   // 1 Jan 1970 was a Thursday; weeks start Monday 00:00 UTC
const weekStart = s => Math.floor((s - MONDAY0) / WEEK) * WEEK + MONDAY0;
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const NAME = { up: 'UP', down: 'DOWN' };
/* Anonymous usage counts (metrics). Each phone or browser sends a random id it made itself (no name, email or
   account), its app type, the UTC day it first opened BTC5 and a few event counts. The server keeps only per-day
   totals: unique ids go into Redis HyperLogLogs, which can count them but cannot list them back. Kept 400 days. */
const EVENTS = ['open', 'trade', 'daily', 'share', 'join'];
const APPS = ['web', 'ios', 'android'];
const METRIC_TTL = String(400 * 86400);
const STATS_DAYS = 30;
const dayName = d => new Date(d * 86400000).toISOString().slice(0, 10);

const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const fail = (status, error) => Object.assign(new Error(error), { status, public: true });
const normCode = c => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/* Walk 1-second candles in order. Volatility follows the app's formula; the round's opening price is the
   open of its first candle. onSec(t, price, open, sigma) runs for each second from the round start on. */
function replay(cands, start, upto, onSec) {
  let v = E.SIGMA_DEFAULT ** 2, prev = null, open = null, price = null, last = null;
  for (const k of cands) {
    if (k.t > upto) break;
    if (prev != null) v = E.nextVariance(v, prev, k.c);
    prev = k.c; price = k.c; last = k.t;
    if (open == null && k.t >= start) open = k.o;
    if (open != null && onSec) onSec(k.t, k.c, open, E.sigmaFrom(v));
  }
  return { price, open, sigma: E.sigmaFrom(v), last };
}

function makeCore({ db, market, now = () => Date.now(), randomBytes = n => crypto.randomBytes(n) }) {
  const one = async c => (await db([c]))[0];
  const nowSec = () => now() / 1000;

  function newCode() {
    const b = randomBytes(16);
    let s = '';
    for (let i = 0; i < 16; i++) s += CODE_CHARS[b[i] % CODE_CHARS.length];
    return s;
  }

  /* ---------- per-player state, loaded and saved around each request under a short lock ---------- */
  async function withUser(token, fn) {
    const code = normCode(token);
    if (!code) throw fail(401, 'Sign in first.');
    const id = await one(['GET', 'tok:' + sha(code)]);
    if (!id) throw fail(401, 'That code does not match an account.');
    if ((await one(['SET', 'lock:' + id, '1', 'NX', 'PX', '8000'])) !== 'OK') throw fail(409, 'Still working on your last request. Try again.');
    try {
      const [a, o, ic, ij] = await db([['GET', 'u:' + id], ['GET', 'u:' + id + ':open'], ['GET', 'invc:' + id], ['GET', 'invj:' + id]]);
      if (!a) throw fail(401, 'That code does not match an account.');
      const ctx = { id, acct: JSON.parse(a), open: o ? JSON.parse(o) : { rounds: {}, seq: 1 }, hist: [], lb: [], settled: [], fills: [], dirty: false,
        invited: { played: Number(ic) || 0, joined: Number(ij) || 0 }, inviteReward: null };
      let out, err = null;
      try { await invites(ctx); await settleDue(ctx); out = await fn(ctx); } catch (e) { err = e; }
      if (ctx.dirty) await save(ctx);
      if (err) throw err;
      return out;
    } finally { await one(['DEL', 'lock:' + id]); }
  }

  /* Invite codes: short public codes (not the private sign-in code) that friends type or follow in a link.
     ref:<code> -> account id. Accounts from before invites get one the first time they are loaded. */
  async function newRef(id) {
    for (let i = 0; i < 8; i++) {
      const b = randomBytes(6); let r = '';
      for (let j = 0; j < 6; j++) r += CODE_CHARS[b[j] % CODE_CHARS.length];
      if ((await one(['SET', 'ref:' + r, id, 'NX'])) === 'OK') return r;
    }
    throw fail(500, 'Could not make an invite code. Try again.');
  }
  /* Pay the inviter for friends whose first trade has finished. Friends' requests only bump the invc:<id> counter
     (they cannot write this account, which may be busy under its own lock); the payout happens here, under ours. */
  async function invites(ctx) {
    const a = ctx.acct;
    if (!a.ref) { a.ref = await newRef(ctx.id); ctx.dirty = true; }
    const due = Math.min(ctx.invited.played, E.INVITE_MAX), paid = a.invitesPaid || 0;
    if (due > paid) {
      const amount = (due - paid) * E.INVITE;
      a.balance += amount; a.bonus = (a.bonus || 0) + amount; a.invitesPaid = due; ctx.dirty = true;
      ctx.inviteReward = { friends: due - paid, amount };
    }
  }

  async function save(ctx) {
    const cmds = [['SET', 'u:' + ctx.id, JSON.stringify(ctx.acct)], ['SET', 'u:' + ctx.id + ':open', JSON.stringify(ctx.open)]];
    if (ctx.hist.length) {
      cmds.push(['LPUSH', 'u:' + ctx.id + ':hist', ...ctx.hist.map(h => JSON.stringify(h))]);
      cmds.push(['LTRIM', 'u:' + ctx.id + ':hist', '0', String(HIST - 1)]);
    }
    await db(cmds.concat(ctx.lb), { tx: true });
  }

  function roundState(ctx, start) {
    return ctx.open.rounds[start] || (ctx.open.rounds[start] = { positions: { up: null, down: null }, orders: [] });
  }

  /* A settled trade: history, player totals and both leaderboards. */
  function record(ctx, entry) {
    ctx.hist.push(entry); ctx.dirty = true;
    if (entry.voided) return;
    const a = ctx.acct, pl = entry.payout - entry.cost;
    a.net += pl; a.trades++;
    if (a.invitedBy && !a.inviteDone) {   // first finished trade of an invited player: the inviter earns the bonus
      a.inviteDone = true;
      ctx.lb.push(['INCR', 'invc:' + a.invitedBy]);
    }
    if (pl > 0) { a.wins++; a.streak++; if (a.streak > a.best) a.best = a.streak; } else a.streak = 0;
    const wk = 'lb:w:' + weekStart(entry.t);
    ctx.lb.push(['ZINCRBY', 'lb:all', String(pl), ctx.id], ['ZINCRBY', wk, String(pl), ctx.id], ['EXPIRE', wk, String(60 * 86400)]);
  }

  /* Fill waiting limit orders of round `start` at every second where the ask came down to the limit. */
  function checkFills(ctx, start, cands, upto) {
    const rs = ctx.open.rounds[start];
    if (!rs || !rs.orders.length) return;
    replay(cands, start, Math.min(upto, start + E.ROUND - 1), (t, price, open, sigma) => {
      if (!rs.orders.length) return;
      const q = E.quote(E.fairUp(price, open, sigma, start + E.ROUND - t));
      rs.orders = rs.orders.filter(o => {
        if (t <= o.at || q[o.side].ask > o.price + 1e-9) return true;
        const pos = rs.positions[o.side] || (rs.positions[o.side] = { shares: 0, cost: 0 });
        pos.shares += E.limitShares(o.amount, o.price); pos.cost += o.amount;
        ctx.fills.push({ id: o.id, side: o.side, price: o.price, amount: o.amount, t });
        ctx.dirty = true;
        return false;
      });
    });
  }

  /* Settle every finished round: last fills, then pay winners and return unfilled orders. */
  async function settleDue(ctx) {
    const t = nowSec();
    for (const key of Object.keys(ctx.open.rounds).sort()) {
      const start = Number(key), rs = ctx.open.rounds[key];
      if (t < start + E.ROUND + SETTLE_AFTER) continue;
      if (!(rs.positions.up || rs.positions.down || rs.orders.length)) { delete ctx.open.rounds[key]; ctx.dirty = true; continue; }
      const k = await market.round(start);
      const voided = !k && t > start + E.ROUND + 3600;   // no price for the round an hour later: cancel it
      if (!k && !voided) continue;                       // the closing price is not published yet
      if (rs.orders.length && k) {
        try { checkFills(ctx, start, await market.seconds(start - WARMUP, start + E.ROUND - 1), start + E.ROUND - 1); } catch (e) { /* no candles: orders are returned below */ }
      }
      const result = k ? E.settle(k.open, k.close) : null;
      let cost = 0, payout = 0, had = false;
      for (const side of ['up', 'down']) {
        const pos = rs.positions[side];
        if (!pos) continue;
        had = true;
        const pay = voided ? pos.cost : (side === result ? pos.shares : 0);
        cost += pos.cost; payout += pay;
        record(ctx, { t: start, side, cost: pos.cost, payout: pay, voided: voided || undefined });
      }
      for (const o of rs.orders) ctx.acct.balance += o.amount;
      ctx.acct.balance += payout;
      ctx.settled.push({ start, open: k ? k.open : null, close: k ? k.close : null, result, had, voided, net: payout - cost, returned: rs.orders.reduce((a, o) => a + o.amount, 0) });
      delete ctx.open.rounds[key]; ctx.dirty = true;
    }
  }

  /* Prices for the round in progress, checked fresh from the market. Fills waiting orders first. */
  async function live(ctx) {
    const t = nowSec(), start = E.roundStart(Math.floor(t));
    if (start + E.ROUND - t <= E.LOCK) throw fail(409, `This round is closing. The next one opens in ${Math.ceil(start + E.ROUND - t)}s.`);
    let cands;
    try { cands = await market.seconds(start - WARMUP, Math.floor(t)); } catch (e) { throw fail(503, 'Could not check the live price. Try again in a moment.'); }
    const m = replay(cands, start, Math.floor(t));
    if (m.open == null || m.last == null || t - m.last > 5) throw fail(503, 'Could not check the live price. Try again in a moment.');
    checkFills(ctx, start, cands, Math.floor(t));
    return { start, t, q: E.quote(E.fairUp(m.price, m.open, m.sigma, start + E.ROUND - t)) };
  }

  const inPlay = ctx => Object.values(ctx.open.rounds).reduce((a, rs) =>
    a + ['up', 'down'].reduce((b, s) => b + (rs.positions[s] ? rs.positions[s].cost : 0), 0) + rs.orders.reduce((b, o) => b + o.amount, 0), 0);

  function checkSide(side) { if (side !== 'up' && side !== 'down') throw fail(400, 'Pick UP or DOWN.'); }
  function checkAmount(ctx, amount) {
    if (typeof amount !== 'number' || !(amount >= 1 && amount <= MAX_AMOUNT) || Math.abs(amount * 100 - Math.round(amount * 100)) > 1e-6) throw fail(400, `Amounts go from $1 to $${MAX_AMOUNT.toLocaleString('en-US')}.`);
    if (amount > ctx.acct.balance + 1e-9) throw fail(400, `Not enough balance for $${amount}. You have $${ctx.acct.balance.toFixed(2)}.`);
  }

  async function state(ctx, withHistory) {
    const start = E.roundStart(Math.floor(nowSec()));
    const rs = ctx.open.rounds[start] || { positions: { up: null, down: null }, orders: [] };
    const out = {
      account: { name: ctx.acct.name, balance: ctx.acct.balance, net: ctx.acct.net, trades: ctx.acct.trades, wins: ctx.acct.wins, best: ctx.acct.best, streak: ctx.acct.streak, topups: ctx.acct.topups, inPlay: inPlay(ctx), daily: ctx.acct.daily || null,
        invite: { code: ctx.acct.ref, joined: ctx.invited.joined, played: ctx.invited.played, paid: ctx.acct.invitesPaid || 0, bonus: E.INVITE, max: E.INVITE_MAX } },
      round: { start, positions: rs.positions, orders: rs.orders.map(o => ({ id: o.id, side: o.side, price: o.price, amount: o.amount })) },
      settled: ctx.settled, fills: ctx.fills, inviteReward: ctx.inviteReward || undefined,
      pending: Object.keys(ctx.open.rounds).filter(k => Number(k) < start).length,
      now: now()
    };
    if (withHistory || ctx.hist.length) {   // saved history plus this request's entries (saved after the reply is built)
      const saved = (await one(['LRANGE', 'u:' + ctx.id + ':hist', '0', String(HIST - 1)]) || []).map(s => JSON.parse(s));
      out.history = ctx.hist.slice().reverse().concat(saved).slice(0, HIST);
    }
    return out;
  }

  /* ---------- actions ---------- */
  const actions = {
    async health() { await one(['GET', 'health']); return { ok: true }; },

    async join({ body, ip }) {
      const name = String((body && body.name) || '').trim().replace(/\s+/g, ' ');
      if (!/^[A-Za-z0-9 _.-]{2,16}$/.test(name)) throw fail(400, 'Use 2 to 16 letters, numbers, spaces, dots, dashes or underscores.');
      const [n] = await db([['INCR', 'join:' + (ip || '?')], ['EXPIRE', 'join:' + (ip || '?'), '3600']]);
      if (n > 10) throw fail(429, 'Too many new accounts from this network. Try again later.');
      const id = randomBytes(8).toString('hex');
      if ((await one(['SET', 'name:' + name.toLowerCase(), id, 'NX'])) !== 'OK') throw fail(409, `The name ${name} is taken. Try another.`);
      const code = newCode();
      const acct = { id, name, balance: START, net: 0, trades: 0, wins: 0, streak: 0, best: 0, topups: 0, created: Math.floor(nowSec()) };
      // an invite code (optional): the new player starts with the bonus; the inviter earns theirs after the first trade
      const ref = normCode(body && body.ref);
      let inviter = null, invite;
      if (ref) {
        const iid = await one(['GET', 'ref:' + ref]), ia = iid && await one(['GET', 'u:' + iid]);
        if (ia) { inviter = iid; invite = { amount: E.INVITE, from: JSON.parse(ia).name }; } else invite = false;
      }
      if (inviter) { acct.invitedBy = inviter; acct.balance += E.INVITE; acct.bonus = E.INVITE; }
      acct.ref = await newRef(id);
      const cmds = [['SET', 'u:' + id, JSON.stringify(acct)], ['SET', 'tok:' + sha(code), id], ['ZADD', 'lb:all', '0', id]];
      if (inviter) cmds.push(['INCR', 'invj:' + inviter]);
      await db(cmds, { tx: true });
      return withUser(code, async ctx => ({ code, invite, state: await state(ctx, true) }));
    },

    async login({ body }) {
      return withUser(body && body.code, async ctx => ({ state: await state(ctx, true) }));
    },

    async me({ token }) {
      return withUser(token, async ctx => {
        // bring waiting limit orders up to date; if prices are unreachable they are checked next time
        const t = Math.floor(nowSec()), start = E.roundStart(t), rs = ctx.open.rounds[start];
        if (rs && rs.orders.length) { try { checkFills(ctx, start, await market.seconds(start - WARMUP, t), t); } catch (e) { /* later */ } }
        return state(ctx, true);
      });
    },

    async buy({ token, body }) {
      return withUser(token, async ctx => {
        const { side, amount, expect } = body || {};
        checkSide(side); checkAmount(ctx, amount);
        const m = await live(ctx), ask = m.q[side].ask;
        if (expect > 0 && ask > expect + SLIP + 1e-9) throw fail(409, `The price moved to ${Math.round(ask * 100)}¢. Check it and tap again.`);
        const shares = E.instantShares(amount, ask);
        const pos = roundState(ctx, m.start).positions;
        const p = pos[side] || (pos[side] = { shares: 0, cost: 0 });
        p.shares += shares; p.cost += amount; ctx.acct.balance -= amount; ctx.dirty = true;
        return Object.assign(await state(ctx), { fill: { side, price: ask, shares, amount } });
      });
    },

    async limit({ token, body }) {
      return withUser(token, async ctx => {
        const { side, amount, cents } = body || {};
        checkSide(side); checkAmount(ctx, amount);
        if (!(Number.isInteger(cents) && cents >= 1 && cents <= 99)) throw fail(400, 'Set a limit price between 1¢ and 99¢.');
        const m = await live(ctx), price = cents / 100;
        if (price >= m.q[side].ask - 1e-9) throw fail(409, `${cents}¢ would fill right away. Switch to Instant, or set a price below ${Math.round(m.q[side].ask * 100)}¢.`);
        const rs = roundState(ctx, m.start), id = ctx.open.seq++;
        rs.orders.push({ id, side, price, amount, at: Math.floor(m.t) });
        ctx.acct.balance -= amount; ctx.dirty = true;
        return Object.assign(await state(ctx), { order: { id, side, price, amount } });
      });
    },

    async cancel({ token, body }) {
      return withUser(token, async ctx => {
        const id = body && body.id;
        for (const rs of Object.values(ctx.open.rounds)) {
          const o = rs.orders.find(x => x.id === id);
          if (!o) continue;
          // check it did not fill before the cancel arrived
          if (E.roundStart(Math.floor(nowSec())) === E.roundStart(o.at)) await live(ctx);
          if (!rs.orders.includes(o)) return Object.assign(await state(ctx), { cancelled: false });
          rs.orders = rs.orders.filter(x => x !== o); ctx.acct.balance += o.amount; ctx.dirty = true;
          return Object.assign(await state(ctx), { cancelled: true });
        }
        throw fail(404, 'That order is no longer waiting.');
      });
    },

    async sell({ token, body }) {
      return withUser(token, async ctx => {
        const { side, expect } = body || {};
        checkSide(side);
        const m = await live(ctx), rs = ctx.open.rounds[m.start], pos = rs && rs.positions[side];
        if (!pos) throw fail(404, `You have no ${NAME[side]} position in this round.`);
        const bid = m.q[side].bid;
        if (expect > 0 && bid < expect - SLIP - 1e-9) throw fail(409, `The price moved to ${Math.round(bid * 100)}¢. Check it and tap again.`);
        const proceeds = E.sellProceeds(pos.shares, bid);
        ctx.acct.balance += proceeds; rs.positions[side] = null;
        record(ctx, { t: m.start, side, cost: pos.cost, payout: proceeds, sold: true });
        return Object.assign(await state(ctx), { sale: { side, price: bid, proceeds, cost: pos.cost } });
      });
    },

    /* Who an invite code belongs to, for the "Ana invited you" card. Only the name, which the board shows anyway. */
    async invite({ body }) {
      const ref = normCode(body && body.code);
      const iid = ref && ref.length <= 12 && await one(['GET', 'ref:' + ref]), ia = iid && await one(['GET', 'u:' + iid]);
      if (!ia) throw fail(404, 'That invite code was not found.');
      return { name: JSON.parse(ia).name, bonus: E.INVITE };
    },

    /* Delete your own account: name, code, history and leaderboard places. Money in play is simply dropped (play money). */
    async remove({ token }) {
      return withUser(token, async ctx => {
        const wk = 'lb:w:' + weekStart(Math.floor(nowSec()));
        await db([['DEL', 'u:' + ctx.id], ['DEL', 'u:' + ctx.id + ':open'], ['DEL', 'u:' + ctx.id + ':hist'],
          ['DEL', 'name:' + ctx.acct.name.toLowerCase()], ['DEL', 'tok:' + sha(normCode(token))],
          ['ZREM', 'lb:all', ctx.id], ['ZREM', wk, ctx.id], ['DEL', 'ref:' + ctx.acct.ref],
          ['DEL', 'invc:' + ctx.id], ['DEL', 'invj:' + ctx.id]], { tx: true });
        ctx.dirty = false;   // nothing left to save
        return { removed: true };
      });
    },

    async topup({ token }) {
      return withUser(token, async ctx => {
        if (ctx.acct.balance + inPlay(ctx) >= TOPUP_BELOW) throw fail(400, `Top-ups are for when you are below $${TOPUP_BELOW}.`);
        ctx.acct.balance = START; ctx.acct.topups++; ctx.dirty = true;
        return state(ctx);
      });
    },

    /* Daily reward: once per UTC day, more on consecutive days (Engine.daily). Play money added to the balance;
       like a top-up it never counts as leaderboard profit. */
    async daily({ token }) {
      return withUser(token, async ctx => {
        const day = E.utcDay(Math.floor(nowSec())), d = E.daily(ctx.acct.daily || null, day);
        if (!d.can) throw fail(409, "You have already collected today's reward. The next one is ready after 00:00 UTC.");
        ctx.acct.balance += d.amount; ctx.acct.bonus = (ctx.acct.bonus || 0) + d.amount;
        ctx.acct.daily = { day, streak: d.streak }; ctx.dirty = true;
        return Object.assign(await state(ctx), { reward: { amount: d.amount, streak: d.streak } });
      });
    },

    /* Anonymous usage counts from the app (see EVENTS above). Always answers ok so a phone never retries or shows
       an error; bad or excessive pings are just dropped. */
    async ping({ body, ip }) {
      const b = body || {}, id = String(b.id || '');
      if (!/^[a-f0-9]{16,32}$/.test(id)) return { ok: true };
      const [n] = await db([['INCR', 'pingip:' + (ip || '?')], ['EXPIRE', 'pingip:' + (ip || '?'), '3600']]);
      if (n > 120) return { ok: true };
      const day = E.utcDay(Math.floor(nowSec())), k = 'm:' + day;
      const app = APPS.includes(b.app) ? b.app : 'web';
      const first = Number.isInteger(b.first) ? b.first : day;
      const cmds = [['PFADD', k + ':dev', id], ['PFADD', k + ':' + app, id], ['PFADD', k + (first < day ? ':back' : ':new'), id]];
      for (const ev of EVENTS) {
        const c = Math.floor(Number(b.n && b.n[ev]) || 0);
        if (c > 0) cmds.push(['HINCRBY', k + ':ev', ev, String(Math.min(c, 200))]);
      }
      for (const suf of [':dev', ':' + app, first < day ? ':back' : ':new', ':ev']) cmds.push(['EXPIRE', k + suf, METRIC_TTL]);
      await db(cmds);
      return { ok: true };
    },

    /* Totals for the stats page: the last 30 UTC days (newest first), players over 7 and 30 days, and the number
       of leaderboard accounts. Only counts, never ids or names. */
    async stats() {
      const today = E.utcDay(Math.floor(nowSec())), days = [];
      for (let i = 0; i < STATS_DAYS; i++) days.push(today - i);
      const per = ['dev', 'new', 'back', ...APPS];
      const cmds = [];
      for (const d of days) { for (const x of per) cmds.push(['PFCOUNT', 'm:' + d + ':' + x]); cmds.push(['HGETALL', 'm:' + d + ':ev']); }
      cmds.push(['PFCOUNT', ...days.slice(0, 7).map(d => 'm:' + d + ':dev')], ['PFCOUNT', ...days.map(d => 'm:' + d + ':dev')], ['ZCARD', 'lb:all']);
      const r = await db(cmds);
      const hash = h => { const o = {}; if (Array.isArray(h)) for (let i = 0; i < h.length; i += 2) o[h[i]] = h[i + 1]; else Object.assign(o, h || {}); return o; };
      const out = days.map((d, i) => {
        const row = { day: dayName(d) }, base = i * (per.length + 1);
        per.forEach((x, j) => { row[x === 'dev' ? 'players' : x] = Number(r[base + j]) || 0; });
        const ev = hash(r[base + per.length]);
        for (const e of EVENTS) row[e === 'open' ? 'opens' : e === 'trade' ? 'trades' : e === 'daily' ? 'rewards' : e === 'share' ? 'shares' : 'joins'] = Number(ev[e]) || 0;
        return row;
      });
      const tail = r.length - 3;
      return { days: out, players7: Number(r[tail]) || 0, players30: Number(r[tail + 1]) || 0, accounts: Number(r[tail + 2]) || 0, now: now() };
    },

    /* Leaderboard: this week and all time, ranked by profit from settled trades. Top-ups never count. */
    async lb({ token }) {
      const wk = weekStart(Math.floor(nowSec()));
      const [all, week] = await db([['ZREVRANGE', 'lb:all', '0', '49', 'WITHSCORES'], ['ZREVRANGE', 'lb:w:' + wk, '0', '49', 'WITHSCORES']]);
      const pairs = arr => { const out = []; for (let i = 0; i < (arr || []).length; i += 2) out.push({ id: arr[i], net: Number(arr[i + 1]) }); return out; };
      const A = pairs(all), W = pairs(week);
      let me = null;
      const code = normCode(token);
      if (code) me = await one(['GET', 'tok:' + sha(code)]);
      const ids = [...new Set(A.concat(W).map(x => x.id).concat(me ? [me] : []))];
      const names = {};
      if (ids.length) (await one(['MGET', ...ids.map(i => 'u:' + i)])).forEach((s, i) => { if (s) names[ids[i]] = JSON.parse(s).name; });
      const rows = list => list.filter(x => names[x.id]).map((x, i) => ({ rank: i + 1, name: names[x.id], net: Math.round(x.net * 100) / 100, me: x.id === me || undefined }));
      const out = { week: rows(W), all: rows(A), weekStart: wk };
      if (me) {
        const [ra, sa, rw, sw] = await db([['ZREVRANK', 'lb:all', me], ['ZSCORE', 'lb:all', me], ['ZREVRANK', 'lb:w:' + wk, me], ['ZSCORE', 'lb:w:' + wk, me]]);
        out.you = { name: names[me], all: ra == null ? null : { rank: ra + 1, net: Math.round(Number(sa) * 100) / 100 }, week: rw == null ? null : { rank: rw + 1, net: Math.round(Number(sw) * 100) / 100 } };
      }
      return out;
    }
  };

  const POST = new Set(['join', 'login', 'buy', 'limit', 'cancel', 'sell', 'topup', 'daily', 'remove', 'ping', 'invite']);
  /* One entry point: { method, action, body, token, ip } -> { status, body } */
  async function handle({ method, action, body, token, ip }) {
    const fn = Object.prototype.hasOwnProperty.call(actions, action) ? actions[action] : null;
    if (!fn) return { status: 404, body: { error: 'Unknown request.' } };
    if (POST.has(action) && method !== 'POST') return { status: 405, body: { error: 'Use POST.' } };
    try { return { status: 200, body: await fn({ body, token, ip }) }; } catch (e) {
      if (e.public) return { status: e.status, body: { error: e.message } };
      return { status: 500, body: { error: 'The BTC5 server had a problem. Try again.' } };
    }
  }
  return { handle, replay };
}

module.exports = { makeCore, replay, weekStart, START, SLIP, WARMUP };
