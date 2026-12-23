import { afterEach, describe, expect, it, vi } from "vitest";
import { handle, paramsFor } from "../web/src/app.js";
import { page } from "../web/src/view.js";

const env = { PLUGGIE_API_URL: "https://p.test", PLUGGIE_TOKEN: "tok" };
const req = (path: string, init?: RequestInit) => new Request(`https://app.test${path}`, init);

const overview = {
  me: { user_id: "ben", name: "Ben", role: "manager" },
  counts: { open: 3, overdue: 1, pending: 1, low_stock: 0 },
  tasks: [
    { id: "t1", title: "<b>Fix</b>", state: "review", assignee: "chloe", due_date: "2026-12-24" },
  ],
  approvals: [
    {
      id: "a1",
      kind: "purchase",
      summary: "Pump",
      amount: 120,
      state: "pending",
      requested_by: "chloe",
      canDecide: true,
    },
  ],
  inventory: [{ sku: "V1", name: "Valve", quantity: 1, reorder_level: 2 }],
  assets: [{ tag: "E1", name: "Van", status: "available" }],
};

afterEach(() => vi.unstubAllGlobals());

describe("form mapping", () => {
  it("keeps only the fields an action names and types numbers and checkboxes", () => {
    const form = new FormData();
    form.set("sku", "V1");
    form.set("delta", "-1");
    form.set("evil", "x");
    expect(paramsFor("inventory.adjust", form)).toEqual({ sku: "V1", delta: -1 });
    const create = new FormData();
    create.set("title", "T");
    create.set("needs_approval", "on");
    expect(paramsFor("tasks.create", create)).toEqual({ title: "T", needs_approval: true });
  });
});

describe("page", () => {
  it("escapes data and offers only what the caller may do", () => {
    const html = page({
      as: "ben",
      flash: { done: null, error: null },
      data: overview,
      inbox: { items: [{ title: "Hi" }] },
      audit: [],
    });
    expect(html).toContain("&lt;b&gt;Fix&lt;/b&gt;");
    expect(html).toContain("Approve");
    expect(html).toContain("Audit trail");
  });

  it("hides the audit trail and creation from a technician", () => {
    const tech = { ...overview, me: { user_id: "chloe", name: "Chloe", role: "technician" } };
    const html = page({ as: "chloe", flash: { done: null, error: null }, data: tech });
    expect(html).not.toContain("Audit trail");
    expect(html).not.toContain("tasks.create");
  });
});

describe("handle", () => {
  it("refuses to run unconfigured", async () => {
    expect((await handle(req("/"), {})).status).toBe(503);
  });

  it("shows the person picker before anyone is chosen", async () => {
    const res = await handle(req("/"), env);
    expect(await res.text()).toContain("Choose");
  });

  it("sets the persona cookie and rejects a malformed one", async () => {
    const ok = await handle(
      req("/as", { method: "POST", body: new URLSearchParams({ as: "ben" }) }),
      env,
    );
    expect(ok.headers.get("set-cookie")).toContain("as=ben");
    const bad = await handle(
      req("/as", { method: "POST", body: new URLSearchParams({ as: "Ben; x" }) }),
      env,
    );
    expect(bad.status).toBe(400);
  });

  it("calls the backend function as the chosen person and rejects an unknown action", async () => {
    const fetchMock = vi.fn(async (input: string | Request, init?: RequestInit) => {
      // The starter-kit client sends a Request (the inbox); the function call sends a URL and a body.
      if (typeof input !== "string") {
        return new Response(JSON.stringify({ items: [], nextCursor: null, unread: 0 }), {
          status: 200,
        });
      }
      const { action } = JSON.parse(String(init?.body)) as { action: string };
      return new Response(JSON.stringify(action === "overview" ? overview : []), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const res = await handle(req("/", { headers: { cookie: "as=ben" } }), env);
    expect(res.status).toBe(200);
    expect(fetchMock.mock.calls[0]?.[0]).toBe("https://p.test/api/v1/_fn/team-ops-api");
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toMatchObject({ as: "ben" });
    const unknown = await handle(
      req("/act", {
        method: "POST",
        headers: { cookie: "as=ben" },
        body: new URLSearchParams({ action: "audit.wipe" }),
      }),
      env,
    );
    expect(unknown.status).toBe(400);
  });

  it("turns a refused action into a flash message", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: "a technician may not task.create" }), {
            status: 403,
          }),
      ),
    );
    const res = await handle(
      req("/act", {
        method: "POST",
        headers: { cookie: "as=chloe" },
        body: new URLSearchParams({ action: "tasks.create", title: "x" }),
      }),
      env,
    );
    expect(res.status).toBe(303);
    expect(decodeURIComponent(res.headers.get("location") ?? "")).toContain("may not task.create");
  });
});
