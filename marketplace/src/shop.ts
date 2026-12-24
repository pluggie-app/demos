import { z } from "zod";
import { productSchema, toProduct, type Product } from "./browse.ts";
import type { Mcp } from "./mcp.ts";
import { CHANNEL, CURRENCY, formatMoney } from "./model.ts";

/** The shop's operations. The Worker, the proof script and the tests all call these. */

const anything = z.unknown();
const entrySchema = z.object({ id: z.string(), data: z.record(z.string(), z.unknown()) });
const entriesSchema = z.object({
  entries: z.array(entrySchema),
  nextCursor: z.string().nullable().optional(),
});
const productsSchema = z.object({
  items: z.array(productSchema.loose()),
  nextCursor: z.string().nullable(),
});

export const lineSchema = z.object({
  sku: z.string().min(1),
  qty: z.number().int().min(1).max(20),
});
export type Line = z.infer<typeof lineSchema>;

export const shipToSchema = z.object({
  name: z.string().trim().min(1).max(100),
  address: z.string().trim().min(1).max(200),
  city: z.string().trim().min(1).max(100),
  postcode: z.string().trim().min(1).max(20),
});
export type ShipTo = z.infer<typeof shipToSchema>;

export const ORDER_STATUSES = ["placed", "paid", "shipped", "delivered", "cancelled"] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

/** The only moves an order may make. */
export const NEXT: Record<OrderStatus, readonly OrderStatus[]> = {
  placed: ["paid", "cancelled"],
  paid: ["shipped", "cancelled"],
  shipped: ["delivered"],
  delivered: [],
  cancelled: [],
};

export class ShopError extends Error {
  constructor(
    readonly code:
      "not_found" | "invalid" | "conflict" | "payment_failed" | "empty_cart" | "unavailable",
    message: string,
  ) {
    super(message);
  }
}

export interface PricedLine extends Line {
  title: string;
  unit: number;
  total: number;
}

export interface Order {
  id: string;
  number: string;
  customer: string;
  status: OrderStatus;
  lines: PricedLine[];
  /** Items plus shipping. */
  total: number;
  shipping: number;
  currency: string;
  shipTo: ShipTo | null;
  paymentId: string | null;
}

const pricedLineSchema = lineSchema.extend({
  title: z.string(),
  unit: z.number(),
  total: z.number(),
});
const orderData = z.object({
  number: z.string(),
  customer: z.string(),
  status: z.enum(ORDER_STATUSES),
  lines: z.array(pricedLineSchema),
  total: z.number(),
  shipping: z.number().nullish(),
  currency: z.string(),
  ship_to: shipToSchema.nullish(),
  payment_id: z.string().nullish(),
});

function toOrder(e: z.infer<typeof entrySchema>): Order {
  const d = orderData.parse(e.data);
  return {
    id: e.id,
    number: d.number,
    customer: d.customer,
    status: d.status,
    lines: d.lines,
    total: d.total,
    shipping: d.shipping ?? 0,
    currency: d.currency,
    shipTo: d.ship_to ?? null,
    paymentId: d.payment_id ?? null,
  };
}

async function query(mcp: Mcp, collection: string, where: unknown[] = [], limit = 200) {
  const out = await mcp.call("query_entries", { collection, where, limit }, entriesSchema);
  return out.entries;
}

export async function listProducts(mcp: Mcp): Promise<Product[]> {
  const out: Product[] = [];
  let cursor: string | undefined;
  do {
    const page = await mcp.call(
      "catalog_products_list",
      { status: "active", channel: CHANNEL, limit: 100, ...(cursor ? { cursor } : {}) },
      productsSchema,
    );
    for (const p of page.items) out.push(toProduct(productSchema.parse(p)));
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  return out;
}

export async function upsertCustomer(mcp: Mcp, email: string, name: string): Promise<void> {
  const found = await query(mcp, "customers", [{ field: "email", op: "eq", value: email }], 1);
  if (found.length > 0) return;
  await mcp.call(
    "create_entry",
    { collection: "customers", data: { email, name }, idempotencyKey: `customer-${email}` },
    anything,
  );
}

export async function getCart(mcp: Mcp, email: string): Promise<{ id?: string; lines: Line[] }> {
  const [cart] = await query(mcp, "carts", [{ field: "customer", op: "eq", value: email }], 1);
  if (!cart) return { lines: [] };
  return { id: cart.id, lines: z.array(lineSchema).parse(cart.data.lines) };
}

export async function saveCart(mcp: Mcp, email: string, lines: Line[]): Promise<void> {
  const cart = await getCart(mcp, email);
  const data = { customer: email, lines, reminded_at: null, saved_at: Date.now() };
  if (cart.id) {
    await mcp.call("update_entry", { collection: "carts", id: cart.id, data }, anything);
  } else {
    await mcp.call(
      "create_entry",
      { collection: "carts", data: { customer: email, lines, saved_at: Date.now() } },
      anything,
    );
  }
}

export async function addToCart(mcp: Mcp, email: string, line: Line): Promise<Line[]> {
  const { lines } = await getCart(mcp, email);
  const next = lines.map((l) => ({ ...l }));
  const same = next.find((l) => l.sku === line.sku);
  if (same) same.qty = Math.min(20, same.qty + line.qty);
  else next.push(line);
  await saveCart(mcp, email, next);
  return next;
}

export async function getWishlist(
  mcp: Mcp,
  email: string,
): Promise<{ id?: string; handles: string[] }> {
  const [w] = await query(mcp, "wishlists", [{ field: "customer", op: "eq", value: email }], 1);
  if (!w) return { handles: [] };
  return { id: w.id, handles: z.array(z.string()).parse(w.data.handles) };
}

/** Adds the product to the wishlist, or removes it when it is already there. */
export async function toggleWish(mcp: Mcp, email: string, handle: string): Promise<string[]> {
  const w = await getWishlist(mcp, email);
  const handles = w.handles.includes(handle)
    ? w.handles.filter((h) => h !== handle)
    : [...w.handles, handle];
  if (w.id)
    await mcp.call(
      "update_entry",
      { collection: "wishlists", id: w.id, data: { handles } },
      anything,
    );
  else
    await mcp.call(
      "create_entry",
      { collection: "wishlists", data: { customer: email, handles } },
      anything,
    );
  return handles;
}

const resolveSchema = z.object({
  items: z.array(z.object({ sku: z.string(), amount: z.number(), currency: z.string() }).loose()),
});

/** Prices every line from the price list at order time; the cart never stores a price. */
export async function priceLines(
  mcp: Mcp,
  lines: readonly Line[],
  titles: ReadonlyMap<string, string>,
) {
  if (lines.length === 0) throw new ShopError("empty_cart", "the cart is empty");
  const out = await mcp.call(
    "catalog_prices_resolve",
    { skus: lines.map((l) => l.sku), channel: CHANNEL, currency: CURRENCY },
    resolveSchema,
  );
  const priced = lines.map((l): PricedLine => {
    const price = out.items.find((i) => i.sku === l.sku);
    if (!price) throw new ShopError("not_found", `no price for ${l.sku}`);
    return {
      ...l,
      title: titles.get(l.sku) ?? l.sku,
      unit: price.amount,
      total: price.amount * l.qty,
    };
  });
  return { lines: priced, total: priced.reduce((sum, l) => sum + l.total, 0) };
}

export function skuTitles(products: readonly Product[]): Map<string, string> {
  const titles = new Map<string, string>();
  for (const p of products) {
    for (const s of p.skus) {
      const variant = Object.values(s.options).join(", ");
      titles.set(s.code, variant ? `${p.title} (${variant})` : p.title);
    }
  }
  return titles;
}

export function orderNumber(now: number, random: number): string {
  return `LH-${now.toString(36).toUpperCase()}${Math.floor(random * 1296)
    .toString(36)
    .toUpperCase()
    .padStart(2, "0")}`;
}

const reservationSchema = z.object({ status: z.string() }).loose();
const paymentSchema = z.object({
  payment: z.object({ id: z.string(), status: z.string() }).loose(),
});

export interface Clock {
  now(): number;
  random(): number;
}
export const realClock: Clock = { now: () => Date.now(), random: () => Math.random() };

/**
 * Checks out the cart: holds the stock, takes the (test-mode) payment, commits the stock, marks the order
 * paid, tells the shopper and publishes the event. A failed payment releases the hold and cancels the order.
 */
export async function placeOrder(
  mcp: Mcp,
  input: {
    email: string;
    name: string;
    shipTo: ShipTo;
    titles: ReadonlyMap<string, string>;
    method?: string;
    /** Cents on top of the items; 0 (the default) for a member or a test that ignores shipping. */
    shipping?: number;
  },
  clock: Clock = realClock,
): Promise<Order> {
  const cart = await getCart(mcp, input.email);
  const priced = await priceLines(mcp, cart.lines, input.titles);
  const shipping = input.shipping ?? 0;
  const total = priced.total + shipping;
  const number = orderNumber(clock.now(), clock.random());
  await mcp.call(
    "catalog_reservations_create",
    {
      ref: number,
      lines: cart.lines.map((l) => ({ sku: l.sku, qty: l.qty })),
      channel: CHANNEL,
      holdSeconds: 900,
    },
    reservationSchema,
  );
  const created = await mcp.call(
    "create_entry",
    {
      collection: "orders",
      idempotencyKey: `order-${number}`,
      data: {
        number,
        customer: input.email,
        status: "placed",
        lines: priced.lines,
        total,
        shipping,
        currency: CURRENCY,
        ship_to: input.shipTo,
        reservation: number,
      },
    },
    z.object({ id: z.string() }).loose(),
  );
  try {
    const pay = await mcp.call(
      "payments_payments_create",
      {
        idempotencyKey: `pay-${number}`,
        amount: total,
        currency: CURRENCY.toLowerCase(),
        source: { service: "marketplace", ref: number },
        subject: `user:${input.email}`,
        method: input.method ?? "fake:ok",
      },
      paymentSchema,
    );
    if (pay.payment.status !== "succeeded")
      throw new ShopError("payment_failed", `payment ${pay.payment.status}`);
    await mcp.call("catalog_reservations_commit", { ref: number }, anything);
    await mcp.call(
      "update_entry",
      {
        collection: "orders",
        id: created.id,
        data: { status: "paid", payment_id: pay.payment.id },
      },
      anything,
    );
  } catch (err) {
    await mcp.call("catalog_reservations_release", { ref: number }, anything);
    await mcp.call(
      "update_entry",
      { collection: "orders", id: created.id, data: { status: "cancelled" } },
      anything,
    );
    throw err instanceof ShopError ? err : new ShopError("payment_failed", String(err));
  }
  await saveCart(mcp, input.email, []);
  const order = await getOrder(mcp, number);
  await announce(mcp, order, input.name, "order-paid", "marketplace.order.paid");
  return order;
}

async function announce(
  mcp: Mcp,
  order: Order,
  name: string,
  template: string,
  event: string,
): Promise<void> {
  await mcp.call(
    "notify_send",
    {
      template,
      to: { userId: order.customer },
      variables: { number: order.number, name, total: formatMoney(order.total, order.currency) },
      channels: ["in_app"],
      idempotencyKey: `${template}-${order.number}`,
    },
    anything,
  );
  await mcp.call(
    "webhooks_events_publish",
    { type: event, data: { number: order.number, customer: order.customer, total: order.total } },
    anything,
  );
}

export async function getOrder(mcp: Mcp, number: string): Promise<Order> {
  const [e] = await query(mcp, "orders", [{ field: "number", op: "eq", value: number }], 1);
  if (!e) throw new ShopError("not_found", `no order ${number}`);
  return toOrder(e);
}

export async function listOrders(mcp: Mcp, email: string): Promise<Order[]> {
  const rows = await query(mcp, "orders", [{ field: "customer", op: "eq", value: email }]);
  return rows.map(toOrder).sort((a, b) => b.number.localeCompare(a.number));
}

/** Moves an order along NEXT; the maker's "mark shipped" and the carrier's "delivered" use it. */
export async function advanceOrder(
  mcp: Mcp,
  number: string,
  to: OrderStatus,
  name = "there",
): Promise<Order> {
  const order = await getOrder(mcp, number);
  if (!NEXT[order.status].includes(to)) {
    throw new ShopError("conflict", `an order ${order.status} cannot become ${to}`);
  }
  await mcp.call(
    "update_entry",
    { collection: "orders", id: order.id, data: { status: to } },
    anything,
  );
  const next = { ...order, status: to };
  if (to === "shipped")
    await announce(mcp, next, name, "order-shipped", "marketplace.order.shipped");
  return next;
}

export const reviewInput = z.object({
  handle: z.string().min(1),
  rating: z.number().int().min(1).max(5),
  title: z.string().trim().min(1).max(100),
  body: z.string().trim().max(2000).default(""),
});
export type ReviewInput = z.infer<typeof reviewInput>;

export interface Review {
  id: string;
  handle: string;
  name: string;
  rating: number;
  title: string;
  body: string;
  verified: boolean;
}

const reviewData = z.object({
  handle: z.string(),
  name: z.string(),
  rating: z.number(),
  title: z.string(),
  body: z.string().nullish(),
  order_number: z.string().nullish(),
});

export async function listReviews(mcp: Mcp, handle?: string): Promise<Review[]> {
  const rows = await query(
    mcp,
    "reviews",
    handle ? [{ field: "handle", op: "eq", value: handle }] : [],
    500,
  );
  return rows.map((e) => {
    const d = reviewData.parse(e.data);
    return {
      id: e.id,
      handle: d.handle,
      name: d.name,
      rating: d.rating,
      title: d.title,
      body: d.body ?? "",
      verified: Boolean(d.order_number),
    };
  });
}

/** A review is "verified" when the shopper has a paid order with that product, and one review per shopper. */
export async function addReview(
  mcp: Mcp,
  email: string,
  name: string,
  input: ReviewInput,
): Promise<Review> {
  const orders = await listOrders(mcp, email);
  const bought = orders.find(
    (o) =>
      o.status !== "placed" &&
      o.status !== "cancelled" &&
      o.lines.some((l) => l.sku.startsWith(`${input.handle}-`)),
  );
  if (!bought) throw new ShopError("invalid", "only shoppers who bought this can review it");
  const created = await mcp.call(
    "create_entry",
    {
      collection: "reviews",
      idempotencyKey: `review-${input.handle}-${email}`,
      data: {
        handle: input.handle,
        customer: email,
        name,
        rating: input.rating,
        title: input.title,
        body: input.body,
        order_number: bought.number,
      },
    },
    z.object({ id: z.string() }).loose(),
  );
  return {
    id: created.id,
    handle: input.handle,
    name,
    rating: input.rating,
    title: input.title,
    body: input.body,
    verified: true,
  };
}

export function ratingSummary(
  reviews: readonly Review[],
): Map<string, { average: number; count: number }> {
  const sums = new Map<string, { total: number; count: number }>();
  for (const r of reviews) {
    const s = sums.get(r.handle) ?? { total: 0, count: 0 };
    sums.set(r.handle, { total: s.total + r.rating, count: s.count + 1 });
  }
  return new Map(
    [...sums].map(([h, s]) => [
      h,
      { average: Math.round((s.total / s.count) * 10) / 10, count: s.count },
    ]),
  );
}

const HOUR = 3_600_000;

/** Hourly job: remind shoppers whose cart sat for an hour, once per change to the cart. */
export async function remindAbandonedCarts(mcp: Mcp, now: number): Promise<number> {
  const carts = await query(
    mcp,
    "carts",
    [{ field: "saved_at", op: "lt", value: now - HOUR }],
    200,
  );
  let sent = 0;
  for (const c of carts) {
    const lines = z.array(lineSchema).parse(c.data.lines);
    if (lines.length === 0 || c.data.reminded_at) continue;
    const email = z.string().parse(c.data.customer);
    await mcp.call(
      "notify_send",
      {
        template: "cart-reminder",
        to: { userId: email },
        variables: { name: email.split("@")[0] ?? email },
        channels: ["in_app"],
        idempotencyKey: `cart-reminder-${c.id}-${now}`,
      },
      anything,
    );
    await mcp.call(
      "update_entry",
      { collection: "carts", id: c.id, data: { reminded_at: now } },
      anything,
    );
    sent++;
  }
  return sent;
}
