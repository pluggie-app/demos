import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { parseServerEnv } from "../src/env.js";

const cfg = parseServerEnv({
  PLUGGIE_URL: "http://pluggie.test",
  PLUGGIE_APP_ID: "app1",
  PLUGGIE_API_KEY: "key-secret",
  GUILD_ID: "g1",
});

interface Seen {
  method: string;
  path: string;
  auth: string | null;
  body: unknown;
}

function fakeGateway(over: Record<string, () => Response> = {}) {
  const seen: Seen[] = [];
  let offset = 10;
  const fetchFn: typeof fetch = async (input, init) => {
    const url = new URL(
      typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
    );
    const path = url.pathname.replace("/api/v1/_svc/realtime", "");
    const method = init?.method ?? "GET";
    seen.push({
      method,
      path,
      auth: new Headers(init?.headers).get("authorization"),
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    });
    const key = `${method} ${path}`;
    const custom = over[key];
    if (custom) return custom();
    const json = (data: unknown) => Response.json(data);
    if (key === "POST /publish") return json({ offset: offset++, epoch: "e" });
    if (key === "POST /tokens/connect") return json({ token: "conn-token", url: "wss://rt.test" });
    if (key === "GET /rooms/g1/members")
      return json({ items: [{ userId: "ada" }, { userId: "grace" }], nextCursor: null });
    if (key === "GET /rooms/g1/receipts")
      return json({ items: [{ userId: "grace", offset: 11 }], nextCursor: null, unread: 0 });
    return json({});
  };
  return { fetchFn, seen };
}

const servers: Server[] = [];
afterEach(() => {
  for (const s of servers.splice(0)) s.close();
});

async function start(over: Record<string, () => Response> = {}) {
  const gateway = fakeGateway(over);
  const files = new Map([
    ["index.html", Buffer.from("<html>")],
    ["app.js", Buffer.from("export {}")],
  ]);
  const handler = createApp({
    cfg,
    fetchFn: gateway.fetchFn,
    now: () => new Date("2026-12-24T10:00:00Z"),
    newId: (() => {
      let n = 0;
      return () => `id-${++n}`;
    })(),
    readPublic: async (name) => {
      const file = files.get(name);
      if (!file) throw new Error("missing file");
      return file;
    },
  });
  const server = createServer(handler);
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  let cookie = "";
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(base + path, {
      method,
      headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), cookie },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = res.headers.get("set-cookie");
    if (set) cookie = set.split(";")[0] ?? "";
    return { status: res.status, text: await res.text(), headers: res.headers };
  };
  const json = async (method: string, path: string, body?: unknown) => {
    const r = await call(method, path, body);
    return { status: r.status, body: JSON.parse(r.text) as Record<string, unknown> };
  };
  return { call, json, seen: gateway.seen };
}

describe("guild backend", () => {
  it("serves the page and the bundle, and 404s anything else", async () => {
    const app = await start();
    expect((await app.call("GET", "/")).text).toBe("<html>");
    expect((await app.call("GET", "/app.js")).headers.get("content-type")).toContain("javascript");
    expect((await app.json("GET", "/nope")).status).toBe(404);
  });

  it("refuses everything but login without a session", async () => {
    const app = await start();
    for (const [m, p] of [
      ["GET", "/api/state"],
      ["GET", "/api/token"],
      ["POST", "/api/typing"],
    ] as const) {
      expect((await app.json(m, p)).status).toBe(401);
    }
  });

  it("logs in as a member of the room and refuses a bad name or body", async () => {
    const app = await start();
    expect((await app.json("POST", "/api/login", { name: "Not Valid!" })).status).toBe(400);
    expect((await app.call("POST", "/api/login")).status).toBe(400);
    const ok = await app.json("POST", "/api/login", { name: "ada" });
    expect(ok.body).toEqual({ user: "ada" });
    expect(app.seen.at(-1)).toMatchObject({
      path: "/rooms/g1/members",
      body: { userIds: ["ada"] },
    });
  });

  it("rejects a body that is not JSON or is too large", async () => {
    const app = await start();
    expect((await app.call("POST", "/api/login")).status).toBe(400);
    const big = await app.call("POST", "/api/login", { name: "ada", pad: "x".repeat(20_000) });
    expect(big.status).toBe(413);
  });

  it("hands the browser a connection token, minted with the key only on the server", async () => {
    const app = await start();
    await app.json("POST", "/api/login", { name: "ada" });
    const token = await app.json("GET", "/api/token");
    expect(token.body).toEqual({ token: "conn-token", url: "wss://rt.test" });
    const minted = app.seen.find((s) => s.path === "/tokens/connect");
    expect(minted).toMatchObject({ auth: "Bearer key-secret", body: { userId: "ada" } });
    expect(JSON.stringify(token.body)).not.toContain("key-secret");
  });

  it("publishes a message to the room and keeps it with its offset", async () => {
    const app = await start();
    await app.json("POST", "/api/login", { name: "ada" });
    const sent = await app.json("POST", "/api/messages", { channel: "general", text: "  hello  " });
    expect(sent.body).toMatchObject({
      channel: "general",
      author: "ada",
      text: "hello",
      offset: 10,
    });
    expect(app.seen.find((s) => s.path === "/publish")?.body).toMatchObject({
      channel: "_room:g1",
      data: { type: "message", channel: "general", author: "ada", text: "hello" },
    });
    const state = await app.json("GET", "/api/state");
    expect(state.body).toMatchObject({
      user: "ada",
      members: ["ada", "grace"],
      receipts: [{ userId: "grace", offset: 11 }],
      messages: [{ text: "hello", offset: 10 }],
      guild: { room: "_room:g1", announce: "announce:all" },
    });
    expect((await app.json("POST", "/api/messages", { channel: "nope", text: "x" })).status).toBe(
      400,
    );
    expect(
      (await app.json("POST", "/api/messages", { channel: "general", text: "  " })).status,
    ).toBe(400);
  });

  it("caps the stored messages", async () => {
    const app = await start();
    await app.json("POST", "/api/login", { name: "ada" });
    for (let i = 0; i < 503; i += 1)
      await app.json("POST", "/api/messages", { channel: "general", text: `m${i}` });
    const state = (await app.json("GET", "/api/state")).body as { messages: { text: string }[] };
    expect(state.messages).toHaveLength(500);
    expect(state.messages[0]?.text).toBe("m3");
  });

  it("forwards typing, read position and announcements for the signed-in user", async () => {
    const app = await start();
    await app.json("POST", "/api/login", { name: "grace" });
    await app.json("POST", "/api/typing");
    await app.json("POST", "/api/read", { offset: 12 });
    await app.json("POST", "/api/announce", { text: "  standup  " });
    expect(app.seen.find((s) => s.path === "/rooms/g1/typing")?.body).toEqual({ userId: "grace" });
    expect(app.seen.find((s) => s.path === "/rooms/g1/read")?.body).toEqual({
      userId: "grace",
      offset: 12,
    });
    expect(app.seen.filter((s) => s.path === "/publish").at(-1)?.body).toEqual({
      channel: "announce:all",
      data: { type: "announce", author: "grace", text: "standup", at: "2026-12-24T10:00:00.000Z" },
    });
    expect((await app.json("POST", "/api/read", { offset: -1 })).status).toBe(400);
  });

  it("answers 502 when Pluggie refuses and 500 on anything else", async () => {
    const refused = await start({ "POST /publish": () => new Response("no", { status: 403 }) });
    await refused.json("POST", "/api/login", { name: "ada" });
    const res = await refused.json("POST", "/api/messages", { channel: "general", text: "x" });
    expect(res.status).toBe(502);
    expect(String(res.body.error)).toContain("realtime.publish refused (403)");
    const odd = await start({ "POST /publish": () => Response.json({ nothing: true }) });
    await odd.json("POST", "/api/login", { name: "ada" });
    expect(
      (await odd.json("POST", "/api/messages", { channel: "general", text: "x" })).status,
    ).toBe(500);
  });
});
