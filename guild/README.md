# Guild: a Discord-like chat on Pluggie Realtime

A guild is a realtime room. It has text channels, a member list with presence, typing, read receipts, and messages published with `realtime.publish`, with history recovery after a dropped connection.

```
browser ── GET /api/token ──▶ guild server ── realtime.tokens.connect ──▶ Pluggie
   │                          (holds the API key)
   └── WebSocket, with the connection token ──▶ Realtime engine
```

The server holds the environment API key. The browser only ever gets a short-lived **connection token** for one user, from `GET /api/token`, and gives it to `connectRealtime()` (the starter kit's helper, [`web/realtime.ts`](web/realtime.ts), a copy of `packages/starter-kit/template/src/pluggie/realtime.ts`).

## What it shows

| Feature | How |
|---|---|
| The guild | room `_room:<GUILD_ID>` (kind `small`), made by `rooms.create`; logging in adds the user with `rooms.members.add` |
| Text channels | `general`, `random`, `builders`: one field of each message, so one room stream carries them all |
| Messages | the server calls `realtime.publish` on the room channel and keeps `{id, channel, author, text, offset}` for the first page load |
| History recovery | the room keeps history; after a reconnect the client recovers what it missed, and when the history cannot cover the gap (`onSubscribed` with `recovered: false`) it reloads from the server store. Messages are de-duplicated by id |
| Presence | the member list is `rooms.members.list`; green dots come from the room channel's presence (`join`/`leave`) |
| Typing | the input calls `POST /api/typing` (at most once per 3 s), the server calls `rooms.typing`; the room publishes `{type: "typing"}` and the page shows it for 5 s |
| Read receipts | opening a channel calls `rooms.read` with the newest offset in it; "Seen by" is the members whose read offset reached the newest message; unread badges count others' messages past your own offset |
| An announcement banner | namespace `announce` (public, long history), declared in [`pluggie.yaml`](pluggie.yaml) |

Receipts are per room, not per channel: reading `#general` up to offset 40 also counts `#random` messages below 40 as read. A per-channel receipt would need one room per channel.

## Run it

1. In the Pluggie admin, create an environment token (an API key) for the environment, and copy `.env.example` to `.env`: `PLUGGIE_URL`, `PLUGGIE_APP_ID`, `PLUGGIE_ENVIRONMENT`, `PLUGGIE_TOKEN` (a personal management token with `features`, `config` and `tokens` access) and `PLUGGIE_API_KEY`.
2. `npm ci`
3. `npm run seed` turns Realtime on, applies `pluggie.yaml`, creates the room and adds `ada`, `grace` and `linus`. It mints its own short-lived token and revokes it at the end.
4. `npm start` builds the page and serves it on `http://localhost:3600`. Open it in two browsers and sign in as two of those names.

`npm run typecheck` and `npm test` need no running stack.

Never put `PLUGGIE_API_KEY` in the page or in `web/`: the browser bundle must stay free of it.
