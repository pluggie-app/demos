# Food delivery: 5-minute quickstart

You need Node 22+ and a Pluggie project (an app with a `dev` environment) on a server that has Content, Catalog, Search, Geo, Dispatch, Payments, Notify and Media.

```bash
cd demos/food-delivery
cp .env.example .env
# edit .env: PLUGGIE_TOKEN (personal management token), PLUGGIE_APP_ID
npm ci
npm run apply
npm run seed
npm run flow
```

`npm run apply` is idempotent: a second run reports the plan as identical. `npm run seed` skips restaurants and couriers that exist. `npm run flow` places a fresh order each run and exits non-zero unless the customer received all six notifications.

## Web app

```bash
cp web/.env.example web/.env      # PLUGGIE_API_URL, PLUGGIE_TOKEN (an environment token, server side only)
npm run web
```

Open <http://localhost:8787>. Pick Customer, add dishes, pay, then switch to Restaurant to prepare the order and mark it ready, and to Courier to accept the offer and deliver.
