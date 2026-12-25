# Burrow: a food-delivery demo on Pluggie

An original food-delivery app with three roles: a **customer** browses restaurants, searches dishes, pays and watches the order move; a **restaurant** accepts, prepares and releases it; a **courier** gets an offer from Dispatch, accepts it, picks the order up and drives it over. Every step sends the customer a notification.

Live showcase: the project "Food delivery" on <https://pluggi.cipherox.com> (app `55c6ee66-66ae-43b3-8bb1-823a93be6500`, environment `dev`, id `86ec335b-a444-41dc-9783-0020f556a5bd`), seeded and kept running. Its restaurants, dishes and orders are readable in the admin; the MCP server below answers for it.

## Quickstart

```bash
npm ci                 # 1. install
npm run apply          # 2. config apply: creates the collections and the deliveries pool from pluggie.yaml
npm run seed           # 3. seed: features, catalog, search, geo, notify, payments, restaurants, couriers online
```

Copy `.env.example` to `.env` first and fill in `PLUGGIE_TOKEN` (a personal management token) and `PLUGGIE_APP_ID`. See [QUICKSTART.md](QUICKSTART.md).

`npm run apply` plans and applies `pluggie.yaml` over the management API. It is what the Pluggie CLI does, so once a CLI release is published, `pluggie config apply -f pluggie.yaml` is the same step.

Then run one full order through the API, or open the web app:

```bash
npm run flow           # search, order, pay, prepare, courier accepts the offer, pick up, deliver; prints the inbox
npm run web            # http://localhost:8787 (needs web/.env, see web/.env.example)
```

## Drive it from an AI client (MCP)

Every operation in this project is an MCP tool, so an agent can run the whole shop. Point any MCP client at the project's MCP endpoint with an environment token (create one in the admin under the environment's tokens, scope `mcp`):

```json
{
  "mcpServers": {
    "burrow": {
      "url": "https://pluggi.cipherox.com/api/mcp",
      "headers": { "Authorization": "Bearer <environment token>" }
    }
  }
}
```

Then ask: "list the restaurants", "show open orders" or "move order f8b13a55 to preparing". The tools used here are `query_entries`, `get_entry`, `create_entry`, `update_entry` and `delete_entry`. The same call by hand:

```bash
curl -s https://pluggi.cipherox.com/api/mcp \
  -H "Authorization: Bearer $ENV_TOKEN" -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"query_entries","arguments":{"collection":"restaurants","limit":10}}}'
```

Against the showcase project it returns Nonna Bao, Stack & Smoke, Tandoor Tide and Leaf Lab.

## What it composes

| Service  | Used for                                                                                                                                         |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Content  | `restaurants`, `couriers` and `orders`; the order's workflow (placed, accepted, preparing, ready, picked up, delivered; cancelled before pickup) |
| Catalog  | dishes as products, a `burrow-usd` price list                                                                                                    |
| Search   | the dish index behind the search box                                                                                                             |
| Geo      | the `service-area` fence and the couriers' live positions, reported through Dispatch (skipped with a warning when the server's Geo service is down)                               |
| Dispatch | the `deliveries` pool: each ready order becomes a task offered to the nearest online couriers, one at a time, until one accepts (30 s per offer) |
| Payments | test mode (`fake:ok`) charge for every order                                                                                                     |
| Notify   | order templates and each customer's inbox                                                                                                        |
| Media    | the restaurant image upload                                                                                                                      |
| Auth     | customer sign-up and sign-in (email and password); orders and the inbox belong to the signed-in user                                             |

## Sign-in (Pluggie Auth)

A customer signs up or signs in on the web page before ordering. The server relays the sign-in steps to the environment's Pluggie Auth (`/api/v1/_svc/auth/id/<environment id>/sign-in`, `sign-up`, `refresh`, `sign-out`) and sends the user's access token with each later call as `X-User-Token`. The gateway verifies it, so the order and the inbox belong to the user Pluggie Auth names (`auth.me`); the page never sees the environment token. Set `PLUGGIE_ENVIRONMENT_ID` beside `PLUGGIE_TOKEN`. The restaurant and courier views stay open, as demo roles.

## Deploy the web UI on Cloudflare

The web UI is a Cloudflare Worker with static assets (`cloudflare.config.ts`). The Worker serves `web/public` and answers `/api/*` through the kit client, so the Pluggie token stays a Worker secret and never reaches the browser.

```
npm install
cf deploy --secrets-file worker.secrets.env   # a file holding PLUGGIE_TOKEN=<environment token>
```

Live: <https://burrow-food-delivery.partners-0a6.workers.dev>

## Layout

- `pluggie.yaml`: the Content backend and the Dispatch pool as config-as-code
- `src/`: `apply.ts`, `seed.ts`, `flow.ts`, the typed request builders and the `Burrow` order logic
- `cloudflare.config.ts`, `wrangler.jsonc`: the Worker deploy (`cf deploy`; the assets directory is in `wrangler.jsonc`)
- `web/`: the web UI on the [starter-app kit](../../packages/starter-kit/template) (`web/src/pluggie` is its client)
- `test/`: Vitest

## What `pluggie.yaml` does not cover yet

`pluggie.yaml` declares Content and the Dispatch pool. The seed creates the rest (features, Geo fence, Notify template, Search index, the couriers' agents). Geo fences, Notify templates and Jobs have config kinds now; moving them in is tracked as `DEMO-FOOD-YAML`. Other gaps found while building this are in [GAPS.md](GAPS.md).

## Test mode only

Payments use the fake processor. Nothing here moves real money. The seed and the flow mint short-lived environment tokens, keep them in memory and revoke them when they finish.
