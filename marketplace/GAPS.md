# Marketplace demo: gaps

Found while building Loomhaven on the live sandbox. Each is also in `.docs/BACKLOG.md` (MKT-*).

- **Commerce is unavailable in the sandbox and has no order operation.** Carts and orders are Content collections here, priced from Catalog. A real Commerce service would own both.
- **Search is not available in the sandbox.** Filtering, facets and sorting run in the app over the Catalog list.
- **No end-user identity.** Shoppers sign in by email and the Worker signs a cookie; there is no password, session or social sign-in for a project's own customers.
- **Content events never reach Webhooks.** Order events are published by the app with `webhooks.publish`, not by the collection change.
- **`pluggie.yaml` covers only content.** Features, plugins, Catalog data, templates, event types and jobs are set by `npm run up` through other operations.
- **Media upload is not idempotent.** A rerun uploads the same photo again, so the seed checks first.
- **Catalog calls are rate limited** (300 per minute per token); setup and seed back off on `E_RATE_LIMITED`.
- **Job operation names are doubled.** An action `notify.send` becomes `notify.notify.send`, so the job uses a `webhook` action.
- **The jobs webhook action has no secret or header option.** The Worker's job secret travels as `?key=` in the URL.
- **A plugin's baseline collection must be reconciled.** The CMS `pages` collection is changed through `define_collection`, and a workflow-start collection needs `allowExplicitWorkflowState: true` to seed published pages.
- **The plan wanted to drop internal collections** (`pluggie_form_versions`, `pluggie_form_submissions`). Fixed in Pluggie (spec 62 §15.3): export leaves a plugin's collections out, and `pluggie.yaml` no longer names them. A server without the fix refuses this file (`E_CONFIRM_REQUIRED`); never confirm it there, because that deletes the stored submissions.
- **Payments has only the fake processor**, which is the point of a test-mode demo.

## Subscriptions (the Makers' Circle)

- **No server-side token exchange for an app's own session.** Subscriptions' `me` operations need an end user's token, and the Worker only has the environment token plus its own email cookie. It brokers one Pluggie Auth account per shopper (sign in, else sign up, with a password derived by HMAC), which needs email verification and MFA off, is limited to 60 sign-ins per minute per IP (Workers share egress IPs), and lets anyone who types an email act as that shopper because the cookie has no password. A call that exchanges a trusted server's assertion for a user token would remove all of it. (MKT-12)
- **A trial belongs to the plan,** so the Circle needs two plans (`circle-monthly` with 14 days, `circle-yearly` with none), and a shopper gets each plan's trial once per subject. Trials cannot be set per price, and a demo needs a new email for every proof run.
- **A trial charges nothing,** so a decline or a 3-D Secure step only shows on the yearly plan.
- **3-D Secure on the fake processor is a manual confirm.** The Worker shows its own "bank asks you to confirm" panel and calls `payments.confirm`; with Stripe this step is Stripe.js using the payment's `clientSecret`, which no server-side flow can do.
- **A shopper cannot cancel an incomplete checkout.** An abandoned 3-D Secure step leaves an `incomplete` subscription with no `me` operation to drop it.
- **The portal needs two manual steps:** `portalReturnOrigins` is a setting (the setup sets it), and `SUBSCRIPTIONS_PORTAL_SECRET` is a platform secret, so `portal-links` answers `E_UNCONFIGURED` until someone sets it.
- **`pluggie.yaml` does not cover Subscriptions** plans, prices or settings, so `npm run up` creates them through operations.
- **The SDK schema in `web/src/pluggie/schema/subscriptions.ts` is the pre-#515 copy;** the starter kit refresh in PR #515 replaces it. The Worker does not use it.
- **Unverified against a live backend:** the MCP tool names (`subscriptions_plans_create`, `subscriptions_can`, `subscriptions_portal_link` and the rest, inferred from the operation names) and the feature keys `subscriptions` and `pluggie-auth`.
- **Live deploy and proof are owed.** The membership is unit-tested against an in-memory backend only, and the Worker was not deployed.
- **Shipping asks Auth on every cart.** The Worker remembers a shopper with no account for a minute, per isolate, so Auth's sign-in limit is not hit. A shopper who joins through another isolate can pay shipping for up to a minute.
