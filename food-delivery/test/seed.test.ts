import { describe, expect, it } from "vitest";
import { z } from "zod";
import { parseEnv } from "../src/env.js";
import { ApiError, send } from "../src/http.js";
import { callTool } from "../src/mcp.js";
import { ALL_DISHES, CURRENCY } from "../src/data.js";
import { FEATURES, requestsFor } from "../src/requests.js";

const env = {
  PLUGGIE_URL: "http://localhost:3300/",
  PLUGGIE_TOKEN: "test-token",
  PLUGGIE_APP_ID: "app 1",
};

describe("parseEnv", () => {
  it("trims the url and defaults the environment", () => {
    expect(parseEnv(env)).toEqual({
      baseUrl: "http://localhost:3300",
      token: "test-token",
      appId: "app 1",
      environment: "dev",
    });
  });

  it("lists every problem", () => {
    expect(() => parseEnv({ PLUGGIE_URL: "nope" })).toThrow(/PLUGGIE_URL[\s\S]*PLUGGIE_TOKEN/);
  });
});

describe("requests", () => {
  const cfg = parseEnv(env);

  it("switches Content on before the services that need it", () => {
    expect(FEATURES[0]).toBe("content");
    const req = requestsFor(cfg, null).featureOn("geo");
    expect(req.method).toBe("PUT");
    expect(req.url).toBe(
      "http://localhost:3300/api/manage/v1/apps/app%201/environments/dev/features/geo",
    );
    expect(req.headers.authorization).toBe("Bearer test-token");
  });

  it("gateway calls use the minted token and refuse to run without one", () => {
    expect(() => requestsFor(cfg, null).uploadImage()).toThrow(/not minted/);
    const req = requestsFor(cfg, "minted").createFence();
    expect(req.url).toBe("http://localhost:3300/api/v1/_svc/geo/fences");
    expect(req.headers.authorization).toBe("Bearer minted");
  });

  it("names the price list's currency in capitals and Payments' in lowercase", () => {
    const r = requestsFor(cfg, "minted");
    expect(JSON.parse(r.createPriceList().body ?? "").currency).toBe(CURRENCY.toUpperCase());
    expect(JSON.parse(r.createPayment("o1", 100, "c").body ?? "")).toMatchObject({
      currency: "usd",
      method: "fake:ok",
      idempotencyKey: "burrow-o1",
    });
  });

  it("indexes and prices every dish", () => {
    const r = requestsFor(cfg, "minted");
    expect(JSON.parse(r.setPrices().body ?? "").entries).toHaveLength(ALL_DISHES.length);
  });

  it("writes Content entries as an MCP tool call", () => {
    const req = requestsFor(cfg, "minted").createEntry("orders", { total: 1 }, "k");
    expect(req.url).toBe("http://localhost:3300/api/mcp");
    expect(JSON.parse(req.body ?? "")).toMatchObject({
      method: "tools/call",
      params: { name: "create_entry", arguments: { collection: "orders", idempotencyKey: "k" } },
    });
  });

  it("triggers the job on the service-area fence and notifies dispatch", () => {
    const job = JSON.parse(requestsFor(cfg, "minted").createJob().body ?? "");
    expect(job.triggers[0]).toMatchObject({
      kind: "event",
      type: "geo.fence.entered",
      where: { fenceKey: "service-area" },
    });
    expect(job.action).toMatchObject({ service: "notify", operation: "send" });
  });
});

const fake = (status: number, body: unknown): typeof fetch =>
  (() =>
    Promise.resolve(
      new Response(typeof body === "string" ? body : JSON.stringify(body), { status }),
    )) as typeof fetch;

describe("send and callTool", () => {
  const req = requestsFor(parseEnv(env), "t").createEntry("orders", {});

  it("parses a good answer and fails on a refusal", async () => {
    await expect(send("s", req, z.object({ a: z.number() }), fake(200, { a: 1 }))).resolves.toEqual(
      { a: 1 },
    );
    await expect(send("s", req, z.unknown(), fake(409, "exists"))).rejects.toMatchObject({
      status: 409,
    });
    await expect(
      send("s", req, z.object({ a: z.number() }), fake(200, { a: "x" })),
    ).rejects.toThrow(/unexpected answer/);
  });

  it("waits out a rate limit and retries", async () => {
    let calls = 0;
    const waits: number[] = [];
    const flaky = (() => {
      calls++;
      return Promise.resolve(
        calls === 1
          ? new Response("retry after 2s", { status: 429 })
          : new Response("{}", { status: 200 }),
      );
    }) as typeof fetch;
    await send("s", req, z.unknown(), flaky, (ms) => {
      waits.push(ms);
      return Promise.resolve();
    });
    expect(calls).toBe(2);
    expect(waits).toEqual([3000]);
  });

  it("unwraps the tool's JSON and maps its refusal", async () => {
    const ok = { result: { content: [{ text: JSON.stringify({ id: "e1" }) }] } };
    await expect(callTool("t", req, z.object({ id: z.string() }), fake(200, ok))).resolves.toEqual({
      id: "e1",
    });
    const refused = { result: { isError: true, content: [{ text: "Error [E_CONFLICT]: nope" }] } };
    const err = await callTool("t", req, z.unknown(), fake(200, refused)).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 409 });
  });
});
