import { describe, expect, it } from "vitest";
import { assertSafePlan, overlay, parseConfigFile, parsePlan } from "../src/config.js";
import { COMPANIES, CONTACTS, DEALS, FOLLOWUPS, TEAM, isoDay } from "../src/data.js";
import { parseEnv, TURNSTILE_TEST_SECRET, TURNSTILE_TEST_SITE_KEY } from "../src/env.js";
import { buildToolCall } from "../src/http.js";
import { formSettings } from "../src/model.js";
import { digestJobSpec, envRequests, manageRequests } from "../src/requests.js";

const base = {
  PLUGGIE_URL: "https://pluggi.example/",
  PLUGGIE_TOKEN: "pat",
  PLUGGIE_APP_ID: "app-1",
};
const cfg = parseEnv(base);

describe("parseEnv", () => {
  it("trims the URL, defaults the environment and uses Cloudflare's test CAPTCHA keys", () => {
    expect(cfg.baseUrl).toBe("https://pluggi.example");
    expect(cfg.environment).toBe("production");
    expect(cfg.turnstileSiteKey).toBe(TURNSTILE_TEST_SITE_KEY);
    expect(cfg.turnstileSecret).toBe(TURNSTILE_TEST_SECRET);
    expect(cfg.workerUrl).toBeNull();
  });

  it("treats blank optional values as unset", () => {
    const c = parseEnv({ ...base, TURNSTILE_SITE_KEY: "", WORKER_URL: "", CRON_SECRET: "" });
    expect(c.turnstileSiteKey).toBe(TURNSTILE_TEST_SITE_KEY);
    expect(c.cronSecret).toBeNull();
  });

  it("lists every problem and requires the worker URL and secret together", () => {
    expect(() => parseEnv({})).toThrow(/PLUGGIE_URL[\s\S]*PLUGGIE_TOKEN[\s\S]*PLUGGIE_APP_ID/);
    expect(() => parseEnv({ ...base, WORKER_URL: "https://w.example" })).toThrow(/together/);
    const c = parseEnv({ ...base, WORKER_URL: "https://w.example/", CRON_SECRET: "x".repeat(16) });
    expect(c.workerUrl).toBe("https://w.example");
  });
});

describe("requests", () => {
  it("builds management calls on the environment path with the personal token", () => {
    const r = manageRequests(cfg).applyConfig({ a: 1 }, "h".repeat(64));
    expect(r.url).toBe(
      "https://pluggi.example/api/manage/v1/apps/app-1/environments/production/config/apply",
    );
    expect(r.headers.authorization).toBe("Bearer pat");
    expect(JSON.parse(r.body ?? "")).toEqual({
      document: { a: 1 },
      planHash: "h".repeat(64),
      confirm: false,
    });
  });

  it("builds a stateless MCP tool call", () => {
    const r = buildToolCall("https://p.example", "tok", "list_forms", {});
    expect(r.url).toBe("https://p.example/api/mcp");
    expect(r.headers.accept).toContain("application/json");
    expect(JSON.parse(r.body ?? "")).toMatchObject({
      method: "tools/call",
      params: { name: "list_forms" },
    });
  });

  it("creates a form by slug and updates it by id, always with full settings", () => {
    const r = envRequests(cfg, "tok");
    const made = JSON.parse(r.saveForm(null, "N", "s", {}, formSettings("ok")).body ?? "");
    expect(made.params.arguments).toMatchObject({ slug: "s", name: "N" });
    expect(made.params.arguments.id).toBeUndefined();
    const updated = JSON.parse(r.saveForm("f1", "N", "s", {}, formSettings("ok")).body ?? "");
    expect(updated.params.arguments).toMatchObject({ id: "f1" });
    expect(updated.params.arguments.settings).toEqual({
      captcha: { mode: "own", provider: "turnstile" },
      rateLimitPerMinute: 10,
      onSuccess: { kind: "message", message: "ok" },
    });
  });

  it("links the lead form to the CRM and creates a deal per lead", () => {
    const body = JSON.parse(envRequests(cfg, "tok").linkLeadForm("f1").body ?? "");
    expect(body.params.arguments).toMatchObject({
      formId: "f1",
      createDeal: true,
      emailField: "email",
    });
  });

  it("patches the booking resource with a reminder template through the gateway", () => {
    const r = envRequests(cfg, "tok").setReminders();
    expect(r.method).toBe("PATCH");
    expect(r.url).toBe("https://pluggi.example/api/v1/_svc/scheduling/resources/sales-call");
  });

  it("calls the web app weekday mornings with the shared secret", () => {
    const job = digestJobSpec("https://w.example", "s".repeat(16));
    expect(job.triggers[0]).toMatchObject({ cron: "0 8 * * 1-5" });
    expect(job.action).toMatchObject({
      url: "https://w.example/hooks/followups",
      headers: { "x-cron-secret": "s".repeat(16) },
    });
  });
});

const FILE = `
version: 1
content:
  version: 1
  collections:
    team_members:
      displayName: Team
      fields: []
`;

describe("config", () => {
  it("reads pluggie.yaml and rejects another shape", () => {
    expect(parseConfigFile(FILE).content.collections).toHaveProperty("team_members");
    expect(() => parseConfigFile("version: 2")).toThrow(/not a valid config/);
  });

  it("lays the file's collections over the export and keeps the plugins' own", () => {
    const exported = {
      version: 1,
      content: { version: 1, collections: { pluggie_crm_deals: { fields: [1] } } },
    };
    const merged = overlay(exported, parseConfigFile(FILE));
    expect(Object.keys(merged.content.collections).sort()).toEqual([
      "pluggie_crm_deals",
      "team_members",
    ]);
  });

  it("refuses a plan that removes or destroys anything", () => {
    const plan = (op: string, destructive: boolean) =>
      parsePlan({
        changes: [{ kind: "content.collection", key: "x", op, destructive }],
        hash: "a".repeat(64),
        identical: false,
        requiresConfirmation: false,
      });
    expect(() => assertSafePlan(plan("create", false))).not.toThrow();
    expect(() => assertSafePlan(plan("delete", false))).toThrow(
      /remove or destroy.*delete content.collection x/,
    );
    expect(() => assertSafePlan(plan("update", true))).toThrow(/destroy/);
  });
});

describe("seed data", () => {
  it("only refers to records it defines", () => {
    const companies = new Set(COMPANIES.map((c) => c.name));
    const emails = new Set(CONTACTS.map((c) => c.email));
    const deals = new Set(DEALS.map((d) => d.title));
    for (const c of CONTACTS) expect(companies.has(c.company)).toBe(true);
    for (const d of DEALS) expect(emails.has(d.contact)).toBe(true);
    for (const f of FOLLOWUPS) expect(deals.has(f.deal)).toBe(true);
    const owners = new Set(TEAM.map((t) => t.email));
    for (const f of FOLLOWUPS) expect(owners.has(f.owner)).toBe(true);
  });

  it("covers every pipeline stage and every role, with one follow-up already overdue", () => {
    expect(new Set(DEALS.map((d) => d.stage))).toEqual(
      new Set(["new", "qualified", "proposal", "won", "lost"]),
    );
    expect(new Set(TEAM.map((t) => t.role))).toEqual(
      new Set(["admin", "manager", "rep", "viewer"]),
    );
    expect(FOLLOWUPS.some((f) => f.inDays < 0)).toBe(true);
  });

  it("dates follow-ups relative to the run", () => {
    expect(isoDay(new Date("2026-12-23T10:00:00Z"), -2)).toBe("2026-12-21");
  });
});
