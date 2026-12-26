# Pluggie demos

Small, runnable demos. Each stands alone, with its own README and QUICKSTART. The larger ones have their own repository; the rest are folders here.

| Demo | Shows | Needs |
|---|---|---|
| [`store`](store/) | Catalog, Media, Commerce, Payments (test mode) and Notify, seeded through the management API and the gateway | a running Pluggie stack |
| [`bookmarks`](bookmarks/) | The [service kit](https://github.com/pluggie-app/starter-service) registered with a project and called through the gateway | the stack and Docker |
| [`demo-food-delivery`](https://github.com/pluggie-app/demo-food-delivery) | Burrow: Content with a workflow, Catalog, Search, Geo, Jobs, Payments (test mode), Notify and Media behind a customer, restaurant and courier web app, configured by `pluggie.yaml` | a Pluggie project (the dev server works) |
| [`demo-ai-agent`](https://github.com/pluggie-app/demo-ai-agent) | A support agent: Content, Search, AI, Scheduling, Notify and Jobs, one `pluggie.yaml` that recreates the backend, and a Cloudflare Worker front end | the stack (a project with those services) |
| [`reviews`](reviews/) | The [plugin kit](https://github.com/pluggie-app/starter-plugin-container) installed, enabled with approved grants and called through the gateway | the stack and Docker |
| [`demo-crm`](https://github.com/pluggie-app/demo-crm) | Hearth CRM: the CRM and Forms plugins, Bookings and Scheduling, Notify, Jobs, Media and Content, with a Cloudflare Worker front end built on the starter-app kit | a Pluggie project (applied from `pluggie.yaml`) |
| [`demo-marketplace`](https://github.com/pluggie-app/demo-marketplace) | Loomhaven, a multi-vendor shop: Content, Catalog, Media, Payments, Notify, Jobs, Webhooks, CMS and Contact forms, with a Cloudflare Worker front end | a Pluggie project and a management token |
| [`demo-ride-sharing`](https://github.com/pluggie-app/demo-ride-sharing) | Wayfare, a ride-hailing app: Content, Payments (test), Ledger, Notify, Chat and Jobs behind a Cloudflare Worker, recreated from `pluggie.yaml` | a Pluggie project and a Cloudflare account |
| [`demo-team-ops`](https://github.com/pluggie-app/demo-team-ops) | A field-service app on seven services: Content, Functions, Jobs, Notify, Scheduling, Media and Subscriptions, applied from one `pluggie.yaml`, with a Cloudflare Worker UI | a Pluggie project and a management token |
| [`demo-guild`](https://github.com/pluggie-app/demo-guild) | A Discord-like chat on Realtime: a room with text channels, presence, typing, read receipts and history recovery, a server that mints connection tokens, and a `pluggie.yaml` | a Pluggie project with Realtime and a management token |
| [`help-desk`](help-desk/) | Panels: a staff `csr` panel and a customer `me` panel over customers, orders and notes, with agent, supervisor and customer roles, all in one `pluggie.yaml` | a Pluggie project and the `pluggie` CLI |

## What every seed needs

| Variable | |
|---|---|
| `PLUGGIE_URL` | the API origin, e.g. `http://localhost:3300` |
| `PLUGGIE_TOKEN` | a personal management token with `tokens.manage` (and `services.manage` / `plugins.manage` for the kits). Never committed: put it in `.env` |
| `PLUGGIE_APP_ID`, `PLUGGIE_ENVIRONMENT` | the project and environment to seed (default environment `dev`) |

The management API takes the personal token. The gateway (`/api/v1/_svc/...`, `/api/v1/_plugin/...`) takes an environment token, so each seed mints a short-lived one (`environmentTokens.create`), keeps it in memory, never prints it, and revokes it in a `finally`.

## Local stack: trusting a kit

The bookmarks and reviews demos run a container that verifies the gateway's signed context. On a local Pluggie stack, add these to the Pluggie repo's `.env` (made by `pnpm cli env generate`; `app`, `mcp`, `gateway` and `webhooks` read it through `env_file`), then `docker compose up -d` to recreate them:

```bash
# one shared Ed25519 key (single-line base64 PKCS8), so every gateway process signs the same way
node -e "const c=require('crypto');console.log(c.generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'der'}).toString('base64'))"
```

```bash
# .env in the Pluggie repo
KERNEL_CONTEXT_PRIVATE_KEY=<the line above>
EXTERNAL_SERVICES_ALLOW_PRIVATE=1     # accept a non-https, private kit URL
ALLOW_PRIVATE_WEBHOOK_TARGETS=1       # let Webhooks deliver events to the plugin (the generated .env has it)
```

Without the key, `GET /.well-known/pluggie-external-jwks.json` answers 503 `E_UNCONFIGURED` and the kit cannot verify anything. Check: `curl http://localhost:3300/.well-known/pluggie-external-jwks.json` returns `{"keys":[...]}`. Only the web app (`:3300`) serves that document; `mcp` and `gateway` sign with the same key, so the kits fetch it from `:3300` (their `KERNEL_JWKS_URL`). Keep the key out of git.

The kits reach the stack and the stack reaches the kits at `host.docker.internal`; the compose services that call a kit (`app`, `mcp`, `gateway`, `webhooks`) map it to the Docker host.

The personal token: create one with `POST /api/manage/v1/me/tokens` (or in the admin under your account). The project: `POST /workspaces` then `POST /workspaces/{id}/apps`; a new environment has no database, and the seeds add what they need.

## Checks

```bash
bash scripts/check.sh        # every demo folder here: npm ci, types and tests
```

The compose files build the kits from their public repositories.

## License

MIT
