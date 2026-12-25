import { pathToFileURL } from "node:url";
import { z } from "zod";
import { Burrow } from "./burrow.js";
import { CITY_CENTRE, CUSTOMER, formatMoney } from "./data.js";
import { parseEnv } from "./env.js";
import { send } from "./http.js";
import { requestsFor } from "./requests.js";

const mintedSchema = z.object({ token: z.string().min(1), info: z.object({ id: z.string() }) });
const out = (line: string): void => void process.stdout.write(`${line}\n`);

/** Polls the couriers' offers until one is for this order (Dispatch offers one courier at a time, nearest first). */
async function waitForOffer(
  app: Burrow,
  orderId: string,
  attempts = 20,
): Promise<{ courier: string; offerId: string }> {
  for (let i = 0; i < attempts; i++) {
    for (const c of await app.couriers()) {
      const offer = (await app.offersFor(c.id)).find((o) => o.order.id === orderId);
      if (offer) return { courier: c.id, offerId: offer.offer.id };
    }
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  throw new Error("no courier was offered the delivery; is Geo up and are the couriers online?");
}

/** One full order through the API: customer orders and pays, the restaurant prepares, a courier accepts the offer and delivers, the customer is told at each step. */
export async function flow(env: Readonly<Record<string, string | undefined>>): Promise<void> {
  const cfg = parseEnv(env);
  const manage = requestsFor(cfg, null);
  const minted = await send(
    "environmentTokens.create",
    manage.mintToken("demo-food-delivery-flow"),
    mintedSchema,
  );
  try {
    const app = new Burrow({ baseUrl: cfg.baseUrl, token: minted.token });
    const customer = `${CUSTOMER}-${Date.now().toString(36)}`;

    out("1. customer: search, pick, order, pay");
    const found = await send(
      "search.query",
      requestsFor(cfg, minted.token).searchDishes("noodles"),
      z.object({
        hits: z.array(z.object({ id: z.string(), document: z.record(z.string(), z.unknown()) })),
        total: z.number(),
      }),
    );
    out(`  search "noodles": ${found.total} hits, top ${String(found.hits[0]?.document.title)}`);
    const restaurant = (await app.restaurants()).find((r) => r.data.slug === "nonna-bao");
    if (!restaurant) throw new Error("run `npm run seed` first: Nonna Bao is missing");
    const placed = await app.place({
      customer,
      restaurantId: restaurant.id,
      lines: [
        { sku: "BAO-PORK", qty: 2 },
        { sku: "BAO-NOODLE", qty: 1 },
      ],
      address: "Prinsengracht 263",
      destination: { lat: CITY_CENTRE.lat + 0.004, lng: CITY_CENTRE.lng - 0.006 },
      key: `flow-${customer}`,
    });
    out(
      `  order ${placed.id.slice(0, 8)} ${placed.data.status}, ${formatMoney(placed.data.total)}, payment ${String(placed.data.payment_id)}`,
    );

    out("2. restaurant: accept, prepare, ready (Dispatch offers the delivery to nearby couriers)");
    for (const step of ["accepted", "preparing", "ready"]) {
      const o = await app.advance(placed.id);
      out(`  ${o.data.status}`);
      if (o.data.status !== step) throw new Error(`expected ${step}, got ${o.data.status}`);
    }

    out("3. courier: take the offer, pick up, drive, deliver (live position on the order)");
    const offered = await waitForOffer(app, placed.id);
    out(`  courier ${offered.courier} has an offer for order ${placed.id.slice(0, 8)}`);
    await app.acceptOffer(offered.offerId, offered.courier);
    await app.pickUp(placed.id);
    const done = await app.deliver(placed.id);
    out(`  ${done.data.status}, last position ${JSON.stringify(done.data.courier_location)}`);
    if (done.data.status !== "delivered") throw new Error(`order ended ${done.data.status}`);
    const task = await app.delivery(placed.id);
    out(`  delivery task ${task?.status ?? "missing"}`);
    if (task?.status !== "completed") throw new Error("the delivery task did not complete");

    out("4. customer inbox");
    const inbox = await app.inbox(customer);
    for (const m of inbox) out(`  ${m.title}: ${m.body}`);
    if (inbox.length < 6) throw new Error(`expected 6 notifications, got ${inbox.length}`);
    out("done");
  } finally {
    await send("environmentTokens.revoke", manage.revokeToken(minted.info.id), z.unknown());
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  flow(process.env).catch((err: unknown) => {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  });
}
