# Reviews: 5-minute quickstart

You need Node 22+, Docker, and a local Pluggie stack whose gateway processes have `KERNEL_CONTEXT_PRIVATE_KEY`, `EXTERNAL_SERVICES_ALLOW_PRIVATE=1` and `ALLOW_PRIVATE_WEBHOOK_TARGETS=1` set ([how](../README.md#local-stack-trusting-a-kit)). The environment must be able to turn Content on.

```bash
cd demos/reviews
cp .env.example .env
# edit .env: PLUGGIE_TOKEN (personal management token), PLUGGIE_APP_ID
docker compose up -d --build          # the plugin on http://localhost:3000
curl localhost:3000/.well-known/pluggie-plugin   # its manifest (no auth)
npm ci
npm run seed
```

Expected output:

```
1. a database, then Content (the plugin needs it) and Webhooks (they deliver its events)
2. install (Pluggie fetches and checks the manifest)
  reviews@<version>, grants: notify:Send
3. enable, approving the grants it asks for
4. submit reviews through the gateway
  5/5 demo-mug: approved
  4/5 demo-mug: approved
  3/5 demo-tee: approved
5. read one product's reviews
  demo-mug has 2 published review(s)
seed token revoked
done
```

Then give the plugin its events secret (optional, for the content-event subscription):

```bash
curl -H "authorization: Bearer $PLUGGIE_TOKEN" \
  "$PLUGGIE_URL/api/manage/v1/apps/$PLUGGIE_APP_ID/environments/dev/plugins/reviews/events-secret"
# put the value in .env as EVENT_SIGNING_SECRET, then: docker compose up -d
```

Until it is set, the plugin answers `/events` with 503. To see a signed delivery arrive, send the plugin's subscriber a test event through the gateway with an environment token (`webhooks.subscriptions.test`, `POST /api/v1/_svc/webhooks/v1/subscriptions/<id>/test` with `{"type":"content.entry.created"}`; `content.listWebhookSubscribers` gives the id). The plugin logs `content entry created`. Writing a Content entry does not yet publish `content.entry.created` to Webhooks, so a real entry reaches no subscriber.

The admin page: `GET .../plugins/reviews/admin/moderation` answers a signed `url` valid for 60 seconds. It points at the endpoint the plugin was installed with (`host.docker.internal:3000`), which resolves only where Docker Desktop maps it; elsewhere open it with `localhost:3000`.

Troubleshooting:

- `features.on content refused`: the environment lacks what Content needs (a database; the seed adds Postgres when there is none).
- `plugins.enable refused ... E_SERVICE_REQUIRED`: a service the plugin needs is off (the seed turns on Content and Webhooks).
- `plugins.install refused ... private`: set `EXTERNAL_SERVICES_ALLOW_PRIVATE=1` on the stack.
- `plugins.enable refused` otherwise: a grant was not approved; the answer says which.

Clean up: `docker compose down -v`. Disable and remove with `plugins.disable` and `plugins.uninstall`.
