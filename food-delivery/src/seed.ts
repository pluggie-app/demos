import { pathToFileURL } from "node:url";
import { z } from "zod";
import { callTool } from "./mcp.js";
import { COURIERS, RESTAURANTS } from "./data.js";
import { parseEnv } from "./env.js";
import { ApiError, isServiceDown, send } from "./http.js";
import { FEATURES, requestsFor } from "./requests.js";

const mintedSchema = z.object({ token: z.string().min(1), info: z.object({ id: z.string() }) });
const idSchema = z.object({ id: z.string().min(1) });
const namedPage = z.object({
  entries: z.array(z.object({ id: z.string(), data: z.record(z.string(), z.unknown()) })),
});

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
  for (const feature of FEATURES) {
    await send(`features.on ${feature}`, manage.featureOn(feature), z.unknown());
    out(`  ${feature}`);
  }

  // The gateway and Content tools take an environment token, not the personal one; it lives in memory for this run only.
  const minted = await send(
    "environmentTokens.create",
    manage.mintToken("demo-food-delivery-seed"),
    mintedSchema,
  );
  const r = requestsFor(cfg, minted.token);
  try {
    out("2. media");
    const image = await send("media.upload", r.uploadImage(), idSchema);
    out(`  uploaded ${image.id}`);

    out("3. catalog: dishes, photos and prices");
    await once("catalog.types.create", () =>
      send("catalog.types.create", r.createType(), z.unknown()),
    );
    for (const rest of RESTAURANTS) {
      for (const dish of rest.dishes) {
        await once(`product ${dish.sku}`, () =>
          send("catalog.products.create", r.createProduct(rest, dish, image.id), z.unknown()),
        );
        await send("catalog.products.publish", r.publish(dish), z.unknown());
      }
      out(`  ${rest.name}: ${rest.dishes.length} dishes published`);
    }
    await once("catalog.price-lists.create", () =>
      send("catalog.price-lists.create", r.createPriceList(), z.unknown()),
    );
    await send("catalog.prices.set", r.setPrices(), z.unknown());
    out("  prices set");

    out("4. search: one index over every dish");
    await once("search.indexes.create", () =>
      send("search.indexes.create", r.createIndex(), z.unknown()),
    );
    const docs = RESTAURANTS.flatMap((rest) =>
      rest.dishes.map((d) => ({
        id: d.sku,
        data: {
          title: d.title,
          description: d.description,
          restaurant: rest.name,
          cuisine: rest.cuisine,
          sku: d.sku,
          price: d.price,
        },
      })),
    );
    await send("search.documents.write", r.indexDishes(docs), z.unknown());
    out(`  ${docs.length} dishes indexed`);

    out("5. geo: the service area");
    try {
      await once("geo.fences.create", () =>
        send("geo.fences.create", r.createFence(), z.unknown()),
      );
    } catch (e) {
      if (!isServiceDown(e)) throw e;
      out(
        "  WARNING: the Geo service is down on this server; the service area is not created and positions stay in Content",
      );
    }

    out("6. notify: the order-update template");
    await once("notify.templates order", () =>
      send("notify.templates.create", r.createOrderTemplate(), z.unknown()),
    );

    out("7. payments: test-mode merchant (the fake processor, no card, no Stripe key)");
    await send("payments.merchant.onboard", r.onboardMerchant(), z.unknown());

    out("8. content: restaurants and couriers (the pool itself comes from pluggie.yaml)");
    const have = await callTool("restaurants.query", r.queryEntries("restaurants"), namedPage);
    const slugs = new Set(have.entries.map((e) => e.data.slug));
    for (const rest of RESTAURANTS) {
      if (slugs.has(rest.slug)) {
        out(`  ${rest.name}: exists, skipped`);
        continue;
      }
      await callTool(
        "restaurants.create",
        r.createEntry("restaurants", {
          name: rest.name,
          slug: rest.slug,
          cuisine: rest.cuisine,
          blurb: rest.blurb,
          rating: rest.rating,
          eta_minutes: rest.etaMinutes,
          is_open: true,
          location: rest.location,
        }),
        z.unknown(),
      );
      out(`  ${rest.name}`);
    }
    const couriers = await callTool("couriers.query", r.queryEntries("couriers"), namedPage);
    const ids = new Map(couriers.entries.map((e) => [e.data.name, e.id]));
    out("9. dispatch: every courier goes online as an agent of the deliveries pool");
    for (const c of COURIERS) {
      let id = ids.get(c.name);
      if (id === undefined) {
        const created = await callTool(
          "couriers.create",
          r.createEntry("couriers", { name: c.name, vehicle: c.vehicle }),
          idSchema,
        );
        id = created.id;
        out(`  courier ${c.name}`);
      }
      await send("dispatch.agents.put", r.putAgent(id, "online"), z.unknown());
      try {
        await send("dispatch.agents.locate", r.locateAgent(id, c.location), z.unknown());
      } catch (e) {
        if (!isServiceDown(e)) throw e;
        out(`  WARNING: Geo is down, ${c.name} has no position yet, so no offers reach them`);
      }
      out(`  ${c.name} online`);
    }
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
