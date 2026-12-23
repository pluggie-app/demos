import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { applyConfig, loadConfig, type Sender } from "../src/apply.js";
import { bundleFile, bundleFunction } from "../src/bundle.js";
import { coreDocument, parseConfig } from "../src/config.js";
import { parseEnv } from "../src/env.js";
import { buildSeedPlan } from "../src/plan.js";
import { requestsFor } from "../src/requests.js";
import { Gateway, canDecide, digestCounts, isOverdue, can, type Fetch } from "../functions/_lib.ts";
import { dispatch, parseCall } from "../functions/api.ts";
import { handleEvent, parseEvent } from "../functions/hook.ts";
import { runDigest } from "../functions/digest.ts";
import { runOverdue } from "../functions/overdue.ts";
import { loadSeed } from "../functions/seed.ts";

const root = resolve(import.meta.dirname, "..");

/** An in-memory stand-in for the project: collections and the three services the functions call. */
function fakeProject() {
  const data: Record<string, Record<string, unknown>[]> = {};
  const calls: { method: string; path: string; body: unknown }[] = [];
  let n = 0;
  const fetchFn: Fetch = async (url, init) => {
    const path = url.replace("http://gw", "");
    const method = init?.method ?? "GET";
    const body = init?.body ? (JSON.parse(String(init.body)) as unknown) : undefined;
    calls.push({ method, path, body });
    const ok = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status });
    if (path.startsWith("/api/v1/_svc/")) return ok({ ok: true });
    const m = /^\/api\/v1\/([a-z_]+)(?:\/([^?]+))?/.exec(path);
    if (!m) return ok({}, 404);
    const [, collection = "", id] = m;
    const rows = (data[collection] ??= []);
    if (method === "GET") return ok({ data: rows, hasMore: false, nextCursor: null });
    if (method === "POST") {
      const row = { id: `${collection}-${++n}`, ...(body as object) };
      rows.push(row);
      return ok({ id: row.id }, 201);
    }
    const row = rows.find((r) => r.id === id);
    if (!row) return ok({}, 404);
    Object.assign(row, body);
    return ok({ id });
  };
  return { gw: new Gateway("http://gw", "tok", fetchFn), data, calls };
}

const staff = [
  { id: "s1", user_id: "amara", name: "Amara", role: "admin" },
  { id: "s2", user_id: "ben", name: "Ben", role: "manager" },
  { id: "s3", user_id: "chloe", name: "Chloe", role: "technician" },
];

describe("pluggie.yaml", () => {
  it("parses in full and every function source exists", () => {
    const cfg = loadConfig(root);
    expect(Object.keys(cfg.services)).toEqual([
      "jobs",
      "notify",
      "media",
      "scheduling",
      "subscriptions",
    ]);
    for (const f of Object.values(cfg.functions))
      expect(bundleFile(root, f.source).length).toBeGreaterThan(100);
  });

  it("names every collection and keeps the audit trail function-only", () => {
    const { collections } = loadConfig(root).content;
    expect(Object.keys(collections).sort()).toEqual([
      "approvals",
      "audit_log",
      "digests",
      "equipment",
      "inventory",
      "projects",
      "staff",
      "tasks",
    ]);
    for (const c of Object.values(collections))
      expect(c).toMatchObject({ access: { private: true } });
  });

  it("sends the core engine only the sections it accepts", () => {
    expect(Object.keys(coreDocument(loadConfig(root)))).toEqual(["version", "content"]);
  });

  it("rejects an unknown top-level key with its path", () => {
    expect(() =>
      parseConfig(readFileSync(resolve(root, "pluggie.yaml"), "utf8") + "bogus: 1\n"),
    ).toThrow(/bogus/);
  });

  it("uses snake_case field names, which the content engine requires", () => {
    const { collections } = loadConfig(root).content;
    for (const c of Object.values(collections)) {
      for (const f of (c as { fields: { name: string }[] }).fields)
        expect(f.name).toMatch(/^[a-z][a-z0-9_]*$/);
    }
  });
});

describe("bundleFunction", () => {
  it("inlines the lib and drops the import lines", () => {
    const out = bundleFunction(
      'import { a } from "./_lib.ts";\nimport type { B } from "./_lib.ts";\nexport default 1;\n',
      "export const a = 1;",
    );
    expect(out).not.toMatch(/_lib\.ts/);
    expect(out).toContain("export const a = 1;");
  });
});

describe("env and requests", () => {
  it("lists every problem", () => {
    expect(() => parseEnv({})).toThrow(/PLUGGIE_URL/);
  });

  it("targets the environment's management and gateway routes", () => {
    const r = requestsFor("https://x.test", "app 1", "dev");
    expect(r.manage.featureOn("t", "jobs").url).toBe(
      "https://x.test/api/manage/v1/apps/app%201/environments/dev/features/jobs",
    );
    expect(r.service.create("g", "notify", "/send", {}).url).toBe(
      "https://x.test/api/v1/_svc/notify/send",
    );
    expect(r.invoke("g", "team-ops-api", {}).url).toBe("https://x.test/api/v1/_fn/team-ops-api");
    expect(r.mcp("g", "delete_function", { name: "x" }).headers.accept).toContain(
      "text/event-stream",
    );
  });
});

describe("seed plan", () => {
  it("dates tasks around today so some are overdue", () => {
    const plan = buildSeedPlan(new Date("2026-12-23T10:00:00Z"));
    const tasks = plan.data.tasks as { due_date: string }[];
    expect(tasks.some((t) => t.due_date < "2026-12-23")).toBe(true);
    expect(tasks.some((t) => t.due_date > "2026-12-23")).toBe(true);
    expect(plan.shifts[0]).toMatchObject({
      resource: "crew-a",
      start: "2026-12-24T07:00:00Z",
      contact: { userId: "chloe" },
    });
    expect(plan.subscription.subject).toBe("workspace-team-ops");
  });
});

describe("applyConfig", () => {
  it("applies content through the config engine and the rest through service operations", async () => {
    const seen: string[] = [];
    const send: Sender = async (step, req, schema) => {
      seen.push(`${req.method} ${req.url.replace(/^.*\/(api\/)/, "$1")}`);
      if (step.startsWith("mint")) return schema.parse({ token: "g", info: { id: "tok1" } });
      if (step === "config plan") return schema.parse({ hash: "h".repeat(64), changes: [{}, {}] });
      if (step === "config apply") return schema.parse({ applied: [], failed: null });
      if (step.startsWith("function "))
        return schema.parse({ result: { content: [{ text: "ok" }] } });
      return schema.parse({});
    };
    const out = await applyConfig(
      loadConfig(root),
      root,
      { baseUrl: "https://x.test", token: "pat", appId: "a", environment: "dev" },
      send,
    );
    expect(out.contentChanges).toBe(2);
    expect(out.functions).toHaveLength(4);
    expect(out.upserted.jobs).toEqual(["daily-digest", "overdue-alerts"]);
    expect(seen).toContain("POST api/manage/v1/apps/a/environments/dev/config/apply");
    expect(seen.at(-1)).toMatch(/DELETE .*tokens\/tok1/);
  });

  it("stops with the engine's own message when a change fails", async () => {
    const send: Sender = async (step, _req, schema) => {
      if (step === "config plan") return schema.parse({ hash: "h" });
      if (step === "config apply")
        return schema.parse({
          applied: [],
          failed: {
            change: { kind: "content.collection", key: "staff" },
            code: "E_VALIDATION",
            message: "bad",
          },
        });
      return schema.parse({});
    };
    await expect(
      applyConfig(
        loadConfig(root),
        root,
        { baseUrl: "https://x.test", token: "p", appId: "a", environment: "dev" },
        send,
      ),
    ).rejects.toThrow(/content.collection staff \(E_VALIDATION\): bad/);
  });
});

describe("permissions", () => {
  it("lets a technician work own tasks but not create or decide", () => {
    expect(can("technician", "task.moveOwn")).toBe(true);
    expect(can("technician", "task.create")).toBe(false);
    expect(can("technician", "approval.decide")).toBe(false);
  });

  it("sends a large purchase to an admin", () => {
    expect(canDecide("manager", { kind: "purchase", amount: 400 })).toBe(true);
    expect(canDecide("manager", { kind: "purchase", amount: 900 })).toBe(false);
    expect(canDecide("admin", { kind: "purchase", amount: 900 })).toBe(true);
  });
});

describe("digest maths", () => {
  it("counts open, overdue, pending and low stock", () => {
    const tasks = [
      { id: "1", title: "a", state: "todo", due_date: "2026-12-01" },
      { id: "2", title: "b", state: "done", due_date: "2026-12-01" },
      { id: "3", title: "c", state: "review", due_date: "2027-01-01" },
    ];
    expect(isOverdue(tasks[0]!, "2026-12-23")).toBe(true);
    expect(isOverdue(tasks[1]!, "2026-12-23")).toBe(false);
    expect(
      digestCounts(
        tasks,
        [{ state: "pending" }, { state: "approved" }],
        [{ quantity: 1, reorder_level: 2 }],
        "2026-12-23",
      ),
    ).toEqual({ open: 2, overdue: 1, pending: 1, low_stock: 1 });
  });
});

describe("api function", () => {
  it("parses a call and refuses a malformed one", () => {
    expect(parseCall({ as: "ben", action: "me" })).toEqual({ as: "ben", action: "me", params: {} });
    expect(() => parseCall({ action: "me" })).toThrow(/as must be/);
  });

  it("refuses an unknown caller and an unknown action", async () => {
    const { gw, data } = fakeProject();
    data.staff = staff;
    await expect(dispatch(gw, { as: "nobody", action: "me", params: {} })).rejects.toThrow(
      /no staff member/,
    );
    await expect(dispatch(gw, { as: "ben", action: "nope", params: {} })).rejects.toThrow(
      /unknown action/,
    );
  });

  it("lets a manager create a task and audits it; a technician may not", async () => {
    const { gw, data } = fakeProject();
    data.staff = staff;
    const made = (await dispatch(gw, {
      as: "ben",
      action: "tasks.create",
      params: { title: "Fix pump", assignee: "chloe" },
    })) as { id: string };
    expect(data.tasks?.[0]).toMatchObject({ title: "Fix pump" });
    expect(data.audit_log?.[0]).toMatchObject({
      actor: "ben",
      action: "task.created",
      subject: `tasks:${made.id}`,
    });
    await expect(
      dispatch(gw, { as: "chloe", action: "tasks.create", params: { title: "x" } }),
    ).rejects.toThrow(/may not task.create/);
  });

  it("lets a technician move only their own task", async () => {
    const { gw, data } = fakeProject();
    data.staff = staff;
    data.tasks = [
      { id: "t1", title: "own", state: "todo", assignee: "chloe" },
      { id: "t2", title: "other", state: "todo", assignee: "ben" },
    ];
    await dispatch(gw, {
      as: "chloe",
      action: "tasks.move",
      params: { id: "t1", state: "in_progress" },
    });
    expect(data.tasks[0]?.state).toBe("in_progress");
    await expect(
      dispatch(gw, {
        as: "chloe",
        action: "tasks.move",
        params: { id: "t2", state: "in_progress" },
      }),
    ).rejects.toThrow(/may not task.moveAny/);
  });

  it("refuses self-approval, a technician deciding, and a second decision", async () => {
    const { gw, data } = fakeProject();
    data.staff = staff;
    data.approvals = [
      {
        id: "a1",
        kind: "purchase",
        summary: "Pump",
        amount: 100,
        state: "pending",
        requested_by: "ben",
      },
    ];
    await expect(
      dispatch(gw, {
        as: "ben",
        action: "approvals.decide",
        params: { id: "a1", decision: "approved" },
      }),
    ).rejects.toThrow(/your own request/);
    await expect(
      dispatch(gw, {
        as: "chloe",
        action: "approvals.decide",
        params: { id: "a1", decision: "approved" },
      }),
    ).rejects.toThrow(/may not decide/);
    await dispatch(gw, {
      as: "amara",
      action: "approvals.decide",
      params: { id: "a1", decision: "approved", note: "ok" },
    });
    expect(data.approvals[0]).toMatchObject({ state: "approved", decided_by: "amara" });
    await expect(
      dispatch(gw, {
        as: "amara",
        action: "approvals.decide",
        params: { id: "a1", decision: "rejected" },
      }),
    ).rejects.toThrow(/already approved/);
  });

  it("adjusts stock and refuses to go below zero", async () => {
    const { gw, data } = fakeProject();
    data.staff = staff;
    data.inventory = [{ id: "i1", sku: "VLV-15", quantity: 2, reorder_level: 5 }];
    expect(
      await dispatch(gw, {
        as: "chloe",
        action: "inventory.adjust",
        params: { sku: "VLV-15", delta: -1 },
      }),
    ).toEqual({ sku: "VLV-15", quantity: 1, low: true });
    await expect(
      dispatch(gw, {
        as: "chloe",
        action: "inventory.adjust",
        params: { sku: "VLV-15", delta: -5 },
      }),
    ).rejects.toThrow(/only 1/);
  });

  it("books a shift through Scheduling for a manager only", async () => {
    const { gw, data, calls } = fakeProject();
    data.staff = staff;
    await dispatch(gw, {
      as: "ben",
      action: "shifts.book",
      params: {
        crew: "crew-a",
        user_id: "chloe",
        start: "2026-12-24T07:00:00Z",
        end: "2026-12-24T11:00:00Z",
      },
    });
    expect(calls.find((c) => c.path.endsWith("/scheduling/bookings"))?.body).toMatchObject({
      resource: "crew-a",
      contact: { userId: "chloe" },
    });
    await expect(dispatch(gw, { as: "chloe", action: "shifts.book", params: {} })).rejects.toThrow(
      /may not shift.book/,
    );
  });

  it("shows a technician only their tasks, and the audit trail only to managers", async () => {
    const { gw, data } = fakeProject();
    data.staff = staff;
    data.tasks = [
      { id: "t1", title: "own", state: "todo", assignee: "chloe" },
      { id: "t2", title: "other", state: "todo", assignee: "ben" },
    ];
    const view = (await dispatch(gw, { as: "chloe", action: "overview", params: {} })) as {
      tasks: unknown[];
    };
    expect(view.tasks).toHaveLength(1);
    await expect(dispatch(gw, { as: "chloe", action: "audit.list", params: {} })).rejects.toThrow(
      /audit.read/,
    );
  });
});

describe("hook function", () => {
  const evt = (collection: string, event: string, id: string, d: Record<string, unknown>) =>
    parseEvent({ event, collection, entry: { id, data: d } });

  it("rejects a payload that is not an entry event", () => {
    expect(() => parseEvent({ nope: 1 })).toThrow(/not an entry event/);
  });

  it("notifies the assignee of a new task and meters the event", async () => {
    const { gw, calls } = fakeProject();
    await handleEvent(
      gw,
      evt("tasks", "entry.created", "t1", { title: "Fix", assignee: "chloe" }),
      "d1",
    );
    const sent = calls.filter((c) => c.path.endsWith("/notify/send"));
    expect(sent[0]?.body).toMatchObject({ template: "task-assigned", to: { userId: "chloe" } });
    expect(calls.at(-1)?.body).toMatchObject({ meter: "task_events", idempotencyKey: "event:d1" });
  });

  it("opens one sign-off request when a task needing approval reaches review", async () => {
    const { gw, data } = fakeProject();
    data.staff = staff;
    const review = evt("tasks", "entry.updated", "t1", {
      title: "Fit boiler",
      assignee: "chloe",
      state: "review",
      needs_approval: true,
    });
    await handleEvent(gw, review, "d1");
    await handleEvent(gw, review, "d2");
    expect(data.approvals).toHaveLength(1);
    expect(data.approvals?.[0]).toMatchObject({
      kind: "task_signoff",
      subject_ref: "tasks:t1",
      requested_by: "chloe",
    });
  });

  it("tells managers about a request, and the requester about the decision, then closes the task", async () => {
    const { gw, data, calls } = fakeProject();
    data.staff = staff;
    data.tasks = [{ id: "t1", title: "Fit boiler", state: "review" }];
    await handleEvent(
      gw,
      evt("approvals", "entry.created", "a1", { summary: "Sign off", requested_by: "chloe" }),
      "d1",
    );
    const toManagers = calls
      .filter((c) => (c.body as { template?: string })?.template === "approval-requested")
      .map((c) => (c.body as { to: { userId: string } }).to.userId);
    expect(toManagers).toEqual(["amara", "ben"]);
    await handleEvent(
      gw,
      evt("approvals", "entry.updated", "a1", {
        summary: "Sign off",
        requested_by: "chloe",
        state: "approved",
        subject_ref: "tasks:t1",
      }),
      "d2",
    );
    expect(
      calls.some((c) => (c.body as { template?: string })?.template === "approval-decided"),
    ).toBe(true);
    expect(data.tasks[0]?.state).toBe("done");
  });

  it("ignores other collections", async () => {
    const { gw } = fakeProject();
    expect(await handleEvent(gw, evt("projects", "entry.created", "p1", {}), "d")).toBe("ignored");
  });
});

describe("scheduled functions", () => {
  it("writes one digest per day and mails each manager and admin", async () => {
    const { gw, data, calls } = fakeProject();
    data.staff = staff;
    data.tasks = [{ id: "t1", title: "a", state: "todo", due_date: "2026-12-01" }];
    const out = await runDigest(gw, "2026-12-23");
    expect(out).toMatchObject({ recipients: 2, counts: { open: 1, overdue: 1 } });
    await runDigest(gw, "2026-12-23");
    expect(data.digests).toHaveLength(1);
    expect(
      calls.filter((c) => (c.body as { template?: string })?.template === "daily-digest"),
    ).toHaveLength(4);
  });

  it("alerts an overdue assignee once a day", async () => {
    const { gw, data } = fakeProject();
    data.tasks = [
      { id: "t1", title: "late", state: "todo", due_date: "2026-12-01", assignee: "chloe" },
      { id: "t2", title: "fine", state: "todo", due_date: "2027-01-01", assignee: "chloe" },
      { id: "t3", title: "done", state: "done", due_date: "2026-12-01", assignee: "chloe" },
    ];
    expect((await runOverdue(gw, "2026-12-23")).alerted).toEqual(["t1"]);
    expect((await runOverdue(gw, "2026-12-23")).alerted).toEqual([]);
  });
});

describe("seed function", () => {
  it("adds each record once and links tasks to their project", async () => {
    const { gw, data } = fakeProject();
    const body = {
      staff: [{ user_id: "ben", name: "Ben", role: "manager" }],
      projects: [{ name: "P1" }],
      inventory: [],
      equipment: [],
      tasks: [{ title: "T", project_name: "P1" }],
    };
    expect(await loadSeed(gw, body)).toMatchObject({ staff: 1, projects: 1, tasks: 1 });
    expect(await loadSeed(gw, body)).toMatchObject({ staff: 0, projects: 0, tasks: 0 });
    expect(data.tasks?.[0]).toMatchObject({ title: "T", project: data.projects?.[0]?.id });
  });
});
