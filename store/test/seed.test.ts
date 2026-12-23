import { describe, expect, it } from "vitest";
import { z } from "zod";
import { parseEnv } from "../src/env.js";
import { ApiError, send } from "../src/http.js";
import {
  CART_LINES,
  PRODUCTS,
  cartTotal,
  demoCartTotal,
  formatMoney,
  requestsFor,
} from "../src/requests.js";

const env = {
  PLUGGIE_URL: "http://localhost:3300/",
  PLUGGIE_TOKEN: "test-token",
  PLUGGIE_APP_ID: "app 1",
};

describe("parseEnv", () => {
  it("trims the url and defaults the environment", () => {
    expect(parseEnv(env)).toEqual({
      baseUrl: "http://localhost:3300",
      token: "test-token",
      appId: "app 1",
      environment: "dev",
      skipCommerce: false,
    });
  });

  it("reads SKIP_COMMERCE", () => {
    expect(parseEnv({ ...env, SKIP_COMMERCE: "1" }).skipCommerce).toBe(true);
  });

  it("lists every problem", () => {
    expect(() => parseEnv({ PLUGGIE_URL: "nope" })).toThrow(/PLUGGIE_URL[\s\S]*PLUGGIE_TOKEN/);
  });
});

describe("requests", () => {
  const cfg = parseEnv(env);

  it("management calls use the personal token and an encoded path", () => {
    const req = requestsFor(cfg, null).featureOn("catalog");
    expect(req.method).toBe("PUT");
    expect(req.url).toBe(
      "http://localhost:3300/api/manage/v1/apps/app%201/environments/dev/features/catalog",
    );
    expect(req.headers.authorization).toBe("Bearer test-token");
  });

  it("gateway calls use the minted token", () => {
    const req = requestsFor(cfg, "minted").createCart();
    expect(req.url).toBe("http://localhost:3300/api/v1/_svc/commerce/carts");
    expect(req.headers.authorization).toBe("Bearer minted");
    expect(JSON.parse(req.body ?? "")).toEqual({ currency: "usd", lines: CART_LINES });
  });

  it("names the price list's currency in capitals, as Catalog takes it", () => {
    const req = requestsFor(cfg, "minted").createPriceList();
    expect(JSON.parse(req.body ?? "")).toMatchObject({ currency: "USD" });
  });

  it("refuses a gateway call before the token is minted", () => {
    expect(() => requestsFor(cfg, null).createCart()).toThrow(/not minted/);
  });

  it("creates a product with a locale title and its sku", () => {
    const p = PRODUCTS[0];
    if (!p) throw new Error("no demo product");
    const body: unknown = JSON.parse(requestsFor(cfg, "t").createProduct(p, "asset-1").body ?? "");
    expect(body).toMatchObject({
      handle: "demo-mug",
      title: { en: "Demo mug" },
      skus: [{ code: "DEMO-MUG" }],
    });
  });

  it("pays in test mode with a deterministic idempotency key", () => {
    const body: unknown = JSON.parse(
      requestsFor(cfg, "t").createPayment("cart-1", 4900).body ?? "",
    );
    expect(body).toMatchObject({
      idempotencyKey: "demo-store-cart-1",
      amount: 4900,
      method: "fake:ok",
      source: { service: "commerce", ref: "cart-1" },
    });
  });

  it("prices every demo sku the cart buys", () => {
    const skus = new Set(PRODUCTS.map((p) => p.sku));
    for (const l of CART_LINES) expect(skus.has(l.sku)).toBe(true);
  });
});

describe("totals", () => {
  it("sums line totals and formats minor units", () => {
    expect(cartTotal([{ lineTotal: 2400 }, { lineTotal: 2500 }])).toBe(4900);
    expect(formatMoney(4900)).toBe("49.00 USD");
    expect(demoCartTotal()).toBe(4900);
  });
});

describe("send", () => {
  const req = requestsFor(parseEnv(env), null).featureOn("media");
  const answer = (status: number, body: string): typeof fetch =>
    (() => Promise.resolve(new Response(body, { status }))) as typeof fetch;

  it("parses the answer with the schema", async () => {
    const got = await send("step", req, z.object({ on: z.boolean() }), answer(200, '{"on":true}'));
    expect(got).toEqual({ on: true });
  });

  it("names the step and status of a refusal", async () => {
    const run = send("step", req, z.unknown(), answer(409, "exists"));
    await expect(run).rejects.toBeInstanceOf(ApiError);
    await expect(run).rejects.toThrow("step refused (409): exists");
  });

  it("fails on an answer of the wrong shape", async () => {
    const run = send("step", req, z.object({ on: z.boolean() }), answer(200, "{}"));
    await expect(run).rejects.toThrow(/unexpected answer/);
  });
});
