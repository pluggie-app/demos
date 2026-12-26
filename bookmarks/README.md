# Demo: bookmarks

Runs the [service kit](https://github.com/pluggie-app/starter-service) and plugs it into a Pluggie project as an **external service**:

1. `docker compose up` builds the kit and starts it with its own Postgres on `:3000`.
2. The seed registers it (`services.external.register`): the gateway fetches `GET /.well-known/pluggie-service` and checks the contract.
3. From then on, `/api/v1/_svc/bookmarks/...` on the Pluggie API reaches it. The gateway checks the token and the action (`bookmarks:Create`), then forwards a 60 second signed context; the service never sees the caller's token.
4. The seed saves three bookmarks through that path and lists them back. A second environment cannot see them.

Files: `docker-compose.yml`, `src/env.ts`, `src/requests.ts` (pure builders), `src/seed.ts`, `test/`.

The trust setup (a shared `KERNEL_CONTEXT_PRIVATE_KEY` and `EXTERNAL_SERVICES_ALLOW_PRIVATE=1` on the local stack) is in [../README.md](../README.md#local-stack-trusting-a-kit). Start with [QUICKSTART.md](QUICKSTART.md).
