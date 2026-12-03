const E = require(process.argv[2] || require("path").join(__dirname, "..", "engine.js"));
const assert = require('assert');
const near = (a, b, e = 1e-6) => assert(Math.abs(a - b) < e, `${a} vs ${b}`);
near(E.normCdf(0), 0.5); near(E.normCdf(1.96), 0.975, 1e-3); near(E.normCdf(-1) + E.normCdf(1), 1);
assert.equal(E.roundStart(1000), 900); assert.equal(E.roundStart(1200), 1200);
near(E.fairUp(100, 100, 0.00012, 150), 0.5);
assert(E.fairUp(100.5, 100, 0.00012, 2) > 0.99); assert(E.fairUp(99.5, 100, 0.00012, 2) < 0.01);
assert(E.fairUp(100.1, 100, 0.00012, 280) < E.fairUp(100.1, 100, 0.00012, 20));
for (const p of [0, 0.013, 0.37, 0.5, 0.63, 0.999, 1]) {
  const q = E.quote(p);
  for (const s of ['up', 'down']) { assert(q[s].ask <= 0.99 && q[s].bid >= 0.01 && q[s].ask > q[s].bid, JSON.stringify(q)); }
  near(q.up.ask + q.down.bid, 1, 0.011); assert(q.up.ask + q.down.ask >= 1);
}
// $10 instant at 50c: 19.8 shares; win pays $19.80; round-trip sell at 48c loses spread + fees
near(E.instantShares(10, 0.5), 19.8); near(E.sellProceeds(19.8, 0.48), 9.40896);
near(E.limitShares(10, 0.4), 25);
assert.equal(E.settle(100, 100), 'up'); assert.equal(E.settle(100, 99.99), 'down');
// house never pays more than it took when a user buys both sides instantly
const q = E.quote(0.6); const a = E.instantShares(10, q.up.ask), b = E.instantShares(10, q.down.ask);
assert(Math.max(a, b) <= 20 || Math.min(a, b) < 20);
let v = E.SIGMA_DEFAULT ** 2; for (let i = 0; i < 500; i++) v = E.nextVariance(v, 100, 100.02);
near(E.sigmaFrom(v), 0.0002, 1e-5); assert.equal(E.sigmaFrom(0), 0.00003);
console.log('engine tests passed');
// pool mode: money conservation. Pot 1000 (up 400, down 600), UP wins: payouts sum to 97% of pot.
near(E.poolPayout(100, 400, 1000) + E.poolPayout(300, 400, 1000), 970);
near(E.poolMultiplier(400, 1000), 2.425); near(E.poolMultiplier(400, 1000, 100), 1100 * 0.97 / 500);
assert.equal(E.poolPayout(50, 0, 1000), 0);
console.log('pool tests passed');
// order book: the house quote is the top of the book, levels step 1c away, sizes stable for the same key
{
  const q = E.quote(0.6).up, bk = E.book(q, 'r1:up:7');
  assert.equal(bk.asks[0].price, q.ask); assert.equal(bk.bids[0].price, q.bid); near(bk.spread, q.ask - q.bid);
  assert.equal(bk.asks.length, E.BOOK_LEVELS); assert.equal(bk.bids.length, E.BOOK_LEVELS);
  for (let i = 1; i < bk.asks.length; i++) { near(bk.asks[i].price - bk.asks[i - 1].price, 0.01); near(bk.bids[i - 1].price - bk.bids[i].price, 0.01); }
  for (const l of bk.asks.concat(bk.bids)) assert(l.shares > 0 && Number.isInteger(l.shares) && l.mine === 0);
  assert.deepStrictEqual(E.book(q, 'r1:up:7'), bk);
  assert.notDeepStrictEqual(E.book(q, 'r1:up:8').asks.map(l => l.shares), bk.asks.map(l => l.shares));
  // near the edges the book stops at 1c and 99c instead of going past them
  const edge = E.book({ ask: 0.98, bid: 0.02 }, 'k');
  assert(edge.asks.every(l => l.price <= 0.99) && edge.bids.every(l => l.price >= 0.01));
  assert.equal(edge.asks.length, 2); assert.equal(edge.bids.length, 2);
  // the user's own limit buys join the bids: added to a matching level, or inserted in price order
  const mine = E.book(q, 'r1:up:7', [{ price: q.bid, amount: 10 }, { price: 0.3, amount: 6 }]);
  near(mine.bids[0].shares, bk.bids[0].shares + 10 / q.bid); near(mine.bids[0].mine, 10 / q.bid);
  const low = mine.bids.find(l => l.price === 0.3); near(low.mine, 20); near(low.shares, 20);
  for (let i = 1; i < mine.bids.length; i++) assert(mine.bids[i - 1].price > mine.bids[i].price);
  for (let i = 0; i < 1000; i++) { const h = E.hash01('x' + i); assert(h >= 0 && h < 1); }
}
console.log('order book tests passed');
// player stats: oldest-first streaks, voided rounds skipped, sold-early profit counts as a win
{
  const h = [ // newest first
    { cost: 10, payout: 0 },                  // loss (newest)
    { cost: 10, payout: 19.8 },               // win
    { cost: 10, payout: 10, voided: true },   // returned: ignored
    { cost: 10, payout: 12, sold: true },     // win
    { cost: 10, payout: 19.8 },               // win
    { cost: 10, payout: 0 },                  // loss (oldest)
  ];
  const st = E.stats(h);
  assert.equal(st.trades, 5); assert.equal(st.wins, 3); near(st.winRate, 0.6);
  near(st.net, -10 + 9.8 + 2 + 9.8 - 10); assert.equal(st.bestStreak, 3); assert.equal(st.streak, 0);
  assert.deepStrictEqual(E.stats([]), { trades: 0, wins: 0, winRate: 0, net: 0, bestStreak: 0, streak: 0 });
  assert.equal(E.stats([{ cost: 5, payout: 9 }, { cost: 5, payout: 9 }]).streak, 2);
}
console.log('stats tests passed');
