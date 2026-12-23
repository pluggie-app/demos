# Beacon Support: an AI customer-support agent on Pluggie

A chat widget that answers from a knowledge base and can act: look up an order, book a callback, open a ticket, hand the conversation to a person. A dashboard shows analytics, conversations, tickets and the agents' inbox. Everything it stores lives in one Pluggie project.

| Pluggie service | What Beacon uses it for |
|---|---|
| Content | `articles`, `orders`, `conversations`, `messages`, `tickets` |
| Search | the `kb` index; every question is a keyword query |
| AI | the `support-answer` prompt that phrases the answer |
| Scheduling | `callbacks` resource: Monday to Friday, 30-minute slots |
| Notify | in-app notices for support agents (`agent-handoff`, `ticket-opened`) |
| Jobs | nightly re-index of the knowledge base (`kb-reindex`, 03:00) |

The web app is a [WinterTC](https://wintertc.org) `fetch(request, env)` handler in the shape of the [starter app](../../packages/starter-kit/template): a Cloudflare Worker entry (`src/worker.ts`) and a Node entry (`src/node.ts`). It talks to the gateway through a small zod-checked client (`src/agent/gateway.ts`) instead of the generated OpenAPI client, because Content is reached through MCP tools (gap G6).

## Quickstart

```bash
cp .env.example .env     # PLUGGIE_URL, PLUGGIE_TOKEN, PLUGGIE_APP_ID, AGENT_URL
npm ci && npm run apply  # pluggie CLI: features + collections; then index, prompt, templates, job
python seed/seed.py      # same as npm run seed: sample knowledge base and demo orders
```

More in [QUICKSTART.md](QUICKSTART.md). What Pluggie could not do yet, and the workaround: [GAPS.md](GAPS.md).

## How a message is handled

1. `src/agent/intent.ts` classifies it: order lookup, callback, ticket, handoff, or a question. This is deterministic code, not a model.
2. A question runs a Search query, then `src/agent/answer.ts` picks the best sentences from the top passages. The AI service phrases it when its provider is real; with the `fake` provider the extracted answer is used as is.
3. Every reply cites its sources (the article slugs) and the tool it used.

The backend is two files. `pluggie.yaml` (spec 62) goes through `pluggie config apply`, and the CLI also turns on the features. `services.yaml` holds the service resources, applied one operation each because config apply does not know them yet (G1). The seed is Python (`seed/`); only `seed/pluggie_client.py` talks HTTP, so a Python SDK replaces one module.

## Live showcase

- Chat: https://beacon-support.partners-0a6.workers.dev
- Dashboard: https://beacon-support.partners-0a6.workers.dev/admin (the admin key stays with the demo operator)
- Backend: the "Dino Support Desk" project on pluggi.cipherox.com

## Checks

```bash
npm run typecheck && npm test
```
