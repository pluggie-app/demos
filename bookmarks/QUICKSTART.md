# Bookmarks: 5-minute quickstart

You need Node 22+, Docker, and a local Pluggie stack whose gateway processes have `KERNEL_CONTEXT_PRIVATE_KEY` and `EXTERNAL_SERVICES_ALLOW_PRIVATE=1` set ([how](../README.md#local-stack-trusting-a-kit)).

```bash
cd demos/bookmarks
cp .env.example .env
# edit .env: PLUGGIE_TOKEN (personal management token), PLUGGIE_APP_ID
docker compose up -d --build          # the service on http://localhost:3000
curl localhost:3000/.well-known/pluggie-service   # its contract (no auth)
npm ci
npm run seed
```

Expected output:

```
1. register the service (the gateway fetches its contract)
  registered bookmarks; tools: bookmarks_create, bookmarks_list, bookmarks_remove
2. save bookmarks through the gateway
  <uuid>  Example Domain
  <uuid>  Pluggie
  <uuid>  MDN Web Docs
3. read them back
  MDN Web Docs - https://developer.mozilla.org/
  Pluggie - https://pluggie.app/
  Example Domain - https://example.com/
seed token revoked
done
```

Troubleshooting:

- `registration refused (400/422) ... private`: set `EXTERNAL_SERVICES_ALLOW_PRIVATE=1` on the stack.
- `E_UNCONFIGURED` / 503: the stack has no `KERNEL_CONTEXT_PRIVATE_KEY`, or the processes do not share it.
- `E_UNAUTHENTICATED` from the service: `KERNEL_JWKS_URL` in `.env` does not reach the stack from inside the container (`host.docker.internal:3300`), or `EXTERNAL_AUDIENCE` is not `pluggie-ext:bookmarks`.

Clean up: `docker compose down -v`. Remove the registration with `services.external.remove`.
