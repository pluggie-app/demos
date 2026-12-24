import { describe, expect, it } from "vitest";
import type { z } from "zod";
import { applyQuery, facetCounts, querySchema, toProduct, type Product } from "../src/browse.ts";
import { McpError, type Mcp } from "../src/mcp.ts";
import {
  addReview,
  addToCart,
  advanceOrder,
  getCart,
  getWishlist,
  listOrders,
  listProducts,
  orderNumber,
  placeOrder,
  ratingSummary,
  remindAbandonedCarts,
  ShopError,
  skuTitles,
  toggleWish,
  upsertCustomer,
} from "../src/shop.ts";

type Row = { id: string; data: Record<string, unknown> };

/** An in-memory stand-in for the MCP endpoint: just enough of Content, Catalog, Payments and Notify. */
function fakeMcp(opts: { payment?: "succeeded" | "failed" } = {}) {
  const tables = new Map<string, Row[]>();
  const calls: { tool: string; args: Record<string, unknown> }[] = [];
  let seq = 0;
  const rows = (c: string) => tables.get(c) ?? tables.set(c, []).get(c)!;
  const mcp: Mcp = {
    async call<S extends z.ZodType>(tool: string, args: Record<string, unknown>, schema: S) {
      calls.push({ tool, args });
      const out = handle(tool, args);
      return schema.parse(out) as z.infer<S>;
    },
  };
  function handle(tool: string, a: Record<string, unknown>): unknown {
    const collection = String(a.collection);
    switch (tool) {
      case "query_entries": {
        const where = (a.where ?? []) as { field: string; op: string; value: unknown }[];
        const hits = rows(collection).filter((r) =>
          where.every((w) => {
            const v = r.data[w.field];
            return w.op === "eq"
              ? v === w.value
              : w.op === "lt"
                ? Number(v) < Number(w.value)
                : false;
          }),
        );
        return { entries: hits, limit: 200, hasMore: false };
      }
      case "create_entry": {
        const row = { id: `id${++seq}`, data: { ...(a.data as object) } };
        rows(collection).push(row);
        return row;
      }
      case "update_entry": {
        const row = rows(collection).find((r) => r.id === a.id);
        if (!row) throw new McpError(tool, "E_NOT_FOUND");
        Object.assign(row.data, a.data);
        return row;
      }
      case "catalog_products_list":
        return { items: [rawProduct], nextCursor: null };
      case "catalog_prices_resolve":
        return {
          items: (a.skus as string[]).map((sku) => ({
            sku,
            amount: sku === "mug-s" ? 2000 : 3000,
            currency: "USD",
          })),
        };
      case "catalog_reservations_create":
        return { status: "held" };
      case "catalog_reservations_commit":
      case "catalog_reservations_release":
      case "notify_send":
      case "webhooks_events_publish":
        return {};
      case "payments_payments_create":
        return { payment: { id: "pay1", status: opts.payment ?? "succeeded" } };
      default:
        throw new McpError(tool, "unknown tool");
    }
  }
  return { mcp, calls, rows };
}

const rawProduct = {
  handle: "mug",
  title: { en: "Mug" },
  description: { en: "A mug" },
  attributes: {
    vendor: "kiln",
    kind: "Ceramics",
    material: "Stoneware",
    image: "u",
    price_from: 2000,
  },
  options: [{ name: "Size", values: ["s", "l"] }],
  skus: [
    { code: "mug-s", options: { Size: "s" } },
    { code: "mug-l", options: { Size: "l" } },
  ],
};

const ship = { name: "A", address: "1 Lane", city: "Town", postcode: "12345" };
const clock = { now: () => 1_000_000, random: () => 0.5 };

async function paidOrder(f: ReturnType<typeof fakeMcp>, email = "a@x.test") {
  const titles = skuTitles(await listProducts(f.mcp));
  await addToCart(f.mcp, email, { sku: "mug-s", qty: 2 });
  return placeOrder(f.mcp, { email, name: "A", shipTo: ship, titles }, clock);
}

describe("browse", () => {
  const products: Product[] = [
    toProduct(rawProduct as never),
    {
      ...toProduct(rawProduct as never),
      handle: "scarf",
      title: "Scarf",
      vendor: "loom",
      kind: "Textiles",
      material: "Wool",
      priceFrom: 5000,
    },
    {
      ...toProduct(rawProduct as never),
      handle: "lamp",
      title: "Lamp",
      vendor: "ember",
      kind: "Lighting",
      material: "Brass",
      priceFrom: 9000,
    },
  ];
  const q = (o: Record<string, unknown> = {}) => querySchema.parse(o);

  it("filters by facet, text and price", () => {
    expect(applyQuery(products, q({ kind: "Textiles" })).map((p) => p.handle)).toEqual(["scarf"]);
    expect(applyQuery(products, q({ vendor: "ember" })).map((p) => p.handle)).toEqual(["lamp"]);
    expect(applyQuery(products, q({ material: "Brass" })).map((p) => p.handle)).toEqual(["lamp"]);
    expect(applyQuery(products, q({ q: "wool scarf" })).map((p) => p.handle)).toEqual(["scarf"]);
    expect(applyQuery(products, q({ min: 3000, max: 6000 })).map((p) => p.handle)).toEqual([
      "scarf",
    ]);
    expect(applyQuery(products, q({ q: "nothing-matches" }))).toEqual([]);
  });

  it("sorts", () => {
    expect(applyQuery(products, q({ sort: "price-desc" }))[0]?.handle).toBe("lamp");
    expect(applyQuery(products, q({ sort: "price-asc" }))[0]?.handle).toBe("mug");
    expect(applyQuery(products, q({ sort: "name" })).map((p) => p.title)).toEqual([
      "Lamp",
      "Mug",
      "Scarf",
    ]);
    expect(applyQuery(products, q()).map((p) => p.handle)).toEqual(["mug", "scarf", "lamp"]);
  });

  it("counts each facet without its own filter", () => {
    const counts = facetCounts(products, q({ kind: "Textiles" }));
    expect(counts.kind.map((c) => c.value).sort()).toEqual(["Ceramics", "Lighting", "Textiles"]);
    expect(counts.vendor).toEqual([{ value: "loom", count: 1 }]);
  });

  it("rejects a bad sort", () => {
    expect(() => q({ sort: "random" })).toThrow();
  });
});

describe("shop", () => {
  it("lists products and titles every SKU with its variant", async () => {
    const f = fakeMcp();
    const products = await listProducts(f.mcp);
    expect(products[0]?.priceFrom).toBe(2000);
    expect(skuTitles(products).get("mug-l")).toBe("Mug (l)");
  });

  it("merges cart lines and keeps one cart per shopper", async () => {
    const f = fakeMcp();
    await addToCart(f.mcp, "a@x.test", { sku: "mug-s", qty: 2 });
    const lines = await addToCart(f.mcp, "a@x.test", { sku: "mug-s", qty: 19 });
    expect(lines).toEqual([{ sku: "mug-s", qty: 20 }]);
    await addToCart(f.mcp, "a@x.test", { sku: "mug-l", qty: 1 });
    expect(f.rows("carts")).toHaveLength(1);
    expect((await getCart(f.mcp, "a@x.test")).lines).toHaveLength(2);
    expect((await getCart(f.mcp, "b@x.test")).lines).toEqual([]);
  });

  it("toggles the wishlist", async () => {
    const f = fakeMcp();
    expect(await toggleWish(f.mcp, "a@x.test", "mug")).toEqual(["mug"]);
    expect(await toggleWish(f.mcp, "a@x.test", "lamp")).toEqual(["mug", "lamp"]);
    expect(await toggleWish(f.mcp, "a@x.test", "mug")).toEqual(["lamp"]);
    expect((await getWishlist(f.mcp, "a@x.test")).handles).toEqual(["lamp"]);
  });

  it("creates a customer once", async () => {
    const f = fakeMcp();
    await upsertCustomer(f.mcp, "a@x.test", "A");
    await upsertCustomer(f.mcp, "a@x.test", "A");
    expect(f.rows("customers")).toHaveLength(1);
  });

  it("places a paid order: holds stock, pays, commits, clears the cart and tells the shopper", async () => {
    const f = fakeMcp();
    const order = await paidOrder(f);
    expect(order).toMatchObject({
      status: "paid",
      total: 4000,
      paymentId: "pay1",
      customer: "a@x.test",
    });
    expect(order.number).toBe(orderNumber(1_000_000, 0.5));
    const tools = f.calls.map((c) => c.tool);
    for (const t of [
      "catalog_reservations_create",
      "payments_payments_create",
      "catalog_reservations_commit",
      "notify_send",
      "webhooks_events_publish",
    ]) {
      expect(tools).toContain(t);
    }
    expect((await getCart(f.mcp, "a@x.test")).lines).toEqual([]);
    const pay = f.calls.find((c) => c.tool === "payments_payments_create")?.args;
    expect(pay).toMatchObject({ amount: 4000, currency: "usd", method: "fake:ok" });
    expect(await listOrders(f.mcp, "a@x.test")).toHaveLength(1);
  });

  it("adds the shipping fee to the total and the payment, and keeps it on the order", async () => {
    const f = fakeMcp();
    const titles = skuTitles(await listProducts(f.mcp));
    await addToCart(f.mcp, "a@x.test", { sku: "mug-s", qty: 2 });
    const order = await placeOrder(
      f.mcp,
      { email: "a@x.test", name: "A", shipTo: ship, titles, shipping: 600 },
      clock,
    );
    expect(order).toMatchObject({ total: 4600, shipping: 600 });
    expect(f.calls.find((c) => c.tool === "payments_payments_create")?.args).toMatchObject({
      amount: 4600,
    });
    expect((await listOrders(f.mcp, "a@x.test"))[0]?.shipping).toBe(600);
  });

  it("refuses an empty cart", async () => {
    const f = fakeMcp();
    await expect(
      placeOrder(f.mcp, { email: "a@x.test", name: "A", shipTo: ship, titles: new Map() }, clock),
    ).rejects.toMatchObject({ code: "empty_cart" });
  });

  it("releases the hold and cancels the order when the payment fails", async () => {
    const f = fakeMcp({ payment: "failed" });
    await expect(paidOrder(f)).rejects.toBeInstanceOf(ShopError);
    expect(f.calls.map((c) => c.tool)).toContain("catalog_reservations_release");
    expect(f.rows("orders")[0]?.data.status).toBe("cancelled");
    expect((await getCart(f.mcp, "a@x.test")).lines).toHaveLength(1);
  });

  it("moves orders only along the allowed steps", async () => {
    const f = fakeMcp();
    const order = await paidOrder(f);
    await expect(advanceOrder(f.mcp, order.number, "delivered")).rejects.toMatchObject({
      code: "conflict",
    });
    expect((await advanceOrder(f.mcp, order.number, "shipped")).status).toBe("shipped");
    expect(f.calls.filter((c) => c.tool === "notify_send")).toHaveLength(2);
    await advanceOrder(f.mcp, order.number, "delivered");
    await expect(advanceOrder(f.mcp, order.number, "cancelled")).rejects.toBeInstanceOf(ShopError);
    await expect(advanceOrder(f.mcp, "LH-NOPE", "shipped")).rejects.toMatchObject({
      code: "not_found",
    });
  });

  it("lets only buyers review, once, and averages the ratings", async () => {
    const f = fakeMcp();
    const input = { handle: "mug", rating: 4, title: "Good", body: "" };
    await expect(addReview(f.mcp, "a@x.test", "A", input)).rejects.toMatchObject({
      code: "invalid",
    });
    await paidOrder(f);
    const review = await addReview(f.mcp, "a@x.test", "A", input);
    expect(review.verified).toBe(true);
    const summary = ratingSummary([review, { ...review, rating: 5 }]);
    expect(summary.get("mug")).toEqual({ average: 4.5, count: 2 });
  });

  it("reminds only carts idle for an hour, once", async () => {
    const f = fakeMcp();
    await addToCart(f.mcp, "a@x.test", { sku: "mug-s", qty: 1 });
    const saved = Number(f.rows("carts")[0]?.data.saved_at);
    expect(await remindAbandonedCarts(f.mcp, saved + 1000)).toBe(0);
    expect(await remindAbandonedCarts(f.mcp, saved + 3_700_000)).toBe(1);
    expect(await remindAbandonedCarts(f.mcp, saved + 3_700_000)).toBe(0);
  });
});
