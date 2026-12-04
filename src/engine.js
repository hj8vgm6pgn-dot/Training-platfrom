/* BTC5 market engine: pure functions, no DOM. */
const Engine = (() => {
  const ROUND = 300;        // seconds per round
  const LOCK = 5;           // no new orders in the final seconds
  const FEE = 0.01;         // taker fee on instant orders
  const HALF_SPREAD = 0.01; // 1 cent each side of the fair price
  const SIGMA_DEFAULT = 0.00012; // per-second volatility used until enough data
  const SIGMA_MIN = 0.00003, SIGMA_MAX = 0.0006;
  const POOL_ENTRY = 120;   // pool mode: entries accepted for the first 2 minutes of a round
  const POOL_CUT = 0.03;    // pool mode: platform share of the pot

  const r2 = x => Math.round(x * 100) / 100;

  function normCdf(x) {
    const t = 1 / (1 + 0.2316419 * Math.abs(x));
    const d = 0.3989422804014327 * Math.exp(-x * x / 2);
    const p = d * t * (0.319381530 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
    return x > 0 ? 1 - p : p;
  }

  const roundStart = tsSec => Math.floor(tsSec / ROUND) * ROUND;

  /* Chance that the round closes at or above its opening price. */
  function fairUp(price, open, sigma, remaining) {
    if (!(price > 0) || !(open > 0)) return 0.5;
    const tau = Math.max(remaining, 0.5);
    return normCdf(Math.log(price / open) / (sigma * Math.sqrt(tau)));
  }

  /* Price per share for each side. A winning share pays $1. */
  function quote(pUp) {
    const m = Math.min(0.98, Math.max(0.02, pUp));
    const mid = { up: m, down: 1 - m };
    const q = {};
    for (const s of ['up', 'down']) {
      q[s] = {
        ask: Math.min(0.99, r2(mid[s] + HALF_SPREAD)),
        bid: Math.max(0.01, r2(mid[s] - HALF_SPREAD))
      };
    }
    return q;
  }

  const instantShares = (amount, ask) => amount * (1 - FEE) / ask;   // taker
  const limitShares = (amount, price) => amount / price;             // maker, no fee
  const sellProceeds = (shares, bid) => shares * bid * (1 - FEE);    // taker
  const settle = (open, close) => (close >= open ? 'up' : 'down');

  function nextVariance(prevVar, prevPrice, price, lambda = 0.97) {
    if (!(prevPrice > 0) || !(price > 0)) return prevVar;
    const r = Math.log(price / prevPrice);
    return lambda * prevVar + (1 - lambda) * r * r;
  }
  /* Pool mode: winners split the pot, less the platform cut, in proportion to their stake. */
  const poolPayout = (mine, sidePool, pot) => (sidePool > 0 ? mine / sidePool * pot * (1 - POOL_CUT) : 0);
  const poolMultiplier = (sidePool, pot, add = 0) => (sidePool + add > 0 ? (pot + add) * (1 - POOL_CUT) / (sidePool + add) : 0);

  const sigmaFrom = variance => Math.min(SIGMA_MAX, Math.max(SIGMA_MIN, Math.sqrt(variance)));

  /* Practice order book. The house quote is the top of the book; the other resting orders are simulated.
     Sizes come from a hash of (key, price), so a level keeps its size while the key stays the same. */
  const BOOK_LEVELS = 5;
  function hash01(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return (h >>> 0) / 4294967296;
  }
  function bookSide(top, dir, key, levels = BOOK_LEVELS) {
    const out = [];
    for (let i = 0; i < levels; i++) {
      const price = r2(top + dir * 0.01 * i);
      if (price < 0.01 || price > 0.99) break;
      out.push({ price, shares: Math.round((60 + 340 * hash01(key + ':' + price.toFixed(2))) * (1 + 0.5 * i)), mine: 0 });
    }
    return out;
  }
  /* One side's book: asks (people selling, cheapest first) and bids (people buying, best first).
     `mine` are the user's resting limit buys for this side ({price, amount}); they are real and join the bids. */
  function book(sideQuote, key, mine = []) {
    const asks = bookSide(sideQuote.ask, +1, key + ':a');
    const bids = bookSide(sideQuote.bid, -1, key + ':b');
    for (const o of mine) {
      const shares = limitShares(o.amount, o.price);
      const lvl = bids.find(b => Math.abs(b.price - o.price) < 1e-9);
      if (lvl) { lvl.shares += shares; lvl.mine += shares; } else bids.push({ price: o.price, shares, mine: shares });
    }
    bids.sort((a, b) => b.price - a.price);
    return { asks, bids, spread: r2(sideQuote.ask - sideQuote.bid) };
  }

  /* Player stats from settled history (newest first, as the app stores it). Returned money is not a trade.
     A trade is a win when it paid back more than it cost, including positions sold early at a profit. */
  function stats(history) {
    let trades = 0, wins = 0, net = 0, best = 0, run = 0;
    for (let i = history.length - 1; i >= 0; i--) {
      const h = history[i];
      if (h.voided) continue;
      const pl = h.payout - h.cost;
      trades++; net += pl;
      if (pl > 0) { wins++; run++; if (run > best) best = run; } else run = 0;
    }
    return { trades, wins, winRate: trades ? wins / trades : 0, net: r2(net), bestStreak: best, streak: run };
  }


  /* Daily reward (play money). Days are UTC days (day number = floor(seconds / 86400)). Collecting on
     consecutive days climbs the ladder; after the last step it stays there. Missing a day starts again at
     step 1 and nothing is taken away. last: { day, streak } of the last collection, or null. */
  const DAILY = [25, 50, 75, 100, 150, 200, 300];
  const utcDay = sec => Math.floor(sec / 86400);
  function daily(last, day) {
    const done = !!last && last.day === day;
    const streak = done ? last.streak : last && last.day === day - 1 ? last.streak + 1 : 1;
    const step = Math.min(streak, DAILY.length);
    return { can: !done, streak, amount: DAILY[step - 1], step, next: DAILY[Math.min(streak + (done ? 1 : 0), DAILY.length) - 1] };
  }

  /* Invite bonus (play money, leaderboard accounts): a friend who joins with your invite code starts with INVITE
     extra, and you get INVITE once their first trade has finished, for up to INVITE_MAX friends. */
  const INVITE = 500, INVITE_MAX = 20;

  return { ROUND, LOCK, FEE, SIGMA_DEFAULT, POOL_ENTRY, POOL_CUT, poolPayout, poolMultiplier, normCdf, roundStart, fairUp, quote,
    instantShares, limitShares, sellProceeds, settle, nextVariance, sigmaFrom, BOOK_LEVELS, hash01, book, stats, DAILY, utcDay, daily, INVITE, INVITE_MAX };
})();
if (typeof module !== 'undefined') module.exports = Engine;
