import { describe, expect, it } from "vitest";
import { z } from "zod";
import { createShopperAuth } from "../src/auth.ts";
import { hmac } from "../src/hmac.ts";
import {
  approveAction,
  changePlan,
  getMembership,
  hasPerk,
  listPlans,
  portalUrl,
  previewChange,
  setCancelAtPeriodEnd,
  shippingFor,
  subscribe,
  subscribeInput,
} from "../src/membership.ts";
import { CIRCLE_PERKS, CIRCLE_PLANS, SHIPPING_CENTS } from "../src/model.ts";
import { proofMembership } from "../src/proof-membership.ts";
import { createRest, parseRefusal, RestError } from "../src/rest.ts";
import { fakeBackend, ISSUER, BASE, TOKEN } from "./backend.ts";

const email = "a@x.test";

async function member(b = fakeBackend()) {
  const deps = b.deps();
  const user = await deps.auth.ensure(email, "A");
  return { b, deps, user };
}

describe("circle model", () => {
  it("has valid keys, one trial on the monthly plan only, and both perks", () => {
    for (const p of CIRCLE_PLANS) expect(p.key).toMatch(/^[a-z0-9][a-z0-9_-]{0,63}$/);
    expect(CIRCLE_PLANS.filter((p) => p.trialDays > 0).map((p) => p.key)).toEqual([
      "circle-monthly",
    ]);
    expect(CIRCLE_PLANS.find((p) => p.key === "circle-monthly")?.trialDays).toBe(14);
    expect(CIRCLE_PERKS).toEqual(["free-shipping", "early-access"]);
  });

  it("accepts only the Circle's prices and the three test cards", () => {
    expect(subscribeInput.parse({ price: "circle-yearly", card: "fake:3ds" })).toBeTruthy();
    expect(() => subscribeInput.parse({ price: "other-plan", card: "fake:ok" })).toThrow();
    expect(() => subscribeInput.parse({ price: "circle-yearly", card: "4242" })).toThrow();
  });
});

describe("rest", () => {
  it("sends both tokens and parses the answer", async () => {
    const seen: { url: string; headers: Headers }[] = [];
    const fetchFn = (async (url: string, init: RequestInit) => {
      seen.push({ url, headers: new Headers(init.headers) });
      return new Response(JSON.stringify({ n: 1 }));
    }) as unknown as typeof fetch;
    const out = await createRest(BASE, TOKEN, "subscriptions", fetchFn).call(
      "user-jwt",
      { method: "GET", path: "/me/invoices", query: { subscriptionId: "s1" } },
      z.object({ n: z.number() }),
    );
    expect(out.n).toBe(1);
    expect(seen[0]?.url).toBe(`${BASE}/api/v1/_svc/subscriptions/me/invoices?subscriptionId=s1`);
    expect(seen[0]?.headers.get("authorization")).toBe(`Bearer ${TOKEN}`);
    expect(seen[0]?.headers.get("x-user-token")).toBe("user-jwt");
  });

  it("reads the code from either error shape, and survives a non-JSON body", () => {
    expect(parseRefusal(402, '{"error":"no","code":"E_PAYMENT_DECLINED"}').code).toBe(
      "E_PAYMENT_DECLINED",
    );
    expect(parseRefusal(403, '{"error":{"code":"E_FORBIDDEN","message":"nope"}}')).toMatchObject({
      code: "E_FORBIDDEN",
      status: 403,
    });
    expect(parseRefusal(502, "<html>bad gateway</html>")).toMatchObject({ code: "E_UNKNOWN" });
  });

  it("throws a RestError on a refusal and a plain error on a bad shape", async () => {
    const refuse = (async () =>
      new Response('{"error":"x","code":"E_X"}', { status: 400 })) as unknown as typeof fetch;
    await expect(
      createRest(BASE, TOKEN, "s", refuse).call("u", { method: "GET", path: "/p" }, z.unknown()),
    ).rejects.toBeInstanceOf(RestError);
    const odd = (async () => new Response('{"n":"x"}')) as unknown as typeof fetch;
    await expect(
      createRest(BASE, TOKEN, "s", odd).call(
        "u",
        { method: "GET", path: "/p" },
        z.object({ n: z.number() }),
      ),
    ).rejects.toThrow(/unexpected answer/);
  });
});

describe("shopper auth broker", () => {
  it("creates the account on first use, then signs in with the same derived password", async () => {
    const b = fakeBackend();
    const auth = createShopperAuth(ISSUER, "secret", b.fetchFn);
    expect(await auth.find(email)).toBeNull();
    const first = await auth.ensure(email, "A");
    expect(first.id).toMatch(/^user-/);
    expect(b.users.get(email)?.password).toBe(await hmac("secret", `shopper:${email}`));
    expect((await createShopperAuth(ISSUER, "secret", b.fetchFn).find(email))?.id).toBe(first.id);
  });

  it("keeps a token until a minute before it expires", async () => {
    const b = fakeBackend();
    let now = 0;
    const auth = createShopperAuth(ISSUER, "secret", b.fetchFn, () => now);
    await auth.ensure(email, "A");
    const signIns = () => b.hits.filter((h) => h.url.endsWith("/sign-in")).length;
    const before = signIns();
    await auth.find(email);
    expect(signIns()).toBe(before);
    now = 541_000;
    await auth.find(email);
    expect(signIns()).toBe(before + 1);
  });

  it("refuses an email whose account the Worker did not create", async () => {
    const b = fakeBackend();
    b.users.set(email, { id: "other", password: "their-own" });
    await expect(createShopperAuth(ISSUER, "secret", b.fetchFn).ensure(email, "A")).rejects.toThrow(
      /did not create/,
    );
  });

  it("says so when Auth wants an email check first", async () => {
    const b = fakeBackend({ verification: true });
    await expect(createShopperAuth(ISSUER, "secret", b.fetchFn).ensure(email, "A")).rejects.toThrow(
      /verification_sent/,
    );
  });
});

describe("membership", () => {
  it("lists only the Circle's plans, with their trials and perks", async () => {
    const plans = await listPlans(fakeBackend().deps().mcp);
    expect(plans.map((p) => [p.key, p.trialDays, p.cents])).toEqual([
      ["circle-monthly", 14, 800],
      ["circle-yearly", 0, 8000],
    ]);
    expect(plans[0]?.perks).toEqual(["free-shipping", "early-access"]);
  });

  it("starts the monthly plan on a trial and grants the perks at once", async () => {
    const { deps, user } = await member();
    const out = await subscribe(deps, user, { price: "circle-monthly", card: "fake:ok" });
    expect(out).toMatchObject({ status: "complete", subscription: { status: "trialing" } });
    const m = await getMembership(deps, user);
    expect(m.subscription?.plan).toBe("circle-monthly");
    expect(m.entitlements).toEqual(["free-shipping", "early-access"]);
    expect(await hasPerk(deps.mcp, user, "free-shipping")).toBe(true);
  });

  it("charges the yearly plan now, with no trial", async () => {
    const { deps, user } = await member();
    const out = await subscribe(deps, user, { price: "circle-yearly", card: "fake:ok" });
    expect(out).toMatchObject({ status: "complete", subscription: { status: "active" } });
  });

  it("asks a member to change plan instead of joining twice", async () => {
    const { deps, user } = await member();
    await subscribe(deps, user, { price: "circle-monthly", card: "fake:ok" });
    await expect(
      subscribe(deps, user, { price: "circle-yearly", card: "fake:ok" }),
    ).rejects.toMatchObject({
      code: "conflict",
    });
  });

  it("turns a decline into a payment problem and keeps nothing", async () => {
    const { deps, user } = await member();
    await expect(
      subscribe(deps, user, { price: "circle-yearly", card: "fake:decline" }),
    ).rejects.toMatchObject({
      code: "payment_failed",
    });
    expect((await getMembership(deps, user)).subscription).toBeNull();
  });

  it("sends a new idempotency key with every attempt", async () => {
    const { b, deps, user } = await member();
    const keys: string[] = [];
    const orig = b.fetchFn;
    const spy = (async (url: string, init: RequestInit) => {
      if (url.endsWith("/me/checkout")) keys.push(JSON.parse(String(init.body)).idempotencyKey);
      return (orig as unknown as (u: string, i: RequestInit) => Promise<Response>)(url, init);
    }) as unknown as typeof fetch;
    const d = { ...deps, rest: createRest(BASE, TOKEN, "subscriptions", spy) };
    for (const r of [0.1, 0.2]) {
      await subscribe(d, user, { price: "circle-yearly", card: "fake:decline" }, () => r).catch(
        () => undefined,
      );
    }
    expect(new Set(keys).size).toBe(2);
  });

  it("holds the perks back until the bank approves a 3-D Secure card", async () => {
    const { deps, user } = await member();
    const out = await subscribe(deps, user, { price: "circle-yearly", card: "fake:3ds" });
    if (out.status !== "requires_action") throw new Error(`got ${out.status}`);
    expect((await getMembership(deps, user)).incomplete?.id).toBe(out.subscription.id);
    expect(await hasPerk(deps.mcp, user, "free-shipping")).toBe(false);
    const done = await approveAction(deps, user, {
      subscriptionId: out.subscription.id,
      paymentId: out.paymentId,
    });
    expect(done).toMatchObject({ status: "complete", subscription: { status: "active" } });
    expect(await hasPerk(deps.mcp, user, "free-shipping")).toBe(true);
  });

  it("confirms only a payment that pays the shopper's own waiting checkout", async () => {
    const { b, deps, user } = await member();
    const other = await deps.auth.ensure("b@x.test", "B");
    const mine = await subscribe(deps, user, { price: "circle-yearly", card: "fake:3ds" });
    const theirs = await subscribe(deps, other, { price: "circle-yearly", card: "fake:3ds" });
    if (mine.status !== "requires_action" || theirs.status !== "requires_action")
      throw new Error("setup");
    await expect(
      approveAction(deps, user, {
        subscriptionId: mine.subscription.id,
        paymentId: theirs.paymentId,
      }),
    ).rejects.toMatchObject({ code: "invalid" });
    await expect(
      approveAction(deps, user, {
        subscriptionId: theirs.subscription.id,
        paymentId: theirs.paymentId,
      }),
    ).rejects.toMatchObject({ code: "not_found" });
    b.payments.set("pay-x", {
      id: "pay-x",
      status: "requires_action",
      source: { service: "marketplace", ref: "LH-1" },
    });
    await expect(
      approveAction(deps, user, { subscriptionId: mine.subscription.id, paymentId: "pay-x" }),
    ).rejects.toMatchObject({ code: "invalid" });
    expect(b.payments.get(theirs.paymentId)?.status).toBe("requires_action");
  });

  it("previews and makes a plan change, only on the shopper's own membership", async () => {
    const { deps, user } = await member();
    const joined = await subscribe(deps, user, { price: "circle-yearly", card: "fake:ok" });
    const input = { subscriptionId: joined.subscription.id, price: "circle-monthly" };
    expect(await previewChange(deps, user, input)).toMatchObject({
      credit: 3500,
      nextInvoice: { total: 8000 },
    });
    expect((await changePlan(deps, user, input)).subscription.price).toBe("circle-monthly");
    await expect(
      previewChange(deps, user, { ...input, subscriptionId: "nope" }),
    ).rejects.toMatchObject({
      code: "not_found",
    });
  });

  it("cancels at the period end and resumes", async () => {
    const { deps, user } = await member();
    const { subscription } = await subscribe(deps, user, {
      price: "circle-monthly",
      card: "fake:ok",
    });
    expect((await setCancelAtPeriodEnd(deps, user, subscription.id, true)).cancelAtPeriodEnd).toBe(
      true,
    );
    expect((await getMembership(deps, user)).entitlements).toHaveLength(2);
    expect((await setCancelAtPeriodEnd(deps, user, subscription.id, false)).cancelAtPeriodEnd).toBe(
      false,
    );
    await expect(setCancelAtPeriodEnd(deps, user, "nope", true)).rejects.toMatchObject({
      code: "not_found",
    });
  });

  it("makes a portal link for the shopper, or says the portal is off", async () => {
    const on = await member(fakeBackend({ portal: true }));
    expect(await portalUrl(on.deps, on.user, "https://shop.test/#/account")).toBe(
      `https://portal.test/p/${on.user.id}`,
    );
    const off = await member();
    await expect(
      portalUrl(off.deps, off.user, "https://shop.test/#/account"),
    ).rejects.toMatchObject({
      code: "unavailable",
    });
  });

  it("charges flat shipping unless the shopper is a member", async () => {
    const { deps, user } = await member();
    expect(await shippingFor(deps, "nobody@x.test")).toBe(SHIPPING_CENTS);
    expect(await shippingFor(deps, email)).toBe(SHIPPING_CENTS);
    await subscribe(deps, user, { price: "circle-monthly", card: "fake:ok" });
    expect(await shippingFor(deps, email)).toBe(0);
  });

  it("never creates an account just to price shipping", async () => {
    const b = fakeBackend();
    await shippingFor(b.deps(), "browser@x.test");
    expect(b.users.size).toBe(0);
  });
});

describe("membership proof", () => {
  it("walks the trial, the 3-D Secure card and the decline end to end", async () => {
    const lines = await proofMembership(
      fakeBackend({ portal: true }).deps(),
      "t1",
      "https://shop.test/#/account",
    );
    expect(lines.join("\n")).toMatch(
      /A joined monthly: trialing[\s\S]*B approved: active[\s\S]*C yearly with fake:decline: refused/,
    );
    expect(lines.join("\n")).not.toContain("portal.test");
  });

  it("notes a portal that is off and keeps going", async () => {
    const lines = await proofMembership(fakeBackend().deps(), "t2", "https://shop.test/#/account");
    expect(lines.some((l) => l.includes("SUBSCRIPTIONS_PORTAL_SECRET"))).toBe(true);
  });
});

describe("shopper auth misses", () => {
  it("remembers a shopper with no account for a minute, and ensure ignores it", async () => {
    const b = fakeBackend();
    let now = 0;
    const auth = createShopperAuth(ISSUER, "secret", b.fetchFn, () => now);
    const signIns = () => b.hits.filter((h) => h.url.endsWith("/sign-in")).length;
    expect(await auth.find(email)).toBeNull();
    expect(await auth.find(email)).toBeNull();
    expect(signIns()).toBe(1);
    const created = await auth.ensure(email, "A");
    expect((await auth.find(email))?.id).toBe(created.id);
    const other = "b@x.test";
    expect(await auth.find(other)).toBeNull();
    expect(await auth.find(other)).toBeNull();
    expect(signIns()).toBe(4);
    now = 61_000;
    expect(await auth.find(other)).toBeNull();
    expect(signIns()).toBe(5);
  });

  it("asks Auth once per minute when browsers check shipping", async () => {
    const b = fakeBackend();
    const deps = b.deps();
    for (let i = 0; i < 3; i++) await shippingFor(deps, "browser@x.test");
    expect(b.hits.filter((h) => h.url.endsWith("/sign-in"))).toHaveLength(1);
  });
});
