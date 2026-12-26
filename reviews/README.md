# Demo: reviews

Installs the [container plugin kit](https://github.com/pluggie-app/starter-plugin-container) into a Pluggie project and uses it:

1. `docker compose up` builds the kit and starts it with its own Postgres on `:3000`.
2. The seed turns the Content feature on (the plugin needs it), then installs the plugin (`plugins.install`): Pluggie fetches `GET /.well-known/pluggie-plugin` and checks the manifest. It starts disabled.
3. It enables the plugin (`plugins.enable`) with `approveGrants` set to exactly the grants the install reported. No grant is approved that the plugin did not ask for.
4. It submits three reviews at `/api/v1/_plugin/reviews/submit`. Moderation is on by default, so each waits as `pending`; the seed approves them (`/approve`) and lists the published ones.

**Cloudflare variant.** [`starter-plugin-cloudflare`](https://github.com/pluggie-app/starter-plugin-cloudflare) is the same plugin as a Worker with D1. Run `npm run dev` there (`http://localhost:8787`), set `PLUGIN_URL=http://localhost:8787` in `.env` and run the same seed; nothing else changes. For a deployed Worker, use its `https://...workers.dev` URL.

**Events.** The plugin subscribes to content events. After enabling, read its signing secret once and give it to the plugin; until then `POST /events` answers 503. The seed does not read or print it.

Trust setup for a local stack: [../README.md](../README.md#local-stack-trusting-a-kit). Start with [QUICKSTART.md](QUICKSTART.md).
