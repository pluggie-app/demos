# Gaps found while building Beacon Support

What Pluggie could not do, and how the demo works around it. Each row is also in `.docs/BACKLOG.md`.

| # | Gap | Workaround here |
|---|---|---|
| G1 | `config apply` accepts only the `content` section; `services`, `plugins` and `environment` answer `E_CONFIG_UNKNOWN_SECTION` | `services.yaml` holds the service resources and `npm run apply` applies them one operation at a time; `pluggie.yaml` stays valid for the CLI. The plan also never reads as identical, since the live config adds defaults such as `publicWrite: false` |
| G2 | `config plan` accepts a document that `config apply` then rejects (a field without `label`, a camelCase name) | The file passes both; `src/spec.ts` checks the shape before any call |
| G3 | The only AI provider is `fake`, which echoes its input; there is no tool calling | A deterministic router decides the tool; answers are extracted from the retrieved passages. A real provider's text is used when `provider` is not `fake` |
| G4 | The function runtime passes `env === undefined`, so a function has no secrets and cannot call `_svc` | The agent runs as a Cloudflare Worker that holds the environment token |
| G5 | The management API has no function routes (`PUT /functions/{name}` is 404); deploying works only through the MCP `deploy_function` | Not used |
| G6 | An `mcp`-scoped environment token is refused by the delivery content API (`E_SCOPE`) | The agent reads and writes collections through the content MCP tools |
| G7 | Jobs' `operation` action runs `notify.send` only | The nightly re-index is a `webhook` job; the hook is idempotent and open |
| G8 | Analytics is "coming soon" (409) | The dashboard aggregates its own `conversations` and `messages` collections with `aggregate_entries` |
| G9 | Search over a content source: freshness is unproven (EXT-3) | A `custom` index, re-filled by the re-index job |
| G10 | Media: presigned uploads answer 403 and nothing extracts text from an upload | The KB takes Markdown text; the admin adds articles as text |
| G11 | `query_entries` returns no `createdAt` | Collections carry their own `at` field |
| G12 | A custom Search index cannot drop one document, and keyword mode needs every word with no stemming | Re-indexing rebuilds from the collection; the index is dropped and refilled when an article is deleted; the agent asks with content words and drops the last one until something matches |
| G13 | No published TypeScript SDK (`@pluggie/sdk`, `pluggie` are 404 on npm) | The web app has its own small zod client over `fetch`; switch to the SDK when it is in the repo |
| G14 | No Python SDK | `seed/pluggie_client.py` is the one HTTP module; swap its body for the SDK |
| G15 | The CLI has no operations for Search, AI, Notify, Scheduling or Jobs resources, and `config apply` rejects `services:` | `npm run apply` calls those `_svc` endpoints itself with a short-lived environment token |
| G16 | `pluggie` commands start slowly from source and `--json` prints the plan and the apply answer back to back | `apply.ts` does not parse the apply answer |
| G17 | The edge answers 403 (Cloudflare 1010) to the default Python `urllib` user agent, so a bare Python client is blocked | `seed/pluggie_client.py` sends its own `user-agent`; a Python SDK must do the same |
| G18 | `POST /scheduling/resources` is not idempotent: a second apply created another `callbacks` resource instead of answering 409 | Delete the duplicate by hand; apply skips only resources that answer 409 |
