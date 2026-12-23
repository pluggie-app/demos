import { describe, expect, it } from "vitest";
import { parseEnv } from "../src/env.js";
import { REVIEWS, requestsFor } from "../src/requests.js";

const env = { PLUGGIE_URL: "http://localhost:3300/", PLUGGIE_TOKEN: "t", PLUGGIE_APP_ID: "app" };

describe("parseEnv", () => {
  it("defaults the environment and the plugin url", () => {
    const cfg = parseEnv(env);
    expect(cfg.environment).toBe("dev");
    expect(cfg.pluginUrl).toBe("http://host.docker.internal:3000");
  });

  it("refuses a bad url", () => {
    expect(() => parseEnv({ ...env, PLUGGIE_URL: "nope" })).toThrow(/PLUGGIE_URL/);
  });
});

describe("requestsFor", () => {
  const cfg = parseEnv({ ...env, PLUGIN_URL: "http://plugin:3000/" });

  it("installs from the plugin origin", () => {
    const req = requestsFor(cfg, null).install();
    expect(req.url).toBe("http://localhost:3300/api/manage/v1/apps/app/environments/dev/plugins");
    expect(JSON.parse(req.body ?? "")).toEqual({ endpoint: "http://plugin:3000" });
  });

  it("adds the database Content needs before turning Content on", () => {
    const r = requestsFor(cfg, null);
    expect(r.addDatabase().url).toBe(
      "http://localhost:3300/api/manage/v1/apps/app/environments/dev/services",
    );
    expect(JSON.parse(r.addDatabase().body ?? "")).toEqual({ service: "postgres" });
    expect(r.featureOn("content").url).toMatch(/\/features\/content$/);
    expect(r.featureOn("webhooks").url).toMatch(/\/features\/webhooks$/);
  });

  it("enables with exactly the grants it was given", () => {
    const req = requestsFor(cfg, null).enable(["plugin-reviews:Submit", "plugin-reviews:Approve"]);
    expect(req.url).toMatch(/\/plugins\/reviews\/enable$/);
    expect(JSON.parse(req.body ?? "")).toEqual({
      approveGrants: ["plugin-reviews:Submit", "plugin-reviews:Approve"],
    });
  });

  it("calls ops on the plugin gateway path with the minted token", () => {
    const review = REVIEWS[0];
    if (!review) throw new Error("no demo review");
    const req = requestsFor(cfg, "minted").submit(review);
    expect(req.url).toBe("http://localhost:3300/api/v1/_plugin/reviews/submit");
    expect(req.headers.authorization).toBe("Bearer minted");
    expect(requestsFor(cfg, "minted").list("a b").url).toMatch(
      /\/list\?status=approved&subject=a%20b$/,
    );
  });

  it("refuses a gateway call before the token is minted", () => {
    expect(() => requestsFor(cfg, null).approve("x")).toThrow(/not minted/);
  });

  it("only seeds ratings the plugin accepts", () => {
    for (const r of REVIEWS) expect(r.rating).toBeGreaterThanOrEqual(1);
    for (const r of REVIEWS) expect(r.rating).toBeLessThanOrEqual(5);
  });
});
