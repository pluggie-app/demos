import { describe, expect, it } from "vitest";
import { createApp, followupDigest } from "../src/app";
import { crm } from "../src/crm";
import { ACTIONS, ROLES, can } from "../src/permissions";
import { issue, verify } from "../src/session";

const env = {
  PLUGGIE_API_URL: "https://pluggie.test",
  PLUGGIE_TOKEN: "tok",
  PLUGGIE_ENVIRONMENT_ID: "env-1",
  SESSION_SECRET: "s".repeat(32),
  TURNSTILE_SECRET: "t",
  CRON_SECRET: "c".repeat(16),
};

type Handler = (tool: string, args: Record<string, unknown>) => unknown;
/** A fake Pluggie: answers MCP tool calls from `handler` and records them. */
function fake(handler: Handler) {
  const calls: { tool: string; args: Record<string, unknown> }[] = [];
  const fetchFn = async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    if (url.pathname === "/api/mcp") {
      const rpc = (await request.json()) as {
        params: { name: string; arguments: Record<string, unknown> };
      };
      calls.push({ tool: rpc.params.name, args: rpc.params.arguments });
      return Response.json({
        jsonrpc: "2.0",
        id: 1,
        result: {
          content: [
            { type: "text", text: JSON.stringify(handler(rpc.params.name, rpc.params.arguments)) },
          ],
        },
      });
    }
    return Response.json({ error: `unexpected ${url.pathname}`, code: "E_TEST" }, { status: 500 });
  };
  return { calls, fetchFn, app: createApp({ fetch: fetchFn }) };
}

const member = (role: string) => ({
  entries: [{ id: "m1", data: { email: "p@hearth.example", name: "Priya", role } }],
});
const cookie = async () => `hearth_session=${await issue(env.SESSION_SECRET, "p@hearth.example")}`;

describe("permissions", () => {
  it("grants each role a strict superset of the one below", () => {
    const granted = (r: (typeof ROLES)[number]) => ACTIONS.filter((a) => can(r, a));
    expect(granted("viewer")).toEqual(["read"]);
    expect(granted("rep")).toEqual(["read", "write", "move_deal"]);
    expect(granted("manager")).toEqual(["read", "write", "move_deal", "delete"]);
    expect(granted("admin")).toEqual([...ACTIONS]);
  });
});

describe("session cookie", () => {
  it("round-trips an email and rejects a tampered or missing value", async () => {
    const v = await issue("k".repeat(32), "a@b.example");
    expect(await verify("k".repeat(32), v)).toBe("a@b.example");
    expect(await verify("k".repeat(32), v.slice(0, -1) + (v.endsWith("0") ? "1" : "0"))).toBeNull();
    expect(await verify("other".repeat(8), v)).toBeNull();
    expect(await verify("k".repeat(32), undefined)).toBeNull();
    expect(await verify("k".repeat(32), "nodot")).toBeNull();
  });
});

describe("app", () => {
  it("serves the page and keeps the data API behind sign-in", async () => {
    const { app } = fake(() => ({}));
    const page = await app.fetch(new Request("https://x.test/"), env);
    expect(page.headers.get("content-type")).toContain("text/html");
    const res = await app.fetch(new Request("https://x.test/api/pipeline"), env);
    expect(res.status).toBe(401);
    expect(((await res.json()) as { code: string }).code).toBe("E_AUTH");
  });

  it("lets a viewer read but not move a deal, and a rep move one", async () => {
    for (const [role, status] of [
      ["viewer", 403],
      ["rep", 200],
    ] as const) {
      const { app, calls } = fake((tool) =>
        tool === "query_entries" ? member(role) : { id: "d1" },
      );
      const res = await app.fetch(
        new Request("https://x.test/api/deals/d1/stage", {
          method: "POST",
          headers: { cookie: await cookie() },
          body: JSON.stringify({ stage: "won" }),
        }),
        env,
      );
      expect(res.status).toBe(status);
      expect(calls.some((c) => c.tool === "save_crm_deal")).toBe(role === "rep");
    }
  });

  it("only an admin can change a role", async () => {
    const { app } = fake((tool) => (tool === "query_entries" ? member("manager") : {}));
    const res = await app.fetch(
      new Request("https://x.test/api/team/m1", {
        method: "PUT",
        headers: { cookie: await cookie() },
        body: JSON.stringify({ role: "admin" }),
      }),
      env,
    );
    expect(res.status).toBe(403);
  });

  it("rejects a booking whose CAPTCHA fails before touching Pluggie", async () => {
    const { app, calls } = fake(() => ({}));
    const original = globalThis.fetch;
    globalThis.fetch = (async () => Response.json({ success: false })) as typeof fetch;
    try {
      const res = await app.fetch(
        new Request("https://x.test/api/book", {
          method: "POST",
          body: JSON.stringify({
            name: "A",
            email: "a@b.example",
            start: "2026-12-28T10:00:00Z",
            end: "2026-12-28T10:30:00Z",
            captchaToken: "bad",
          }),
        }),
        env,
      );
      expect(res.status).toBe(400);
      expect(((await res.json()) as { code: string }).code).toBe("E_CAPTCHA");
      expect(calls).toHaveLength(0);
    } finally {
      globalThis.fetch = original;
    }
  });

  it("puts the meeting note on the contact's open deal and reads a null deal value as 0", async () => {
    const f = fake((tool) => {
      if (tool === "get_booking_availability")
        return { slots: [{ start: "2026-12-28T10:00:00.000Z", end: "2026-12-28T10:30:00.000Z" }] };
      if (tool === "list_crm_contacts")
        return {
          contacts: [
            {
              id: "c1",
              name: "Rosa",
              email: "rosa@x.example",
              phone: null,
              companyId: null,
              lifecycle: "lead",
            },
          ],
        };
      if (tool === "list_crm_deals")
        return {
          deals: [
            {
              id: "d1",
              title: "Rosa: Contact sales",
              stage: "new",
              value: null,
              contactId: "c1",
              companyId: null,
            },
          ],
        };
      return { id: "n1" };
    });
    const app = createApp({
      fetch: (r: Request) =>
        new URL(r.url).pathname === "/api/mcp"
          ? f.fetchFn(r)
          : Promise.resolve(
              Response.json({ booking: { id: "b1" }, created: true }, { status: 201 }),
            ),
    });
    const original = globalThis.fetch;
    globalThis.fetch = (async () => Response.json({ success: true })) as typeof fetch;
    try {
      const res = await app.fetch(
        new Request("https://x.test/api/book", {
          method: "POST",
          body: JSON.stringify({
            name: "Rosa",
            email: "rosa@x.example",
            start: "2026-12-28T10:00:00.000Z",
            end: "2026-12-28T10:30:00.000Z",
            captchaToken: "ok",
          }),
        }),
        env,
      );
      expect(res.status).toBe(201);
      expect(f.calls.find((c) => c.tool === "add_crm_note")?.args).toMatchObject({
        dealId: "d1",
        kind: "meeting",
      });
    } finally {
      globalThis.fetch = original;
    }
  });

  it("refuses the follow-up hook without the cron secret", async () => {
    const { app } = fake(() => ({}));
    const res = await app.fetch(
      new Request("https://x.test/hooks/followups", { method: "POST" }),
      env,
    );
    expect(res.status).toBe(401);
  });

  it("answers validation errors in Pluggie's error shape", async () => {
    const { app } = fake((tool) => (tool === "query_entries" ? member("admin") : {}));
    const res = await app.fetch(
      new Request("https://x.test/api/deals", {
        method: "POST",
        headers: { cookie: await cookie() },
        body: "{}",
      }),
      env,
    );
    expect(res.status).toBe(400);
    expect(((await res.json()) as { code: string }).code).toBe("E_VALIDATION");
  });
});

describe("followupDigest", () => {
  it("notifies the owner of each due open follow-up once per day", async () => {
    const { calls, fetchFn } = fake((tool) => {
      if (tool === "query_entries") {
        return {
          entries: [
            {
              id: "f1",
              data: {
                deal_id: "d1",
                title: "Chase",
                due_at: "2026-12-21T00:00:00.000Z",
                status: "open",
                owner_email: "p@hearth.example",
              },
            },
            {
              id: "f2",
              data: {
                deal_id: "d1",
                title: "Later",
                due_at: "2026-12-30T00:00:00.000Z",
                status: "open",
                owner_email: "p@hearth.example",
              },
            },
          ],
        };
      }
      if (tool === "list_crm_deals")
        return {
          deals: [
            {
              id: "d1",
              title: "Northwind",
              stage: "new",
              value: 1,
              contactId: null,
              companyId: null,
            },
          ],
        };
      return {};
    });
    const data = crm({ baseUrl: "https://pluggie.test", token: "t", fetch: fetchFn });
    expect(await followupDigest(data, new Date("2026-12-23T08:00:00Z"))).toEqual({ due: 1 });
    const sent = calls.filter((c) => c.tool === "notify_send");
    expect(sent).toHaveLength(1);
    expect(sent[0]?.args).toMatchObject({
      template: "followup-due",
      to: { userId: "p@hearth.example" },
      variables: { deal: "Northwind", title: "Chase" },
      idempotencyKey: "followup:f1:2026-12-23",
    });
  });
});
