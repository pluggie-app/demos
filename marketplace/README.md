# Demo: Loomhaven, a multi-vendor marketplace

Loomhaven is an original marketplace for handmade goods: five makers, fifteen products with variants and photos, search with facets, a cart, a wishlist, checkout in payment test mode, order tracking, verified reviews, CMS pages, a contact form, order notifications and a paid membership, the Makers' Circle. The whole backend is a Pluggie project; the shop front end is a Cloudflare Worker.

- Live shop: <https://loomhaven.partners-0a6.workers.dev>
- Backend: a Pluggie project on `pluggi.cipherox.com` (environment `dev`, sandbox).

## Quickstart

```bash
cd demos/marketplace && cp .env.example .env   # fill PLUGGIE_TOKEN and PLUGGIE_APP_ID
npm ci && npm run up                           # features, plugins, config, templates, webhooks
npm run seed && npm run proof                  # data, then one full order through the API
```

`npm run up` is safe to repeat. `npm run proof` places a paid order and prints each step. The shop itself deploys with `cd web && npm ci && npx cf deploy`; see [QUICKSTART.md](QUICKSTART.md).

## The services it uses

| Service              | Used for                                                                               |
| -------------------- | -------------------------------------------------------------------------------------- |
| Content              | vendors, products' editorial data, reviews, carts, wishlists, customers, orders, pages |
| Catalog              | products, variants (SKUs), prices, stock, reservations                                 |
| Media                | product photos (generated PNGs)                                                        |
| Payments             | one test-mode payment per order on the fake processor (`fake:ok`)                      |
| Notify               | in-app messages: order paid, order shipped, abandoned-cart reminder                    |
| Jobs                 | an hourly job that reminds shoppers about carts left for an hour                       |
| Webhooks             | `marketplace.order.paid` and `marketplace.order.shipped` events                        |
| CMS plugin           | the About and Shipping pages and the landing page                                      |
| Contact forms plugin | the public contact form                                                                |
| Subscriptions        | the Makers' Circle: plans, prices, a free trial, entitlements and the hosted portal    |
| Pluggie Auth         | one brokered account per shopper, the subject Subscriptions knows them by              |

## Every way in to Pluggie

The demo uses all four doors, each where it fits.

| Door           | Where              | What it does                                                                                                                                                                                                                                                                              |
| -------------- | ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| TypeScript SDK | `web/src/pluggie/` | The Worker reads the shopper's inbox (`createInbox`) and a product's stock (`catalog.POST /stock/availability`), typed, with no raw fetch. The browser calls the Worker, which holds the token. It is the starter kit's client, copied in; the rest of the Worker still goes through MCP. |
| `pluggie` CLI  | `npm run up:cli`   | Applies `pluggie.yaml` and switches the features on, through `pluggie do`.                                                                                                                                                                                                                |
| MCP server     | `POST /api/mcp`    | Everything else: catalog, payments, notify, jobs, webhooks, content.                                                                                                                                                                                                                      |
| Management API | `src/manage.ts`    | Plans and applies config, and mints the Worker's token.                                                                                                                                                                                                                                   |

### Setup through the CLI

```sh
export PLUGGIE_URL=https://pluggi.cipherox.com PLUGGIE_TOKEN=… PLUGGIE_APP_ID=…
npm run up:cli          # uses the `pluggie` on your PATH; set PLUGGIE_CLI to run another command
npm run up              # the catalog, media, jobs and webhook steps the CLI has no operation for
```

### Drive it through MCP

Mint an environment token with scope `mcp` (`pluggie do environmentTokens.create appId=… env=dev scope=mcp`).
The answer carries a ready `connect` block. For Claude Code:

```sh
claude mcp add --transport http pluggie "$PLUGGIE_URL/api/mcp" \
  --header "Authorization: Bearer $TOKEN" --header "X-Pluggie-Environment: $PLUGGIE_APP_ID/dev"
```

Then ask for the catalog, an order or the pages. Any client can call it as JSON-RPC:

```sh
curl -s "$PLUGGIE_URL/api/mcp" -H "authorization: Bearer $TOKEN" -H "content-type: application/json" \
  -H "accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"query_entries","arguments":{"collection":"pages","limit":2}}}'
```

Proven live on 2026-12-23 against this project: `tools/list` answered 278 tools, and `query_entries` on `pages` returned `/` and `/about`.
The CLI setup ran against the live environment (config plan empty, seven features on), and the Worker's `/api/inbox` returned the proof shopper's two order messages through the SDK.

## The Makers' Circle (Subscriptions)

A membership with two plans: `circle-monthly` ($8.00, 14-day free trial) and `circle-yearly` ($80.00, no trial). Both grant the entitlements `free-shipping` and `early-access`. Shipping is a flat $6.00 per order; a member ships free, decided by `subscriptions.can` at checkout.

- `npm run up` switches Subscriptions on, creates the plans and prices (rerunnable) and sets `portalReturnOrigins` to the shop's origin.
- The shop has a Makers' Circle page (plans, trial badge, a test-card picker: `fake:ok`, `fake:decline`, `fake:3ds`), a member block on the account page (status, perks, cancel at period end and resume, a plan-switch preview) and a Manage membership button that opens the hosted portal.
- `npm run proof:membership` subscribes three fresh shoppers and prints each step: a trial, the perks, an upgrade preview, cancel at period end, resume, a 3-D Secure approval, a downgrade credit and a decline. It needs `PLUGGIE_ENV_ID` in `.env` (the Worker's `PLUGGIE_PROJECT`).
- A trial belongs to the plan, so the trial is its own plan. A shopper gets each plan's trial once, so every proof run uses new emails.
- The Subscriptions `me` operations need an end user's token. The Worker has none, so it brokers one Pluggie Auth account per shopper (password derived by HMAC from the session secret). This is the headline gap in [GAPS.md](GAPS.md).

## How it fits together

- `pluggie.yaml` is the content half of the backend (collections, fields). `npm run up` applies it, then turns the services on and creates templates, event types and the job. Spec 62 covers only content today; see [GAPS.md](GAPS.md).
- Every call from setup, seed, proof and the Worker goes through one door: `POST /api/mcp` with an environment token. The Worker keeps that token as a secret; the browser never sees it.
- Shoppers sign in with an email. The Worker issues an HMAC-signed cookie, because Pluggie has no end-user identity yet.
- Checkout reserves stock, creates the order, takes the test payment, commits the stock, then notifies. A failed payment releases the reservation and cancels the order.

## Layout

- `src/` setup, seed, proof and the shop logic (`shop.ts`, `browse.ts`, `membership.ts`), all typed and zod-parsed. `auth.ts` brokers shopper accounts and `rest.ts` is the REST door for calls that need a user token.
- `web/` the Worker (`src/worker.ts`) and the static single-page app (`public/`).
- `test/` unit tests with an in-memory fake of the MCP endpoint.
- `pluggie.yaml` the exported content config.

Payments are test mode only: no card, no money moves.

## Status

- Verified live: `up`, `seed` and `proof` on the `dev` sandbox environment, and checkout through the deployed Worker.
- Not yet verified on a brand-new environment: `pluggie.yaml` is the export of the live environment, and `up` is rerunnable there, but a from-scratch run on a second environment has not been done.
- The Makers' Circle is built and unit-tested against an in-memory backend. It needs Pluggie PR #515 (Subscriptions) merged and deployed: a live deploy of the Worker and a live `proof:membership` run are owed, and the MCP tool names and feature keys it uses are unverified against a backend.
- The shop is a public demo: sign in with a made-up email, never real details.
