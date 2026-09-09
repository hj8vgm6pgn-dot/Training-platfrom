# BTC5 Training Prototype v0.1 — Railway Ready

Play-money prototype only. No real deposits, withdrawals, blockchain, or custody.

## Railway deploy
1. Create a new Railway project/service from a GitHub repo containing these files, or upload/push this folder to a repo first.
2. Railway detects Node via `package.json`.
3. Deploy. The start command is `npm start`.
4. In Railway, open **Settings / Networking** and generate a public domain.
5. Open that URL on iPhone Safari.

The server uses Railway's `PORT` automatically.

## Local run
Requires Node 18+.

```bash
npm start
```
Then visit http://localhost:3000
