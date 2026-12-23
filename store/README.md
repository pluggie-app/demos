# Demo: store

Seeds a small store on a running Pluggie through the REST management API and the gateway, in this order:

1. **Features on** (`features.on`): media, catalog, commerce, payments, notify.
2. **Media**: uploads a 1x1 PNG product photo (`POST /api/v1/_svc/media/attachments`).
3. **Catalog**: a product type, three products with one SKU each linked to the photo, published to `web`, a location, stock, a USD price list and prices.
4. **Commerce**: a cart with three items; its line totals are the amount to pay.
5. **Payments, test mode**: onboards the merchant on the **fake processor** and pays the cart with the test method `fake:ok`. The fake processor is the only one the Payments service has: no Stripe key, no card, no money moves, and there is no live mode to switch on by accident.
6. **Notify**: an in-app template, one message to `demo-customer`, then reads that customer's inbox. In-app needs no email or push provider.

Runs again safely: duplicates answer 409 and are skipped, stock adjustments and the payment carry idempotency keys.

Files: `src/env.ts` (zod-parsed environment), `src/requests.ts` (pure request builders and the demo data), `src/seed.ts` (the run), `test/` (unit tests of the pure parts).

What is missing in Pluggie for a complete store is listed in [GAPS.md](GAPS.md). Start with [QUICKSTART.md](QUICKSTART.md).
