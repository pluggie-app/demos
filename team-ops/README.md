# Team Ops

A field-service management app: projects and tasks, staff shifts, inventory and equipment, approvals, a daily digest, overdue alerts, an inbox, an audit trail and roles. The whole backend is one `pluggie.yaml` plus four functions, and it runs on seven Pluggie services. Use it as a starting point for any small-operations business.

**Live showcase:** https://team-ops.partners-0a6.workers.dev (pick a person from the list; there are no passwords). The backend is a Pluggie project on https://pluggi.cipherox.com.

## Quickstart

```bash
cp .env.example .env   # PLUGGIE_URL, PLUGGIE_TOKEN (personal management token), PLUGGIE_APP_ID
npm ci && npm run apply && npm run seed
npm run proof          # task, approval, digest through the API
```

[QUICKSTART.md](QUICKSTART.md) has the expected output and how to deploy the web UI.

## What runs where

| Need | Pluggie service |
|---|---|
| Projects, tasks, staff, inventory, equipment, approvals, audit log, digests | Content collections (private: only functions read them) |
| Task and approval workflows, and the handler that reacts to them | Content workflows, entry events, Functions |
| Roles and permissions, approval rules, the audit trail | the `team-ops-api` function |
| Daily digest (weekdays 07:00) and overdue alerts (every 4 hours) | Jobs, running `team-ops-digest` and `team-ops-overdue` |
| In-app inbox and email templates | Notify |
| Crews and shift bookings | Scheduling |
| File attachments on tasks | Media |
| Workspace subscription and per-event usage metering | Subscriptions |

## Drive it from every surface

| Surface | How Team Ops uses it |
|---|---|
| Management API | `npm run apply`, `seed` and `proof` call it with a personal token. |
| `pluggie` CLI | Set up the project by hand: `pluggie login --with-token < token.txt`, `pluggie app create team-ops`, `pluggie do environments.config.plan appId=<uuid> env=dev --data @config.json`, then `pluggie do environments.config.apply ...`. |
| TypeScript client | The web Worker reads each person's inbox with the starter kit's typed client (`web/src/pluggie`, copied from `pluggie init`): `createInbox(createPluggie(...).notify, user).list()`. |
| MCP | Any agent can run the project. One call is proved live by `npm run proof` (`get_project_info`). |

Connect Claude Code to the project over MCP with an environment MCP token:

```bash
claude mcp add --transport http team-ops https://pluggi.cipherox.com/api/mcp --header "Authorization: Bearer <environment MCP token>"
```

Then ask it to list the open tasks (it calls `team-ops-api` through `invoke_function`) or to deploy a changed function (`deploy_function`). A personal token on `https://pluggi.cipherox.com/api/manage/mcp?content=1` reaches every environment you own instead.

## The flow it proves

1. A manager creates a task for a technician and marks it as needing sign-off.
2. The technician moves it to `review`. The entry event reaches `team-ops-hook`, which opens an approval and notifies the managers.
3. The technician tries to approve it and is refused. A manager approves.
4. The hook closes the task as `done` and notifies the requester.
5. The digest function writes the day's summary and puts it in the managers' inboxes. Every event is metered on the workspace subscription.

`npm run proof` runs exactly this against your project and prints a report.

## Layout

| Path | |
|---|---|
| `pluggie.yaml` | the backend: collections, workflows, functions, jobs, templates, crews, plan and price |
| `functions/` | the four functions and a shared `_lib.ts` that the deploy step inlines into each |
| `src/apply.ts` | applies `pluggie.yaml` (spec 62), see [GAPS.md](GAPS.md) for why part of it goes through service operations |
| `src/seed.ts`, `src/plan.ts` | realistic data: five people, three projects, stock, equipment, tasks, shifts, a subscription |
| `src/proof.ts` | the end-to-end flow above |
| `web/` | the UI: one Cloudflare Worker, server-rendered, with a fixed list of actions |
| `test/` | unit tests with an in-memory stand-in for the project |

## Roles

| Role | May |
|---|---|
| admin | everything, including approving any request and reading the audit trail |
| manager | create and move tasks, book shifts, adjust stock, approve requests up to £500 |
| technician | see and move their own tasks, request approvals, adjust stock |

Nobody can decide their own request.

## Tests

```bash
npm run typecheck && npm test
```
