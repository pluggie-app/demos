# Marketplace: 5-minute quickstart

You need Node 22+, a Pluggie project with an environment (the free sandbox works) and a personal management token with `tokens.manage`, `services.manage` and `config.apply`.

## 1. Backend

```bash
cd demos/marketplace
cp .env.example .env
# edit .env: PLUGGIE_TOKEN, PLUGGIE_APP_ID
npm ci
npm run up
npm run seed
npm run proof
```

`npm run up` also creates the Makers' Circle plans and needs a backend with Subscriptions (Pluggie PR #515). After the Worker's `PLUGGIE_PROJECT` is set in `.env` as `PLUGGIE_ENV_ID`, `npm run proof:membership` walks a trial, an upgrade preview, cancel and resume, a 3-D Secure card and a decline.

`proof` ends with the order number, the amount paid, the stock change, the shipped and delivered steps, a verified review and the shopper's inbox.

## 2. Shop (Cloudflare Worker)

Sign in to Cloudflare with `cf login`. Create an environment token with scope `mcp` in the admin, and put three values in a JSON file kept outside the repo:

```json
{
  "PLUGGIE_TOKEN": "<environment token>",
  "SESSION_SECRET": "<random 64 hex>",
  "JOB_SECRET": "<random 48 hex>"
}
```

Set `PLUGGIE_API_URL` and `PLUGGIE_PROJECT` (the environment id) in `web/cloudflare.config.ts`, then:

```bash
cd web
npm ci
npx cf deploy --secrets-file /path/outside/the/repo/secrets.json
```

The billing portal needs the platform to set `SUBSCRIPTIONS_PORTAL_SECRET`; until then the Manage membership button says the portal is not switched on.

## 3. Abandoned-cart job

The job calls the Worker, so run setup again with its address and the same `JOB_SECRET`:

```bash
WORKER_URL=https://<your-worker>.workers.dev JOB_SECRET=<same value> npm run up
```
