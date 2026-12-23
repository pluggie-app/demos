import { z } from "zod";
import { makePng } from "./art.ts";
import { parseEnv } from "./env.ts";
import { createManage } from "./manage.ts";
import { createMcp, type Mcp } from "./mcp.ts";
import {
  BRAND,
  CHANNEL,
  LOCATION,
  PRICE_LIST,
  PRODUCT_TYPE,
  PRODUCTS,
  REVIEWS,
  VENDORS,
  skusOf,
  type ProductSeed,
} from "./model.ts";
import { PAGES } from "./pages.ts";

const anything = z.unknown();
const assetSchema = z.object({ id: z.string(), url: z.string(), tags: z.array(z.string()) });
const assetList = z.object({ items: z.array(assetSchema), nextCursor: z.string().nullable() });
const productList = z.object({
  items: z.array(z.object({ handle: z.string() }).loose()),
  nextCursor: z.string().nullable(),
});
const formList = z.array(z.object({ id: z.string(), slug: z.string() }).loose());

export interface Report {
  vendors: number;
  products: number;
  pages: number;
  reviews: number;
  assets: number;
}

/** The image of one product: reuses a tagged upload (upload is not idempotent), else makes one. */
async function assetFor(mcp: Mcp, tag: string, known: Map<string, z.infer<typeof assetSchema>>) {
  const existing = known.get(tag);
  if (existing) return { asset: existing, created: false };
  const asset = await mcp.call(
    "media_upload",
    {
      filename: `${tag}.png`,
      contentType: "image/png",
      visibility: "public",
      tags: [BRAND.toLowerCase(), tag],
      alt: `Illustration for ${tag}`,
      dataBase64: makePng(tag).toString("base64"),
    },
    assetSchema,
  );
  return { asset, created: true };
}

async function knownAssets(mcp: Mcp): Promise<Map<string, z.infer<typeof assetSchema>>> {
  const out = new Map<string, z.infer<typeof assetSchema>>();
  let cursor: string | undefined;
  do {
    const page = await mcp.call("media_list", cursor ? { cursor } : {}, assetList);
    for (const a of page.items) for (const t of a.tags) out.set(t, a);
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  return out;
}

async function existingHandles(mcp: Mcp): Promise<Set<string>> {
  const handles = new Set<string>();
  let cursor: string | undefined;
  do {
    const page = await mcp.call(
      "catalog_products_list",
      { limit: 100, ...(cursor ? { cursor } : {}) },
      productList,
    );
    for (const p of page.items) handles.add(p.handle);
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  return handles;
}

/** Every step is safe to repeat, so a run that stopped halfway finishes on the next one. */
async function ensureProduct(
  mcp: Mcp,
  product: ProductSeed,
  vendorName: string,
  image: { url: string; id: string } | undefined,
  exists: boolean,
) {
  const skus = skusOf(product);
  if (!exists && image)
    await mcp.call(
      "catalog_products_create",
      {
        handle: product.handle,
        type: PRODUCT_TYPE,
        title: { en: product.title },
        description: { en: product.description },
        attributes: {
          vendor: vendorName,
          kind: product.kind,
          material: product.material,
          image: image.url,
          price_from: Math.min(...skus.map((s) => s.cents)),
        },
        options: product.axes.map((a) => ({ name: a.name, values: [...a.values] })),
        media: [{ assetId: image.id, alt: product.title }],
        skus: skus.map((s) => ({ code: s.code, options: s.options, attributes: {}, media: [] })),
      },
      anything,
    );
  await mcp.call(
    "catalog_prices_set",
    {
      key: PRICE_LIST,
      entries: skus.map((s) => ({ sku: s.code, amount: s.cents, compareAt: null, tiers: [] })),
    },
    anything,
  );
  for (const s of skus) {
    await mcp.call(
      "catalog_stock_adjust",
      {
        sku: s.code,
        location: LOCATION,
        delta: product.stock,
        reason: "seed",
        key: `seed-${s.code}`,
      },
      anything,
    );
  }
  await mcp.call(
    "catalog_products_publish",
    { ref: product.handle, channels: [CHANNEL] },
    anything,
  );
}

/** Creates an entry once: the idempotency key makes a rerun a no-op. */
async function entry(mcp: Mcp, collection: string, key: string, data: Record<string, unknown>) {
  await mcp.call(
    "create_entry",
    {
      collection,
      data,
      idempotencyKey: key,
      ...(collection === "pages" ? { allowExplicitWorkflowState: true } : {}),
    },
    anything,
  );
}

export async function seed(mcp: Mcp): Promise<Report> {
  const report: Report = { vendors: 0, products: 0, pages: 0, reviews: 0, assets: 0 };

  for (const v of VENDORS) {
    await entry(mcp, "vendors", `vendor-${v.slug}`, {
      name: v.name,
      slug: v.slug,
      tagline: v.tagline,
      about: v.about,
      city: v.city,
    });
    report.vendors++;
  }

  const assets = await knownAssets(mcp);
  const have = await existingHandles(mcp);
  for (const product of PRODUCTS) {
    const vendor = VENDORS.find((v) => v.slug === product.vendor);
    if (!vendor)
      throw new Error(`product ${product.handle} names unknown vendor ${product.vendor}`);
    const exists = have.has(product.handle);
    let image: { url: string; id: string } | undefined;
    if (!exists) {
      const made = await assetFor(mcp, product.handle, assets);
      if (made.created) report.assets++;
      image = made.asset;
    }
    await ensureProduct(mcp, product, vendor.name, image, exists);
    report.products++;
    console.log(`  product ${product.handle}`);
  }

  for (const page of PAGES) {
    await entry(mcp, "pages", `page-${page.slug}`, {
      title: page.title,
      slug: page.slug,
      body: page.body,
      layout: page.layout,
      status: "published",
      seo: { title: `${page.title} · ${BRAND}`, description: page.description },
    });
    report.pages++;
  }

  const forms = await mcp.call("list_forms", {}, formList);
  if (!forms.some((f) => f.slug === "contact")) {
    const saved = await mcp.call(
      "save_form",
      {
        name: "Contact the makers",
        slug: "contact",
        definition: {
          steps: [
            {
              id: "main",
              fields: [
                { type: "text", id: "name", label: "Your name", required: true },
                { type: "email", id: "email", label: "Email", required: true },
                {
                  type: "select",
                  id: "topic",
                  label: "Topic",
                  options: [
                    { value: "order", label: "An order" },
                    { value: "selling", label: "Selling on Loomhaven" },
                    { value: "other", label: "Something else" },
                  ],
                },
                {
                  type: "textarea",
                  id: "message",
                  label: "Message",
                  required: true,
                  maxLength: 2000,
                },
              ],
            },
          ],
        },
      },
      z.object({ id: z.string() }).loose(),
    );
    await mcp.call("set_form_status", { id: saved.id, status: "live" }, anything);
  }

  for (const r of REVIEWS) {
    await entry(mcp, "reviews", `review-${r.handle}-${r.email}`, {
      handle: r.handle,
      customer: r.email,
      name: r.name,
      rating: r.rating,
      title: r.title,
      body: r.body,
    });
    report.reviews++;
  }
  return report;
}

export async function countEntries(mcp: Mcp, collection: string): Promise<number> {
  const out = await mcp.call(
    "count_entries",
    { collection },
    z.object({ count: z.number() }).loose(),
  );
  return out.count;
}

async function main(): Promise<void> {
  const cfg = parseEnv(process.env);
  const manage = createManage(cfg);
  const minted = await manage.mintToken("marketplace-seed");
  try {
    const mcp = createMcp(cfg.baseUrl, minted.token);
    console.log("seeding");
    const report = await seed(mcp);
    console.log(JSON.stringify(report));
    console.log(
      "entries",
      JSON.stringify({
        vendors: await countEntries(mcp, "vendors"),
        reviews: await countEntries(mcp, "reviews"),
      }),
    );
  } finally {
    await manage.revokeToken(minted.info.id);
  }
}

if (process.argv[1]?.endsWith("seed.ts")) {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  });
}
