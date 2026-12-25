# Wayfare: a ride-hailing app on Pluggie

Wayfare is an original ride-hailing demo set in Dubai: a rider requests a ride, sees a fare estimate and the nearby drivers, tracks the trip, pays (test mode) and rates the driver. A driver goes online and accepts rides. An admin sees trips and payouts. The whole backend is Pluggie services; the web app is a Cloudflare Worker that serves the UI and a small ride API.

- **Live app:** https://wayfare-rides.partners-0a6.workers.dev (Rider, Driver and Admin tabs; open Rider and Driver side by side)
- **Backend:** the project `wayfare` on https://pluggi.cipherox.com
- **Payments are test mode only.** The fake processor takes no card and moves no money.

## Pluggie services used

| Service | What Wayfare uses it for |
|---|---|
| **Content** | `zones` (rates and surge), `drivers`, `trips` (the booking, the driver and the money) and `ratings`, as typed collections |
| **Payments** | One payment per trip on the fake test processor |
| **Ledger** | A double-entry posting per paid trip: rider charge, 80% to the driver account, 20% to the platform. Admin payouts are ledger balances |
| **Dispatch** | The `rides` pool offers each request to the nearest online driver of the tier, with offer timeouts and re-offers. It also holds each trip's live state (searching, assigned, arrived, in progress, done) |
| **Geo** | Dispatch finds nearby drivers from the positions reported under `driver-<handle>` |
| **Notify** | In-app notifications: accepted, arrived, receipt, payout |
| **Chat** | One direct conversation per trip between rider and driver |
| **Jobs** | One cron job calls the Worker every 5 minutes to recompute surge |

## Quickstart (3 commands)

You need Node 22+ and a Pluggie project with a personal management token. Put `PLUGGIE_URL`, `PLUGGIE_TOKEN` and `PLUGGIE_APP_ID` in `.env` (copy `.env.example`).

```bash
curl -fsSL https://pluggi.cipherox.com/install.sh | sh    # 1. the pluggie CLI (Windows: install.ps1)
npm ci && npm run apply                           # 2. services, then pluggie.yaml
npm run seed                                      # 3. a zone, six drivers, accounts, templates
```

`npm run apply` runs [`scripts/setup.sh`](scripts/setup.sh), which drives the `pluggie` CLI: `pluggie do services.add` and `pluggie do features.on` for Postgres and the services (Content, Geo, Dispatch, Payments, Notify, Ledger, Jobs, Chat), then `pluggie config apply -f pluggie.yaml`. The yaml cannot hold services yet (see the gaps), which is why the first step exists. Afterwards `pluggie config plan|apply -f pluggie.yaml` manages the data model on its own; a second run reports `identical`.

Run the app: `npm run deploy` (a Cloudflare Worker, with the secrets `PLUGGIE_TOKEN`, an environment token, and `JOB_KEY`), or `npm run dev` for a local Worker. Put the Worker's URL in `.env` as `WORKER_URL` with the same `JOB_KEY` and run `npm run seed` again to register the surge job. `npm run ride` drives one complete ride through the API.

## Drive it from an agent (MCP)

The project's MCP server is `POST https://pluggi.cipherox.com/api/mcp` (JSON-RPC) with an environment token. Point any MCP client at it, then start with `get_project_info` and `get_project_brief`. Content tools (`query_entries`, `create_entry`, `update_entry`, `update_entry_if`) work on the Wayfare collections, so an agent can read and run the app's data.

```bash
curl -s -X POST "$PLUGGIE_URL/api/mcp" -H "Authorization: Bearer $ENV_TOKEN" -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"query_entries","arguments":{"collection":"drivers","where":[{"field":"status","op":"eq","value":"online"}],"limit":3}}}'
```

Live check against the Wayfare project: `tools/list` returned 277 tools, and this call returned the online drivers (Khalid Mansoor, a Toyota Camry, rating 5, 1285 trips, and others). The Worker itself uses the same `/api/mcp` for every content read and write.

## One ride, end to end

`npm run ride` against the live Worker:

```
1. estimate: Go 7800 fils, Plus 10530, XL 14040
2. request: 45b69a49-... requested
   Dispatch offered it to salma
3. accept: accepted
4. arrive: arrived
5. start: in_progress
6. track: 52% of the way
7. complete: completed
8. pay (test mode): payment 45691feb-...
9. rate: salma now 5
10. admin: 4 trips, platform 3120 fils, salma earned 6240 fils
```

## How it works

- **Dispatch.** A request creates a Dispatch task in the `rides` pool (declared in `pluggie.yaml`). Dispatch finds drivers within 25 km through Geo, offers the ride to the nearest one with the tier tag for 45 seconds, and moves to the next on a decline or a timeout, up to three offers; after a minute with no taker the task expires. The driver app lists its open offers and accepts or declines them; arriving, starting and completing are the task's stages. The trip entry keeps the booking, the driver and the money; its status is read from the task.
- **Concurrency.** Dispatch settles each offer once and gives a driver one active task, so a double accept or a late accept is refused with a conflict.
- **Money** is whole fils (1 AED = 100 fils). Surge runs 1.0x to 2.0x from open requests per online driver.
- **Tracking.** The driver view's "Auto-drive" posts positions; the rider view polls the trip and the map moves the car.
- **Security.** The browser never holds a Pluggie token. The Worker holds one environment token as a secret and every body is parsed with zod.

## Honest limits

- The map is a schematic SVG, not tiles. Distances are haversine with a road factor and a flat 36 km/h, so ETAs are estimates, not routing.
- Dispatch needs Geo to find drivers. When Geo is down, the seed leaves drivers unplaced (it says so and can be re-run) and no one is offered a ride; going online or reporting a position fails with the upstream error instead of hiding it.
- The rider and driver screens poll: Realtime pushes from Dispatch are not wired in yet. Reading a trip costs one Dispatch call per trip.
- No SDK was used: there is no published TypeScript, Python or Go SDK yet (`@pluggie/sdk`, `@pluggie/client` and `pluggie` are not on npm or PyPI). The Worker talks to the gateway with a small zod-typed client, and the browser talks only to the Worker, because an environment token must stay server-side.
- There are no real sign-ins: riders and drivers are demo personas you pick from a list.

## Layout

```
pluggie.yaml        the content model and the Dispatch pool (config as code)
scripts/setup.sh    services (pluggie CLI), then the yaml
src/seed.ts         accounts, templates, zone, drivers, dispatch agents, jobs
src/ride/           pricing, geo, the Dispatch client, payments, ledger (the Rides class)
worker/             the Worker: /api/* and the static UI
public/             the web UI (no build step)
test/               unit and API tests with an in-memory Pluggie
```

`npm test` runs the suite (`npm run typecheck` for types).
