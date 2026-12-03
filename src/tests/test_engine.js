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
