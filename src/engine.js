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

  return { ROUND, LOCK, FEE, SIGMA_DEFAULT, POOL_ENTRY, POOL_CUT, poolPayout, poolMultiplier, normCdf, roundStart, fairUp, quote,
    instantShares, limitShares, sellProceeds, settle, nextVariance, sigmaFrom };
})();
if (typeof module !== 'undefined') module.exports = Engine;
