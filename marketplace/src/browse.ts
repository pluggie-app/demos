import { z } from "zod";

export const productSchema = z.object({
  handle: z.string(),
  title: z.object({ en: z.string() }).loose(),
  description: z.object({ en: z.string() }).partial().loose(),
  attributes: z
    .object({
      vendor: z.string(),
      kind: z.string(),
      material: z.string(),
      image: z.string(),
      price_from: z.number(),
    })
    .loose(),
  options: z.array(z.object({ name: z.string(), values: z.array(z.string()) })),
  skus: z.array(z.object({ code: z.string(), options: z.record(z.string(), z.string()) }).loose()),
});

export interface Product {
  handle: string;
  title: string;
  description: string;
  vendor: string;
  kind: string;
  material: string;
  image: string;
  priceFrom: number;
  options: { name: string; values: string[] }[];
  skus: { code: string; options: Record<string, string> }[];
}

export function toProduct(raw: z.infer<typeof productSchema>): Product {
  return {
    handle: raw.handle,
    title: raw.title.en,
    description: raw.description.en ?? "",
    vendor: raw.attributes.vendor,
    kind: raw.attributes.kind,
    material: raw.attributes.material,
    image: raw.attributes.image,
    priceFrom: raw.attributes.price_from,
    options: raw.options,
    skus: raw.skus.map((s) => ({ code: s.code, options: s.options })),
  };
}

export const FACETS = ["vendor", "kind", "material"] as const;
export type FacetKey = (typeof FACETS)[number];

export const querySchema = z.object({
  q: z.string().trim().max(100).default(""),
  vendor: z.string().optional(),
  kind: z.string().optional(),
  material: z.string().optional(),
  min: z.coerce.number().int().min(0).optional(),
  max: z.coerce.number().int().min(0).optional(),
  sort: z.enum(["featured", "price-asc", "price-desc", "name"]).default("featured"),
});
export type BrowseQuery = z.infer<typeof querySchema>;

/** Facet filters the shopper has chosen, then the text search, the price range and the order. */
export function applyQuery(products: readonly Product[], q: BrowseQuery): Product[] {
  const words = q.q.toLowerCase().split(/\s+/).filter(Boolean);
  const hits = products.filter((p) => matches(p, q, words));
  const sorted = [...hits];
  if (q.sort === "price-asc") sorted.sort((a, b) => a.priceFrom - b.priceFrom);
  if (q.sort === "price-desc") sorted.sort((a, b) => b.priceFrom - a.priceFrom);
  if (q.sort === "name") sorted.sort((a, b) => a.title.localeCompare(b.title));
  return sorted;
}

function matches(p: Product, q: BrowseQuery, words: string[]): boolean {
  if (q.vendor && p.vendor !== q.vendor) return false;
  if (q.kind && p.kind !== q.kind) return false;
  if (q.material && p.material !== q.material) return false;
  if (q.min !== undefined && p.priceFrom < q.min) return false;
  if (q.max !== undefined && p.priceFrom > q.max) return false;
  const text = `${p.title} ${p.description} ${p.vendor} ${p.kind} ${p.material}`.toLowerCase();
  return words.every((w) => text.includes(w));
}

export interface FacetValue {
  value: string;
  count: number;
}

/**
 * Counts per facet value. Each facet ignores its own filter, so choosing a maker still shows the others
 * (the usual faceted-search behaviour).
 */
export function facetCounts(
  products: readonly Product[],
  q: BrowseQuery,
): Record<FacetKey, FacetValue[]> {
  const out = {} as Record<FacetKey, FacetValue[]>;
  for (const key of FACETS) {
    const scope = applyQuery(products, { ...q, [key]: undefined });
    const counts = new Map<string, number>();
    for (const p of scope) counts.set(p[key], (counts.get(p[key]) ?? 0) + 1);
    out[key] = [...counts]
      .map(([value, count]) => ({ value, count }))
      .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
  }
  return out;
}
