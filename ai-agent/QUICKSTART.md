# Beacon Support: 5-minute quickstart

You need Node 22+, Python 3.10+, the [`pluggie` CLI](https://pluggi.cipherox.com/docs) on your PATH (or `PLUGGIE_CLI` set to how you run it), a Pluggie project (app + `dev` environment) and a personal management token.

```bash
cd demos/ai-agent
cp .env.example .env     # set PLUGGIE_URL, PLUGGIE_TOKEN, PLUGGIE_APP_ID, AGENT_URL
npm ci
npm run apply            # the pluggie CLI turns on the features and applies pluggie.yaml; services.yaml goes in per resource
npm run seed             # Python: loads the sample knowledge base and demo orders
```

Run the support desk locally:

```bash
# .env also needs AGENT_ENV_TOKEN (an environment token, scope mcp) and ADMIN_KEY (12+ characters)
npm run dev              # http://localhost:8787 (chat), /admin (dashboard)
```

Try it: open the chat as `ada@example.com` and ask "How long do I have to return an item?", "Where is order BX-1042?", "Call me back tomorrow at 10:00" or "Open a ticket: my parcel is damaged". In the dashboard, sign in with `ADMIN_KEY` to see analytics, conversations, tickets and the agents' inbox.

Deploy the web app to Cloudflare:

```bash
CLOUDFLARE_API_TOKEN=... npx wrangler deploy --secrets-file worker.env
```

`worker.env` holds `PLUGGIE_TOKEN` (an environment token, scope `mcp`) and `ADMIN_KEY`; keep it out of git.

Set `AGENT_URL` in `.env` to the Worker's public address before the first `npm run apply`: the nightly re-index job calls `${AGENT_URL}/hooks/reindex`, and a later apply keeps an existing job as it is.
