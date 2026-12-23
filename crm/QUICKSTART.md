# Quickstart

You need Node 22 and a Pluggie app on a Pluggie server with the Content, Notify, Jobs, Media and Scheduling features on.

```sh
cp .env.example .env   # fill in PLUGGIE_URL, PLUGGIE_TOKEN and PLUGGIE_APP_ID
npm ci
npm run apply && npm run seed
```

`apply` recreates the backend from `pluggie.yaml` and the code in `src/model.ts`. `seed` loads the sample data.
Both are safe to run again.

## The web app

```sh
cd web
npm ci
npx wrangler deploy
```

Then set the Worker's secrets (`PLUGGIE_TOKEN`, `SESSION_SECRET`, `TURNSTILE_SECRET`, `CRON_SECRET`) with `npx wrangler secret bulk <file>`.
Put the Worker URL and the same `CRON_SECRET` in `.env` and run `npm run apply` again to schedule the follow-up digest.
For local use, `npm run dev` in `web/` runs the app on Node.
