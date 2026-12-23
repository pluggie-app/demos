import { pathToFileURL } from "node:url";
import { z } from "zod";
import { parseEnv } from "./env.js";
import { ApiError, send } from "./http.js";
import {
  CART_LINES,
  PRODUCTS,
  FEATURES,
  cartTotal,
  demoCartTotal,
  formatMoney,
  requestsFor,
} from "./requests.js";

const mintedSchema = z.object({ token: z.string().min(1), info: z.object({ id: z.string() }) });
const idSchema = z.object({ id: z.string().min(1) });
const cartSchema = z.object({
  id: z.string().min(1),
  lines: z.array(z.object({ sku: z.string(), qty: z.number(), lineTotal: z.number() })),
});
const paymentSchema = z.object({ payment: z.object({ id: z.string(), status: z.string() }) });
const inboxSchema = z.object({ items: z.array(z.object({ title: z.string(), body: z.string() })) });

const out = (line: string): void => void process.stdout.write(`${line}\n`);

/** A re-run hits what exists already: a conflict means "done before", anything else is a failure. */
async function once<T>(step: string, run: () => Promise<T>): Promise<T | null> {
  try {
    return await run();
  } catch (err) {
    if (err instanceof ApiError && err.status === 409) {
      out(`  ${step}: exists, skipped`);
      return null;
    }
    throw err;
  }
}

export async function seed(env: Readonly<Record<string, string | undefined>>): Promise<void> {
  const cfg = parseEnv(env);
  const manage = requestsFor(cfg, null);

  out("1. features on");
  for (const feature of FEATURES.filter((f) => !(cfg.skipCommerce && f === "commerce"))) {
    await send(`features.on ${feature}`, manage.featureOn(feature), z.unknown());
    out(`  ${feature}`);
  }

  // The gateway takes an environment token, not the personal one; it lives in memory for this run only.
  const minted = await send("environmentTokens.create", manage.mintToken(), mintedSchema);
  const r = requestsFor(cfg, minted.token);
  try {
    out("2. media");
    const image = await send("media.upload", r.uploadImage(), idSchema);
    out(`  uploaded ${image.id}`);

    out("3. catalog");
    await once("catalog.types.create", () =>
      send("catalog.types.create", r.createType(), z.unknown()),
    );
    for (const p of PRODUCTS) {
      await once(`product ${p.handle}`, () =>
        send("catalog.products.create", r.createProduct(p, image.id), z.unknown()),
      );
      await send("catalog.products.publish", r.publish(p), z.unknown());
      out(`  ${p.handle} published`);
    }
    await once("catalog.locations.create", () =>
      send("catalog.locations.create", r.createLocation(), z.unknown()),
    );
    for (const p of PRODUCTS) await send("catalog.stock.adjust", r.adjustStock(p), z.unknown());
    await once("catalog.price-lists.create", () =>
      send("catalog.price-lists.create", r.createPriceList(), z.unknown()),
    );
    await send("catalog.prices.set", r.setPrices(), z.unknown());
    out("  stock and prices set");

    out("4. commerce");
    let cart: { id: string; total: number };
    if (cfg.skipCommerce) {
      cart = { id: "demo-order", total: demoCartTotal() };
      out("  SKIP_COMMERCE set: no cart; paying the seeded prices");
    } else {
      const made = await send("commerce.carts.create", r.createCart(), cartSchema);
      cart = { id: made.id, total: cartTotal(made.lines) };
      out(`  cart ${cart.id}: ${CART_LINES.length} lines`);
    }
    const total = cart.total;
    out(`  total ${formatMoney(total)}`);

    out("5. payments (test mode: the fake processor, no card, no Stripe key)");
    await send("payments.merchant.onboard", r.onboardMerchant(), z.unknown());
    let { payment } = await send("payments.create", r.createPayment(cart.id, total), paymentSchema);
    if (payment.status !== "succeeded") {
      ({ payment } = await send("payments.confirm", r.confirmPayment(payment.id), paymentSchema));
    }
    out(`  payment ${payment.id}: ${payment.status}`);

    out("6. notify (in-app, no provider needed)");
    await once("notify.templates.create", () =>
      send("notify.templates.create", r.createTemplate(), z.unknown()),
    );
    await send("notify.send", r.sendNotification(cart.id, formatMoney(total)), z.unknown());
    const inbox = await send("notify.inbox.list", r.readInbox(), inboxSchema);
    for (const m of inbox.items) out(`  inbox: ${m.title} - ${m.body}`);
  } finally {
    await send("environmentTokens.revoke", manage.revokeToken(minted.info.id), z.unknown());
    out("seed token revoked");
  }
  out("done");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  seed(process.env).catch((err: unknown) => {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  });
}
