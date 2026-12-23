import { describe, expect, it } from "vitest";
import { AdminOps } from "../src/agent/admin.js";
import { handle, slugify, type AppDeps } from "../src/agent/app.js";
import { Gateway } from "../src/agent/gateway.js";
import { ARTICLES, MemoryBackend } from "./memory.js";

function deps(): { deps: AppDeps; backend: MemoryBackend } {
  const backend = new MemoryBackend();
  backend.articles = ARTICLES;
  const gw = new Gateway("http://x", "t", async () => new Response("{}"));
  return {
    backend,
    deps: {
      backend,
      admin: new AdminOps(gw, backend),
      adminKey: "k".repeat(16),
      now: () => new Date("2026-12-23T12:00:00Z"),
    },
  };
}
const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(`http://app${path}`, { method: "POST", body: JSON.stringify(body), headers });

describe("app", () => {
  it("serves the pages", async () => {
    const { deps: d } = deps();
    expect(await (await handle(new Request("http://app/"), d)).text()).toContain(
      "How can we help?",
    );
    expect(await (await handle(new Request("http://app/admin"), d)).text()).toContain("Admin key");
  });
  it("runs a chat end to end", async () => {
    const { deps: d } = deps();
    const started = await handle(post("/api/conversations", { email: "ada@example.com" }), d);
    expect(started.status).toBe(201);
    const { id } = (await started.json()) as { id: string };
    const answered = await handle(
      post(`/api/conversations/${id}/messages`, { text: "How long does standard shipping take?" }),
      d,
    );
    const j = (await answered.json()) as { sources: string[] };
    expect(j.sources).toContain("shipping-times-and-costs");
    const thread = (await (
      await handle(new Request(`http://app/api/conversations/${id}/messages`), d)
    ).json()) as { messages: unknown[] };
    expect(thread.messages).toHaveLength(2);
  });
  it("validates input", async () => {
    const { deps: d } = deps();
    expect((await handle(post("/api/conversations", { email: "nope" }), d)).status).toBe(422);
    expect(
      (await handle(new Request("http://app/api/conversations/missing/messages"), d)).status,
    ).toBe(404);
    expect(
      (await handle(new Request("http://app/api/conversations", { method: "POST", body: "{" }), d))
        .status,
    ).toBe(400);
  });
  it("guards the admin API", async () => {
    const { deps: d } = deps();
    expect((await handle(new Request("http://app/api/admin/stats"), d)).status).toBe(401);
    expect(
      (
        await handle(
          new Request("http://app/api/admin/stats", { headers: { "x-admin-key": "wrong" } }),
          d,
        )
      ).status,
    ).toBe(401);
  });
  it("lets a person reply, which moves the conversation to handoff", async () => {
    const { deps: d, backend } = deps();
    const c = await backend.createConversation("ada@example.com");
    const key = { "x-admin-key": "k".repeat(16) };
    const r = await handle(
      post(`/api/admin/conversations/${c.id}/reply`, { agent: "Sam", text: "On it" }, key),
      d,
    );
    expect(r.status).toBe(200);
    expect(backend.conversations.get(c.id)).toMatchObject({ status: "handoff", assignedTo: "Sam" });
    expect(backend.messages[0]).toMatchObject({ role: "agent", body: "On it" });
  });
  it("answers 404 for unknown routes", async () => {
    expect((await handle(new Request("http://app/nope"), deps().deps)).status).toBe(404);
  });
});

describe("slugify", () => {
  it("makes a stable slug", () => expect(slugify("Returns & refunds!")).toBe("returns-refunds"));
});
