import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { parseSeedEnv, parseServerEnv } from "../src/env.js";
import { ApiError, buildRequest } from "../src/http.js";
import { manageRequests, realtimeRequests } from "../src/requests.js";
import { seed, type Sender } from "../src/seed.js";

const env = {
  PLUGGIE_URL: "http://pluggie.test/",
  PLUGGIE_APP_ID: "app 1",
  PLUGGIE_ENVIRONMENT: "dev",
  PLUGGIE_TOKEN: "mgmt-secret",
  GUILD_ID: "g1",
};
const document: unknown = parse(readFileSync(new URL("../pluggie.yaml", import.meta.url), "utf8"));

function runner(fail: Record<string, Error> = {}) {
  const steps: { step: string; url: string; method: string; body: unknown }[] = [];
  const send: Sender = async (step, req, schema) => {
    steps.push({ step, url: req.url, method: req.method, body: req.body && JSON.parse(req.body) });
    const failure = fail[step];
    if (failure) throw failure;
    const answers: Record<string, unknown> = {
      "config plan": { hash: "h1" },
      "config apply": { applied: [] },
      "environmentTokens.create": { token: "env-secret", info: { id: "tok1" } },
    };
    return schema.parse(answers[step] ?? {});
  };
  return { send, steps };
}

describe("seed", () => {
  it("turns Realtime on, applies pluggie.yaml, builds the room and revokes its token", async () => {
    const { send, steps } = runner();
    const lines: string[] = [];
    await seed(env, document, send, (l) => lines.push(l));
    expect(steps.map((s) => s.step)).toEqual([
      "features.on realtime",
      "config plan",
      "config apply",
      "environmentTokens.create",
      "rooms.create",
      "rooms.members.add",
      "environmentTokens.revoke",
    ]);
    expect(steps[0]?.url).toBe(
      "http://pluggie.test/api/manage/v1/apps/app%201/environments/dev/features/realtime",
    );
    expect(steps[2]?.body).toEqual({ document, planHash: "h1", confirm: true });
    expect(steps[4]).toMatchObject({ method: "POST", body: { id: "g1", kind: "small" } });
    expect(steps[6]?.url).toMatch(/\/tokens\/tok1$/);
    expect(lines.at(-2)).toBe("seed token revoked");
    expect(JSON.stringify([steps, lines])).not.toContain("env-secret");
  });

  it("keeps going when the room exists, and still revokes when a step fails", async () => {
    const exists = runner({ "rooms.create": new ApiError("rooms.create", 409, "exists") });
    await seed(env, document, exists.send);
    expect(exists.steps.at(-2)?.step).toBe("rooms.members.add");
    const broken = runner({ "rooms.members.add": new Error("down") });
    await expect(seed(env, document, broken.send)).rejects.toThrow("down");
    expect(broken.steps.at(-1)?.step).toBe("environmentTokens.revoke");
    const other = runner({ "rooms.create": new Error("boom") });
    await expect(seed(env, document, other.send)).rejects.toThrow("boom");
  });

  it("stops when the config apply fails", async () => {
    const send: Sender = async (step, _req, schema) =>
      schema.parse(
        step === "config plan"
          ? { hash: "h" }
          : step === "config apply"
            ? { failed: { code: "E_X", message: "bad" } }
            : {},
      );
    await expect(seed(env, document, send)).rejects.toThrow("config apply stopped (E_X): bad");
  });

  it("declares the announce namespace in pluggie.yaml", () => {
    expect(document).toMatchObject({
      realtime: { namespaces: { announce: { access: "public", history: "long" } } },
    });
  });
});

describe("env and requests", () => {
  it("parses the environments and lists every problem", () => {
    expect(parseSeedEnv(env)).toMatchObject({
      baseUrl: "http://pluggie.test",
      token: "mgmt-secret",
    });
    expect(parseServerEnv({ ...env, PLUGGIE_API_KEY: "k", PORT: "4000" })).toMatchObject({
      apiKey: "k",
      port: 4000,
      guildId: "g1",
    });
    expect(() => parseServerEnv({})).toThrow(/PLUGGIE_URL[\s\S]*PLUGGIE_API_KEY/);
    expect(parseServerEnv({ ...env, PLUGGIE_API_KEY: "k", GUILD_ID: undefined }).guildId).toBe(
      "guild-demo",
    );
  });

  it("builds gateway requests with the room in the path", () => {
    const rt = realtimeRequests(parseSeedEnv(env), "t");
    expect(rt.receipts()).toMatchObject({
      method: "GET",
      url: "http://pluggie.test/api/v1/_svc/realtime/rooms/g1/receipts",
    });
    expect(rt.read("ada", 4).body).toBe('{"userId":"ada","offset":4}');
    expect(rt.typing("ada").headers.authorization).toBe("Bearer t");
    expect(rt.listMembers().body).toBeUndefined();
    expect(manageRequests(parseSeedEnv(env), "m").mintToken().body).toContain("demo-guild-seed");
    expect(buildRequest("GET", "http://x", "t").headers).toEqual({ authorization: "Bearer t" });
  });
});
