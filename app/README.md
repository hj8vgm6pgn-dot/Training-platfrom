# BTC5 app

Play-money 5-minute BTC rounds, packaged as one shared app for iPhone and Android.

- `www/` is the whole app: one page (`index.html`), also deployable as a website.
- `capacitor.config.json` holds the app name and bundle ID (`app.btc5.practice`).
- `assets/` holds the icon and splash sources; store sizes are generated at build time.
- `../codemagic.yaml` (repo root) builds in the cloud: iOS to TestFlight, Android to an installable APK.
- The `ios/` and `android/` folders are generated during each build and are not committed yet.
  They will be committed once the native home-screen widgets are added.

## Rebranding for a licensed partner

Edit `window.BTC5_CONFIG` near the bottom of `www/index.html` (brand name, starting balance, UP/DOWN colours),
and `appId` / `appName` in `capacitor.config.json`.

## Status

Practice money only: no deposits, withdrawals or prizes. The build pipeline has not been run yet.
