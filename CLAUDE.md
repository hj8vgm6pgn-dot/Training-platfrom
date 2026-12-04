# BTC5: project notes for Claude

Handoff from a Claude chat session (30 Nov to 3 Dec 2026). The owner is not a developer and usually works
from a phone: explain in plain language, give exact taps/clicks, and do the git work for them.

## What this is

BTC5 is a play-money app for 5-minute Bitcoin UP/DOWN rounds. One market, rounds open on the clock
(12:00, 12:05, ...). The price at the open is the "price to beat"; UP wins if the close is at or above it.
Practice only. Nothing takes deposits.

## Layout

- `index.html`, `manifest.webmanifest`, `icon-*.png`: the built site. Vercel deploys `main` to
  btc5training.vercel.app within about a minute of a push. **Do not hand-edit `index.html`**; edit `src/` and rebuild.
- `src/engine.js`: pure market maths (fair price, quotes, fees, settlement, pool payout, practice order book). No DOM.
- `src/app.js`: state, price feeds, trading actions, rendering.
- `src/template.html`: markup and CSS; `/*ENGINE*/` and `/*APP*/` are replaced at build time.
- `src/build.py`: `python3 src/build.py` writes `index.html` and `app/www/index.html`.
- `src/tests/test_engine.js`: `node src/tests/test_engine.js` (engine unit tests).
- `src/tests/smoke*.py`: Playwright smoke tests (phone viewport, fake clock). Paths are passed as arguments:
  `python3 src/tests/smoke.py /abs/path/index.html /tmp/shot.png`. They use Chrome at `/usr/bin/google-chrome`
  (or `CHROME_PATH`) when it exists, otherwise Playwright's own Chromium (`python -m playwright install chromium`).
  `smoke_pool.py` turns Pool on itself via `BTC5_CONFIG`. Both stub out `WebSocket` so the page stays on the
  simulated price (a live connection mid-test refunds the practice trades and broke the checks). On the owner's Windows PC (Node.js, Python 3.12 and
  Playwright are installed) run them as `PYTHONIOENCODING=utf-8 python src/tests/smoke.py ...` so the "−" sign prints.
- `app/`: Capacitor 8 project (bundle ID `app.btc5.practice`). `ios/` and `android/` are generated in CI, not committed.
- `native/android/`: the Android home-screen widget (RoundWidget.java + res files). `install.py` copies it into
  the generated `android/` project and registers it in AndroidManifest.xml (Codemagic step "Add the home-screen widget").
- `native/ios/`: the iPhone widget extension `BTC5Widgets/` (bundle `app.btc5.practice.BTC5Widgets`: home/lock-screen
  round widget + round Live Activity, SwiftUI) and `App/` (BTC5LiveActivityPlugin, a Capacitor plugin registered by
  BTC5ViewController). `add_widgets.rb` (Ruby xcodeproj gem) wires them into the generated Xcode project in CI: copies
  files, points Main.storyboard at BTC5ViewController, sets NSSupportsLiveActivities, adds and embeds the target.
  No Swift compiler is available locally: the Codemagic iOS build is the first compile check.
- `codemagic.yaml` (repo root, where Codemagic looks for it): cloud build recipe, with `working_directory: app`.
- `stats.html`: the owner's stats page (btc5training.vercel.app/stats.html, not linked from the app, `noindex`).
  Hand-written, not built by `src/build.py`; reads `/api/btc5?a=stats`.
- `.vercelignore` keeps `src/`, `app/` and these notes off the public site.
- `api/btc5.js`: the leaderboard server, a Vercel function at `/api/btc5?a=<action>` (actions: health, lb, join, login,
  me, buy, limit, cancel, sell, topup, daily, remove, ping, stats, invite). Logic in `api/_lib/core.js` (pure; database and prices passed in);
  `api/_lib/services.js` talks to Upstash Redis (env `KV_REST_API_URL`/`KV_REST_API_TOKEN`, or the `UPSTASH_REDIS_REST_*`
  names) and Binance candles (`data-api.binance.vision`, then `api.binance.com`). `api/_lib/engine.js` is a copy of
  `src/engine.js` written by `src/build.py`: do not edit it. `vercel.json` runs functions in Frankfurt (`fra1`).
- Server tests: `node src/tests/test_server.js` (fake database and prices). `src/tests/smoke_ranked.py` plays an account
  end to end against `src/tests/dev_server.js` (real server code, in-memory database, fake live prices) in real time,
  about 20 s; it needs Node. The other smoke tests answer the API with `{off: true}`.
- `src/tests/smoke_live.py <abs index.html>`: fakes the iPhone app (Capacitor + a recording BTC5LiveActivity plugin)
  on a fake live feed and fake clock; checks the Live Activity start/updates/removal/result calls.
- `src/tests/smoke_invite.py <abs index.html> <shot.png>`: two phones against dev_server.js: invite link, "Host invited
  you" card, join with the bonus, the friend's first trade (a sale) paying the host, and a wrong code. About 20 s.
- `src/tests/smoke_daily.py <abs index.html>`: welcome card and daily reward (practice), across a reload and a new UTC day.
- `.github/workflows/tests.yml`: GitHub Actions runs the build check (committed index.html must match `src/`) and every
  test above on each push and pull request. A red cross on GitHub means a pushed change broke something. Vercel still
  deploys main regardless, so run the tests locally before pushing as before.

## How the product works (decisions already made)

- **Market mode is the product.** The house quotes both sides from a model: probability UP =
  normal CDF of log(price/open) over (per-second volatility x sqrt(seconds left)), 1 cent each side of fair.
  A winning share pays $1.
- Instant orders are takers and pay a 1% fee, which is folded into the "wins $X" shown on the button
  (the owner does not want the fee shown separately). Limit orders rest, fill when the ask reaches the
  limit price, and pay no fee. Positions can be sold back before the close. No new orders in the last 5 seconds.
- Pool mode (one pot, entries in the first 2 minutes, 3% cut, simulated crowd) exists but is hidden.
  Set `pool: true` in `window.BTC5_CONFIG` to show the Market/Pool switch. The owner tried both and prefers Market.
- UI: black background, white type, colour only for UP/DOWN. Big UP/DOWN buttons showing price per share,
  four one-tap amounts plus Edit, an Instant/Limit selector above UP, all pinned at the bottom.
- Price feed: Binance websocket first, Coinbase second, simulated fallback clearly labelled "Simulated price".
  Binance was confirmed working on the live site. The Coinbase path has never been exercised.
- **Order book and trade history (Market mode, added 3 Dec 2026 at the owner's request, practice only).** Shown at
  the bottom, after "Your trades". The book (UP/DOWN tabs) puts the house quote at the top of each side and fills
  5 levels each way with simulated sizes (`Engine.book`, sizes stable for 4 s). The user's own waiting limit orders
  are real bids marked You. Trade history mixes simulated crowd trades (about 1 every 2 s, none in the last 5 s)
  with the user's real buys, fills and sales (marked You); it is kept in memory only. Both are labelled "practice"
  and hidden in Pool mode. A real order book (players trading with each other) needs the paused backend.
- **Stats, round-end banner and UP-chance line (added 3 Dec 2026 at the owner's request).** "Your trades" shows
  Profit, Win rate and Best streak (`Engine.stats` over settled history; history now keeps 500 entries; a profitable
  early sale counts as a win, returned money does not count). When a round the user was in closes, a banner shows
  the winner and their result (tap to close, gone after 6 s) and the phone vibrates: the iPhone app uses the
  `@capacitor/haptics` plugin (added to `app/package.json`), Android browsers use `navigator.vibrate`, iPhone Safari
  cannot vibrate. Under the price chart, "UP chance this round" plots the model's UP probability through the round
  (market mode only).
- **Leaderboard and accounts (built 4 Dec 2026, owner said "Yes, start it").** Play money only. Joining needs just a
  name (2-16 chars, unique ignoring case); the account is a private 16-character code shown as XXXX-XXXX-XXXX-XXXX
  (no email, no password), stored on the phone and used to sign in elsewhere. A joined player gets a separate $1,000
  balance; the phone's practice balance is kept untouched and returns on sign-out. Every leaderboard trade goes to the
  server, which re-prices it from Binance 1-second candles with the same engine maths (fills at the server price if it is
  no more than 5¢ worse than what the player saw, else refuses with the new price), fills limit orders by replaying the
  seconds since placement, and settles rounds from Binance's 5-minute candle (2 s after the close; voided and refunded
  if no price after an hour). Ranking is profit from settled trades: this week (Monday 00:00 UTC) and all time. Top-up
  back to $1,000 is allowed below $10 and never counts as profit. Leaderboard play is Market only and needs a live price.
  Up to 10 new accounts per network per hour. Until the database is connected the app shows "The leaderboard opens soon".
- Balance, presets and history are stored in the browser's localStorage only (leaderboard accounts: on the server).
- `window.BTC5_CONFIG` (brand, starting balance, colours, pool) is the rebranding seam for a partner.

## Status

- Live and working: the practice site on real Binance prices.
- Cloud builds (Codemagic, free personal plan: macOS M2 machines only, one build at a time, builds can queue
  for a long time before starting). Set up on 3 Dec 2026:
  - Apple Developer Program membership is active (individual account).
  - App ID `app.btc5.practice` registered; app record "BTC5 Practice" created in App Store Connect.
  - App Store Connect API key added in Codemagic under the name `btc5_asc`.
  - Signing: an Apple Distribution certificate was generated in Codemagic and an App Store provisioning
    profile was created in the Apple portal and fetched into Codemagic. `ios_signing` in `codemagic.yaml`
    matches them by bundle ID.
  - iOS build #1 failed before signing was set up ("No matching profiles").
  - **iOS build #2 succeeded on 3 Dec 2026** (commit `181cde5`, 2m 46s, every step green, `App.ipa` 728 KB
    uploaded to App Store Connect by the Publishing step). `submit_to_testflight` is false, so the build goes
    to App Store Connect only.
  - **Build 1.0 (102) is installed and working on the owner's iPhone through TestFlight** (3 Dec 2026).
    How it got there: Apple asked the export-compliance question on the build page (answered "None of the
    algorithms mentioned above": the app only uses OS-provided HTTPS/WSS). An internal group "Me" exists, but
    the build could not be added to it (the checkbox stayed greyed out), so the owner was added to the build
    as an **Individual Tester** instead.
  - **Automatic iOS builds (set up 3 Dec 2026, with the owner's permission to run Codemagic builds).** The iOS
    workflow now triggers on every push to `main` that changes `app/**` or `codemagic.yaml` (the site build
    rewrites `app/www/index.html`, so app changes always qualify; notes/tests-only pushes don't build;
    a newer push cancels a queued older build). A "Declare no special encryption" step sets
    `ITSAppUsesNonExemptEncryption = false` in the generated Info.plist, so Apple should stop asking the
    compliance question. Individual testers are per build, so a new build reaches the owner's phone only if
    the "Me" group gets it (Automatic Distribution in the group's Settings) or the owner is added again.
    Codemagic is not driven by API: Claude has no Codemagic token; pushing is the trigger.
    **But the push of `3510c65` did not start a build**, so GitHub's webhook to Codemagic is probably missing
    (not yet checked: Codemagic app → Webhooks tab). Until that is fixed, the owner starts builds by hand
    (Start new build → branch main → "BTC5 iOS to TestFlight"). The owner started one by hand on 3 Dec 2026
    and the version with the order book and trade history is now on their iPhone.
  - The build with stats, the round-end banner and the Haptics plugin (commit `79e69a1`) was started by hand and is
    installed; the owner tested it on their iPhone on 4 Dec 2026 and reported it working.
  - 4 Dec 2026: Codemagic's Webhooks tab showed "No deliveries yet"; the owner clicked Update webhook and Codemagic
    reported a webhook present in the repo. The notes-only test push (`46dc64c`) showed up
    under Recent deliveries, so the webhook works; app pushes should now start iOS builds automatically.
  - **Android (started 4 Dec 2026).** Workflow `android-release` (manual start) builds a signed AAB for Google Play
    and a signed APK, version code = Codemagic build number + 100, versionName 1.0. It appends signing and version
    settings to the generated `android/app/build.gradle` and uses the Codemagic keystore reference `btc5_upload`.
    The upload keystore was generated on the owner's PC with Temurin JDK 21 and lives OUTSIDE the repo in
    `Documents/BTC5-signing/` (keystore + a text file with the password; alias `btc5upload`, PKCS12, same password
    for store and key). Never commit it. Play App Signing holds the final key, so a lost upload key can be reset.
    Claude must not type the keystore password into Codemagic: the owner does that step.
  - The owner cannot share build logs except by photo or copy-paste from the Codemagic page.
- Backend: Vercel functions plus Upstash Redis (Railway's trial had expired). Database connected 4 Dec 2026 by Claude
  in the owner's signed-in Vercel (team `updown6`): Upstash for Redis, **Free plan**, Frankfurt, named
  `btc5-leaderboard`, connected to project `btc5training` (Production and Preview) with prefix `KV`, so the env vars
  are `KV_REST_API_URL` / `KV_REST_API_TOKEN`. Free plan limits: 500,000 commands a month, 256 MB. (There is also an
  older Vercel project `training-platfrom` from the same repo; the live site is `btc5training`.)
  Checked live the same day: a throwaway account joined, bought, placed and cancelled a limit, sold, appeared on both
  boards, then deleted itself with `remove` (the boards were empty again). The app has no "Delete my account" button
  yet; `remove` exists on the server only.
- 4 Dec 2026: the owner has bought a Google Play developer account (Android app next). It is on the owner's
  second Google account (the one Chrome is NOT signed into by default; pick it in the Play Console account
  switcher), a personal account. Keystore `btc5_upload` uploaded to Codemagic (personal account, code signing
  identities). First `android-release` build (#1, commit cbb5075) succeeded in 2m38s: app-release.aab + .apk.
  Play Console verifications: identity submitted (Google reviews, days), trader status declared; still to do:
  the Android-device check (owner will borrow a friend's phone, Play Console app) and phone number (after ID
  approval). Apps cannot be created until these pass. Then: create the app "BTC5 Practice", upload the AAB to
  internal testing by hand (first upload must be manual), optionally a service account for automatic publishing.
  Update same day: Google emailed "Your identity has been verified" and "Trader status declaration confirmed".
  Left: device check (owner's old Motorola) and phone number. A daily read-only scheduled task
  "btc5-play-console-check" (10:05) reports the status. The Gmail connector now reads the Play account's inbox.
- 4 Dec 2026: HISTORY REWRITTEN (author email of 5 early commits replaced with the GitHub no-reply address) and
  the repo made PUBLIC. Any older clone must be reset before committing: `git fetch origin && git reset --hard
  origin/main` (after saving uncommitted work). Never commit personal emails, tokens or the keystore: anyone can read
  this repo. Use the repo-local identity Claude <noreply@anthropic.com> or the owner's GitHub no-reply address.
- 4 Dec 2026: the owner set up a TestFlight external group "Friends" and submitted it for Beta App Review;
  after approval they enable the public link to share with friends.
- Widgets (started 4 Dec 2026). Android "BTC5 round" widget: live countdown to the round close (Chronometer),
  BTC price + price to beat + leading side from the current Binance 5m candle as of the last refresh (data-api.binance.vision,
  fallback api.binance.com). Refreshes when added, every 30 min, and 3 s after each round close via a non-waking alarm.
  No account data (owner chose the account-free design by default).
  iPhone (same day, from the owner's friend's idea of a lock-screen box with price, UP/DOWN and timer): the same
  round widget (small, medium, lock-screen rectangular) plus a round Live Activity (lock screen + Dynamic Island):
  your side and stake, live countdown, price, price to beat, small chart; result for 15 min after the close. The web app
  (liveTick/liveEnd in src/app.js) starts it on the first trade of a round, updates every 3 s while open, removes it on
  selling out. No push updates yet: with the app closed only the countdown moves (stale after close + 20 s says
  "open BTC5 for your result"). Live price while closed would need APNs push from a server sending every few seconds.
  Apple setup done by Claude in the owner's Chrome: App ID "BTC5 Widgets" app.btc5.practice.BTC5Widgets, profile
  "BTC5 Widgets App Store" (same distribution certificate), fetched into Codemagic as `btc5_widgets_appstore`;
  ios_signing picks it up by bundle-ID prefix.
  Agreed order after this: daily login reward (play money), metrics, then invite bonus. Owner's friend suggested
  "dark patterns"; Claude advised keeping to friendly mechanics (no fake urgency or punishing streak loss).

## Engagement features (added 4 Dec 2026, owner asked to make the app "10x better")

- **Daily reward** (the first of the agreed order). `Engine.daily`: $25, 50, 75, 100, 150, 200, 300 on consecutive UTC
  days, then $300 every day; missing a day restarts at $25 and takes nothing away (friendly by design, no fake urgency).
  Practice: stored on the phone (`btc5.daily`). Leaderboard: server action `daily` adds it to the leaderboard balance,
  kept in `acct.daily` and `acct.bonus`; never counts as profit. Shown as a card at the top when available, then a
  "collected · N days in a row · $X tomorrow" line above the stats.
- **Welcome card** for new players (no history, not signed in): three plain steps, closed with "Got it" (`btc5.introSeen`).
  The reward card waits until it is closed. Inline, not a pop-up, so it never blocks trading.
- **Share my win** button on the round-end banner after a win: Capacitor Share plugin in the apps (`@capacitor/share`
  added to app/package.json), Web Share in browsers, otherwise copies the text and link.
- **Delete account** button for leaderboard accounts (two taps, calls `remove`). Apple requires in-app deletion for apps
  that create accounts.
- **Metrics** (anonymous usage counts). The app makes a random id on first open (`btc5.mid`, plus `btc5.mfirst` = UTC day
  of first open; players from before metrics count as returning) and counts open, trade, daily, share and join in
  `btc5.mq`. It sends them with POST `ping` (text/plain, keepalive) 5 s after the first count, every 5 min and when the
  app goes to the background. Only from btc5training.vercel.app, the phone apps, or when `BTC5_CONFIG.api` is set (tests);
  never from file:// copies, so local smoke tests do not pollute the numbers. The server keeps per-UTC-day totals only:
  HyperLogLogs `m:<day>:dev|new|back|web|ios|android` and hash `m:<day>:ev`, 400-day expiry, max 120 pings per IP per
  hour, event counts capped at 200 per ping. GET `stats` returns 30 days plus 7/30-day unique players (PFCOUNT union)
  and the leaderboard account count; it is public (aggregate counts only). A "Privacy" entry in How it works explains it.
  For the App Store privacy form: "Usage data / product interaction, not linked to the user, not used for tracking".
- **Invite bonus** (leaderboard accounts only; practice has no identity to reward). `Engine.INVITE` = $500,
  `INVITE_MAX` = 20. Every account has a short public invite code `acct.ref` (6 chars, `ref:<code>` -> id; made at join,
  or on first load for older accounts), separate from the private sign-in code. Link: `btc5training.vercel.app/?ref=CODE`;
  the app stores it (`btc5.ref`), strips it from the address, asks POST `invite` for the inviter's name ("Ana invited
  you" card) and pre-fills the join form's optional "Invite code" field (app users type it). Join with `ref`: the friend
  starts with $1,500 (`acct.invitedBy`, `acct.bonus`) and `invj:<inviter>` counts the join. The friend's first finished
  trade (settled or sold; `record()`) bumps `invc:<inviter>` once (`acct.inviteDone`); the inviter is paid in their own
  next request (`invites()` under their lock, `acct.invitesPaid`), and the reply carries `inviteReward`. Bonuses never
  count as profit, so they cannot move anyone up the board. Deleting an account frees its code.
- Ideas list (4 Dec 2026), parked by the owner ("keep those for now"); do not start without being asked:
  1. Store launch: privacy policy page (both stores need its URL), store listings and wording, store-size screenshots.
  2. Phone notifications: "your round ended" and an opt-in daily reward reminder (local notifications, no server).
  3. Friends leagues: private boards built on invite codes.
  4. Share a win as an image (chart, side, result) carrying the invite link.
  5. Bottom tabs (Trade / Ranks / Me) instead of one long page.
  Later: achievements and levels, a trading-style insights card, weekly champions, more languages, uptime alerts.
  Advice given: watch the stats for a week or two first; low return rate -> 2 first, low sharing -> 3 and 4.

## Direction for real money (nothing built)

Real-money play needs licensing; none is in place. The owner's working plan is to supply BTC5 to an operator
that already holds a licence, and is talking to contacts. The alternative discussed is a front end on
Polymarket's existing 5-minute BTC markets through its Builder Program. Market mode needs someone to take the
other side of trades, so a partner would have to act as the house, or orders would route to an order book.
Do not add deposits, withdrawals, prizes of value or real-money flows without the owner raising it first.

## Working rules

- Run the engine tests and a smoke test before pushing a change to `main`, because a push goes live.
- Keep "Simulated price" labelling whenever the price is not from an exchange.
