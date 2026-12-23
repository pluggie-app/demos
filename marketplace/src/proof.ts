import { z } from "zod";
import { parseEnv } from "./env.ts";
import { createManage } from "./manage.ts";
import { createMcp, type Mcp } from "./mcp.ts";
import {
  addReview,
  addToCart,
  advanceOrder,
  listProducts,
  listReviews,
  placeOrder,
  ratingSummary,
  skuTitles,
  upsertCustomer,
} from "./shop.ts";

const stockSchema = z.object({
  items: z.array(z.object({ sku: z.string(), available: z.number() }).loose()),
});
const inboxSchema = z.object({ items: z.array(z.object({ title: z.string() }).loose()) });

async function available(mcp: Mcp, sku: string): Promise<number> {
  const out = await mcp.call(
    "catalog_stock_availability",
    { skus: [sku], channel: "web" },
    stockSchema,
  );
  return out.items[0]?.available ?? 0;
}

/** One full order through the same operations the web app uses; throws on the first thing that is off. */
export async function proof(mcp: Mcp, email = "proof-shopper@example.test"): Promise<string[]> {
  const log: string[] = [];
  const step = (line: string) => {
    log.push(line);
    console.log(`  ${line}`);
  };
  const products = await listProducts(mcp);
  const titles = skuTitles(products);
  step(`catalog: ${products.length} active products`);

  await upsertCustomer(mcp, email, "Proof Shopper");
  const mug = "harbour-mug-oat";
  const throwSku = "hearth-throw-rust";
  const before = await available(mcp, mug);
  await addToCart(mcp, email, { sku: mug, qty: 2 });
  await addToCart(mcp, email, { sku: throwSku, qty: 1 });
  step("cart: 2 lines");

  const order = await placeOrder(mcp, {
    email,
    name: "Proof Shopper",
    shipTo: { name: "Proof Shopper", address: "1 Loom Lane", city: "Portland", postcode: "97201" },
    titles,
  });
  if (order.status !== "paid")
    throw new Error(`order ${order.number} is ${order.status}, expected paid`);
  step(`order ${order.number}: paid, total ${order.total} cents, payment ${order.paymentId}`);

  const after = await available(mcp, mug);
  if (after !== before - 2)
    throw new Error(`stock of ${mug}: ${before} -> ${after}, expected ${before - 2}`);
  step(`stock: ${mug} ${before} -> ${after}`);

  await advanceOrder(mcp, order.number, "shipped", "Proof Shopper");
  await advanceOrder(mcp, order.number, "delivered");
  step("order shipped, then delivered");

  const review = await addReview(mcp, email, "Proof Shopper", {
    handle: "harbour-mug",
    rating: 5,
    title: "Arrived well wrapped",
    body: "Proof run.",
  });
  step(`review ${review.id}: verified=${review.verified}`);
  const summary = ratingSummary(await listReviews(mcp, "harbour-mug")).get("harbour-mug");
  step(`harbour-mug rating ${summary?.average} from ${summary?.count} reviews`);

  const inbox = await mcp.call("notify_inbox_list", { userId: email }, inboxSchema);
  const titlesSeen = inbox.items.map((i) => i.title);
  if (!titlesSeen.some((t) => t.includes(order.number)))
    throw new Error("no order notification in the inbox");
  step(`inbox: ${titlesSeen.join(" | ")}`);
  return log;
}

async function main(): Promise<void> {
  const cfg = parseEnv(process.env);
  const manage = createManage(cfg);
  const minted = await manage.mintToken("marketplace-proof");
  try {
    console.log("proof: one full order");
    await proof(createMcp(cfg.baseUrl, minted.token));
    console.log("proof passed");
  } finally {
    await manage.revokeToken(minted.info.id);
  }
}

if (process.argv[1]?.endsWith("proof.ts")) {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  });
}
