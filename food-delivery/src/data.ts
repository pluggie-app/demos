/** Burrow's sample city: a few kitchens, a courier fleet and a price list. Minor units are cents. */

export interface LatLng {
  lat: number;
  lng: number;
}

export interface Dish {
  /** Catalog product handle and SKU code. */
  sku: string;
  title: string;
  description: string;
  price: number;
}

export type Cuisine = "burgers" | "noodles" | "pizza" | "curry" | "salads" | "desserts";

export interface Restaurant {
  slug: string;
  name: string;
  cuisine: Cuisine;
  blurb: string;
  rating: number;
  etaMinutes: number;
  location: LatLng;
  dishes: readonly Dish[];
}

export interface Courier {
  name: string;
  vehicle: "bike" | "scooter" | "car";
  location: LatLng;
}

export const CURRENCY = "usd";
export const CHANNEL = "web";
export const PRICE_LIST = "burrow-usd";
export const SERVICE_AREA = "service-area";
export const CITY_CENTRE: LatLng = { lat: 52.3702, lng: 4.8952 };
export const CUSTOMER = "demo-customer";
export const DISPATCH = "dispatch";
export const DELIVERY_FEE = 299;

export const RESTAURANTS: readonly Restaurant[] = [
  {
    slug: "nonna-bao",
    name: "Nonna Bao",
    cuisine: "noodles",
    blurb: "Hand-pulled noodles and steamed buns, made small and fast.",
    rating: 4.7,
    etaMinutes: 25,
    location: { lat: 52.3731, lng: 4.8922 },
    dishes: [
      {
        sku: "BAO-PORK",
        title: "Pork bao (2)",
        description: "Steamed buns, hoisin, pickled cucumber.",
        price: 850,
      },
      {
        sku: "BAO-NOODLE",
        title: "Chilli oil noodles",
        description: "Wheat noodles, black vinegar, peanut crunch.",
        price: 1150,
      },
      {
        sku: "BAO-BROTH",
        title: "Ginger chicken broth",
        description: "Clear broth, spring onion, soft egg.",
        price: 1050,
      },
      {
        sku: "BAO-GREENS",
        title: "Garlic greens",
        description: "Wok-charred pak choi.",
        price: 650,
      },
    ],
  },
  {
    slug: "stack-and-smoke",
    name: "Stack & Smoke",
    cuisine: "burgers",
    blurb: "Smash burgers, smoked onions, proper chips.",
    rating: 4.5,
    etaMinutes: 20,
    location: { lat: 52.3676, lng: 4.9041 },
    dishes: [
      {
        sku: "STACK-CLASSIC",
        title: "Classic smash",
        description: "Double patty, American cheese, pickles.",
        price: 1250,
      },
      {
        sku: "STACK-SMOKE",
        title: "Smoked onion burger",
        description: "Beef patty, smoked onion jam, rocket.",
        price: 1400,
      },
      {
        sku: "STACK-CHIPS",
        title: "Skin-on chips",
        description: "Sea salt, rosemary.",
        price: 550,
      },
      {
        sku: "STACK-SHAKE",
        title: "Salted caramel shake",
        description: "Thick, cold, shareable (not really).",
        price: 700,
      },
    ],
  },
  {
    slug: "tandoor-tide",
    name: "Tandoor Tide",
    cuisine: "curry",
    blurb: "Slow curries and charcoal breads from a family kitchen.",
    rating: 4.8,
    etaMinutes: 35,
    location: { lat: 52.3644, lng: 4.8869 },
    dishes: [
      {
        sku: "TIDE-BUTTER",
        title: "Butter chicken",
        description: "Tomato, cream, fenugreek.",
        price: 1500,
      },
      { sku: "TIDE-DAAL", title: "Black daal", description: "Slow-cooked overnight.", price: 1200 },
      { sku: "TIDE-NAAN", title: "Garlic naan", description: "Charcoal-blistered.", price: 400 },
      {
        sku: "TIDE-RICE",
        title: "Saffron rice",
        description: "Basmati, saffron, fried onion.",
        price: 450,
      },
    ],
  },
  {
    slug: "leaf-lab",
    name: "Leaf Lab",
    cuisine: "salads",
    blurb: "Grain bowls and salads built to travel.",
    rating: 4.4,
    etaMinutes: 15,
    location: { lat: 52.3709, lng: 4.9012 },
    dishes: [
      {
        sku: "LEAF-FARRO",
        title: "Farro and roast squash",
        description: "Tahini, pomegranate, mint.",
        price: 1300,
      },
      {
        sku: "LEAF-CRUNCH",
        title: "Crunch salad",
        description: "Cabbage, apple, toasted seeds.",
        price: 1100,
      },
      {
        sku: "LEAF-LEMONADE",
        title: "Cloudy lemonade",
        description: "Lemon, honey, ginger.",
        price: 450,
      },
    ],
  },
];

export const COURIERS: readonly Courier[] = [
  { name: "Ines", vehicle: "bike", location: { lat: 52.3718, lng: 4.8931 } },
  { name: "Kofi", vehicle: "scooter", location: { lat: 52.3665, lng: 4.9033 } },
  { name: "Mara", vehicle: "bike", location: { lat: 52.3601, lng: 4.8847 } },
];

export const ALL_DISHES: readonly Dish[] = RESTAURANTS.flatMap((r) => r.dishes);

export interface CartLine {
  sku: string;
  qty: number;
}

/** Order states in the order they happen; `cancelled` is the only way out before pick-up. */
export const ORDER_FLOW = [
  "placed",
  "accepted",
  "preparing",
  "ready",
  "picked_up",
  "delivered",
] as const;
export type OrderStatus = (typeof ORDER_FLOW)[number] | "cancelled";

export function nextStatus(status: OrderStatus): OrderStatus | null {
  if (status === "cancelled") return null;
  const i = ORDER_FLOW.indexOf(status);
  return ORDER_FLOW[i + 1] ?? null;
}

/** Great-circle distance in metres. */
export function distanceM(a: LatLng, b: LatLng): number {
  const rad = (d: number): number => (d * Math.PI) / 180;
  const h =
    Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(h));
}

/** The closest of `couriers` to `target`, or null when there are none. */
export function nearest<T extends { location: LatLng }>(
  couriers: readonly T[],
  target: LatLng,
): T | null {
  let best: T | null = null;
  for (const c of couriers) {
    if (best === null || distanceM(c.location, target) < distanceM(best.location, target)) best = c;
  }
  return best;
}

/** Moves `from` towards `to` by `fraction` (0..1): a courier's next ping. */
export function stepToward(from: LatLng, to: LatLng, fraction: number): LatLng {
  return {
    lat: from.lat + (to.lat - from.lat) * fraction,
    lng: from.lng + (to.lng - from.lng) * fraction,
  };
}

export const formatMoney = (minor: number): string =>
  `${(minor / 100).toFixed(2)} ${CURRENCY.toUpperCase()}`;

/** Sum of resolved line prices plus the delivery fee. `prices` maps SKU to its unit price. */
export function orderTotal(
  lines: readonly CartLine[],
  prices: ReadonlyMap<string, number>,
): number {
  const items = lines.reduce((sum, l) => {
    const unit = prices.get(l.sku);
    if (unit === undefined) throw new Error(`no price for ${l.sku}`);
    if (!Number.isInteger(l.qty) || l.qty < 1) throw new Error(`bad quantity for ${l.sku}`);
    return sum + unit * l.qty;
  }, 0);
  return items + DELIVERY_FEE;
}
