# Food delivery demo: gaps

What building this showed. Each one is a row in `.docs/BACKLOG.md`.

- **`pluggie.yaml` is Content only.** Features, Geo fences, Notify templates, Search indexes and Jobs have no config kind yet; the seed creates them.
- **No published CLI release.** The installer scripts point at a placeholder URL, so the quickstart uses `npm run apply`.
- **No authoring-token write path for Content.** An environment token with mcp scope cannot use `/api/v1/<collection>`, so entries are written through the MCP `create_entry` tool.
- **Geo `/near` finds places, not live positions.** The nearest courier is computed in the app. The `where near` value format for Content is undocumented.
- **Commerce is blocked on the dev server.** Totals come from Catalog prices plus a delivery fee.
- **No per-role workflow actors and no sign-in in the demo.** The three roles are a UI choice.
- **Geo answers 503 `E_SERVICE_UNAVAILABLE` on the dev server** for every call (the service answers 500 to the gateway), so the fence is not created and courier positions are stored in Content only.
- **Jobs cannot consume bus events yet** (SVC-G4), so the Geo-entered job is created but never fires.
- **The gateway rate-limits Catalog per environment.** A seed publishing 15 dishes hits 429; the demo waits out the `retry after` interval.
- **No Python or Go SDK, and no published CLI**, so the seed is TypeScript and setup uses `npm run apply`.
