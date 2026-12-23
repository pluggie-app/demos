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
- **The plan wants to drop internal collections** (`pluggie_form_versions`, `pluggie_form_submissions`) unless the yaml mirrors the live export, so `pluggie.yaml` is that export.
- **Payments has only the fake processor**, which is the point of a test-mode demo.
