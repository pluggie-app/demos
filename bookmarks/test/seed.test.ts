import { describe, expect, it } from "vitest";
import { parseEnv } from "../src/env.js";
import { BOOKMARKS, requestsFor } from "../src/requests.js";

const env = { PLUGGIE_URL: "http://localhost:3300/", PLUGGIE_TOKEN: "t", PLUGGIE_APP_ID: "app" };

describe("parseEnv", () => {
  it("defaults the environment and the service url", () => {
    const cfg = parseEnv(env);
    expect(cfg.environment).toBe("dev");
    expect(cfg.serviceUrl).toBe("http://host.docker.internal:3000");
    expect(cfg.baseUrl).toBe("http://localhost:3300");
  });

  it("refuses a missing token", () => {
    expect(() => parseEnv({ ...env, PLUGGIE_TOKEN: "" })).toThrow(/PLUGGIE_TOKEN/);
  });
});

describe("requestsFor", () => {
  const cfg = parseEnv({ ...env, SERVICE_URL: "http://svc:3000/" });

  it("registers the service with its origin", () => {
    const req = requestsFor(cfg, null).register();
    expect(req.method).toBe("POST");
    expect(req.url).toBe(
      "http://localhost:3300/api/manage/v1/apps/app/environments/dev/external-services",
    );
    expect(JSON.parse(req.body ?? "")).toMatchObject({ id: "bookmarks", url: "http://svc:3000" });
  });

  it("saves a bookmark through the gateway path with the minted token", () => {
    const b = BOOKMARKS[0];
    if (!b) throw new Error("no demo bookmark");
    const req = requestsFor(cfg, "minted").create(b);
    expect(req.url).toBe("http://localhost:3300/api/v1/_svc/bookmarks/bookmarks");
    expect(req.headers.authorization).toBe("Bearer minted");
    expect(JSON.parse(req.body ?? "")).toEqual(b);
  });

  it("refuses a gateway call before the token is minted", () => {
    expect(() => requestsFor(cfg, null).list()).toThrow(/not minted/);
  });
});
