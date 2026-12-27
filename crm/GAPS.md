# Hearth CRM: gaps

What the demo had to work around, found by building it against pluggi.cipherox.com. Each item is also in [`.docs/BACKLOG.md`](../../.docs/BACKLOG.md).

- 🔴 **`pluggie.yaml` knows only `content`.** The config-as-code document (spec 62) has no section for features, plugins, forms, booking resources, notify templates, jobs or variables, so those steps run through management and MCP operations in `src/apply.ts`.
- 🔴 **A `pluggie.yaml` that lists only your own collections plans a delete of every plugin collection** (`pluggie_crm_*`, `pluggie_forms`, `pluggie_booking_*`), which would destroy CRM, Forms and Bookings data. `apply` therefore exports the live config, lays its three collections over it, refuses any plan with a `delete` or a destructive change, and applies the plan hash. Fixed in Pluggie (spec 62 §15.3): plugin-owned collections stay out of the diff. The workaround stays until the server runs the fix.
- 🟡 **A booking form submission never became a booking.** The `forms_submitted` job runs the Bookings listener first; on the live environment the submission stays stored (status `new`) and no booking request appears, even after minutes. There is no run log to read. The web app books directly through Scheduling and writes the CRM note itself.
- 🟡 **Managed CAPTCHA is not configured on the platform** (`captcha_not_configured`). Forms use `own` mode with Cloudflare Turnstile and its public test keys (`FORMS_TURNSTILE_SITE_KEY` variable, `FORMS_TURNSTILE_SECRET` secret). Swap in real keys for production.
- 🟡 **No email provider is set.** `notify_email_set` needs a provider key, so the reminder templates carry an `email` and an `in_app` channel but only in-app messages are delivered. A booking whose contact has only an email address and no user id has no inbox, so its reminder is not proven.
- 🟡 **Reminder settings are not on the bookings plugin.** `save_booking_resource` cannot set `reminderTemplate` or `reminderMinutes`; `apply` patches the Scheduling resource through the gateway.
- 🟡 **Content events do not reach Jobs yet** (PR #326), so the follow-up digest is a daily cron job that calls the web app, not a job that reacts to a follow-up being created.
- 🟡 **Delivery-API aggregates are unmerged**, so the web app reaches `aggregate_entries` through the MCP endpoint, server side, with the environment token held only by the Worker.
- 🟡 **No roles on the content API.** Team roles (admin, manager, rep, viewer) live in a `team_members` collection and are enforced by the Worker's permission matrix. Sign-in is a teammate picker, a demo stand-in for Pluggie Auth.
- 🟢 A datetime answer on a form must be `YYYY-MM-DDTHH:mm` (wall clock in the resource's time zone); a full ISO string with `Z` is rejected.

## Surfaces: SDKs, CLI and MCP

- 🔴 **There is no Python SDK**, so the seed stays in TypeScript. Spec 60 plans one kit in TypeScript only.
- 🟡 **There is no published TypeScript SDK package.** The "SDK" is the starter kit, copied in (`web/src/pluggie`). The web app uses its typed client for Scheduling bookings and the Notify inbox.
- 🔴 **The typed kit cannot reach private content.** Its `content` client is the delivery API, which only serves `publicRead` collections (it answers 404 for `team_members`, `followups` and the CRM plugin's collections) and needs a delivery token. A server-side app with private data has to use the MCP endpoint by hand (`web/src/mcp.ts`).
- 🟡 **The CLI covers only part of setup.** `pluggie config export|plan|apply` handles collections (`npm run apply:cli`). Forms, the booking resource, Notify templates and the Jobs schedule have no config section, so `npm run apply` still sets them through the management API.
- 🟡 **`pluggie config export` prints a null document when the environment holds nothing**, so the merge step needs a live export first.
- 🟢 The CLI binary (`/cli/v0.2.0/pluggie-windows-x64.exe`) installs from the site and works with a personal access token.
