import { z } from "zod";
import type { ShopperAuth, Shopper } from "./auth.ts";
import { McpError, type Mcp } from "./mcp.ts";
import {
  CIRCLE_PLANS,
  PERK_FREE_SHIPPING,
  SHIPPING_CENTS,
  TEST_CARDS,
  type TestCard,
} from "./model.ts";
import { RestError, type Rest } from "./rest.ts";
import { ShopError } from "./shop.ts";

/** The Makers' Circle: Subscriptions through the same typed operations for the Worker, the proof and the tests. */

export interface Deps {
  mcp: Mcp;
  /** The `/me/*` door, which needs the shopper's own token. */
  rest: Rest;
  auth: ShopperAuth;
}

const anything = z.unknown();
const LIVE = ["trialing", "active", "past_due"] as const;

const invoiceLine = z.object({ description: z.string(), amount: z.number() }).loose();
const subscriptionSchema = z.object({
  id: z.string(),
  plan: z.string(),
  price: z.string(),
  status: z.enum(["trialing", "active", "past_due", "canceled", "incomplete"]),
  trialEnd: z.string().nullable(),
  currentPeriodEnd: z.string(),
  cancelAtPeriodEnd: z.boolean(),
});
export type Subscription = z.infer<typeof subscriptionSchema>;

const invoiceSchema = z
  .object({ id: z.string(), amountDue: z.number(), status: z.string() })
  .loose();
const checkoutSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("complete"), subscription: subscriptionSchema }).loose(),
  z
    .object({
      status: z.literal("requires_action"),
      subscription: subscriptionSchema,
      payment: z.object({ id: z.string() }).loose(),
    })
    .loose(),
  z
    .object({
      status: z.literal("pending"),
      subscription: subscriptionSchema,
      payment: z.object({ id: z.string() }).loose(),
    })
    .loose(),
]);
const mineSchema = z.object({
  items: z.array(subscriptionSchema.loose()),
  entitlements: z.array(z.string()),
});
const invoicesSchema = z.object({ items: z.array(invoiceSchema) });
const previewSchema = z.object({
  currency: z.string(),
  lines: z.array(invoiceLine),
  amountDue: z.number(),
  credit: z.number(),
  nextInvoice: z
    .object({ periodStart: z.string(), total: z.number(), lines: z.array(invoiceLine) })
    .loose()
    .nullable(),
});
export type Preview = z.infer<typeof previewSchema>;
const changeSchema = z.object({
  subscription: subscriptionSchema,
  proration: z.object({ amountDue: z.number(), credit: z.number() }).loose().nullable(),
});
const oneSchema = z.object({ subscription: subscriptionSchema });
const catalogSchema = z.object({
  items: z.array(
    z.object({
      key: z.string(),
      name: z.string(),
      entitlements: z.array(z.string()),
      trialDays: z.number(),
      prices: z.array(
        z.object({
          key: z.string(),
          currency: z.string(),
          amount: z.number(),
          interval: z.string(),
        }),
      ),
    }),
  ),
});
const canSchema = z.object({ allowed: z.boolean() });
const portalSchema = z.object({ url: z.string(), expiresAt: z.string() });
const paymentSchema = z.object({
  payment: z
    .object({
      id: z.string(),
      status: z.string(),
      source: z.object({ service: z.string(), ref: z.string() }).nullish(),
    })
    .loose(),
});

export interface Plan {
  key: string;
  name: string;
  price: string;
  cents: number;
  interval: string;
  trialDays: number;
  perks: string[];
}

/** The Circle's plans as the backend lists them, so the page never shows a price the backend lacks. */
export async function listPlans(mcp: Mcp): Promise<Plan[]> {
  const out = await mcp.call("subscriptions_plans_public", { limit: 100 }, catalogSchema);
  const keys = new Set(CIRCLE_PLANS.map((p) => p.key));
  return out.items
    .filter((p) => keys.has(p.key))
    .flatMap((p) =>
      p.prices.slice(0, 1).map((price) => ({
        key: p.key,
        name: p.name,
        price: price.key,
        cents: price.amount,
        interval: price.interval,
        trialDays: p.trialDays,
        perks: p.entitlements,
      })),
    );
}

export interface Membership {
  subscription: Subscription | null;
  /** A checkout that still waits for the bank. */
  incomplete: Subscription | null;
  entitlements: string[];
}

function isCircle(s: Subscription): boolean {
  return CIRCLE_PLANS.some((p) => p.key === s.plan);
}

export async function getMembership(deps: Deps, user: Shopper): Promise<Membership> {
  const out = await deps.rest.call(
    user.token,
    { method: "GET", path: "/me/subscriptions", query: { limit: "50" } },
    mineSchema,
  );
  const mine = out.items.filter(isCircle);
  return {
    subscription: mine.find((s) => (LIVE as readonly string[]).includes(s.status)) ?? null,
    incomplete: mine.find((s) => s.status === "incomplete") ?? null,
    entitlements: out.entitlements,
  };
}

async function requireLive(deps: Deps, user: Shopper, id: string): Promise<Subscription> {
  const { subscription } = await getMembership(deps, user);
  if (!subscription || subscription.id !== id)
    throw new ShopError("not_found", "no such membership");
  return subscription;
}

/** A decline is a payment problem for the shopper; everything else stays an error. */
function declined(err: unknown): never {
  if (
    (err instanceof RestError && err.code === "E_PAYMENT_DECLINED") ||
    (err instanceof McpError && /E_PAYMENT_DECLINED/.test(err.detail))
  )
    throw new ShopError("payment_failed", "the card was declined");
  throw err;
}

export type Checkout =
  | { status: "complete"; subscription: Subscription }
  | { status: "requires_action" | "pending"; subscription: Subscription; paymentId: string };

export const subscribeInput = z.object({
  price: z.enum(CIRCLE_PLANS.map((p) => p.key) as [string, ...string[]]),
  card: z.enum(TEST_CARDS),
});
export type SubscribeInput = z.infer<typeof subscribeInput>;

/** Joins the Circle. A trial charges nothing, so a decline or 3-D Secure shows only on the yearly plan. */
export async function subscribe(
  deps: Deps,
  user: Shopper,
  input: { price: string; card: TestCard },
  random: () => number = Math.random,
): Promise<Checkout> {
  const { subscription } = await getMembership(deps, user);
  if (subscription)
    throw new ShopError("conflict", "you are already a member: change your plan instead");
  try {
    const out = await deps.rest.call(
      user.token,
      {
        method: "POST",
        path: "/me/checkout",
        body: {
          price: input.price,
          paymentMethod: input.card,
          // A decline keeps its key, so every attempt gets a new one.
          idempotencyKey: `circle-${user.id}-${input.price}-${Math.floor(random() * 1e9)}`,
        },
      },
      checkoutSchema,
    );
    return out.status === "complete"
      ? { status: "complete", subscription: out.subscription }
      : { status: out.status, subscription: out.subscription, paymentId: out.payment.id };
  } catch (err) {
    return declined(err);
  }
}

/**
 * The fake bank approves a 3-D Secure payment. The Worker confirms only a payment that pays an
 * invoice of the shopper's own waiting checkout, so this is no way to confirm someone else's.
 * (Stripe would finish this step in the browser with Stripe.js.)
 */
export async function approveAction(
  deps: Deps,
  user: Shopper,
  input: { subscriptionId: string; paymentId: string },
): Promise<Checkout> {
  const { incomplete } = await getMembership(deps, user);
  if (!incomplete || incomplete.id !== input.subscriptionId)
    throw new ShopError("not_found", "no checkout is waiting for the bank");
  const invoices = await deps.rest.call(
    user.token,
    { method: "GET", path: "/me/invoices", query: { subscriptionId: incomplete.id } },
    invoicesSchema,
  );
  const { payment } = await deps.mcp.call(
    "payments_payments_get",
    { id: input.paymentId },
    paymentSchema,
  );
  const ref = payment.source;
  if (
    ref?.service !== "subscriptions" ||
    !invoices.items.some((i) => i.id === ref.ref) ||
    payment.status !== "requires_action"
  )
    throw new ShopError("invalid", "that payment is not waiting for you");
  try {
    await deps.mcp.call("payments_payments_confirm", { id: payment.id }, anything);
    const out = await deps.rest.call(
      user.token,
      { method: "POST", path: `/me/subscriptions/${incomplete.id}/complete` },
      checkoutSchema,
    );
    return out.status === "complete"
      ? { status: "complete", subscription: out.subscription }
      : { status: out.status, subscription: out.subscription, paymentId: out.payment.id };
  } catch (err) {
    return declined(err);
  }
}

export async function previewChange(
  deps: Deps,
  user: Shopper,
  input: { subscriptionId: string; price: string },
): Promise<Preview> {
  await requireLive(deps, user, input.subscriptionId);
  return deps.rest.call(
    user.token,
    {
      method: "POST",
      path: `/me/subscriptions/${input.subscriptionId}/preview-change`,
      body: { price: input.price },
    },
    previewSchema,
  );
}

export async function changePlan(
  deps: Deps,
  user: Shopper,
  input: { subscriptionId: string; price: string },
  random: () => number = Math.random,
): Promise<z.infer<typeof changeSchema>> {
  await requireLive(deps, user, input.subscriptionId);
  try {
    return await deps.rest.call(
      user.token,
      {
        method: "POST",
        path: `/me/subscriptions/${input.subscriptionId}/change`,
        body: {
          price: input.price,
          idempotencyKey: `circle-change-${input.subscriptionId}-${input.price}-${Math.floor(random() * 1e9)}`,
        },
      },
      changeSchema,
    );
  } catch (err) {
    return declined(err);
  }
}

/** Cancels at the period's end and resumes again: the member keeps the perks until then. */
export async function setCancelAtPeriodEnd(
  deps: Deps,
  user: Shopper,
  subscriptionId: string,
  cancel: boolean,
): Promise<Subscription> {
  await requireLive(deps, user, subscriptionId);
  const out = await deps.rest.call(
    user.token,
    { method: "POST", path: `/me/subscriptions/${subscriptionId}/${cancel ? "cancel" : "resume"}` },
    oneSchema,
  );
  return out.subscription;
}

/** A link to the hosted billing portal, made by the backend because it names the shopper. */
export async function portalUrl(deps: Deps, user: Shopper, returnUrl: string): Promise<string> {
  try {
    const out = await deps.mcp.call(
      "subscriptions_portal_link",
      { subject: user.id, returnUrl },
      portalSchema,
    );
    return out.url;
  } catch (err) {
    if (err instanceof McpError && /E_UNCONFIGURED/.test(err.detail))
      throw new ShopError("unavailable", "the billing portal is not switched on yet");
    throw err;
  }
}

export async function hasPerk(mcp: Mcp, user: Shopper, perk: string): Promise<boolean> {
  const out = await mcp.call(
    "subscriptions_can",
    { subject: user.id, entitlement: perk },
    canSchema,
  );
  return out.allowed;
}

/** Shipping for this shopper's order: the flat fee, or nothing for a member. */
export async function shippingFor(deps: Deps, email: string): Promise<number> {
  const user = await deps.auth.find(email);
  if (!user) return SHIPPING_CENTS;
  return (await hasPerk(deps.mcp, user, PERK_FREE_SHIPPING)) ? 0 : SHIPPING_CENTS;
}
