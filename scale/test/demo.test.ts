import { describe, expect, it } from "vitest";
import { scaleApi, type ApiDeps } from "../src/api.js";
import { inParallel, runDemo } from "../src/demo.js";
import { parseEnv } from "../src/env.js";

describe("parseEnv", () => {
  it("points at Scale on this machine by default", () => {
    expect(parseEnv({ PLUGGIE_KEY: "test-key" })).toEqual({
      scaleUrl: "http://localhost:3300/api/v1/_svc/scale",
      key: "test-key",
      events: 1_000_000,
    });
  });

  it("refuses any host but this machine", () => {
    for (const url of ["https://pluggie.app", "https://localhost.example.com"]) {
      expect(() => parseEnv({ PLUGGIE_KEY: "k", PLUGGIE_URL: url })).toThrow(/this machine/);
    }
  });

  it("lists every problem", () => {
    expect(() => parseEnv({ PLUGGIE_URL: "nope", DEMO_EVENTS: "5" })).toThrow(
      /PLUGGIE_URL[\s\S]*PLUGGIE_KEY[\s\S]*DEMO_EVENTS/,
    );
  });
});

/** A Scale that keeps just enough to answer the demo; `failAt` breaks that numbered call. */
function fakeScale(failAt = Infinity) {
  const meters = new Map<string, { keys: Set<string>; left: Map<string, number> }>();
  let calls = 0;
  const hooks = new Map<number, () => void>();
  const answer = (method: string, path: string, body: string): [number, unknown] => {
    hooks.get(++calls)?.();
    if (calls === 3) return [429, {}];
    if (calls === failAt) return [500, { error: "broken" }];
    const input: { key?: string; events?: { key: string }[] } = body ? JSON.parse(body) : {};
    if (path === "/meters")
      return [200, { meters: [...meters.keys(), "theirs"].map((name) => ({ name })) }];
    if (path === "/usage") {
      const keys = [...meters.values()].reduce((sum, m) => sum + m.keys.size, 0);
      return [200, { usedBytes: 5000 + (keys && 14_336), maxBytes: 16 * 1024 * 1024 }];
    }
    const [name = "", action] = path.slice("/meters/".length).split(/[/?]/);
    if (method === "PUT") meters.set(name, { keys: new Set(), left: new Map() });
    if (method === "DELETE") meters.delete(name);
    const meter = meters.get(name);
    if (!meter || method === "PUT") return [200, {}];
    if (action === "add-many") {
      for (const e of input.events ?? []) meter.keys.add(e.key);
      return [200, { applied: input.events?.length, denied: 0 }];
    }
    if (action === "query") {
      return [
        200,
        { value: meter.keys.size, top: [...meter.keys].map((key) => ({ key, count: 1 })) },
      ];
    }
    const left = (meter.left.get(input.key ?? "") ?? 10) - 1;
    meter.left.set(input.key ?? "", left);
    const allowed = left >= 0;
    return [200, { allowed, remaining: Math.max(0, left), retryAfterMs: allowed ? 0 : 9000 }];
  };
  const slept: number[] = [];
  const deps: ApiDeps = {
    fetch: async (url, init) => {
      const path = String(url).slice("http://scale".length);
      const [status, body] = answer(init?.method ?? "GET", path, String(init?.body ?? ""));
      return new Response(JSON.stringify(body), { status, headers: { "retry-after": "2" } });
    },
    sleep: async (ms) => slept.push(ms),
    now: () => 0,
  };
  const onCall = (n: number, hook: () => void) => void hooks.set(n, hook);
  return { meters, slept, onCall, api: scaleApi("http://scale", "test-key", deps) };
}

const run = async (scale: ReturnType<typeof fakeScale>, stop = new AbortController()) => {
  const lines: string[] = [];
  let clock = 0;
  const deps = {
    api: scale.api,
    print: (l: string) => lines.push(l),
    now: () => (clock += 100),
    prefix: "demo-1",
  };
  const end = await runDemo(deps, 4000, stop.signal).catch((e: unknown) => e);
  return { text: lines.join("\n"), end };
};

describe("the demo", () => {
  it("counts people, shows both lists, meets the limit and leaves nothing behind", async () => {
    const scale = fakeScale();
    const { text, end } = await run(scale);
    expect(end).toBeUndefined();
    expect(text).toContain("answer: 1,000 people, 0.00% off");
    expect(text).toContain("memory: 14.0 KB for all of them");
    expect(text).toContain("caller-1 sent 15: 10 allowed, 5 refused");
    expect(text).toContain("caller-2 has its own budget: allowed");
    expect(text).toContain("cleaned up: 4 meters deleted");
    expect(scale.meters.size).toBe(0);
  });

  it("waits as long as the gateway asks, then sends the call again", async () => {
    const scale = fakeScale();
    const { text } = await run(scale);
    expect(scale.slept).toEqual([2000]);
    expect(text).toContain("1 calls waited");
  });

  it("cleans up after a failed call, and still fails", async () => {
    const scale = fakeScale(5);
    const { text, end } = await run(scale);
    expect(String(end)).toMatch(/add-many answered 500/);
    expect(text).toContain("cleaned up: 1 meters deleted");
    expect(scale.meters.size).toBe(0);
  });

  it("cleans up when it is stopped half way", async () => {
    const scale = fakeScale();
    const stop = new AbortController();
    scale.onCall(6, () => stop.abort());
    const { text } = await run(scale, stop);
    expect(text).not.toContain("2. Trending");
    expect(text).toContain("cleaned up: 1 meters deleted");
    expect(scale.meters.size).toBe(0);
  });
});

describe("inParallel", () => {
  it("runs every job once and stops at the first failure", async () => {
    const seen: number[] = [];
    await inParallel(30, async (i) => void seen.push(i));
    expect(seen.sort((a, b) => a - b)).toEqual(Array.from({ length: 30 }, (_, i) => i));
    let ran = 0;
    const failing = inParallel(1000, async () => {
      ran++;
      throw new Error("no");
    });
    await expect(failing).rejects.toThrow("no");
    expect(ran).toBeLessThan(20);
  });
});
