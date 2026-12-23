# Hearth CRM, live showcase

The demo runs on the dev Pluggie server and a Cloudflare Worker.

| Part | Where |
|---|---|
| Web app (Worker) | https://hearth-crm.partners-0a6.workers.dev |
| Backend | Pluggie app `hearth-crm`, environment `production`, on https://pluggi.cipherox.com |
| Lead form (public API) | `https://pluggi.cipherox.com/api/v1/_project/31c6ab49-cd2a-461d-bc6c-5f52c85ce7b9/_forms/contact-sales` |
| Booking form (public API) | `https://pluggi.cipherox.com/api/v1/_project/31c6ab49-cd2a-461d-bc6c-5f52c85ce7b9/_forms/book-meeting` |

Open the web app and pick a team member to sign in as. There are four, one per role:
`maya@hearth.example` (admin), `jonas@hearth.example` (manager), `priya@hearth.example` (rep) and `sam@hearth.example` (viewer).
The public pages are `/lead` and `/book`. They use Cloudflare's Turnstile test keys, so the CAPTCHA always passes.

## Proof run (2026-12-23)

1. `npm run apply` created the collections, forms, booking resource, templates and the weekday 08:00 follow-up digest job. A second run printed "already up to date".
2. `npm run seed` loaded 4 team members, companies, contacts, deals with notes, 5 follow-ups and one attachment.
3. A lead posted to the Worker's `POST /api/leads` returned `201`. Within about 10 seconds a contact, a company and a deal in stage `new` existed in the CRM, with the message as a note on the deal.
4. `GET /api/slots?date=2026-12-28` listed the free 30-minute slots. `POST /api/book` for 11:00 UTC returned a confirmed booking, and the contact's open deal then showed a "meeting" note next to the lead's form note.
5. `POST /hooks/followups` with the cron secret returned `{"due":2}`. Each owner has one "Follow-up due" message in the in-app inbox, even after repeated calls. A wrong secret returned `401`.
6. Roles are enforced by the Worker: the viewer got `403 a viewer cannot write` on a write, and could read the pipeline.

Email is not part of the proof: the dev server has no email provider, so reminders arrive in the app only (see [GAPS.md](GAPS.md)).

## Other surfaces (2026-12-23)

- **CLI:** `pluggie` v0.2.0 (windows-x64 binary from the site) signed in with a personal access token. `npm run apply:cli` exported the live config, merged `pluggie.yaml`, planned (no changes, hash `4f53cda1…`) and applied.
- **MCP:** a fresh `mcp`-scope token called `initialize` and then `aggregate_entries` on `pluggie_crm_deals` grouped by stage. It returned the pipeline: new 3 deals, $13,200, and so on. The token was revoked afterwards.
- **TypeScript SDK:** the Worker uses the starter kit's typed client for Scheduling bookings and the Notify inbox.
- **Python SDK:** none exists yet, see [GAPS.md](GAPS.md).
