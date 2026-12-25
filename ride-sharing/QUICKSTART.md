# Wayfare: 5-minute quickstart

You need Node 22+ and a Pluggie project (a personal management token, the project id).

```bash
cd demos/ride-sharing
cp .env.example .env       # set PLUGGIE_URL, PLUGGIE_TOKEN, PLUGGIE_APP_ID
curl -fsSL https://pluggi.cipherox.com/install.sh | sh
npm ci && npm run apply
npm run seed
```

Expected output of `npm run apply` (the `pluggie` CLI must be on your PATH):

```
1. services and features
  postgres added
  content
  geo
  dispatch
  payments
  notify
  ledger
  jobs
  chat
2. pluggie.yaml
  applied
```

Expected output of `npm run seed`:

```
1. payments (test mode: the fake processor, no card, no Stripe key)
2. ledger accounts
3. notification templates
4. zone and drivers
5. dispatch agents (drivers on shift, placed on the map)
6. scheduled jobs   (only when WORKER_URL and JOB_KEY are set)
seed token revoked
done
```

Then deploy the UI and the ride API:

```bash
npx wrangler secret put PLUGGIE_TOKEN   # an environment token (scope mcp)
npx wrangler secret put JOB_KEY         # any random string of 8+ characters
npm run deploy
```

Set `WORKER_URL` and `JOB_KEY` in `.env` and run `npm run seed` again to register the surge job. `npm run ride` runs one whole ride.
