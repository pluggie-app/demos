import { describe, expect, it } from "vitest";
import { inflateSync } from "node:zlib";
import { z } from "zod";
import { hash, makePng, paletteFor } from "../src/art.ts";
import { parseEnv } from "../src/env.ts";
import { createMcp, isConflict, McpError, parseEnvelope, retryAfter } from "../src/mcp.ts";
import { formatMoney, PRODUCTS, REVIEWS, skusOf, TEMPLATES, VENDORS } from "../src/model.ts";
import { PAGES } from "../src/pages.ts";

describe("env", () => {
  it("parses a complete environment", () => {
    const cfg = parseEnv({
      PLUGGIE_URL: "https://pluggi.example.test",
      PLUGGIE_TOKEN: "t",
      PLUGGIE_APP_ID: "a",
    });
    expect(cfg.environment).toBe("dev");
  });

  it("lists every problem", () => {
    expect(() => parseEnv({ PLUGGIE_URL: "nope" })).toThrow(/PLUGGIE_URL[\s\S]*PLUGGIE_TOKEN/);
  });
});

describe("model", () => {
  it("builds one SKU per option combination", () => {
    const mug = PRODUCTS.find((p) => p.handle === "harbour-mug");
    expect(mug).toBeDefined();
    const skus = skusOf(mug!);
    const combos = mug!.axes.reduce((n, a) => n * a.values.length, 1);
    expect(skus).toHaveLength(combos);
    expect(new Set(skus.map((s) => s.code)).size).toBe(combos);
  });

  it("prices later values on the last axis higher by the step", () => {
    const [first, second] = skusOf({
      ...PRODUCTS[0]!,
      axes: [{ name: "Size", values: ["S", "M"] }],
      cents: 1000,
      step: 250,
    });
    expect(first?.cents).toBe(1000);
    expect(second?.cents).toBe(1250);
  });

  it("references only known vendors, and every vendor has products", () => {
    const slugs = new Set(VENDORS.map((v) => v.slug));
    for (const p of PRODUCTS) expect(slugs.has(p.vendor)).toBe(true);
    for (const v of VENDORS) expect(PRODUCTS.some((p) => p.vendor === v.slug)).toBe(true);
  });

  it("has unique handles and reviews for real products", () => {
    const handles = PRODUCTS.map((p) => p.handle);
    expect(new Set(handles).size).toBe(handles.length);
    for (const r of REVIEWS) expect(handles).toContain(r.handle);
  });

  it("has the notification templates the shop sends", () => {
    expect(TEMPLATES.map((t) => t.key).sort()).toEqual([
      "cart-reminder",
      "order-paid",
      "order-shipped",
    ]);
  });

  it("has a home page", () => {
    expect(PAGES.some((p) => p.slug === "/")).toBe(true);
  });

  it("formats money", () => {
    expect(formatMoney(20400)).toBe("$204.00");
  });
});

describe("art", () => {
  it("is deterministic per seed and differs between seeds", () => {
    expect(makePng("a").equals(makePng("a"))).toBe(true);
    expect(makePng("a").equals(makePng("b"))).toBe(false);
    expect(hash("a")).not.toBe(hash("b"));
    expect(paletteFor("a").shape).toBeGreaterThanOrEqual(0);
  });

  it("writes a PNG whose pixels fill the declared size", () => {
    const png = makePng("loom");
    expect(png.subarray(1, 4).toString()).toBe("PNG");
    const width = png.readUInt32BE(16);
    const height = png.readUInt32BE(20);
    const idat = png.indexOf("IDAT");
    const len = png.readUInt32BE(idat - 4);
    const raw = inflateSync(png.subarray(idat + 4, idat + 4 + len));
    expect(raw.length).toBe(height * (1 + width * 3));
  });
});

describe("mcp", () => {
  const ok = (text: unknown) =>
    JSON.stringify({ result: { content: [{ type: "text", text: JSON.stringify(text) }] } });
  const reply = (body: string) => new Response(body, { status: 200 });

  it("parses JSON and event-stream envelopes", () => {
    expect(parseEnvelope(ok(1)).result?.content).toHaveLength(1);
    expect(parseEnvelope(`event: message\ndata: ${ok(1)}\n`).result?.content).toHaveLength(1);
  });

  it("sends the tool call and parses the answer with the schema", async () => {
    let seen: { url: string; body: string; auth: string } | undefined;
    const fetchFn = (async (url: string, init: RequestInit) => {
      seen = {
        url,
        body: String(init.body),
        auth: (init.headers as Record<string, string>).authorization ?? "",
      };
      return reply(ok({ n: 1 }));
    }) as unknown as typeof fetch;
    const out = await createMcp("https://x.test", "tok", fetchFn).call(
      "t",
      { a: 1 },
      z.object({ n: z.number() }),
    );
    expect(out.n).toBe(1);
    expect(seen?.url).toBe("https://x.test/api/mcp");
    expect(seen?.auth).toBe("Bearer tok");
    expect(JSON.parse(seen?.body ?? "{}").params).toEqual({ name: "t", arguments: { a: 1 } });
  });

  it("throws an McpError when the tool refuses", async () => {
    const fetchFn = (async () =>
      reply(
        JSON.stringify({
          result: { isError: true, content: [{ type: "text", text: "Error [E_X]: no" }] },
        }),
      )) as unknown as typeof fetch;
    await expect(
      createMcp("https://x.test", "t", fetchFn).call("t", {}, z.unknown()),
    ).rejects.toThrow(McpError);
  });

  it("throws on an HTTP failure and on a bad answer shape", async () => {
    const bad = (async () => new Response("boom", { status: 500 })) as unknown as typeof fetch;
    await expect(
      createMcp("https://x.test", "t", bad).call("t", {}, z.unknown()),
    ).rejects.toThrow();
    const shape = (async () => reply(ok("text"))) as unknown as typeof fetch;
    await expect(
      createMcp("https://x.test", "t", shape).call("t", {}, z.object({ n: z.number() })),
    ).rejects.toThrow();
  });

  it("waits and retries when rate limited, then gives up", async () => {
    const limited = JSON.stringify({
      result: {
        isError: true,
        content: [{ type: "text", text: "Error [E_RATE_LIMITED]: slow down, retry after 2s" }],
      },
    });
    let calls = 0;
    const waits: number[] = [];
    const fetchFn = (async () => {
      calls++;
      return reply(calls < 3 ? limited : ok({ n: 2 }));
    }) as unknown as typeof fetch;
    const out = await createMcp(
      "https://x.test",
      "t",
      fetchFn,
      async (ms) => void waits.push(ms),
    ).call("t", {}, z.object({ n: z.number() }));
    expect(out.n).toBe(2);
    expect(waits).toEqual([3000, 3000]);

    const always = (async () => reply(limited)) as unknown as typeof fetch;
    await expect(
      createMcp("https://x.test", "t", always, async () => {}).call("t", {}, z.unknown()),
    ).rejects.toThrow(/E_RATE_LIMITED/);
  });

  it("reads retry hints and conflicts", () => {
    expect(retryAfter(new McpError("t", "E_RATE_LIMITED retry after 7s"))).toBe(7);
    expect(retryAfter(new McpError("t", "E_OTHER"))).toBeUndefined();
    expect(retryAfter(new Error("x"))).toBeUndefined();
    expect(isConflict(new McpError("t", "Error [E_CONFLICT]: exists"))).toBe(true);
    expect(isConflict(new Error("x"))).toBe(false);
  });
});
