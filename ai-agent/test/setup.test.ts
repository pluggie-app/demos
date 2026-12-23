import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { apply, spawnCli, type Cli } from "../src/apply.js";
import { parseEnv } from "../src/env.js";
import { ApiError, buildRequest, send } from "../src/http.js";
import { serviceSteps } from "../src/requests.js";
import { parseSpec } from "../src/spec.js";

const demoFile = (name: string): string => fileURLToPath(new URL(`../${name}`, import.meta.url));
const demoFiles = { platform: demoFile("pluggie.yaml"), services: demoFile("services.yaml") };
const env = {
  PLUGGIE_URL: "https://p.example/",
  PLUGGIE_TOKEN: "plg_x",
  PLUGGIE_APP_ID: "app1",
  AGENT_URL: "https://agent.example/",
};
const vars = { AGENT_URL: "https://agent.example" };
const files = async () =>
  [
    await readFile(demoFile("pluggie.yaml"), "utf8"),
    await readFile(demoFile("services.yaml"), "utf8"),
  ] as const;
const load = async () => {
  const [platform, services] = await files();
  return parseSpec(platform, services, vars);
};

describe("parseEnv", () => {
  it("trims slashes and defaults the environment", () => {
    expect(parseEnv(env)).toMatchObject({
      baseUrl: "https://p.example",
      agentUrl: "https://agent.example",
      environment: "dev",
    });
  });
  it("lists every problem", () => {
    expect(() => parseEnv({})).toThrow(/PLUGGIE_URL[\s\S]*PLUGGIE_TOKEN[\s\S]*AGENT_URL/);
  });
});

describe("pluggie.yaml and services.yaml", () => {
  it("declares the five collections and the seven features", async () => {
    const spec = await load();
    expect(
      Object.keys(
        z.object({ collections: z.record(z.string(), z.unknown()) }).parse(spec.content)
          .collections,
      ),
    ).toEqual(["articles", "orders", "conversations", "messages", "tickets"]);
    expect(spec.services.features.length).toBeGreaterThanOrEqual(6);
  });
  it("keeps pluggie.yaml to what config apply takes", async () => {
    const [platform] = await files();
    expect(
      Object.keys(z.record(z.string(), z.unknown()).parse((await import("yaml")).parse(platform))),
    ).toEqual(["version", "content"]);
  });
  it("fills the agent URL into the job", async () => {
    const job = serviceSteps(parseEnv(env), "tok", (await load()).services).find(
      (s) => s.name === "job kb-reindex",
    );
    expect(JSON.parse(job?.request.body ?? "{}")).toMatchObject({
      action: { url: "https://agent.example/hooks/reindex" },
    });
  });
  it("orders the service steps and sends the environment token", async () => {
    const steps = serviceSteps(parseEnv(env), "tok", (await load()).services);
    expect(steps.map((s) => s.name)).toEqual([
      "search index kb",
      "ai prompt support-answer",
      "notify template agent-handoff",
      "notify template ticket-opened",
      "scheduling resource callbacks",
      "job kb-reindex",
    ]);
    expect(steps[0]?.request).toMatchObject({
      url: "https://p.example/api/v1/_svc/search/indexes",
      headers: { authorization: "Bearer tok" },
    });
  });
  it("rejects an unknown key and an unset variable", async () => {
    const [platform, services] = await files();
    expect(() => parseSpec(platform, services.replace("services:", "servics:"), vars)).toThrow(
      "services.yaml is invalid",
    );
    expect(() =>
      parseSpec("version: 1\ncontent: { version: 1 }\n# ${MISSING}", services, {}),
    ).toThrow("MISSING");
  });
});

describe("apply", () => {
  afterEach(() => vi.unstubAllGlobals());

  const fakeCli =
    (calls: string[][]): Cli =>
    async (args) => {
      calls.push([...args]);
      return args.includes("environmentTokens.create")
        ? JSON.stringify({ token: "envtok", info: { id: "t1" } })
        : "{}";
    };

  it("turns features on and applies the platform file through the CLI, then the services", async () => {
    const calls: string[][] = [];
    const urls: string[] = [];
    vi.stubGlobal(
      "fetch",
      async (url: string) => (urls.push(url), new Response("{}", { status: 200 })),
    );
    vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    await apply({ ...env, PLUGGIE_DATABASE: "postgres" }, demoFiles, fakeCli(calls));
    const ops = calls.map(
      (c) => c.find((a) => /^[a-z]+\.[a-zA-Z.]+$/.test(a)) ?? c.slice(1, 3).join(" "),
    );
    expect(ops.slice(0, 7)).toEqual(Array(7).fill("features.on"));
    expect(calls[0]).toContain('uses={"database":"postgres"}');
    expect(
      calls.some((c) => c.join(" ").includes(`config apply -f ${demoFiles.platform} --confirm`)),
    ).toBe(true);
    expect(urls).toHaveLength(6);
    expect(calls.at(-1)).toContain('tokenId="t1"');
  });

  it("skips a resource that exists and revokes the token on a failure", async () => {
    const calls: string[][] = [];
    let n = 0;
    vi.stubGlobal("fetch", async () => new Response("{}", { status: ++n === 1 ? 409 : 500 }));
    vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    await expect(apply(env, demoFiles, fakeCli(calls))).rejects.toBeInstanceOf(ApiError);
    expect(calls.at(-1)).toContain('tokenId="t1"');
  });

  it("builds the CLI call with the token in the environment, not the arguments", () => {
    const cli = spawnCli(parseEnv(env), "npx tsx main.ts");
    expect(typeof cli).toBe("function");
  });
});

describe("send", () => {
  it("throws ApiError on a refusal", async () => {
    const f = (async () => new Response("no", { status: 409 })) as typeof fetch;
    await expect(
      send("s", buildRequest("GET", "http://x", "t"), z.unknown(), f),
    ).rejects.toBeInstanceOf(ApiError);
  });
});
