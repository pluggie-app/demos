# Store demo: gaps

Only operations that exist are used. What is missing or unproven:

- **Commerce has no checkout or order operation.** It exposes carts only (create, view, add, update, remove, merge lines). The demo ends the Commerce step at a priced cart and pays it through Payments; nothing turns the cart into an order.
- **No Commerce service in the local compose stack.** `docker-compose.yml` has Catalog, Payments, Notify and Media but no Commerce, so the demo runs with `SKIP_COMMERCE=1` locally (no cart, same payment). Not yet run against a stack where Commerce is routed.
- **No management operation writes domain data** (products, prices, stock, payments, messages). That is by design: domain data goes through the gateway, so the seed mints an environment token for it. An agent reads the management API for setup and the gateway for data.
- **Payments has only the fake processor.** There is no live or Stripe-backed mode to seed; test mode is the only mode.
- **Not run end to end.** The request shapes come from the services' `openapi.json` files and the management op definitions, and are unit-tested; the seed has not been run against a live stack in this change.
- **Media upload needs the platform bucket** (S3-compatible storage, `S3_BUCKET`) to be configured; with none the Media step fails and the seed stops there.
