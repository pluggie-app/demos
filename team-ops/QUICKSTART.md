# Team Ops: 5-minute quickstart

You need Node 22+ and a Pluggie project (a workspace and an app with an environment). Use a test project: the apply replaces collections of the same names.

```bash
cd demos/team-ops
cp .env.example .env
# edit .env: PLUGGIE_URL, PLUGGIE_TOKEN (personal management token), PLUGGIE_APP_ID
npm ci
npm run apply
npm run seed
npm run proof
```

`npm run apply` prints what it did: the features it switched on, the number of content changes, the four functions it deployed, and the templates, crews, plan, price and jobs it created or updated. It is safe to run again.

`npm run proof` ends with a report like:

```
{ "finalState": "done", "digest": { "recipients": 2, "counts": { "open": 6, "overdue": 2, "pending": 0 } },
  "inboxTitles": ["Today at a glance", "Approval needed", "New task: ..."], "auditRows": 6 }
```

## The web UI

```bash
cd web
npm ci
# an environment token that may invoke functions, in .secrets as PLUGGIE_TOKEN=...
# set PLUGGIE_API_URL in cloudflare.config.ts
npm run deploy
```

The Worker holds one environment token as a secret and forwards only the five actions listed in `web/src/app.ts`. The person picker sets a cookie; the backend checks the role of that person on every call.
