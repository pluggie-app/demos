import { z } from "zod";
import { stoppable, type Api } from "./api.js";

/** The most events Scale takes in one call. */
const BATCH = 2500;
/** The gateway takes at most 16 calls of one workspace to one service at a time. */
const IN_FLIGHT = 12;
/** Each visitor comes back this many times, so counting events is not counting people. */
const VISITS = 4;
const HOUR = 3_600_000;

const Any = z.unknown();
const Added = z.object({ applied: z.number(), denied: z.number() });
const Count = z.object({ value: z.number() });
const Top = z.object({ top: z.array(z.object({ key: z.string(), count: z.number() })) });
const Taken = z.object({ allowed: z.boolean(), remaining: z.number(), retryAfterMs: z.number() });
const Names = z.object({ meters: z.array(z.object({ name: z.string() })) });
const Usage = z.object({ usedBytes: z.number(), maxBytes: z.number() });

export interface Deps {
  api: Api;
  print: (line: string) => void;
  now: () => number;
  /** Starts every meter's name, so a run never touches a meter it did not make. */
  prefix: string;
}

const count = (n: number) => Math.round(n).toLocaleString("en-US");
const millis = (ms: number) => `${ms.toFixed(ms < 10 ? 1 : 0)} ms`;
const average = (all: number[]) => all.reduce((sum, ms) => sum + ms, 0) / all.length;
const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
const size = (bytes: number) =>
  bytes < 1024 * 1024
    ? `${(bytes / 1024).toFixed(1)} KB`
    : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

/** Runs `job` for 0 to `total` - 1, a few at a time; the first failure stops the rest. */
export async function inParallel(total: number, job: (i: number) => Promise<void>): Promise<void> {
  let next = 0;
  let failed = false;
  const worker = async () => {
    while (next < total && !failed) {
      try {
        await job(next++);
      } catch (e) {
        failed = true;
        throw e;
      }
    }
  };
  // Settled, not all: nothing is still writing when the clean-up starts.
  const ends = await Promise.allSettled(Array.from({ length: IN_FLIGHT }, worker));
  for (const end of ends) if (end.status === "rejected") throw end.reason;
}

const define = (api: Api, name: string, meter: object) =>
  api.call("PUT", `/meters/${name}`, Any, meter);
const addMany = (api: Api, name: string, events: object[]) =>
  api.call("POST", `/meters/${name}/add-many`, Added, { events });

export async function uniqueVisitors({ api, print, now, prefix }: Deps, events: number) {
  const name = `${prefix}.visitors`;
  const people = Math.ceil(events / VISITS);
  print(`1. Unique visitors: ${count(events)} visits by ${count(people)} people`);
  await define(api, name, { kind: "unique" });
  const before = await api.call("GET", "/usage", Usage);
  const start = now();
  const calls: number[] = [];
  await inParallel(Math.ceil(events / BATCH), async (batch) => {
    const from = batch * BATCH;
    const visits = Array.from({ length: Math.min(BATCH, events - from) }, (_, i) => ({
      key: `visitor-${(from + i) % people}`,
    }));
    calls.push((await addMany(api, name, visits)).ms);
  });
  const took = now() - start;
  const answer = await api.call("POST", `/meters/${name}/query`, Count, {});
  const { data: usage } = await api.call("GET", "/usage", Usage);
  const { value } = answer.data;
  const error = (Math.abs(value - people) * 100) / people;
  print(
    `   sent in ${seconds(took)}: ${count(calls.length)} calls, ${millis(average(calls))} each`,
  );
  print(`   answer: ${count(value)} people, ${error.toFixed(2)}% off, in ${millis(answer.ms)}`);
  const used = usage.usedBytes - before.data.usedBytes;
  print(`   memory: ${size(used)} for all of them; the cap is ${size(usage.maxBytes)}`);
}

export async function trending({ api, print, now, prefix }: Deps) {
  print("2. Trending: a play counts for half after each hour");
  const [ever, trend] = [`${prefix}.plays`, `${prefix}.trending`];
  await define(api, ever, { kind: "top", config: { k: 10 } });
  await define(api, trend, { kind: "top", config: { k: 10, halfLife: "1h" } });
  const at = Math.floor(now());
  const songs = [
    { key: "last-nights-hit", value: 900, at: at - 6 * HOUR },
    { key: "this-mornings-hit", value: 400, at: at - 2 * HOUR },
    { key: "new-release", value: 300, at },
  ];
  const list = async (name: string) => {
    await addMany(api, name, songs);
    const { data, ms } = await api.call("POST", `/meters/${name}/query`, Top, {});
    return `${data.top.map((row) => `${row.key} ${count(row.count)}`).join(", ")} (${millis(ms)})`;
  };
  print(`   all time: ${await list(ever)}`);
  print(`   trending: ${await list(trend)}`);
}

export async function rateLimit({ api, print, prefix }: Deps) {
  const [name, limit, calls] = [`${prefix}.calls`, 10, 15];
  print(`3. Rate limit: ${limit} calls at once, then one more every 10 s`);
  // Refills slowly, so a run that takes a few seconds still sees exactly the limit.
  const config = { algorithm: "token", capacity: limit, refillPerSecond: 0.1 };
  await define(api, name, { kind: "limit", config });
  const take = (key: string) => api.call("POST", `/meters/${name}/add`, Taken, { key });
  const answers = [];
  for (let i = 0; i < calls; i++) answers.push(await take("caller-1"));
  const allowed = answers.filter((a) => a.data.allowed).length;
  const refusal = answers.find((a) => !a.data.allowed);
  if (!refusal) throw new Error(`the limit let all ${calls} calls through`);
  print(`   caller-1 sent ${calls}: ${allowed} allowed, ${calls - allowed} refused`);
  print(`   the refusal says: try again in ${seconds(refusal.data.retryAfterMs)}`);
  const other = await take("caller-2");
  print(`   caller-2 has its own budget: ${other.data.allowed ? "allowed" : "refused"}`);
  print(`   each answer took ${millis(average(answers.map((a) => a.ms)))}`);
}

/** Deletes every meter this run made. */
export async function cleanUp({ api, print, prefix }: Deps): Promise<void> {
  const { data } = await api.call("GET", "/meters", Names);
  const mine = data.meters.filter((m) => m.name.startsWith(`${prefix}.`));
  for (const { name } of mine) await api.call("DELETE", `/meters/${name}?confirm=true`, Any);
  print(`cleaned up: ${mine.length} meters deleted`);
}

/** The three scenes, one after another; its meters are deleted even when one fails or `stop` aborts. */
export async function runDemo(deps: Deps, events: number, stop: AbortSignal): Promise<void> {
  const start = deps.now();
  const scenes = { ...deps, api: stoppable(deps.api, stop) };
  try {
    await uniqueVisitors(scenes, events);
    await trending(scenes);
    await rateLimit(scenes);
  } finally {
    await cleanUp(deps);
  }
  const waits = deps.api.waits();
  deps.print(`done in ${seconds(deps.now() - start)}`);
  if (waits) deps.print(`Pluggie's own rate limit paced the demo: ${count(waits)} calls waited`);
}
