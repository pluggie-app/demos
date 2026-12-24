import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CURRENCY, SHIPPING_CENTS } from "../src/model.ts";
import { subscribe } from "../src/membership.ts";
import worker, { signSession, type Env } from "../web/src/worker.ts";
import { fakeBackend } from "./backend.ts";

const cart = vi.hoisted(() => ({ lines: [] as { sku: string; qty: number }[] }));

vi.mock("../src/shop.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/shop.ts")>()),
  getCart: async () => ({ lines: cart.lines }),
  listProducts: async () => [],
  priceLines: async () => ({
    lines: cart.lines.map((l) => ({ ...l, title: l.sku, unit: 2000, total: 2000 * l.qty })),
    total: cart.lines.reduce((sum, l) => sum + 2000 * l.qty, 0),
  }),
}));

// The SDK needs openapi-fetch, which only the demo's own install has; the cart and membership routes never use it.
vi.mock("../web/src/pluggie/index.ts", () => ({
  PluggieError: class PluggieError extends Error {},
  createPluggie: () => ({}),
  createInbox: () => ({}),
  unwrap: async (value: unknown) => value,
}));

const email = "a@x.test";
// The fake backend's own brokers use "secret", so accounts they create can be signed in by the Worker.
const SECRET = "secret";
let n = 0;

/** A new API host per test, so the Worker's per-isolate broker never reuses another test's tokens. */
function setup(opts: Parameters<typeof fakeBackend>[0] = {}) {
  const b = fakeBackend(opts);
  const env: Env = {
    ASSETS: { fetch: async () => new Response("asset") },
    PLUGGIE_API_URL: `https://api${++n}.test`,
    PLUGGIE_TOKEN: "env-token",
    PLUGGIE_PROJECT: "env1",
    SESSION_SECRET: SECRET,
    JOB_SECRET: "job",
  };
  let fetchFn = b.fetchFn;
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) => fetchFn(url, init));
  const call = async (path: string) => {
    const cookie = await signSession(SECRET, { email, name: "A" });
    return worker.fetch(
      new Request(`https://loomhaven.test${path}`, { headers: { cookie: `lh_session=${cookie}` } }),
      env,
    );
  };
  const member = () => b.deps().auth.ensure(email, "A");
  return { b, env, call, member, replaceFetch: (f: typeof fetch) => (fetchFn = f) };
}

beforeEach(() => {
  cart.lines = [];
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("worker: billing portal", () => {
  it("sends a member to the hosted portal with a 303", async () => {
    const t = setup({ portal: true });
    const user = await t.member();
    const res = await t.call("/api/membership/portal");
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`https://portal.test/p/${user.id}`);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("falls back to the account page with a notice while the portal is off", async () => {
    const t = setup();
    await t.member();
    const res = await t.call("/api/membership/portal");
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("https://loomhaven.test/#/account?notice=portal");
  });

  it("answers 404 when the shopper never joined", async () => {
    const res = await setup({ portal: true }).call("/api/membership/portal");
    expect(res.status).toBe(404);
  });
});

describe("worker: backend refusals", () => {
  const refusing = (status: number, code: string) =>
    (async () =>
      new Response(JSON.stringify({ error: "x", code }), { status })) as unknown as typeof fetch;

  async function refused(status: number, code: string) {
    const t = setup();
    await t.member();
    const ok = t.b.fetchFn;
    t.replaceFetch((async (url: string, init?: RequestInit) =>
      String(url).includes("/_svc/subscriptions")
        ? refusing(status, code)(url, init)
        : ok(url, init)) as unknown as typeof fetch);
    return t.call("/api/membership");
  }

  it("keeps a rate limit as 429 with its code", async () => {
    const res = await refused(429, "E_RATE_LIMITED");
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({
      error: "the backend refused the request",
      code: "E_RATE_LIMITED",
    });
  });

  it("turns any other refusal into a 502 and logs only the code and status", async () => {
    const res = await refused(403, "E_FORBIDDEN");
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({ code: "E_FORBIDDEN" });
    expect(console.error).toHaveBeenCalledWith(
      JSON.stringify({ level: "error", code: "E_FORBIDDEN", status: 403 }),
    );
  });
});

describe("worker: cart", () => {
  it("answers zeroes for an empty cart", async () => {
    const res = await setup().call("/api/cart");
    expect(await res.json()).toEqual({
      lines: [],
      subtotal: 0,
      shipping: 0,
      total: 0,
      currency: CURRENCY,
    });
  });

  it("adds the flat shipping fee for a shopper who is not a member", async () => {
    cart.lines = [{ sku: "mug-s", qty: 2 }];
    const body = await (await setup().call("/api/cart")).json();
    expect(body).toMatchObject({
      subtotal: 4000,
      shipping: SHIPPING_CENTS,
      freeShipping: false,
      total: 4000 + SHIPPING_CENTS,
    });
  });

  it("ships free for a member", async () => {
    cart.lines = [{ sku: "mug-s", qty: 2 }];
    const t = setup();
    const user = await t.member();
    await subscribe(t.b.deps(), user, { price: "circle-monthly", card: "fake:ok" });
    const body = await (await t.call("/api/cart")).json();
    expect(body).toMatchObject({ subtotal: 4000, shipping: 0, freeShipping: true, total: 4000 });
  });
});
