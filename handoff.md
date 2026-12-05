# BTC5 handoff (5 Dec 2026)

A short "where things stand" note for the next Claude session. The full project notes, with every design decision and
setup detail, are in `CLAUDE.md`: read that first, then this.

## Owner's standing rules

- Continue this repo (`hj8vgm6pgn-dot/Training-platfrom`). Never create a new repo or a copy.
- The owner is not a developer. Use plain language and give exact clicks or taps when they have to do something.
- Do the git work for them. **Always `git pull` before editing**: another Claude session also commits here.
- A push to `main` updates the live site btc5training.vercel.app within about a minute. Run the tests below before every push.
- Play money only. Add no deposits, withdrawals, prizes or other real-money flows unless the owner asks.
- The repo is **public**:
  - Never commit personal emails, tokens, the keystore or anything from `Documents/BTC5-signing/`.
  - Commit as `git -c user.name=Claude -c user.email=noreply@anthropic.com commit ...`.
  - End the message with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Never type passwords, keystore passwords, verification codes, API keys or tokens into web pages. The owner does those steps.
- The owner has allowed Claude to:
  - use their Codemagic,
  - install the programs the work needs,
  - use their accounts through the Chrome extension to ship updates.

## What shipped in the last session (4–5 Dec 2026)

All of these are live on the site, and all tests pass locally and on GitHub Actions.

| Commit | What |
|---|---|
| `41d73ba` | Daily play-money reward, welcome card, Share my win, Delete account |
| `9ec76b2` | Anonymous usage counts (`ping`/`stats` actions) and the owner's stats page `stats.html` |
| `eefccbb` | Invite bonus: a friend who joins with your link gets $500, and you get $500 after their first finished trade (max 20) |
| `5bed90f` | Notes only: the ideas list parked by the owner |

Checked on the live site:
- `/api/btc5?a=stats` answers, and a test visit was counted.
- The invite card is on the page, and `?a=invite` returns 404 for an unknown code.

The app pushes (`41d73ba`, `9ec76b2`, `eefccbb`) changed `app/www/index.html`, so they start Codemagic iOS builds by
themselves. To get a build onto the owner's iPhone, add them to it as a TestFlight tester or turn on automatic
distribution for their group. Android builds are started by hand only.

## Open items (waiting on the owner or on someone else)

1. **Google Play.**
   - Identity and trader status are verified.
   - Still to do: the Android-device check (the owner's old Motorola, Play Console app) and the phone number.
   - After that: create the app "BTC5 Practice", then upload the AAB from a manual `android-release` Codemagic build to internal testing by hand.
   - A daily read-only scheduled task, `btc5-play-console-check` at 10:05, reports the status.
2. **New Android build.** No `android-release` build has run since the engagement features. Start one by hand
   (Codemagic → Start new build → branch `main` → "BTC5 Android for Google Play") before the first Play upload.
3. **TestFlight "Friends" group.** It was submitted for Beta App Review. Once approved, the owner turns on the public link.
4. **Untested on real phones.**
   - Share my win and Share invite (Capacitor Share plugin).
   - The iPhone widget and round Live Activity, which were only compile-checked by Codemagic.
   - Ask the owner how these behave once a build with them is installed.
5. **Watch the stats.** The owner should look at btc5training.vercel.app/stats.html for a week or two. Choose the next
   feature from what it shows: a low return rate points to notifications, and little sharing points to leagues and share-as-image.

## Parked ideas: do not start without being asked

1. Store launch: a privacy policy page, store listings, and store-size screenshots.
2. Phone notifications: "round ended", and an opt-in daily reward reminder.
3. Friends leagues: private boards built on invite codes.
4. Share a win as an image that carries the invite link.
5. Bottom tabs (Trade / Ranks / Me).

## How to test before pushing (Windows PC, Git Bash)

```bash
cd ~/OneDrive/Documents/Training-platfrom
export PATH="/c/Program Files/nodejs:$PATH" PYTHONUTF8=1 PYTHONIOENCODING=utf-8
python src/build.py && git diff --stat -- index.html app/www/index.html api/_lib/engine.js   # must be empty after committing src
node src/tests/test_engine.js
node src/tests/test_server.js
F="$PWD/index.html"; S="$TEMP"
python src/tests/smoke.py "$F" "$S/smoke.png"
python src/tests/smoke_pool.py "$F" "$S/pool.png"
python src/tests/smoke_live.py "$F"
python src/tests/smoke_daily.py "$F"
python src/tests/smoke_ranked.py "$F" "$S/ranked.png"     # about 20 s, real server code
python src/tests/smoke_invite.py "$F" "$S/invite.png"     # about 20 s, two phones
```

Other things to know when working on this PC:
- Chrome is not at `/usr/bin/google-chrome`, so the tests use Playwright's own Chromium.
- The working tree uses CRLF line endings. Keep them when editing.
- `gh` is not installed. Check CI with
  `curl -s "https://api.github.com/repos/hj8vgm6pgn-dot/Training-platfrom/actions/runs?per_page=1"`.
- Notes-only pushes (this file, `CLAUDE.md`) start no iOS build and leave the site unchanged.
