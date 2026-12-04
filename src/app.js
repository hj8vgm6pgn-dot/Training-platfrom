(() => {
  const E = Engine;
  const $ = id => document.getElementById(id);
  const store = {
    get(k, d) { try { const v = localStorage.getItem('btc5.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('btc5.' + k, JSON.stringify(v)); } catch (e) { /* storage unavailable */ } }
  };
  const CFG = Object.assign({ brand: 'BTC5', startBalance: 1000, colors: null, pool: false }, window.BTC5_CONFIG || {});
  const START_BALANCE = CFG.startBalance;
  const SIDES = ['up', 'down'];
  const NAME = { up: 'UP', down: 'DOWN' };

  const S = {
    balance: store.get('balance', START_BALANCE),
    presets: store.get('presets', [10, 25, 50, 100]),
    amount: store.get('amount', 10),
    history: store.get('history', []),
    mode: 'instant', limitSide: null,
    product: CFG.pool ? store.get('product', 'market') : 'market', pool: null,
    feed: 'sim', feedName: 'Simulated price', feedState: 'ok',
    price: null, prevPrice: null, lastTickMs: 0, lastSec: 0,
    secs: [], variance: E.SIGMA_DEFAULT ** 2,
    round: { start: null, open: null },
    positions: { up: null, down: null }, orders: [], results: [],
    silent: false, orderSeq: 1,
    trades: [], tradesDirty: true, crowdSeeded: false, bookSide: 'up',  // practice trade history (newest first) and the order book tab
    acct: store.get('acct', null), account: null,                        // leaderboard account ({ code, name }) and its latest totals
    lb: null, lbState: 'loading', lbTab: 'week', codeForm: false, showCode: false, invite: null
  };
  if (!S.presets.includes(S.amount)) S.amount = S.presets[0];
  if (S.acct) { S.balance = S.acct.balance != null ? S.acct.balance : START_BALANCE; S.history = []; }   // the server holds the real figures

  /* ---------- formatting ---------- */
  const usd = n => '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const usd0 = n => '$' + n.toLocaleString('en-US', { maximumFractionDigits: 2 });
  const cents = p => Math.round(p * 100) + '¢';
  const clock = sec => new Date(sec * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const clockS = ms => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const signed = n => (n >= 0 ? '+' : '−') + usd(Math.abs(n));

  /* ---------- market state ---------- */
  const nowSec = () => Date.now() / 1000;
  const remaining = () => (S.round.start == null ? E.ROUND : Math.max(0, S.round.start + E.ROUND - nowSec()));
  const locked = () => remaining() <= E.LOCK;
  function quotes() {
    const p = E.fairUp(S.price, S.round.open, E.sigmaFrom(S.variance), remaining());
    return E.quote(p);
  }
  const inPlay = () => SIDES.reduce((a, s) => a + (S.positions[s] ? S.positions[s].cost : 0), 0)
    + S.orders.reduce((a, o) => a + o.amount, 0) + (S.pool ? S.pool.mine.up + S.pool.mine.down : 0);

  /* ---------- pool mode: one pot per round, with a simulated practice crowd ---------- */
  const CROWD_RATE = 1.2, CROWD_MEAN = 20;   // arrivals per second, average stake
  const newPool = start => ({ start, up: 250 + Math.round(Math.random() * 350), down: 250 + Math.round(Math.random() * 350), mine: { up: 0, down: 0 } });
  const poolOpen = () => S.pool != null && S.round.start != null && nowSec() < S.round.start + E.POOL_ENTRY;
  const poolLeft = () => Math.max(0, S.round.start + E.POOL_ENTRY - nowSec());
  function crowdLean() { const p = E.fairUp(S.price, S.round.open, E.sigmaFrom(S.variance), remaining()); return 0.5 + 0.6 * (p - 0.5); }
  function catchUpPool() {
    if (!S.pool) return;
    const elapsed = Math.min(E.POOL_ENTRY, Math.max(0, nowSec() - S.pool.start));
    const total = elapsed * CROWD_RATE * CROWD_MEAN, share = 0.38 + Math.random() * 0.24;
    S.pool.up += Math.round(total * share); S.pool.down += Math.round(total * (1 - share));
  }
  function crowdTick(dt) {
    if (!poolOpen() || S.price == null || Math.random() > CROWD_RATE * dt) return;
    const stake = Math.min(250, Math.max(2, Math.round(Math.exp(2.7 + 0.8 * gauss()))));
    S.pool[Math.random() < crowdLean() ? 'up' : 'down'] += stake;
  }
  /* ---------- market mode: practice trade history with a simulated crowd ---------- */
  const TRADE_RATE = 0.45, TRADES_KEPT = 30;   // simulated trades per second, rows kept
  function logTrade(tr) {
    S.trades.unshift(tr);
    if (S.trades.length > TRADES_KEPT) S.trades.length = TRADES_KEPT;
    S.tradesDirty = true;
  }
  function crowdTrade(tMs) {
    const side = Math.random() < crowdLean() ? 'up' : 'down';
    const kind = Math.random() < 0.75 ? 'buy' : 'sell';
    const q = quotes()[side];
    const amount = Math.min(500, Math.max(1, Math.round(Math.exp(2.6 + 0.9 * gauss()) * 100) / 100));
    logTrade({ t: tMs, side, kind, price: kind === 'buy' ? q.ask : q.bid, amount, mine: false });
  }
  function marketCrowdTick(dt) {
    if (S.product !== 'market' || S.price == null || S.round.start == null || locked()) return;
    if (!S.crowdSeeded) {   // start the list with a few recent trades so it never starts empty
      S.crowdSeeded = true;
      const times = []; let t = Date.now();
      for (let i = 0; i < 8; i++) { t -= 1500 + Math.random() * 2500; times.push(t); }
      for (const tm of times.reverse()) crowdTrade(tm);   // oldest first, so the list ends up newest first
      return;
    }
    if (Math.random() < TRADE_RATE * dt) crowdTrade(Date.now());
  }

  function enterPool(side) {
    if (S.price == null) { say('Waiting for the first price.'); return; }
    if (!poolOpen()) { say(`Entries are closed for this round. The next round opens in ${Math.ceil(remaining())}s.`); return; }
    if (S.amount > S.balance + 1e-9) { say(`Not enough practice balance for ${usd0(S.amount)}. You have ${usd(S.balance)}.`); return; }
    S.balance -= S.amount; S.pool.mine[side] += S.amount; S.pool[side] += S.amount;
    say(`${usd0(S.amount)} added to the ${NAME[side]} pool. Your payout is fixed when entries close.`, side);
    persist(); structure(); render();
  }

  function persist() {
    liveTick(true);
    store.set('presets', S.presets); store.set('amount', S.amount); store.set('product', S.product);
    // On the leaderboard the server keeps the money; the practice balance on this phone stays untouched for later.
    if (S.acct) { store.set('acct', { code: S.acct.code, name: S.acct.name, balance: S.balance }); return; }
    store.set('balance', S.balance); store.set('history', S.history.slice(0, 500));
    store.set('open', { start: S.round.start, feed: S.feed, positions: S.positions, orders: S.orders, pool: S.pool });
  }

  /* ---------- price ingestion and rounds ---------- */
  function ingest(price, tsMs) {
    const sec = Math.floor(tsMs / 1000);
    const rs = E.roundStart(sec);
    if (S.round.start == null) {
      const known = S.knownOpen && S.knownOpen.start === rs ? S.knownOpen.open : price;   // the exchange's open, if history came first
      S.round = { start: rs, open: known }; S.pool = newPool(rs); if (!S.silent) catchUpPool();
    } else if (rs !== S.round.start) {
      const boundaryMs = (S.round.start + E.ROUND) * 1000;
      const stale = boundaryMs - S.lastTickMs > 10000 || rs - S.round.start > E.ROUND;
      closeRound(S.price, stale);
      S.round = { start: rs, open: price }; S.pool = newPool(rs); if (!S.silent) catchUpPool();
    }
    if (sec > S.lastSec) {
      const last = S.secs[S.secs.length - 1];
      if (last) S.variance = E.nextVariance(S.variance, last.p, price);
      S.secs.push({ t: sec, p: price, u: E.fairUp(price, S.round.open, E.sigmaFrom(S.variance), S.round.start + E.ROUND - sec) });
      if (S.secs.length > 1500) S.secs.splice(0, S.secs.length - 1500);
      S.lastSec = sec;
    }
    S.prevPrice = S.price; S.price = price; S.lastTickMs = tsMs;
    if (!S.silent) { fillLimits(); render(); liveTick(); }
  }

  function closeRound(close, voided) {
    const open = S.round.open;
    if (S.acct) {   // leaderboard play: the server settles the round from Binance's prices, then sync() shows the result
      if (!voided) { S.results.unshift({ start: S.round.start, open, close, result: E.settle(open, close) }); if (S.results.length > 12) S.results.length = 12; }
      const was = S.positions.up || S.positions.down || S.orders.length;
      S.positions = { up: null, down: null }; S.orders = [];
      if (S.silent) return;
      S.limitSide = null;
      if (was) say('Round closed. Getting your result from the BTC5 server…');
      setTimeout(sync, 4000); structure(); return;
    }
    const result = E.settle(open, close);
    let cost = 0, payout = 0, had = false;
    for (const s of SIDES) {
      const pos = S.positions[s];
      if (!pos) continue;
      had = true;
      const pay = voided ? pos.cost : (s === result ? pos.shares : 0);
      cost += pos.cost; payout += pay;
      S.history.unshift({ t: S.round.start, side: s, cost: pos.cost, payout: pay, voided: !!voided });
    }
    const pl = S.pool;
    if (pl && (pl.mine.up || pl.mine.down)) {
      had = true;
      const refund = voided || !(pl[result] > 0);
      for (const s of SIDES) {
        if (!pl.mine[s]) continue;
        const pay = refund ? pl.mine[s] : (s === result ? E.poolPayout(pl.mine[s], pl[s], pl.up + pl.down) : 0);
        cost += pl.mine[s]; payout += pay;
        S.history.unshift({ t: S.round.start, side: s, cost: pl.mine[s], payout: pay, voided: !!refund, pool: true });
      }
      pl.mine = { up: 0, down: 0 };
    }
    for (const o of S.orders) S.balance += o.amount;
    S.balance += payout;
    const hadOrders = S.orders.length > 0;
    S.positions = { up: null, down: null }; S.orders = [];
    if (had && !voided) liveEnd({ result, net: payout - cost, close }); else liveEnd();
    if (!voided) {
      S.results.unshift({ start: S.round.start, open, close, result });
      if (S.results.length > 12) S.results.length = 12;
    }
    if (S.silent) return;
    S.limitSide = null;
    if (voided && (had || hadOrders)) say('Prices paused while this page was in the background. That round was cancelled and your money returned.');
    else if (had) {
      say(`Round closed ${NAME[result]}. ${payout - cost >= 0 ? 'You won ' + usd(payout - cost) : 'You lost ' + usd(cost - payout)}.`, payout - cost >= 0 ? 'up' : 'down');
      roundBanner(result, payout - cost, open, close);
    }
    else if (hadOrders) say(`Round closed ${NAME[result]}. Unfilled limit orders were returned.`);
    persist(); structure();
  }

  function fillLimits() {
    if (!S.orders.length) return;
    if (S.acct) {   // the server decides fills; ask it when the price here says an order should have filled
      const q = quotes();
      if (S.orders.some(o => q[o.side].ask <= o.price + 1e-9)) syncSoon();
      return;
    }
    const q = quotes(); let changed = false;
    S.orders = S.orders.filter(o => {
      if (q[o.side].ask > o.price + 1e-9) return true;
      addPosition(o.side, E.limitShares(o.amount, o.price), o.amount);
      logTrade({ t: Date.now(), side: o.side, kind: 'buy', price: o.price, amount: o.amount, mine: true });
      say(`Limit filled: ${NAME[o.side]} at ${cents(o.price)}, no fee.`);
      changed = true; return false;
    });
    if (changed) { persist(); structure(); }
  }

  function addPosition(side, shares, cost) {
    const pos = S.positions[side] || (S.positions[side] = { shares: 0, cost: 0 });
    pos.shares += shares; pos.cost += cost;
  }

  /* ---------- trading actions ---------- */
  function guard() {
    if (S.price == null) { say('Waiting for the first price.'); return false; }
    if (locked()) { say(`This round is closing. The next one opens in ${Math.ceil(remaining())}s.`); return false; }
    if (S.amount > S.balance + 1e-9) { say(`Not enough practice balance for ${usd0(S.amount)}. You have ${usd(S.balance)}.`); return false; }
    return true;
  }
  function buyInstant(side) {
    if (S.acct) return rankedBuy(side);
    if (!guard()) return;
    const ask = quotes()[side].ask;
    const shares = E.instantShares(S.amount, ask);
    S.balance -= S.amount; addPosition(side, shares, S.amount); count('trade');
    logTrade({ t: Date.now(), side, kind: 'buy', price: ask, amount: S.amount, mine: true });
    say(`Bought ${NAME[side]}: ${usd0(S.amount)} at ${cents(ask)}. Wins ${usd(shares)} if BTC closes ${side === 'up' ? 'at or above' : 'below'} the price to beat.`, side);
    persist(); structure(); render();
  }
  function placeLimit() {
    const side = S.limitSide; if (!side || !guard()) return;
    const c = Math.round(Number($('limitPrice').value));
    if (!(c >= 1 && c <= 99)) { say('Set a limit price between 1¢ and 99¢.'); return; }
    if (S.acct) return rankedLimit(side, c);
    const ask = quotes()[side].ask;
    if (c / 100 >= ask - 1e-9) { say(`${c}¢ would fill right away. Switch to Instant, or set a price below ${cents(ask)}.`); return; }
    S.balance -= S.amount;
    S.orders.push({ id: S.orderSeq++, side, price: c / 100, amount: S.amount }); count('trade');
    say(`Limit placed: ${NAME[side]} ${usd0(S.amount)} at ${c}¢. It fills if the price drops to ${c}¢.`);
    persist(); structure(); render();
  }
  function sell(side) {
    const pos = S.positions[side]; if (!pos) return;
    if (locked()) { say('This round is closing. Positions now settle at the close.'); return; }
    if (S.acct) return rankedSell(side);
    const bid = quotes()[side].bid;
    const proceeds = E.sellProceeds(pos.shares, bid);
    S.balance += proceeds;
    S.history.unshift({ t: S.round.start, side, cost: pos.cost, payout: proceeds, sold: true });
    S.positions[side] = null;
    logTrade({ t: Date.now(), side, kind: 'sell', price: bid, amount: proceeds, mine: true });
    say(`Sold ${NAME[side]} at ${cents(bid)} for ${usd(proceeds)} (${signed(proceeds - pos.cost)}).`);
    persist(); structure(); render();
  }
  function cancelOrder(id) {
    if (S.acct) return rankedCancel(id);
    const o = S.orders.find(x => x.id === id); if (!o) return;
    S.balance += o.amount; S.orders = S.orders.filter(x => x.id !== id);
    say('Limit order cancelled.'); persist(); structure(); render();
  }
  function refundOpen(reason) {
    let any = false;
    for (const s of SIDES) if (S.positions[s]) { S.balance += S.positions[s].cost; any = true; }
    for (const o of S.orders) { S.balance += o.amount; any = true; }
    if (S.pool) for (const s of SIDES) if (S.pool.mine[s]) { S.balance += S.pool.mine[s]; S.pool[s] -= S.pool.mine[s]; S.pool.mine[s] = 0; any = true; }
    S.positions = { up: null, down: null }; S.orders = [];
    if (any && reason) say(reason);
    return any;
  }

  /* ---------- lock-screen Live Activity (iPhone app only) ---------- */
  // While you have money in the current round, the iPhone app shows it on the lock screen and in the Dynamic
  // Island: your side and stake, a live countdown, the price, the price to beat and a small chart. The native
  // side is in native/ios/. Updated every 3 s while the app is open; the countdown keeps ticking when it is closed.
  const LIVE = (() => {
    try {
      const C = window.Capacitor;
      return C && C.getPlatform && C.getPlatform() === 'ios' && C.registerPlugin ? C.registerPlugin('BTC5LiveActivity') : null;
    } catch (e) { return null; }
  })();
  let liveRound = null, liveSent = 0;
  function liveCall(method, arg) {
    try { Promise.resolve(LIVE[method](arg)).catch(() => {}); } catch (e) { /* older app build without the plugin */ }
  }
  function liveTick(force) {
    if (!LIVE || S.feed !== 'live' || S.price == null || S.round.start == null) return;
    const up = (S.positions.up ? S.positions.up.cost : 0) + (S.pool ? S.pool.mine.up : 0);
    const down = (S.positions.down ? S.positions.down.cost : 0) + (S.pool ? S.pool.mine.down : 0);
    if (up + down <= 0) {
      if (liveRound === S.round.start) { liveRound = null; liveCall('end', {}); }   // sold out of this round
      return;
    }
    if (!force && liveRound === S.round.start && Date.now() - liveSent < 3000) return;
    const pts = S.secs.filter(x => x.t >= S.round.start).map(x => x.p);
    const step = Math.max(1, Math.ceil(pts.length / 39));
    const history = pts.filter((_, i) => i % step === 0 || i === pts.length - 1);
    liveRound = S.round.start; liveSent = Date.now();
    liveCall('show', { start: S.round.start, end: S.round.start + E.ROUND, beat: S.round.open, price: S.price, history,
      side: up && down ? 'both' : up ? 'up' : 'down', stake: up + down });
  }
  /* r: { result, net, close } once the round has settled; nothing to just take it away (voided round). */
  function liveEnd(r) {
    if (!LIVE || liveRound == null) return;
    liveRound = null;
    liveCall('end', r && r.result ? { result: r.result, net: r.net, close: r.close } : {});
  }

  /* ---------- daily reward (play money) ----------
     Practice: remembered on this phone. Leaderboard: the server keeps it (account.daily) and adds the reward to the
     leaderboard balance, never to profit. Same ladder both ways (Engine.daily). */
  let rewardBusy = false, rewardKey = '';
  function rewardState() {
    const day = E.utcDay(Math.floor(nowSec()));
    if (S.acct) return S.account ? { day, d: E.daily(S.account.daily || null, day) } : null;
    return { day, d: E.daily(store.get('daily', null), day) };
  }
  function renderReward() {
    const r = rewardState(), introOpen = !$('introCard').hidden;
    const key = r ? [r.day, r.d.can, r.d.streak, !!S.acct, introOpen].join('|') : 'none';
    if (key === rewardKey) return;
    rewardKey = key;
    const card = $('rewardCard'), line = $('dailyLine');
    card.hidden = !r || !r.d.can || introOpen;
    line.hidden = !r || r.d.can;
    if (!r) return;
    const d = r.d, nextAmt = E.DAILY[Math.min(d.step, E.DAILY.length - 1)];
    if (!d.can) {
      line.textContent = '';
      line.append('Daily reward collected', d.streak > 1 ? ` · ${d.streak} days in a row` : '', ' · ', el('b', null, usd0(nextAmt)), ' tomorrow');
      return;
    }
    $('rewardDay').textContent = d.streak > 1 ? `${d.streak} days in a row` : 'Day 1';
    const steps = $('rewardSteps'); steps.textContent = '';
    E.DAILY.forEach((v, i) => steps.append(el('span', 'rstep' + (i < d.step - 1 ? ' done' : i === d.step - 1 ? ' today' : ''), usd0(v))));
    $('rewardBtn').textContent = `Collect ${usd0(d.amount)}`;
    $('rewardNote').textContent = (S.acct ? 'Goes to your leaderboard balance and never counts as profit. ' : 'Free play money. ')
      + `Come back tomorrow for ${usd0(nextAmt)}. Missing a day starts again at ${usd0(E.DAILY[0])}.`;
  }
  function rewardDone(amount, streak) {
    const next = E.DAILY[Math.min(streak, E.DAILY.length - 1)];
    say(`${usd0(amount)} play money added${streak > 1 ? ` (${streak} days in a row)` : ''}. Come back tomorrow for ${usd0(next)}.`, 'up');
    buzz(true);
  }
  async function claimReward() {
    const r = rewardState();
    if (!r || !r.d.can || rewardBusy) return;
    if (S.acct) {
      rewardBusy = true; $('rewardBtn').disabled = true;
      try { const st = await api('daily', {}); applyState(st); rewardDone(st.reward.amount, st.reward.streak); count('daily'); }
      catch (e) { say(e.message); if (e.status === 409) sync(); }
      finally { rewardBusy = false; $('rewardBtn').disabled = false; rewardKey = ''; renderReward(); }
      return;
    }
    S.balance += r.d.amount; store.set('daily', { day: r.day, streak: r.d.streak });
    persist(); rewardDone(r.d.amount, r.d.streak); count('daily');
    $('balance').textContent = usd(S.balance); renderReward();
  }

  /* ---------- sharing a win ---------- */
  let lastWin = null;
  function shareWin() {
    const w = lastWin; if (!w) return;
    count('share');
    const url = 'https://btc5training.vercel.app';
    const text = `I called Bitcoin ${NAME[w.result]} on BTC5 and won ${usd(w.net)} in a 5-minute round (play money). Can you beat that?`;
    shareText(text, S.account && S.account.invite && S.account.invite.code ? inviteLink(S.account.invite.code) : url, 'Share your win');
  }
  /* The phone's share sheet in the apps, Web Share in browsers, otherwise copy to the clipboard. */
  function shareText(text, url, title) {
    try {
      const P = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Share;   // iPhone/Android app
      if (P) { Promise.resolve(P.share({ title: 'BTC5', text, url, dialogTitle: title })).catch(() => {}); return; }
      if (navigator.share) { navigator.share({ title: 'BTC5', text, url }).catch(() => {}); return; }
      navigator.clipboard.writeText(text + ' ' + url).then(() => say('Copied. Paste it to a friend.'), () => say(url));
    } catch (e) { say(url); }
  }

  /* ---------- invite bonus (leaderboard, play money) ----------
     A link like btc5training.vercel.app/?ref=ABC123 is remembered on the phone; the join form fills the code in and the
     server adds the bonus (Engine.INVITE) to the new account, and to the inviter's after the friend's first finished
     trade. App users type the code in the join form. */
  const inviteLink = code => 'https://btc5training.vercel.app/?ref=' + code;
  function readInviteLink() {
    try {
      const qs = new URLSearchParams(location.search), c = normRef(qs.get('ref'));
      if (!c) return;
      store.set('ref', c); qs.delete('ref');
      history.replaceState(null, '', location.pathname + (qs.toString() ? '?' + qs : '') + location.hash);
    } catch (e) { /* no URL to read */ }
  }
  function normRef(c) { c = String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); return c && c.length <= 12 ? c : ''; }
  async function checkInvite() {
    const c = store.get('ref', null);
    if (!c || S.acct) { S.invite = null; renderInvite(); return; }
    try { const r = await api('invite', { code: c }, true); S.invite = { code: c, name: r.name }; }
    catch (e) { if (e.status === 404) store.set('ref', null); S.invite = null; }
    renderInvite(); acctKey = ''; renderAccount();
  }
  function renderInvite() {
    const card = $('inviteCard'), on = !!(S.invite && !S.acct && S.lbState !== 'off');
    card.hidden = !on;
    if (!on) return;
    $('inviteTitle').textContent = `${S.invite.name} invited you`;
    $('inviteNote').textContent = `Join the leaderboard with just a name and start with ${usd0(START_BALANCE + E.INVITE)} play money instead of ${usd0(START_BALANCE)}. ${S.invite.name} gets a bonus too once you finish your first trade.`;
  }
  function goJoin() {
    S.codeForm = false; acctKey = ''; renderAccount();
    $('lbSec').scrollIntoView({ behavior: 'smooth', block: 'start' });
    setTimeout(() => { const i = $('joinName'); if (i) i.focus({ preventScroll: true }); }, 400);
  }

  /* ---------- messages ---------- */
  let sayTimer = null, bannerTimer = null;
  /* Big result card when a round you were in closes; tap to close, or it goes after 6 seconds. */
  function roundBanner(result, net, open, close) {
    const b = $('roundBanner');
    b.dataset.result = result;
    $('bannerTitle').textContent = `${NAME[result]} won`;
    const r = $('bannerResult');
    r.textContent = net > 0.005 ? `You won ${usd(net)}` : net < -0.005 ? `You lost ${usd(-net)}` : 'You broke even';
    r.dataset.side = net >= 0 ? 'up' : 'down';
    $('bannerSub').textContent = `Closed at ${usd(close)} · price to beat ${usd(open)}`;
    const won = net > 0.005;
    lastWin = won ? { result, net } : null; $('bannerBtns').hidden = !won;
    b.hidden = false;
    clearTimeout(bannerTimer); bannerTimer = setTimeout(() => { b.hidden = true; }, won ? 10000 : 6000);
    buzz(net >= 0);
  }
  /* Vibration: the iPhone app uses Capacitor's Haptics plugin; Android browsers use navigator.vibrate;
     elsewhere (iPhone Safari, desktop) it does nothing. */
  function buzz(won) {
    try {
      const H = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Haptics;
      if (H) { Promise.resolve(H.notification({ type: won ? 'SUCCESS' : 'ERROR' })).catch(() => {}); return; }
      // browsers refuse vibration before the first tap on the page (and log an error), so wait for one
      if (navigator.vibrate && !(navigator.userActivation && !navigator.userActivation.hasBeenActive)) navigator.vibrate(won ? [60, 60, 60] : 250);
    } catch (e) { /* no vibration available */ }
  }
  function say(text, tone) {
    const el = $('tradeMsg'); el.textContent = text; el.dataset.tone = tone || '';
    clearTimeout(sayTimer); sayTimer = setTimeout(() => { el.textContent = ''; el.dataset.tone = ''; }, 7000);
  }

  /* ---------- rendering: values that change every tick ---------- */
  function render() {
    if (S.price == null) return;
    const q = quotes(), rem = remaining(), open = S.round.open;
    $('price').textContent = usd(S.price);
    const d = S.price - open;
    const dEl = $('delta');
    dEl.textContent = `${d >= 0 ? '▲' : '▼'} ${usd(Math.abs(d))} ${d >= 0 ? 'above' : 'below'}`;
    dEl.dataset.side = d >= 0 ? 'up' : 'down';
    $('open').textContent = usd(open);
    const m = Math.floor(rem / 60), s = Math.floor(rem % 60);
    const cd = $('countdown');
    cd.textContent = rem <= E.LOCK ? 'Closing' : `${m}:${String(s).padStart(2, '0')}`;
    cd.dataset.state = rem <= E.LOCK ? 'locked' : rem <= 30 ? 'late' : '';
    $('roundTime').textContent = `${clock(S.round.start)} to ${clock(S.round.start + E.ROUND)}`;
    $('balance').textContent = usd(S.balance);
    const ip = inPlay();
    $('inPlay').textContent = ip > 0 ? `${usd(ip)} in play` : S.acct ? `${S.acct.name} · leaderboard` : 'Practice money';

    const limitC = Number($('limitPrice').value) / 100;
    const isPool = S.product === 'pool', pl = S.pool;
    if (isPool && pl) {
      const pot = pl.up + pl.down, openNow = poolOpen();
      for (const side of SIDES) {
        const mult = E.poolMultiplier(pl[side], pot, openNow ? S.amount : 0);
        $(side + 'Px').textContent = mult.toFixed(2) + '×';
        $(side + 'Win').textContent = openNow ? `${usd0(S.amount)} pays about ${usd(S.amount * mult)}` : 'Entries closed';
        $(side + 'Btn').disabled = !openNow;
        $(side + 'Btn').setAttribute('aria-pressed', 'false');
        const w = $('pworth-' + side);
        if (w && pl.mine[side]) w.textContent = `${openNow ? 'pays about' : 'pays'} ${usd(E.poolPayout(pl.mine[side], pl[side], pot))} if ${NAME[side]} wins`;
      }
      const set = (id, t) => { const n = $(id); if (n) n.textContent = t; };
      set('potTotal', usd0(pot)); set('potUp', usd0(pl.up)); set('potDown', usd0(pl.down));
      const bar = $('potBar'); if (bar) bar.style.width = (pot > 0 ? pl.up / pot * 100 : 50).toFixed(1) + '%';
      const pm = Math.floor(poolLeft() / 60), ps = Math.floor(poolLeft() % 60);
      set('potTimer', openNow ? `Entries close in ${pm}:${String(ps).padStart(2, '0')}` : 'Entries closed. Payouts are now fixed.');
    }
    if (!isPool) for (const side of SIDES) {
      const useLimit = S.mode === 'limit' && S.limitSide === side && limitC > 0 && limitC < 1;
      const px = useLimit ? limitC : q[side].ask;
      const win = useLimit ? E.limitShares(S.amount, px) : E.instantShares(S.amount, px);
      $(side + 'Px').textContent = cents(q[side].ask);
      $(side + 'Win').textContent = `${usd0(S.amount)} wins ${usd(win)}`;
      $(side + 'Btn').disabled = rem <= E.LOCK;
      $(side + 'Btn').setAttribute('aria-pressed', String(S.mode === 'limit' && S.limitSide === side));
      const pos = S.positions[side];
      if (pos) {
        const worth = E.sellProceeds(pos.shares, q[side].bid);
        const w = $('worth-' + side), b = $('sell-' + side);
        if (w) { w.textContent = `${signed(worth - pos.cost)} now`; w.dataset.side = worth >= pos.cost ? 'up' : 'down'; }
        if (b) { b.textContent = `Sell for ${usd(worth)}`; b.disabled = rem <= E.LOCK; }
      }
    }
    if (!isPool && S.mode === 'limit') {
      const pb = $('placeLimit');
      pb.disabled = !S.limitSide || rem <= E.LOCK;
      pb.textContent = S.limitSide ? `Place limit: ${NAME[S.limitSide]} at ${Math.round(limitC * 100) || '–'}¢` : 'Tap UP or DOWN first';
    }
    const fp = $('feed');
    fp.textContent = S.feedState === 'reconnecting' ? 'Reconnecting…' : S.feed === 'live' ? `Live · ${S.feedName}` : 'Simulated price';
    fp.dataset.feed = S.feedState === 'reconnecting' ? 'wait' : S.feed;
    $('feedNote').hidden = S.feed === 'live';
    if (!isPool) { renderBook(q); renderTrades(); drawOdds(); }
    drawChart();
  }

  /* ---------- order book and trade history (practice) ---------- */
  function renderBook(q) {
    const side = S.bookSide;
    // Sizes stay put for 4 seconds at a time, so the book moves without flickering.
    const key = `${S.round.start}:${side}:${Math.floor(nowSec() / 4)}`;
    const mine = S.orders.filter(o => o.side === side);
    const bk = E.book(q[side], key, mine);
    const maxShares = Math.max(1, ...bk.asks.map(l => l.shares), ...bk.bids.map(l => l.shares));
    const box = $('book'); box.textContent = '';
    const head = el('div', 'book-row book-head');
    head.append(el('span', null, 'Price'), el('span', null, 'Shares'), el('span', null, 'Total'));
    box.append(head);
    const row = (lvl, kind) => {
      const r = el('div', 'book-row ' + kind + (lvl.mine ? ' mine' : ''));
      const bar = el('i', 'book-bar'); bar.style.width = (lvl.shares / maxShares * 100).toFixed(1) + '%';
      const px = el('span', 'book-px', cents(lvl.price));
      if (lvl.mine) px.append(el('b', 'book-you', 'You'));
      r.append(px, el('span', null, Math.round(lvl.shares).toLocaleString('en-US')), el('span', null, usd(lvl.shares * lvl.price)), bar);
      return r;
    };
    box.append(el('div', 'book-split', 'Selling'));
    for (const lvl of bk.asks.slice().reverse()) box.append(row(lvl, 'ask'));
    const mid = el('div', 'book-mid');
    mid.append(el('span', null, `Buy now ${cents(q[side].ask)}`), el('span', null, `Spread ${cents(bk.spread)}`), el('span', null, `Sell now ${cents(q[side].bid)}`));
    box.append(mid, el('div', 'book-split', 'Buying'));
    for (const lvl of bk.bids) box.append(row(lvl, 'bid'));
    for (const s of SIDES) $('bookTab-' + s).setAttribute('aria-pressed', String(s === side));
  }
  function renderTrades() {
    if (!S.tradesDirty) return;
    S.tradesDirty = false;
    const box = $('trades'); box.textContent = '';
    if (!S.trades.length) { box.append(el('p', 'empty', 'Trades appear here as people buy and sell.')); return; }
    for (const tr of S.trades.slice(0, 15)) {
      const r = el('div', 'trade-row' + (tr.mine ? ' mine' : ''));
      const who = el('span', 'trade-what');
      who.append(el('span', 'tag ' + tr.side, NAME[tr.side]), ' ' + (tr.kind === 'buy' ? 'Buy' : 'Sell') + ' ' + cents(tr.price));
      if (tr.mine) who.append(el('b', 'book-you', 'You'));
      r.append(el('span', 'trade-time', clockS(tr.t)), who, el('span', 'trade-amt', usd(tr.amount)));
      box.append(r);
    }
  }

  /* ---------- rendering: lists that change only on events ---------- */
  function el(tag, cls, text) { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }

  function structure() {
    const box = $('positions'); box.textContent = '';
    let rows = 0;
    const isPool = S.product === 'pool';
    if (isPool && S.pool) {
      const pot = el('div', 'pot');
      const head = el('div', 'pot-head');
      const total = el('span', 'num pot-total'); total.id = 'potTotal';
      const timer = el('span', 'pot-timer'); timer.id = 'potTimer';
      head.append(el('span', 'pot-label', 'Pot'), total, timer);
      const track = el('div', 'pot-track'); const bar = el('div', 'pot-bar'); bar.id = 'potBar'; track.append(bar);
      const legend = el('div', 'pot-legend num');
      const lu = el('span'); lu.append(el('span', 'tag up', 'UP'), ' '); const luv = el('span'); luv.id = 'potUp'; lu.append(luv);
      const ld = el('span'); const ldv = el('span'); ldv.id = 'potDown'; ld.append(ldv, ' ', el('span', 'tag down', 'DOWN'));
      legend.append(lu, ld);
      pot.append(head, track, legend, el('p', 'note', `Winners split the pot after a ${Math.round(E.POOL_CUT * 100)}% platform cut. The other players in this practice pot are simulated.`));
      box.append(pot);
      for (const side of SIDES) {
        if (!S.pool.mine[side]) continue; rows++;
        const row = el('div', 'row'); const info = el('div', 'row-main');
        info.append(el('span', 'tag ' + side, NAME[side]), el('span', 'row-title', `${usd(S.pool.mine[side])} in the pool`));
        const sub = el('span', 'row-sub'); sub.id = 'pworth-' + side; info.append(sub);
        row.append(info); box.append(row);
      }
      if (!rows) box.append(el('p', 'empty', 'You have no entry in this round. Pick an amount, then tap UP or DOWN while entries are open.'));
      rows = 1;
    }
    for (const side of SIDES) {
      if (isPool) break;
      const pos = S.positions[side]; if (!pos) continue; rows++;
      const row = el('div', 'row');
      const info = el('div', 'row-main');
      info.append(el('span', 'tag ' + side, NAME[side]), el('span', 'row-title', `${usd(pos.cost)} in · pays ${usd(pos.shares)} if right`));
      const sub = el('span', 'row-sub'); sub.id = 'worth-' + side; info.append(sub);
      const b = el('button', 'btn-line'); b.id = 'sell-' + side; b.type = 'button'; b.textContent = 'Sell';
      b.addEventListener('click', () => sell(side));
      row.append(info, b); box.append(row);
    }
    for (const o of S.orders) {
      if (isPool) break;
      rows++;
      const row = el('div', 'row');
      const info = el('div', 'row-main');
      info.append(el('span', 'tag ' + o.side, NAME[o.side]), el('span', 'row-title', `Limit ${usd0(o.amount)} at ${cents(o.price)}`), el('span', 'row-sub', 'Waiting to fill, no fee'));
      const b = el('button', 'btn-line', 'Cancel'); b.type = 'button';
      b.addEventListener('click', () => cancelOrder(o.id));
      row.append(info, b); box.append(row);
    }
    if (!rows) box.append(el('p', 'empty', 'No position in this round. Pick an amount, then tap UP or DOWN.'));

    const strip = $('results'); strip.textContent = '';
    if (!S.results.length) strip.append(el('p', 'empty', 'Results appear here as rounds close.'));
    for (const r of S.results.slice(0, 10)) {
      const c = el('div', 'chip ' + r.result);
      c.append(el('span', 'chip-mark', r.result === 'up' ? '▲' : '▼'), el('span', 'chip-time', clock(r.start)));
      c.title = `${clock(r.start)}: opened ${usd(r.open)}, closed ${usd(r.close)}`;
      strip.append(c);
    }

    const hist = $('history'); hist.textContent = '';
    if (!S.history.length) hist.append(el('p', 'empty', 'Your settled trades will be listed here.'));
    for (const h of S.history.slice(0, 15)) {
      const row = el('div', 'row');
      const info = el('div', 'row-main');
      const how = h.voided ? 'returned' : h.sold ? 'sold early' : h.payout > 0 ? 'won' : 'lost';
      info.append(el('span', 'tag ' + h.side, NAME[h.side]), el('span', 'row-title', `${clock(h.t)} · ${h.pool ? 'pool · ' : ''}${usd(h.cost)} in · ${how}`));
      const pl = el('span', 'pl', signed(h.payout - h.cost)); pl.dataset.side = h.payout - h.cost >= 0 ? 'up' : 'down';
      row.append(info, pl); hist.append(row);
    }
    const st = E.stats(S.history), sb = $('stats');
    $('histSummary').textContent = st.trades ? `${st.trades} ${st.trades === 1 ? 'trade' : 'trades'} · ${st.wins} won` : '';
    sb.textContent = ''; sb.hidden = !st.trades;
    const tile = (label, value, side) => {
      const t = el('div', 'stat'), v = el('span', 'num stat-val', value);
      if (side) v.dataset.side = side;
      t.append(el('span', 'label', label), v); sb.append(t);
    };
    if (st.trades) {
      tile('Profit', signed(st.net), st.net >= 0 ? 'up' : 'down');
      tile('Win rate', Math.round(st.winRate * 100) + '%');
      tile('Best streak', `${st.bestStreak} ${st.bestStreak === 1 ? 'win' : 'wins'}`);
    }

    $('resetBtn').hidden = !!S.acct;
    renderBoard(); renderReward();

    const am = $('amounts'); am.textContent = '';
    S.presets.forEach(v => {
      const b = el('button', 'amt', usd0(v)); b.type = 'button';
      b.setAttribute('aria-pressed', String(v === S.amount));
      b.addEventListener('click', () => { S.amount = v; persist(); structure(); render(); });
      am.append(b);
    });
    const e = el('button', 'amt edit', 'Edit'); e.type = 'button';
    e.setAttribute('aria-expanded', String(!$('editPanel').hidden));
    e.addEventListener('click', toggleEdit); am.append(e);
  }

  /* ---------- chart ---------- */
  function drawChart() {
    const cv = $('chart'), ctx = cv.getContext('2d');
    const dpr = window.devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight;
    if (!W || !H) return;
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
    const css = getComputedStyle(document.documentElement);
    const col = n => css.getPropertyValue(n).trim();
    const start = S.round.start, open = S.round.open;
    const pts = S.secs.filter(x => x.t >= start).map(x => ({ t: x.t, p: x.p }));
    pts.push({ t: Math.min(nowSec(), start + E.ROUND), p: S.price });
    let lo = open, hi = open;
    for (const x of pts) { if (x.p < lo) lo = x.p; if (x.p > hi) hi = x.p; }
    const pad = Math.max((hi - lo) * 0.25, open * 0.00025); lo -= pad; hi += pad;
    const L = 8, R = 70, T = 10, B = 22;
    const X = t => L + (t - start) / E.ROUND * (W - L - R);
    const Y = p => T + (hi - p) / (hi - lo) * (H - T - B);
    ctx.font = '11px "IBM Plex Mono", ui-monospace, monospace'; ctx.textBaseline = 'middle';
    ctx.strokeStyle = col('--line'); ctx.lineWidth = 1; ctx.fillStyle = col('--muted');
    for (let i = 0; i <= 5; i++) {
      const x = Math.round(L + i / 5 * (W - L - R)) + 0.5;
      ctx.beginPath(); ctx.moveTo(x, T); ctx.lineTo(x, H - B); ctx.stroke();
      ctx.textAlign = i === 0 ? 'left' : i === 5 ? 'right' : 'center';
      ctx.fillText(i + 'm', x, H - 9);
    }
    const up = S.price >= open, tone = col(up ? '--up' : '--down');
    const yo = Y(open);
    ctx.setLineDash([4, 4]); ctx.strokeStyle = col('--text'); ctx.globalAlpha = 0.55;
    ctx.beginPath(); ctx.moveTo(L, yo); ctx.lineTo(W - R, yo); ctx.stroke();
    ctx.setLineDash([]); ctx.globalAlpha = 1;
    if (pts.length > 1) {
      ctx.beginPath(); pts.forEach((x, i) => (i ? ctx.lineTo(X(x.t), Y(x.p)) : ctx.moveTo(X(x.t), Y(x.p))));
      const lastX = X(pts[pts.length - 1].t);
      ctx.lineTo(lastX, yo); ctx.lineTo(X(pts[0].t), yo); ctx.closePath();
      ctx.globalAlpha = 0.14; ctx.fillStyle = tone; ctx.fill(); ctx.globalAlpha = 1;
      ctx.beginPath(); pts.forEach((x, i) => (i ? ctx.lineTo(X(x.t), Y(x.p)) : ctx.moveTo(X(x.t), Y(x.p))));
      ctx.strokeStyle = tone; ctx.lineWidth = 2; ctx.lineJoin = 'round'; ctx.stroke();
    }
    const lp = pts[pts.length - 1], lx = X(lp.t), ly = Y(lp.p);
    ctx.fillStyle = tone; ctx.beginPath(); ctx.arc(lx, ly, 4, 0, Math.PI * 2); ctx.fill();
    ctx.textAlign = 'left';
    const fmt = p => p.toLocaleString('en-US', { maximumFractionDigits: 0 });
    let ty = ly, toY = yo;
    if (Math.abs(ty - toY) < 13) { if (ty <= toY) { ty -= 7; toY += 7; } else { ty += 7; toY -= 7; } }
    ctx.fillStyle = col('--muted'); ctx.fillText(fmt(open), W - R + 8, toY);
    ctx.fillStyle = tone; ctx.fillText(fmt(lp.p), W - R + 8, ty);
  }

  /* UP chance through the round (the middle of the UP price: the button price less the spread).
     Uses the same left/right margins as the price chart so the two line up. */
  function drawOdds() {
    const cv = $('odds'), ctx = cv.getContext('2d');
    const dpr = window.devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight;
    if (!W || !H) return;
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
    const css = getComputedStyle(document.documentElement);
    const col = n => css.getPropertyValue(n).trim();
    const start = S.round.start, open = S.round.open, sig = E.sigmaFrom(S.variance);
    const clamp = p => Math.min(0.98, Math.max(0.02, p));
    const pts = S.secs.filter(x => x.t >= start)
      .map(x => ({ t: x.t, u: clamp(x.u != null ? x.u : E.fairUp(x.p, open, sig, start + E.ROUND - x.t)) }));
    const now = clamp(E.fairUp(S.price, open, sig, remaining()));
    pts.push({ t: Math.min(nowSec(), start + E.ROUND), u: now });
    const L = 8, R = 70, T = 7, B = 7;
    const X = t => L + (t - start) / E.ROUND * (W - L - R);
    const Y = u => T + (1 - u) * (H - T - B);
    ctx.font = '11px "IBM Plex Mono", ui-monospace, monospace'; ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
    const ym = Math.round(Y(0.5)) + 0.5;
    ctx.setLineDash([4, 4]); ctx.strokeStyle = col('--muted'); ctx.globalAlpha = 0.5; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(L, ym); ctx.lineTo(W - R, ym); ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1;
    const tone = col(now >= 0.5 ? '--up' : '--down');
    if (pts.length > 1) {
      ctx.beginPath(); pts.forEach((x, i) => (i ? ctx.lineTo(X(x.t), Y(x.u)) : ctx.moveTo(X(x.t), Y(x.u))));
      ctx.strokeStyle = tone; ctx.lineWidth = 2; ctx.lineJoin = 'round'; ctx.stroke();
    }
    const ly = Y(now);
    ctx.fillStyle = tone; ctx.beginPath(); ctx.arc(X(pts[pts.length - 1].t), ly, 3.5, 0, Math.PI * 2); ctx.fill();
    if (Math.abs(ly - ym) >= 12) { ctx.fillStyle = col('--muted'); ctx.fillText('50%', W - R + 8, ym); }
    ctx.fillStyle = tone; ctx.fillText(Math.round(now * 100) + '%', W - R + 8, Math.min(H - 6, Math.max(6, ly)));
    const on = $('oddsNow'); on.textContent = `UP ${Math.round(now * 100)}%`; on.dataset.side = now >= 0.5 ? 'up' : 'down';
  }

  /* ---------- controls ---------- */
  function setMode(mode) {
    S.mode = mode; S.limitSide = null;
    $('modeLabel').textContent = mode === 'instant' ? 'Instant' : 'Limit';
    $('modeMenu').hidden = true; $('modeBtn').setAttribute('aria-expanded', 'false');
    $('limitRow').hidden = mode !== 'limit' || S.product === 'pool';
    document.querySelectorAll('#modeMenu button').forEach(b => b.setAttribute('aria-checked', String(b.dataset.mode === mode)));
    render();
  }
  function setProduct(p) {
    S.product = CFG.pool && p === 'pool' && !S.acct ? 'pool' : 'market';   // the leaderboard counts Market only
    $('prodMarket').setAttribute('aria-pressed', String(S.product === 'market'));
    $('prodPool').setAttribute('aria-pressed', String(S.product === 'pool'));
    $('prodNote').textContent = S.product === 'pool'
      ? 'Pool: everyone stakes into one pot during the first 2 minutes. Winners split it. No selling early.'
      : 'Market: buy UP or DOWN shares at live prices. Sell any time before the close.';
    $('modeWrap').hidden = S.product === 'pool';
    $('bookSec').hidden = $('tradesSec').hidden = $('oddsBox').hidden = S.product === 'pool';
    $('limitRow').hidden = S.product === 'pool' || S.mode !== 'limit';
    S.limitSide = null; store.set('product', S.product);
    if (S.price != null) { structure(); render(); }
  }
  function tapSide(side) {
    if (S.product === 'pool') return enterPool(side);
    if (S.mode === 'instant') return buyInstant(side);
    S.limitSide = side;
    $('limitPrice').value = Math.max(1, Math.round(quotes()[side].bid * 100) - 2);
    render();
  }
  function toggleEdit() {
    const p = $('editPanel'); p.hidden = !p.hidden;
    if (!p.hidden) S.presets.forEach((v, i) => { $('preset' + i).value = v; });
    structure();
  }
  function savePresets(ev) {
    ev.preventDefault();
    const vals = [0, 1, 2, 3].map(i => Math.round(Number($('preset' + i).value) * 100) / 100);
    if (vals.some(v => !(v >= 1 && v <= 10000))) { say('Each amount must be between $1 and $10,000.'); return; }
    const keepIndex = S.presets.indexOf(S.amount);
    S.presets = vals; S.amount = vals[keepIndex >= 0 ? keepIndex : 0];
    $('editPanel').hidden = true; persist(); structure(); render();
  }
  let resetArmed = null;
  function resetBalance() {
    const b = $('resetBtn');
    if (!resetArmed) {
      b.textContent = 'Tap again to reset to ' + usd0(START_BALANCE);
      resetArmed = setTimeout(() => { resetArmed = null; b.textContent = 'Reset practice balance'; }, 4000);
      return;
    }
    clearTimeout(resetArmed); resetArmed = null; b.textContent = 'Reset practice balance';
    S.positions = { up: null, down: null }; S.orders = []; S.history = []; S.balance = START_BALANCE;
    if (S.pool) for (const s of SIDES) { S.pool[s] -= S.pool.mine[s]; S.pool.mine[s] = 0; }
    say('Practice balance reset to ' + usd0(START_BALANCE) + '.'); persist(); structure(); render();
  }

  /* ---------- leaderboard play: an account on the BTC5 server (play money) ----------
     Joining needs only a name. The server checks every trade against live Binance prices and settles the
     rounds, so scores are fair. The account is reached with a private code kept on this phone; the
     practice balance stays on the phone untouched and comes back after signing out. */
  const API = CFG.api || (location.hostname === 'btc5training.vercel.app' ? '/api/btc5' : 'https://btc5training.vercel.app/api/btc5');
  const fmtCode = c => (c || '').match(/.{1,4}/g).join('-');
  let apiChain = Promise.resolve(), lastSync = 0, pendingTries = 0, signOutArmed = null, deleteArmed = null;
  /* Requests that change the account run one at a time, in order (solo requests skip the queue). */
  function api(action, body, solo) {
    const run = async () => {
      const opts = { method: body ? 'POST' : 'GET', headers: {} };
      if (S.acct) opts.headers.Authorization = 'Bearer ' + S.acct.code;
      if (body) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
      let r;
      try { r = await fetch(API + '?a=' + action, opts); } catch (e) { throw Object.assign(new Error('Could not reach the BTC5 server. Check your connection and try again.'), { status: 0 }); }
      let j = {}; try { j = await r.json(); } catch (e) { /* empty reply */ }
      if (!r.ok) throw Object.assign(new Error(j.error || 'The BTC5 server had a problem. Try again.'), { status: r.status });
      return j;
    };
    if (solo) return run();
    const p = apiChain.then(run, run);
    apiChain = p.catch(() => {});
    return p;
  }
  /* ---------- anonymous usage counts (metrics) ----------
     How many people play, come back, trade, collect the reward and share. Sent as plain counts with a random id
     this phone made for itself (no name, account, email or location), so the owner can see if BTC5 is growing.
     Batched: sent a few seconds after opening, every 5 minutes, and when the app goes to the background. Only from
     the real site and the phone apps (CFG.api lets a test point it at a test server); never from a saved copy. */
  const PLATFORM = (() => { try { const C = window.Capacitor; const p = C && C.getPlatform && C.getPlatform(); return p === 'ios' || p === 'android' ? p : 'web'; } catch (e) { return 'web'; } })();
  const METRICS = PLATFORM !== 'web' || location.hostname === 'btc5training.vercel.app' || !!CFG.api;
  let mq = store.get('mq', {}), mqTimer = null, hiddenAt = 0;
  function metricId() {
    let id = store.get('mid', null);
    if (!id) {
      const b = new Uint8Array(16);
      try { crypto.getRandomValues(b); } catch (e) { for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256); }
      id = Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
      // someone who already played before this was added counts as returning, not new
      const old = store.get('introSeen', false) || store.get('history', []).length || store.get('acct', null);
      store.set('mid', id); store.set('mfirst', E.utcDay(Math.floor(Date.now() / 1000)) - (old ? 1 : 0));
    }
    return id;
  }
  function count(ev) {
    metricId();   // made at the first count (the app opening), before this visit changes what is stored
    mq[ev] = (mq[ev] || 0) + 1; store.set('mq', mq);
    if (!mqTimer) mqTimer = setTimeout(flushMetrics, 5000);
  }
  function flushMetrics() {
    clearTimeout(mqTimer); mqTimer = null;
    if (!METRICS) { mq = {}; return; }
    if (!Object.keys(mq).length) return;
    const body = JSON.stringify({ id: metricId(), app: PLATFORM, first: store.get('mfirst', null), n: mq });
    mq = {}; store.set('mq', mq);
    // text/plain keeps it a simple request (no extra CORS round trip); keepalive lets it finish as the app closes
    try { fetch(API + '?a=ping', { method: 'POST', body, keepalive: true, headers: { 'Content-Type': 'text/plain' } }).catch(() => {}); } catch (e) { /* offline */ }
  }

  /* Take the server's figures: balance, this round's positions and orders, history, fills and results. */
  function applyState(st) {
    if (!S.acct || !st || !st.account) return;
    S.account = st.account; S.acct.name = st.account.name;
    S.balance = st.account.balance;
    const cur = st.round && st.round.start === E.roundStart(Math.floor(nowSec()));
    S.positions = cur ? { up: st.round.positions.up || null, down: st.round.positions.down || null } : { up: null, down: null };
    S.orders = cur ? st.round.orders : [];
    if (st.history) S.history = st.history;
    for (const f of st.fills || []) {
      logTrade({ t: f.t * 1000, side: f.side, kind: 'buy', price: f.price, amount: f.amount, mine: true });
      say(`Limit filled: ${NAME[f.side]} at ${cents(f.price)}, no fee.`);
    }
    for (const r of st.settled || []) announce(r);
    if (st.inviteReward) {
      const n = st.inviteReward.friends;
      say(`${n === 1 ? 'A friend you invited' : n + ' friends you invited'} finished a first trade: ${usd0(st.inviteReward.amount)} play money added.`, 'up'); buzz(true);
    }
    if ((st.settled || []).length) { pendingTries = 0; loadBoard(); }
    if (st.pending && pendingTries++ < 24) setTimeout(sync, 5000);
    persist(); structure(); render();
  }
  function announce(r) {
    if (r.voided) { liveEnd(); if (r.had) say('That round could not be priced, so your money was returned.'); return; }
    if (r.had) liveEnd({ result: r.result, net: r.net, close: r.close });
    if (r.had) {
      say(`Round closed ${NAME[r.result]}. ${r.net >= 0 ? 'You won ' + usd(r.net) : 'You lost ' + usd(-r.net)}.`, r.net >= 0 ? 'up' : 'down');
      roundBanner(r.result, r.net, r.open, r.close);
    } else if (r.returned) say(`Round closed ${NAME[r.result]}. Unfilled limit orders were returned.`);
  }
  function sync() {
    if (!S.acct) return;
    lastSync = Date.now();
    api('me').then(applyState).catch(e => {
      if (e.status === 401) leave('This account was not found on the BTC5 server, so you are back to practice money.');
    });
  }
  function syncSoon() { if (Date.now() - lastSync > 3000) sync(); }
  function liveOnly() {
    if (S.feed === 'live') return true;
    say('Leaderboard trades use live prices. Waiting for the live price…'); return false;
  }
  async function rankedBuy(side) {
    if (!liveOnly() || !guard()) return;
    const amount = S.amount;
    try {
      const st = await api('buy', { side, amount, expect: quotes()[side].ask }), f = st.fill; count('trade');
      logTrade({ t: Date.now(), side, kind: 'buy', price: f.price, amount, mine: true });
      applyState(st);
      say(`Bought ${NAME[side]}: ${usd0(amount)} at ${cents(f.price)}. Wins ${usd(f.shares)} if BTC closes ${side === 'up' ? 'at or above' : 'below'} the price to beat.`, side);
    } catch (e) { say(e.message); }
  }
  async function rankedLimit(side, c) {
    if (!liveOnly()) return;
    const amount = S.amount;
    try {
      applyState(await api('limit', { side, amount, cents: c })); count('trade');
      say(`Limit placed: ${NAME[side]} ${usd0(amount)} at ${c}¢. It fills if the price drops to ${c}¢.`);
    } catch (e) { say(e.message); }
  }
  async function rankedSell(side) {
    if (!liveOnly()) return;
    try {
      const st = await api('sell', { side, expect: quotes()[side].bid }), x = st.sale;
      logTrade({ t: Date.now(), side, kind: 'sell', price: x.price, amount: x.proceeds, mine: true });
      applyState(st);
      say(`Sold ${NAME[side]} at ${cents(x.price)} for ${usd(x.proceeds)} (${signed(x.proceeds - x.cost)}).`);
      loadBoard();   // a sale counts on the leaderboard straight away
    } catch (e) { say(e.message); }
  }
  async function rankedCancel(id) {
    try {
      const st = await api('cancel', { id });
      applyState(st);
      say(st.cancelled ? 'Limit order cancelled.' : 'That order had already filled.');
    } catch (e) { say(e.message); sync(); }
  }
  async function topUp() {
    try { applyState(await api('topup', {})); say(`Balance topped up to ${usd0(START_BALANCE)}. Top-ups do not change your leaderboard profit.`); }
    catch (e) { say(e.message); }
  }
  async function joinOrLogin(kind, value, ref) {
    const msg = $('acctMsg'); msg.textContent = kind === 'join' ? 'Joining…' : 'Signing in…';
    try {
      const r = await api(kind, kind === 'join' ? { name: value, ref: normRef(ref) || undefined } : { code: value }, true);
      refundOpen(); persist();   // practice trades in this round go back to the practice balance, which is kept for later
      S.acct = { code: r.code || String(value).toUpperCase().replace(/[^A-Z0-9]/g, ''), name: r.state.account.name };
      S.trades = S.trades.filter(t => !t.mine); S.tradesDirty = true;
      S.codeForm = false; S.showCode = kind === 'join';
      if (kind === 'join') count('join');
      $('introCard').hidden = true; store.set('introSeen', true);
      setProduct('market');
      applyState(r.state);
      if (kind === 'join') { store.set('ref', null); S.invite = null; }
      renderInvite();
      say(kind !== 'join' ? `Signed in as ${S.acct.name}.`
        : r.invite ? `Welcome, ${S.acct.name}! ${r.invite.from} invited you, so you start with ${usd0(r.state.account.balance)}. Save your code below.`
        : `Welcome, ${S.acct.name}! You have ${usd0(START_BALANCE)} on the leaderboard.${r.invite === false ? ' That invite code was not found, so there is no bonus.' : ''} Save your code below.`);
      loadBoard();
    } catch (e) { msg.textContent = e.message; }
  }
  function leave(reason) {
    S.acct = null; S.account = null; store.set('acct', null);
    S.balance = store.get('balance', START_BALANCE); S.history = store.get('history', []);
    S.positions = { up: null, down: null }; S.orders = []; S.showCode = false;
    S.trades = S.trades.filter(t => !t.mine); S.tradesDirty = true;
    say(reason); structure(); render(); loadBoard(); checkInvite();
  }
  async function loadBoard() {
    try { const r = await api('lb', null, true); if (r.off) S.lbState = 'off'; else { S.lb = r; S.lbState = 'ok'; } }
    catch (e) { S.lbState = e.status === 503 ? 'off' : S.lb ? 'ok' : 'error'; }
    renderBoard();
  }
  function plSpan(n) { const p = el('span', 'pl', signed(n)); p.dataset.side = n >= 0 ? 'up' : 'down'; return p; }
  function renderBoard() {
    const box = $('lb'); box.textContent = '';
    for (const k of ['week', 'all']) $('lbTab-' + k).setAttribute('aria-pressed', String(S.lbTab === k));
    $('lbTabs').hidden = S.lbState !== 'ok';
    if (S.lbState === 'off') box.append(el('p', 'empty', 'The leaderboard opens soon.'));
    else if (S.lbState === 'loading') box.append(el('p', 'empty', 'Loading the leaderboard…'));
    else if (S.lbState === 'error') box.append(el('p', 'empty', 'Could not load the leaderboard. It will try again shortly.'));
    else {
      const rows = S.lb[S.lbTab] || [];
      if (!rows.length) box.append(el('p', 'empty', S.lbTab === 'week' ? 'No results this week yet. Be the first.' : 'Nobody has joined yet. Be the first.'));
      const row = x => { const r = el('div', 'lb-row' + (x.me ? ' mine' : '')); r.append(el('span', 'lb-rank num', '#' + x.rank), el('span', 'lb-name', x.name), plSpan(x.net)); return r; };
      for (const x of rows.slice(0, 20)) box.append(row(x));
      const you = S.lb.you && S.lb.you[S.lbTab];
      if (you && you.rank > 20) { box.append(el('div', 'lb-gap', '⋯')); box.append(row({ rank: you.rank, name: S.lb.you.name, net: you.net, me: true })); }
    }
    renderInvite(); renderAccount();
  }
  let acctKey = '';
  function renderAccount() {
    const a = S.account, canTop = !!(S.acct && a && a.balance + a.inPlay < 10);
    const inv = S.acct && a && a.invite;
    const key = [S.lbState === 'off', !!S.acct, S.acct && S.acct.name, S.codeForm, S.showCode, canTop, S.invite && S.invite.name,
      inv && [inv.code, inv.joined, inv.played, inv.paid].join(',')].join('|');
    if (key === acctKey) return;   // rebuilt only when something changes, so typing is never wiped
    acctKey = key;
    const box = $('acctBox'); box.textContent = '';
    if (S.lbState === 'off') return;
    const button = (cls, text, fn) => { const b = el('button', cls, text); b.type = 'button'; b.addEventListener('click', fn); return b; };
    const msg = el('p', 'note acct-msg'); msg.id = 'acctMsg'; msg.setAttribute('role', 'status');
    if (!S.acct) {
      const f = el('form', 'acct-form'), i = el('input'), b = el('button', null, S.codeForm ? 'Sign in' : 'Join');
      i.id = S.codeForm ? 'loginCode' : 'joinName';
      i.placeholder = S.codeForm ? 'Your code' : 'Pick a name';
      i.maxLength = S.codeForm ? 24 : 16; i.autocomplete = 'off'; i.spellcheck = false;
      if (S.codeForm) i.autocapitalize = 'characters';
      i.setAttribute('aria-label', S.codeForm ? 'Your account code' : 'Your name on the leaderboard');
      b.type = 'submit'; f.append(i, b);
      let ref = null;
      if (!S.codeForm) {
        ref = el('input', 'ref'); ref.id = 'joinRef'; ref.placeholder = 'Invite code (optional)'; ref.maxLength = 12;
        ref.autocomplete = 'off'; ref.spellcheck = false; ref.autocapitalize = 'characters'; ref.value = store.get('ref', null) || '';
        ref.setAttribute('aria-label', 'Invite code from a friend (optional)');
        f.append(ref);
      }
      f.addEventListener('submit', ev => { ev.preventDefault(); joinOrLogin(S.codeForm ? 'login' : 'join', i.value, ref && ref.value); });
      box.append(f, msg);
      if (!S.codeForm && S.invite) box.append(el('p', 'note', `${S.invite.name} invited you: you start with ${usd0(START_BALANCE + E.INVITE)} instead of ${usd0(START_BALANCE)}.`));
      if (!S.codeForm) box.append(el('p', 'note', `Join to play on the leaderboard. It is free play money and needs only a name. You start with a fresh ${usd0(START_BALANCE)}, and the BTC5 server checks every trade against live prices, so all scores are fair. Your practice balance stays on this phone for later.`));
      box.append(button('link', S.codeForm ? 'New here? Join with a name instead' : 'Joined on another phone? Sign in with your code', () => { S.codeForm = !S.codeForm; renderAccount(); }));
      return;
    }
    const head = el('p', 'acct-line'); head.append('Playing as ', el('b', null, S.acct.name));
    box.append(head);
    if (canTop) box.append(button('btn-solid', `Top up to ${usd0(START_BALANCE)}`, topUp));
    if (S.showCode) {
      const c = el('p', 'acct-code num', fmtCode(S.acct.code)); c.id = 'acctCode';
      box.append(c, el('p', 'note', 'This code is your account. Keep it private and save it somewhere safe: it is the only way to sign in on another phone or after signing out.'));
    }
    const row = el('div', 'acct-btns');
    row.append(button('btn-line', S.showCode ? 'Hide my code' : 'Show my code', () => { S.showCode = !S.showCode; renderAccount(); }));
    if (S.showCode) row.append(button('btn-line', 'Copy code', () => {
      try { navigator.clipboard.writeText(fmtCode(S.acct.code)).then(() => say('Code copied.'), () => say('Press and hold the code to copy it.')); } catch (e) { say('Press and hold the code to copy it.'); }
    }));
    const out = button('btn-line', 'Sign out', () => {
      if (!signOutArmed) {
        out.textContent = 'Tap again to sign out';
        say('Signing out returns you to practice money. You need your code to come back.');
        signOutArmed = setTimeout(() => { signOutArmed = null; out.textContent = 'Sign out'; }, 4000);
        return;
      }
      clearTimeout(signOutArmed); signOutArmed = null; leave('Signed out. You are back to practice money.');
    });
    const del = button('btn-line danger', 'Delete account', async () => {
      if (!deleteArmed) {
        del.textContent = 'Tap again to delete';
        say('Deleting removes your name, code, history and leaderboard places for good. Your practice balance on this phone stays.');
        deleteArmed = setTimeout(() => { deleteArmed = null; del.textContent = 'Delete account'; }, 4000);
        return;
      }
      clearTimeout(deleteArmed); deleteArmed = null; del.disabled = true;
      try { await api('remove', {}); leave('Your leaderboard account was deleted. You are back to practice money.'); }
      catch (e) { del.disabled = false; del.textContent = 'Delete account'; say(e.message); }
    });
    row.append(out, del); box.append(row, msg);
    if (inv && inv.code) {
      const w = el('div', 'invite'), t = el('p', 'acct-line'); t.append(el('b', null, 'Invite friends'));
      const link = el('p', 'invite-link num', inviteLink(inv.code)); link.id = 'inviteLink';
      w.append(t, link, el('p', 'note', `A friend who joins with your link, or types your code ${inv.code}, starts with ${usd0(inv.bonus)} extra play money. You get ${usd0(inv.bonus)} when their first trade finishes, for up to ${inv.max} friends. Bonuses never count as profit.`));
      if (inv.joined) w.append(el('p', 'note', `${inv.joined} joined · ${inv.played} played · ${usd0(Math.min(inv.paid, inv.max) * inv.bonus)} earned`));
      const btns = el('div', 'acct-btns');
      btns.append(button('btn-line', 'Share invite', () => shareText(`Play BTC5 with me: call Bitcoin UP or DOWN every 5 minutes (free play money). Join with my link and you start with ${usd0(START_BALANCE + inv.bonus)}. Invite code ${inv.code}.`, inviteLink(inv.code), 'Invite a friend')),
        button('btn-line', 'Copy link', () => {
          try { navigator.clipboard.writeText(inviteLink(inv.code)).then(() => say('Invite link copied.'), () => say('Press and hold the link to copy it.')); } catch (e) { say('Press and hold the link to copy it.'); }
        }));
      w.append(btns); box.append(w);
    }
  }

  /* ---------- simulated feed (used when no live feed is reachable) ---------- */
  let simTimer = null, simPrice = 0;
  function gauss() { let u = 0, v = 0; while (!u) u = Math.random(); while (!v) v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }
  function startSim() {
    const SIG = 0.00013;
    simPrice = 100000 * (0.94 + Math.random() * 0.12);
    const now = Date.now(); S.silent = true;
    for (let t = now - 47 * 60 * 1000; t < now; t += 1000) { simPrice *= Math.exp(SIG * gauss()); ingest(simPrice, t); }
    S.silent = false; catchUpPool();
    simTimer = setInterval(() => { simPrice *= Math.exp(SIG * 0.5 * gauss()); ingest(simPrice, Date.now()); }, 250);
  }

  /* ---------- live feed (works when the page is hosted outside this preview) ---------- */
  const SOURCES = [
    { name: 'Binance', url: 'wss://stream.binance.com:9443/ws/btcusdt@trade', parse: m => Number(m.p) },
    { name: 'Coinbase', url: 'wss://ws-feed.exchange.coinbase.com', sub: { type: 'subscribe', product_ids: ['BTC-USD'], channels: ['ticker'] }, parse: m => (m.type === 'ticker' ? Number(m.price) : NaN) }
  ];
  let pendingRestore = null, latestLive = null;
  function connect(idx, isRetry) {
    if (idx >= SOURCES.length) { liveUnavailable(); return; }
    const src = SOURCES[idx]; let ws, got = false, moved = false;
    const giveUp = () => { if (got || moved) return; moved = true; try { ws && ws.close(); } catch (e) { /* ignore */ } isRetry ? setTimeout(() => connect(idx, true), 5000) : connect(idx + 1, false); };
    try { ws = new WebSocket(src.url); } catch (e) { giveUp(); return; }
    const to = setTimeout(giveUp, 6000);
    ws.onopen = () => { if (src.sub) ws.send(JSON.stringify(src.sub)); };
    ws.onerror = () => { clearTimeout(to); giveUp(); };
    ws.onmessage = ev => {
      let p; try { p = src.parse(JSON.parse(ev.data)); } catch (e) { return; }
      if (!(p > 0)) return;
      if (!got) { got = true; clearTimeout(to); S.feedState = 'ok'; if (S.feed !== 'live') goLive(src); }
      latestLive = p;
    };
    ws.onclose = () => { if (!got) { clearTimeout(to); giveUp(); return; } S.feedState = 'reconnecting'; render(); setTimeout(() => connect(idx, true), 3000); };
  }
  function goLive(src) {
    clearInterval(simTimer);
    if (!S.acct) refundOpen('Live prices connected. Practice trades made on the simulated price were returned.');
    else setTimeout(sync, 1500);   // leaderboard trades live on the server; fetch them for the live round
    S.feed = 'live'; S.feedName = src.name;
    S.secs = []; S.results = []; S.round = { start: null, open: null }; S.pool = null;
    S.trades = []; S.tradesDirty = true; S.crowdSeeded = false;   // practice trades seen on the simulated price no longer apply
    S.price = null; S.prevPrice = null; S.lastSec = 0; S.lastTickMs = Date.now(); S.variance = E.SIGMA_DEFAULT ** 2;
    setInterval(() => { if (latestLive != null) { const p = latestLive; latestLive = null; ingest(p, Date.now()); } }, 200);
    backfill(src.name);
    const saved = pendingRestore; pendingRestore = null;
    if (saved) setTimeout(() => restore(saved), 400);
    structure();
  }
  function liveUnavailable() { if (pendingRestore) { const s = pendingRestore; pendingRestore = null; refundSaved(s); persist(); structure(); render(); } }

  async function backfill(name) {
    try {
      let candles; // [{start, open, close}] oldest first, 5-minute candles
      if (name === 'Binance') {
        const r = await fetch('https://api.binance.com/api/v3/klines?symbol=BTCUSDT&interval=5m&limit=12');
        candles = (await r.json()).map(k => ({ start: k[0] / 1000, open: Number(k[1]), close: Number(k[4]) }));
      } else {
        const r = await fetch('https://api.exchange.coinbase.com/products/BTC-USD/candles?granularity=300');
        candles = (await r.json()).slice(0, 12).reverse().map(k => ({ start: k[0], open: Number(k[3]), close: Number(k[4]) }));
      }
      // the round's real opening price; if no live price has arrived yet, keep it for when the round starts here
      const rs = S.round.start != null ? S.round.start : E.roundStart(Math.floor(nowSec()));
      const cur = candles.find(c => c.start === rs);
      if (cur && cur.open > 0) { S.knownOpen = { start: rs, open: cur.open }; if (S.round.start === rs) S.round.open = cur.open; }
      const done = candles.filter(c => c.start < rs).reverse();
      const have = new Set(S.results.map(r => r.start));
      for (const c of done) if (!have.has(c.start)) S.results.push({ start: c.start, open: c.open, close: c.close, result: E.settle(c.open, c.close) });
      S.results.sort((a, b) => b.start - a.start); S.results.length = Math.min(S.results.length, 12);
      if (name === 'Binance') {
        const r = await fetch('https://api.binance.com/api/v3/klines?symbol=BTCUSDT&interval=1s&limit=400');
        const first = S.secs.length ? S.secs[0].t : Infinity;
        const old = (await r.json()).map(k => ({ t: k[0] / 1000, p: Number(k[4]) })).filter(x => x.t < first);
        S.secs = old.concat(S.secs);
        let v = E.SIGMA_DEFAULT ** 2;
        for (let i = 1; i < S.secs.length; i++) v = E.nextVariance(v, S.secs[i - 1].p, S.secs[i].p);
        S.variance = v;
      }
      structure(); render();
    } catch (e) { /* history is optional; live ticks continue without it */ }
  }

  /* ---------- restoring an open round after a reload ---------- */
  function refundSaved(saved) {
    for (const s of SIDES) if (saved.positions && saved.positions[s]) S.balance += saved.positions[s].cost;
    for (const o of saved.orders || []) S.balance += o.amount;
    if (saved.pool && saved.pool.mine) S.balance += (saved.pool.mine.up || 0) + (saved.pool.mine.down || 0);
  }
  function restore(saved) {
    if (saved.start === S.round.start && S.round.start != null) {
      S.positions = { up: saved.positions.up || null, down: saved.positions.down || null };
      S.orders = saved.orders || [];
      S.orderSeq = S.orders.reduce((a, o) => Math.max(a, o.id + 1), 1);
      if (saved.pool && saved.pool.start === S.round.start && saved.pool.mine) S.pool = saved.pool;
    } else refundSaved(saved);
    persist(); structure(); render();
  }

  /* ---------- start ---------- */
  function init() {
    $('brand').textContent = CFG.brand;
    if (!CFG.pool) { $('productBox').hidden = true; $('poolHelp').hidden = true; }
    if (CFG.colors) for (const k of ['up', 'down']) if (CFG.colors[k]) document.documentElement.style.setProperty('--' + k, CFG.colors[k]);
    $('upBtn').addEventListener('click', () => tapSide('up'));
    $('downBtn').addEventListener('click', () => tapSide('down'));
    $('modeBtn').addEventListener('click', () => { const m = $('modeMenu'); m.hidden = !m.hidden; $('modeBtn').setAttribute('aria-expanded', String(!m.hidden)); });
    document.querySelectorAll('#modeMenu button').forEach(b => b.addEventListener('click', () => setMode(b.dataset.mode)));
    document.addEventListener('click', ev => { if (!ev.target.closest('.mode-wrap')) { $('modeMenu').hidden = true; $('modeBtn').setAttribute('aria-expanded', 'false'); } });
    $('placeLimit').addEventListener('click', placeLimit);
    $('limitPrice').addEventListener('input', render);
    $('limitDown').addEventListener('click', () => { const i = $('limitPrice'); i.value = Math.max(1, (Math.round(Number(i.value)) || 50) - 1); render(); });
    $('limitUp').addEventListener('click', () => { const i = $('limitPrice'); i.value = Math.min(99, (Math.round(Number(i.value)) || 50) + 1); render(); });
    $('editForm').addEventListener('submit', savePresets);
    $('resetBtn').addEventListener('click', resetBalance);
    $('roundBanner').addEventListener('click', () => { clearTimeout(bannerTimer); $('roundBanner').hidden = true; });
    $('bannerShare').addEventListener('click', ev => { ev.stopPropagation(); clearTimeout(bannerTimer); $('roundBanner').hidden = true; shareWin(); });
    $('rewardBtn').addEventListener('click', claimReward);
    $('inviteBtn').addEventListener('click', goJoin);
    readInviteLink();
    if (!store.get('introSeen', false) && !S.acct && !S.history.length) $('introCard').hidden = false;
    $('introBtn').addEventListener('click', () => { $('introCard').hidden = true; store.set('introSeen', true); renderReward(); });
    setInterval(renderReward, 30000);   // a new UTC day brings a new reward without reopening the app
    $('prodMarket').addEventListener('click', () => setProduct('market'));
    $('prodPool').addEventListener('click', () => setProduct('pool'));
    for (const s of SIDES) $('bookTab-' + s).addEventListener('click', () => { S.bookSide = s; render(); });
    window.addEventListener('resize', render);

    const saved = store.get('open', null);
    const hasSaved = saved && saved.start && ((saved.orders || []).length || (saved.positions && (saved.positions.up || saved.positions.down)) || (saved.pool && saved.pool.mine && (saved.pool.mine.up || saved.pool.mine.down)));
    startSim();
    if (S.acct) { /* leaderboard play: sync() below loads the open round from the server */ }
    else if (hasSaved && saved.feed === 'live') pendingRestore = saved;
    else if (hasSaved) restore(saved);
    setProduct(S.product);
    structure(); render();
    setInterval(() => {
      if (S.price == null) return;
      crowdTick(0.25); marketCrowdTick(0.25);
      if (S.feed === 'sim' || E.roundStart(nowSec()) === S.round.start) render();
      else if (Date.now() - S.lastTickMs > 1500) ingest(S.price, Date.now());
    }, 250);
    connect(0, false);
    for (const k of ['week', 'all']) $('lbTab-' + k).addEventListener('click', () => { S.lbTab = k; renderBoard(); });
    loadBoard(); sync(); checkInvite();
    setInterval(() => { if (S.acct && !document.hidden) sync(); }, 30000);
    setInterval(() => { if (!document.hidden) loadBoard(); }, 60000);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) { hiddenAt = Date.now(); flushMetrics(); return; }
      if (hiddenAt && Date.now() - hiddenAt > 30 * 60000) count('open');   // back after a while counts as a new visit
      sync(); loadBoard();
    });
    count('open'); setInterval(flushMetrics, 5 * 60000);
  }
  init();
})();
