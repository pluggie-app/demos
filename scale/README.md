# Scale demo

What [Scale](../../.docs/services/scale.md) does, in one script and under a minute, over nothing but the public API:

1. **Unique visitors:** a million visits by 250,000 people go into one meter. It answers how many people there were, how far off that is, and how much memory it took.
2. **Trending:** the same plays in an all-time list and in one where a play counts for half after each hour, so the new release beats last night's hit.
3. **Rate limit:** a caller sends 15 calls against a limit of 10. The last five are refused, with how long to wait; another caller is not affected.

Every meter it makes starts with `demo-` and a random name, and is deleted at the end, also when a step fails or you press Ctrl+C.

## Run it

You need Node 22+, a Pluggie stack on this machine with Scale on, and an environment token (the demo project's is in `.local/tokens` after the first start, or make one under **API, Keys**).

```bash
cd demos/scale
cp .env.example .env
# edit .env: PLUGGIE_KEY
npm ci
npm run demo
```

| Variable | |
|---|---|
| `PLUGGIE_KEY` | the environment token. It is never printed |
| `PLUGGIE_URL` | the stack, `http://localhost:3300` by default. Only this machine is accepted; reach another stack through an SSH tunnel |
| `DEMO_EVENTS` | how many visits to send, 1,000,000 by default |

## What sets the pace

Pluggie lets one address make 10 calls a second with a token, and Scale takes up to 2,500 events in a call. The demo keeps to that: when a call is answered 429 it waits as long as `Retry-After` says. So the million events take about as long as 400 calls may take, not as long as Scale needs to count them. Every time printed for a call is the call's own, without that wait.

## Measured

On a local stack on one development server, December 2026:

| Step | Result |
|---|---|
| Whole demo | 40.7 s and 42.5 s, on two runs |
| One million events sent | 37.7 s and 39.5 s: 400 calls of 2,500, about 140 ms each, paced by the rate limit |
| Unique visitors | answered 248,455 for 250,000 people (0.62% off), in 26 ms and 34 ms |
| Memory used by that meter | 14.1 KB, of the environment's 16 MB cap |
| Trending list | the new release first; in the all-time list last night's hit is first |
| Rate limit | 15 calls: 10 allowed, 5 refused, "try again in 9.7 s"; a second caller is not affected |
