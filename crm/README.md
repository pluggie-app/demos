# Hearth CRM

A sales CRM for small businesses, built on Pluggie services and nothing else: contacts and companies, a deals pipeline, notes and follow-ups, a web-to-lead form with a CAPTCHA, meeting booking with reminders, attachments, team roles and a reports view.

- **Backend:** a Pluggie project, recreated from this folder with `npm run apply` and `npm run seed`.
- **Front end:** a Cloudflare Worker in [`web/`](web/), built on the [starter-app kit](../../packages/starter-kit). The browser never sees a Pluggie token.

## Quickstart

```bash
cp .env.example .env     # set PLUGGIE_TOKEN and PLUGGIE_APP_ID
npm ci
npm run apply && npm run seed
```

Then run the web app against the same project (see [`web/`](web/)): `cd web && npm ci && npm run dev`.

## Services used

| Need | Pluggie service |
|---|---|
| Contacts, companies, deals, notes | CRM plugin (`pluggie_crm_*`) |
| Lead capture with CAPTCHA, creating a contact and a deal | Forms plugin linked to the CRM |
| Team, follow-ups, attachment records | Content collections from [`pluggie.yaml`](pluggie.yaml) |
| Meeting slots and bookings | Scheduling, with the Bookings plugin for the booking resource |
| Reminders and the in-app inbox | Notify (templates `meeting-reminder`, `followup-due`) |
| Daily follow-up digest | Jobs (a weekday cron job that calls the Worker) |
| Attachments | Media |
| Reports | `aggregate_entries` (the query language's grouped aggregates) |

## What `apply` does

1. Turns on the features (content, notify, jobs, media, scheduling) and enables the plugins (contact forms, bookings, CRM).
2. Applies the content model from `pluggie.yaml` through config plan and apply. It never deletes anything the plugins own ([GAPS](GAPS.md)).
3. Sets the Turnstile keys, saves and publishes the lead form (`contact-sales`, linked to the CRM so each lead becomes a contact and a deal) and the booking form (`book-meeting`).
4. Creates the `sales-call` booking resource (weekdays 09:00 to 17:00, London, 30 minutes) and the reminder templates.
5. With `WORKER_URL` and `CRON_SECRET` set, schedules the weekday 08:00 follow-up digest.

It is safe to run again. `seed` is too: records are looked up before they are created.

## Roles

| Role | Can |
|---|---|
| viewer | read everything |
| rep | add and edit contacts, deals, notes, follow-ups, attachments; move deals |
| manager | everything a rep can, plus delete deals |
| admin | everything, plus change team roles |

The Worker enforces this with a tested permission matrix. Sign-in is a teammate picker (demo only; Pluggie Auth is the production path).

## Tests

```bash
npm test               # request builders, config safety, seed data
cd web && npm test     # permissions, session, routes, follow-up digest
```

## Driving it from the CLI and MCP

Set up with the public `pluggie` CLI (install: `curl -fsSL https://pluggi.cipherox.com/install.sh | sh`, or `irm https://pluggi.cipherox.com/install.ps1 | iex`):

```sh
npm run apply:cli   # pluggie config export, merge pluggie.yaml, plan, apply, then blueprint
```

The CLI covers the collections only. `npm run apply` also sets forms, the booking resource, templates and the digest job (see [GAPS.md](GAPS.md)).

Any MCP client can drive the same project. Mint an environment token with scope `mcp` (Settings, Tokens) and add the server:

```sh
claude mcp add --transport http hearth https://pluggi.cipherox.com/api/mcp --header "Authorization: Bearer <token>"
```

Ask it to start with `get_project_info`, then try `list_crm_deals`, `aggregate_entries` or `get_booking_availability`. The web app itself uses these tools, for example the pipeline report:

```json
{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"aggregate_entries","arguments":{"collection":"pluggie_crm_deals","aggregates":[{"fn":"count"},{"fn":"sum","field":"value"}],"groupBy":"stage"}}}
```

POST it to `/api/mcp` with `Authorization: Bearer <token>` and `Accept: application/json, text/event-stream`.

## Live showcase

Live: https://hearth-crm.partners-0a6.workers.dev. See [LIVE.md](LIVE.md) for the backend URLs and the proof run, and [QUICKSTART.md](QUICKSTART.md) for the web app.

## Gaps

[GAPS.md](GAPS.md) lists what the build found missing or unproven.
