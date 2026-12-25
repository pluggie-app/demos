# Food delivery demo: gaps

What building this showed. Each one is a row in `.docs/BACKLOG.md`.

- **`pluggie.yaml` covers Content and the Dispatch pool.** Features, the Geo fence, the Notify template and the Search index are still created by the seed.
- **No published CLI release.** The installer scripts point at a placeholder URL, so the quickstart uses `npm run apply`.
- **No authoring-token write path for Content.** An environment token with mcp scope cannot use `/api/v1/<collection>`, so entries are written through the MCP `create_entry` tool.
- **Dispatch needs Geo.** The pool finds couriers by their Geo positions, so a courier with no position gets no offers, and a server whose Geo is down offers nothing. The seed and flow say so.
- **The customer's map polls.** Realtime is not merged, so the customer view re-reads the order every 4 seconds; the courier position is copied onto the order for that.
- **Commerce is blocked on the dev server.** Totals come from Catalog prices plus a delivery fee.
- **No per-role workflow actors and no sign-in in the demo.** The three roles are a UI choice.
- **Geo answers 503 `E_SERVICE_UNAVAILABLE` on the dev server** for every call (the service answers 500 to the gateway), so the fence is not created and courier positions are stored in Content only.
- **The gateway rate-limits Catalog per environment.** A seed publishing 15 dishes hits 429; the demo waits out the `retry after` interval.
- **No Python or Go SDK, and no published CLI**, so the seed is TypeScript and setup uses `npm run apply`.
