/** Loomhaven: the demo marketplace's data. Pure, so a test can check it without a server. */

export const BRAND = "Loomhaven";
export const CURRENCY = "USD";
export const CHANNEL = "web";
export const LOCATION = "makers-hub";
export const PRICE_LIST = "web-usd";
export const PRODUCT_TYPE = "goods";
/** Flat shipping per order, in cents; Makers' Circle members ship free. */
export const SHIPPING_CENTS = 600;

export const CIRCLE_NAME = "Loomhaven Makers' Circle";
export const PERK_FREE_SHIPPING = "free-shipping";
export const PERK_EARLY_ACCESS = "early-access";
export const CIRCLE_PERKS = [PERK_FREE_SHIPPING, PERK_EARLY_ACCESS] as const;

export interface CirclePlanSeed {
  key: string;
  name: string;
  /** The price shares the plan's key: one plan, one price. */
  interval: "month" | "year";
  cents: number;
  /** A trial belongs to the plan, so only the monthly plan has one. */
  trialDays: number;
}

export const CIRCLE_PLANS: readonly CirclePlanSeed[] = [
  {
    key: "circle-monthly",
    name: `${CIRCLE_NAME}, monthly`,
    interval: "month",
    cents: 800,
    trialDays: 14,
  },
  {
    key: "circle-yearly",
    name: `${CIRCLE_NAME}, yearly`,
    interval: "year",
    cents: 8000,
    trialDays: 0,
  },
];

export const PORTAL_ORIGINS = ["https://loomhaven.partners-0a6.workers.dev"];

/** The fake card tokens the test processor understands. */
export const TEST_CARDS = ["fake:ok", "fake:decline", "fake:3ds"] as const;
export type TestCard = (typeof TEST_CARDS)[number];

export const KINDS = ["Ceramics", "Textiles", "Lighting", "Stationery", "Jewelry"] as const;
export type Kind = (typeof KINDS)[number];

export interface VendorSeed {
  slug: string;
  name: string;
  tagline: string;
  about: string;
  city: string;
}

export const VENDORS: readonly VendorSeed[] = [
  {
    slug: "kiln-and-kin",
    name: "Kiln & Kin",
    tagline: "Wheel-thrown stoneware for slow mornings",
    about:
      "A three-person pottery in a converted bakery. Every piece is thrown, trimmed and glazed by hand.",
    city: "Portland",
  },
  {
    slug: "threadwell",
    name: "Threadwell",
    tagline: "Linen and wool woven on antique looms",
    about:
      "Threadwell weaves small runs of throws, towels and tote bags from undyed regional fibre.",
    city: "Asheville",
  },
  {
    slug: "ember-lane",
    name: "Ember Lane",
    tagline: "Candles and lamps with a warm glow",
    about: "Ember Lane pours soy candles and turns oak lamp bases in a workshop above a bookshop.",
    city: "Hudson",
  },
  {
    slug: "inkleaf-press",
    name: "Inkleaf Press",
    tagline: "Letterpress paper goods, printed one sheet at a time",
    about: "A one-woman letterpress studio printing notebooks and cards on cotton paper.",
    city: "Madison",
  },
  {
    slug: "saltmarsh-silver",
    name: "Saltmarsh Silver",
    tagline: "Recycled-silver jewellery shaped by the tide",
    about:
      "Saltmarsh casts rings and pendants from reclaimed silver, finished with sea-worn textures.",
    city: "Charleston",
  },
];

export interface ProductSeed {
  handle: string;
  vendor: string;
  kind: Kind;
  material: string;
  title: string;
  description: string;
  /** Option axes; one SKU per combination. */
  axes: readonly { name: string; values: readonly string[] }[];
  /** Price of the first variant in cents; each later value of the last axis adds `step`. */
  cents: number;
  step: number;
  stock: number;
}

export const PRODUCTS: readonly ProductSeed[] = [
  p(
    "harbour-mug",
    "kiln-and-kin",
    "Ceramics",
    "Stoneware",
    "Harbour mug",
    "A 350 ml mug with a thumb rest and a satin glaze.",
    [{ name: "glaze", values: ["oat", "slate", "moss"] }],
    2800,
    0,
  ),
  p(
    "tidepool-bowl",
    "kiln-and-kin",
    "Ceramics",
    "Stoneware",
    "Tidepool bowl",
    "A deep serving bowl, glazed inside like a rock pool.",
    [{ name: "size", values: ["small", "large"] }],
    4200,
    1800,
  ),
  p(
    "ridge-vase",
    "kiln-and-kin",
    "Ceramics",
    "Porcelain",
    "Ridge vase",
    "A ribbed bud vase that holds three stems.",
    [{ name: "glaze", values: ["bone", "ink"] }],
    3600,
    0,
  ),
  p(
    "hearth-throw",
    "threadwell",
    "Textiles",
    "Wool",
    "Hearth throw",
    "A heavy wool throw with a herringbone weave.",
    [{ name: "colour", values: ["oatmeal", "charcoal", "rust"] }],
    14800,
    0,
  ),
  p(
    "market-tote",
    "threadwell",
    "Textiles",
    "Linen",
    "Market tote",
    "A washed-linen tote with a reinforced base.",
    [{ name: "colour", values: ["natural", "indigo"] }],
    3900,
    0,
  ),
  p(
    "fieldday-towel",
    "threadwell",
    "Textiles",
    "Linen",
    "Field-day towel",
    "A quick-drying linen towel that softens with every wash.",
    [{ name: "size", values: ["hand", "bath"] }],
    2400,
    2200,
  ),
  p(
    "amber-candle",
    "ember-lane",
    "Lighting",
    "Soy wax",
    "Amber candle",
    "A hand-poured soy candle with notes of cedar and fig.",
    [{ name: "size", values: ["travel", "classic", "grand"] }],
    1800,
    1400,
  ),
  p(
    "oakstem-lamp",
    "ember-lane",
    "Lighting",
    "Oak",
    "Oak-stem lamp",
    "A turned oak table lamp with a linen shade.",
    [{ name: "finish", values: ["natural", "smoked"] }],
    11200,
    0,
  ),
  p(
    "dusk-taper",
    "ember-lane",
    "Lighting",
    "Beeswax",
    "Dusk tapers",
    "A pair of dipped beeswax tapers that burn for eight hours.",
    [{ name: "colour", values: ["honey", "ash"] }],
    2200,
    0,
  ),
  p(
    "fieldnotes-book",
    "inkleaf-press",
    "Stationery",
    "Cotton paper",
    "Field-notes notebook",
    "A stitched notebook with 96 pages of cotton paper.",
    [{ name: "cover", values: ["sage", "plum", "sand"] }],
    1900,
    0,
  ),
  p(
    "letterpress-cards",
    "inkleaf-press",
    "Stationery",
    "Cotton paper",
    "Letterpress card set",
    "Eight letterpress cards with matching envelopes.",
    [{ name: "design", values: ["botanical", "tides"] }],
    2600,
    0,
  ),
  p(
    "brass-pencil",
    "inkleaf-press",
    "Stationery",
    "Brass",
    "Brass pencil",
    "A solid-brass pencil that develops a patina.",
    [{ name: "length", values: ["short", "long"] }],
    3400,
    600,
  ),
  p(
    "tideline-ring",
    "saltmarsh-silver",
    "Jewelry",
    "Recycled silver",
    "Tideline ring",
    "A wide band with a hammered, sea-worn surface.",
    [{ name: "size", values: ["6", "7", "8", "9"] }],
    8400,
    0,
  ),
  p(
    "pebble-pendant",
    "saltmarsh-silver",
    "Jewelry",
    "Recycled silver",
    "Pebble pendant",
    "A smooth silver pebble on a 45 cm chain.",
    [{ name: "chain", values: ["45cm", "60cm"] }],
    6800,
    800,
  ),
  p(
    "sandbar-studs",
    "saltmarsh-silver",
    "Jewelry",
    "Recycled silver",
    "Sandbar studs",
    "Small textured studs with hypoallergenic posts.",
    [{ name: "finish", values: ["bright", "oxidised"] }],
    4800,
    0,
  ),
];

function p(
  handle: string,
  vendor: string,
  kind: Kind,
  material: string,
  title: string,
  description: string,
  axes: ProductSeed["axes"],
  cents: number,
  step: number,
): ProductSeed {
  return { handle, vendor, kind, material, title, description, axes, cents, step, stock: 25 };
}

export interface SkuSeed {
  code: string;
  options: Record<string, string>;
  cents: number;
}

/** One SKU per combination of option values, priced by position on the last axis. */
export function skusOf(product: ProductSeed): SkuSeed[] {
  let combos: Record<string, string>[] = [{}];
  for (const axis of product.axes) {
    combos = combos.flatMap((c) => axis.values.map((v) => ({ ...c, [axis.name]: v })));
  }
  const last = product.axes.at(-1);
  return combos.map((options) => ({
    code: [product.handle, ...Object.values(options)].join("-"),
    options,
    cents:
      product.cents + product.step * (last ? last.values.indexOf(options[last.name] ?? "") : 0),
  }));
}

export interface ReviewSeed {
  handle: string;
  name: string;
  email: string;
  rating: number;
  title: string;
  body: string;
}

export const REVIEWS: readonly ReviewSeed[] = [
  {
    handle: "harbour-mug",
    name: "Dana",
    email: "dana@example.test",
    rating: 5,
    title: "My daily mug",
    body: "Good weight, and the glaze has survived a month of dishwasher cycles.",
  },
  {
    handle: "harbour-mug",
    name: "Imran",
    email: "imran@example.test",
    rating: 4,
    title: "Lovely, a little small",
    body: "Beautiful, though I wanted a larger size.",
  },
  {
    handle: "hearth-throw",
    name: "Marta",
    email: "marta@example.test",
    rating: 5,
    title: "Worth every cent",
    body: "Heavy, warm and it drapes well.",
  },
  {
    handle: "amber-candle",
    name: "Leo",
    email: "leo@example.test",
    rating: 5,
    title: "Fills the room",
    body: "The fig note is subtle. Burned evenly to the end.",
  },
  {
    handle: "tideline-ring",
    name: "Priya",
    email: "priya@example.test",
    rating: 4,
    title: "Sits well",
    body: "Comfortable band. Order half a size up if between sizes.",
  },
];

export interface TemplateSeed {
  key: string;
  subject: string;
  text: string;
  title: string;
  body: string;
}

export const TEMPLATES: readonly TemplateSeed[] = [
  {
    key: "order-paid",
    subject: "Your Loomhaven order {{number}} is confirmed",
    text: "Thanks {{name}}. We received your payment of {{total}} for order {{number}}. The makers have been told.",
    title: "Order {{number}} confirmed",
    body: "Payment of {{total}} received. The makers are packing your order.",
  },
  {
    key: "order-shipped",
    subject: "Your Loomhaven order {{number}} is on its way",
    text: "Good news {{name}}: order {{number}} has shipped.",
    title: "Order {{number}} shipped",
    body: "It left the makers today.",
  },
  {
    key: "cart-reminder",
    subject: "Your Loomhaven cart is waiting",
    text: "Hi {{name}}, you left something in your cart. The makers are holding it for you.",
    title: "Your cart is waiting",
    body: "Pick up where you left off.",
  },
];

export function formatMoney(cents: number, currency = CURRENCY): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(cents / 100);
}
