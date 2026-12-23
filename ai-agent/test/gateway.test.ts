import { describe, expect, it } from "vitest";
import { z } from "zod";
import { AdminOps } from "../src/agent/admin.js";
import { Gateway, GatewayError } from "../src/agent/gateway.js";
import { PluggieBackend } from "../src/agent/pluggie.js";

type Call = { url: string; method: string; headers: Record<string, string>; body: unknown };

function scripted(answers: Array<Response | ((c: Call) => Response)>): {
  fetchFn: ConstructorParameters<typeof Gateway>[2];
  calls: Call[];
} {
  const calls: Call[] = [];
  return {
    calls,
    fetchFn: async (url, init) => {
      const call: Call = {
        url,
        method: init.method ?? "GET",
        headers: Object.fromEntries(new Headers(init.headers).entries()),
        body: init.body ? JSON.parse(String(init.body)) : undefined,
      };
      calls.push(call);
      const next = answers.shift();
      if (!next) throw new Error(`unexpected call to ${url}`);
      return typeof next === "function" ? next(call) : next;
    },
  };
}
const rpc = (value: unknown, isError = false) =>
  new Response(
    JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      result: {
        isError,
        content: [
          { type: "text", text: typeof value === "string" ? value : JSON.stringify(value) },
        ],
      },
    }),
  );

describe("Gateway", () => {
  it("sends service calls with the bearer token and parses the answer", async () => {
    const s = scripted([new Response(JSON.stringify({ ok: true }))]);
    const gw = new Gateway("http://p", "tok", s.fetchFn);
    expect(
      await gw.svc("x", "POST", "/search/query", { a: 1 }, z.object({ ok: z.boolean() })),
    ).toEqual({ ok: true });
    expect(s.calls[0]).toMatchObject({
      url: "http://p/api/v1/_svc/search/query",
      method: "POST",
      headers: { authorization: "Bearer tok" },
      body: { a: 1 },
    });
  });
  it("throws a GatewayError with the status for a refusal", async () => {
    const gw = new Gateway(
      "http://p",
      "tok",
      scripted([new Response("no", { status: 403 })]).fetchFn,
    );
    await expect(gw.svc("step", "GET", "/x", undefined, z.unknown())).rejects.toMatchObject({
      step: "step",
      status: 403,
    });
  });
  it("calls content tools over JSON-RPC and surfaces tool errors", async () => {
    const s = scripted([rpc({ id: "1", data: {} }), rpc("Error [E_VALIDATION]: bad", true)]);
    const gw = new Gateway("http://p", "tok", s.fetchFn);
    expect(
      await gw.tool("t", "create_entry", { collection: "c" }, z.object({ id: z.string() })),
    ).toEqual({ id: "1" });
    expect(s.calls[0]?.body).toMatchObject({
      method: "tools/call",
      params: { name: "create_entry" },
    });
    await expect(gw.tool("t", "create_entry", {}, z.unknown())).rejects.toBeInstanceOf(
      GatewayError,
    );
  });
  it("fails loudly on an answer of the wrong shape", async () => {
    const gw = new Gateway("http://p", "tok", scripted([new Response("{}")]).fetchFn);
    await expect(gw.svc("s", "GET", "/x", undefined, z.object({ a: z.string() }))).rejects.toThrow(
      "unexpected answer",
    );
  });
});

describe("PluggieBackend", () => {
  it("maps search hits to passages", async () => {
    const s = scripted([
      new Response(
        JSON.stringify({
          hits: [
            {
              id: "a",
              score: 1.5,
              document: { slug: "a", title: "A", category: "orders", body: "text" },
            },
          ],
        }),
      ),
    ]);
    const b = new PluggieBackend(new Gateway("http://p", "t", s.fetchFn));
    expect(await b.search("return")).toEqual([
      { slug: "a", title: "A", category: "orders", body: "text", score: 1.5 },
    ]);
    expect(s.calls[0]?.body).toMatchObject({ index: "kb", q: "return", mode: "keyword" });
  });
  it("drops trailing words until a query matches", async () => {
    const empty = () => new Response(JSON.stringify({ hits: [] }));
    const hit = new Response(
      JSON.stringify({
        hits: [
          { id: "a", score: 1, document: { slug: "a", title: "A", category: "orders", body: "t" } },
        ],
      }),
    );
    const s = scripted([empty(), hit]);
    const b = new PluggieBackend(new Gateway("http://p", "t", s.fetchFn));
    expect((await b.search("How many days to return an item?")).length).toBe(1);
    expect(s.calls.map((c) => (c.body as { q: string }).q)).toEqual([
      "days return item",
      "days return",
    ]);
  });
  it("returns nothing when no word matches", async () => {
    const s = scripted([new Response(JSON.stringify({ hits: [] }))]);
    const b = new PluggieBackend(new Gateway("http://p", "t", s.fetchFn));
    expect(await b.search("zzz")).toEqual([]);
  });
  it("finds an order only for its owner", async () => {
    const s = scripted([rpc({ entries: [] })]);
    const b = new PluggieBackend(new Gateway("http://p", "t", s.fetchFn));
    expect(await b.findOrder("BX-1", "a@example.com")).toBeNull();
    expect(JSON.stringify(s.calls[0]?.body)).toContain("customer_email");
  });
  it("books the callback on the callbacks resource for 30 minutes", async () => {
    const s = scripted([
      new Response(JSON.stringify({ booking: { id: "b1", start: "2026-12-24T10:00:00.000Z" } })),
    ]);
    const b = new PluggieBackend(new Gateway("http://p", "t", s.fetchFn));
    await b.bookCallback({
      email: "a@example.com",
      start: new Date("2026-12-24T10:00:00Z"),
      subject: "s",
      key: "k",
    });
    expect(s.calls[0]?.body).toMatchObject({
      resource: "callbacks",
      end: "2026-12-24T10:30:00.000Z",
      contact: { email: "a@example.com" },
      idempotencyKey: "k",
    });
  });
});

describe("AdminOps", () => {
  it("computes the self-serve rate from the conversation groups", async () => {
    const group = (k: string, v: number) => ({ key: k, results: [{ fn: "count", value: v }] });
    const s = scripted([
      rpc({ groups: [group("open", 3), group("handoff", 1)] }),
      rpc({ groups: [group("open", 2)] }),
      rpc({ groups: [group("lookup_order", 4)] }),
      rpc({ groups: [group("bot", 9)] }),
      rpc({ count: 8 }),
    ]);
    const gw = new Gateway("http://p", "t", s.fetchFn);
    const stats = await new AdminOps(gw, new PluggieBackend(gw)).stats();
    expect(stats).toMatchObject({ selfServeRate: 0.75, articles: 8, tools: { lookup_order: 4 } });
  });
  it("reindexes every article from the collection in batches", async () => {
    const entry = (n: number) => ({
      id: String(n),
      data: { slug: `s${n}`, title: `T${n}`, body: "b", category: "orders" },
    });
    const s = scripted([
      rpc({ entries: [entry(1), entry(2)], hasMore: false }),
      new Response(JSON.stringify({ written: 2 })),
    ]);
    const gw = new Gateway("http://p", "t", s.fetchFn);
    const r = await new AdminOps(
      gw,
      new PluggieBackend(gw),
      () => new Date("2026-12-23T00:00:00Z"),
    ).reindex();
    expect(r).toEqual({ indexed: 2, at: "2026-12-23T00:00:00.000Z" });
    expect(s.calls[1]?.url).toBe("http://p/api/v1/_svc/search/indexes/kb/documents");
  });
});
