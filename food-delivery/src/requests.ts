import type { Config } from "./env.js";
import { buildRequest, type ApiRequest, type Method } from "./http.js";
import {
  ALL_DISHES,
  CHANNEL,
  CITY_CENTRE,
  CURRENCY,
  PRICE_LIST,
  SERVICE_AREA,
  type CartLine,
  type Dish,
  type LatLng,
  type Restaurant,
} from "./data.js";

/** Services Burrow needs, in the order they are switched on (Content first: the collections come from pluggie.yaml). */
export const FEATURES = [
  "content",
  "media",
  "catalog",
  "pluggie-search",
  "geo",
  "payments",
  "notify",
  "dispatch",
  "pluggie-auth",
] as const;

export const ORDER_TEMPLATE = "order-update";
export const POOL = "deliveries";
export const SEARCH_INDEX = "dishes";

/** A 1x1 PNG, so the Media step needs no file on disk. */
export const PIXEL_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

/** Builds the requests of one run: management calls with the user token, gateway calls with the minted one. */
export function requestsFor(cfg: Config, gatewayToken: string | null) {
  const manageBase = `${cfg.baseUrl}/api/manage/v1/apps/${encodeURIComponent(cfg.appId)}/environments/${encodeURIComponent(cfg.environment)}`;
  const manage = (method: Method, path: string, body?: unknown): ApiRequest =>
    buildRequest(method, `${manageBase}${path}`, cfg.token, body);
  const gateway = (): string => {
    if (gatewayToken === null) throw new Error("the gateway token is not minted yet");
    return gatewayToken;
  };
  const svc = (service: string, method: Method, path: string, body?: unknown): ApiRequest =>
    buildRequest(method, `${cfg.baseUrl}/api/v1/_svc/${service}${path}`, gateway(), body);
  /** One Content tool over MCP (entries are written with an authoring token, not the public delivery API). */
  const tool = (name: string, args: Record<string, unknown>): ApiRequest => ({
    ...buildRequest("POST", `${cfg.baseUrl}/api/mcp`, gateway(), {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: args },
    }),
  });

  return {
    featureOn: (feature: string) => manage("PUT", `/features/${feature}`, {}),
    planConfig: (yaml: string) => manage("POST", "/config/plan", { yaml }),
    applyConfig: (yaml: string, planHash: string) =>
      manage("POST", "/config/apply", { yaml, planHash }),
    mintToken: (label: string) => manage("POST", "/tokens", { label, scope: "mcp" }),
    revokeToken: (tokenId: string) => manage("DELETE", `/tokens/${encodeURIComponent(tokenId)}`),

    tool,
    queryEntries: (collection: string, where: unknown[] = [], limit = 100) =>
      tool("query_entries", { collection, where, limit }),
    createEntry: (collection: string, data: Record<string, unknown>, idempotencyKey?: string) =>
      tool("create_entry", { collection, data, ...(idempotencyKey ? { idempotencyKey } : {}) }),
    updateEntry: (collection: string, id: string, data: Record<string, unknown>) =>
      tool("update_entry", { collection, id, data }),
    getEntry: (collection: string, id: string) =>
      tool("get_entry", { collection, id, expand: ["restaurant", "courier"] }),

    uploadImage: () =>
      svc("media", "POST", "/attachments", {
        filename: "burrow.png",
        contentType: "image/png",
        visibility: "public",
        alt: "A Burrow dish photo",
        tags: ["demo-food-delivery"],
        dataBase64: PIXEL_PNG_BASE64,
      }),

    createType: () =>
      svc("catalog", "POST", "/types", {
        key: "meal",
        name: "Meal",
        attributes: [{ key: "restaurant", label: "Restaurant", kind: "text" }],
      }),
    createProduct: (restaurant: Restaurant, d: Dish, assetId: string) =>
      svc("catalog", "POST", "/products", {
        handle: d.sku.toLowerCase(),
        type: "meal",
        title: { en: d.title },
        description: { en: d.description },
        attributes: { restaurant: restaurant.slug },
        media: [{ assetId, alt: d.title }],
        skus: [{ code: d.sku }],
      }),
    publish: (d: Dish) =>
      svc("catalog", "POST", `/products/${encodeURIComponent(d.sku.toLowerCase())}/publish`, {
        channels: [CHANNEL],
      }),
    createPriceList: () =>
      svc("catalog", "POST", "/price-lists", {
        key: PRICE_LIST,
        name: "Burrow (USD)",
        channel: CHANNEL,
        // Catalog takes ISO 4217 in capitals; Payments takes it lowercase.
        currency: CURRENCY.toUpperCase(),
      }),
    setPrices: () =>
      svc("catalog", "PUT", `/price-lists/${PRICE_LIST}/prices`, {
        entries: ALL_DISHES.map((d) => ({ sku: d.sku, amount: d.price })),
      }),
    resolvePrices: (lines: readonly CartLine[]) =>
      svc("catalog", "POST", "/prices/resolve", {
        skus: lines.map((l) => l.sku),
        channel: CHANNEL,
        currency: CURRENCY.toUpperCase(),
      }),

    createIndex: () =>
      svc("search", "POST", "/indexes", {
        name: SEARCH_INDEX,
        source: "custom",
        fields: ["title", "description", "restaurant", "cuisine"],
        facets: ["restaurant", "cuisine"],
        display: ["title", "description", "restaurant", "cuisine", "sku", "price"],
        synonyms: [
          ["fries", "chips"],
          ["bun", "bao"],
          ["soda", "lemonade", "shake"],
        ],
        language: "english",
      }),
    indexDishes: (docs: readonly { id: string; data: Record<string, unknown> }[]) =>
      svc("search", "POST", `/indexes/${SEARCH_INDEX}/documents`, { documents: docs }),
    searchDishes: (q: string) =>
      svc("search", "POST", "/query", { index: SEARCH_INDEX, q, limit: 12 }),

    createFence: () =>
      svc("geo", "POST", "/fences", {
        key: SERVICE_AREA,
        name: "Burrow service area",
        shape: { kind: "circle", center: CITY_CENTRE, radiusM: 6000 },
        tags: ["delivery"],
      }),
    ping: (subject: string, location: LatLng) =>
      svc("geo", "POST", "/positions", { subject, location }),

    putAgent: (id: string, status: "online" | "offline") =>
      svc("dispatch", "PUT", `/agents/${encodeURIComponent(id)}`, { id, pool: POOL, status }),
    locateAgent: (id: string, location: LatLng) =>
      svc("dispatch", "POST", `/agents/${encodeURIComponent(id)}/location`, { id, ...location }),
    createTask: (orderId: string, pickup: LatLng, dropoff: LatLng) =>
      svc("dispatch", "POST", "/tasks", {
        pool: POOL,
        kind: "delivery",
        pickup,
        dropoff,
        data: { orderId },
      }),
    getTask: (id: string) => svc("dispatch", "GET", `/tasks/${encodeURIComponent(id)}`),
    advanceTask: (id: string, to: string) =>
      svc("dispatch", "POST", `/tasks/${encodeURIComponent(id)}/advance`, { id, to }),
    completeTask: (id: string) =>
      svc("dispatch", "POST", `/tasks/${encodeURIComponent(id)}/complete`, { id }),
    cancelTask: (id: string) =>
      svc("dispatch", "POST", `/tasks/${encodeURIComponent(id)}/cancel`, { id }),
    listOffers: (agent: string) =>
      svc("dispatch", "GET", `/offers?agent=${encodeURIComponent(agent)}&status=pending`),
    acceptOffer: (id: string, agent: string) =>
      svc("dispatch", "POST", `/offers/${encodeURIComponent(id)}/accept`, { id, agent }),
    declineOffer: (id: string, agent: string) =>
      svc("dispatch", "POST", `/offers/${encodeURIComponent(id)}/decline`, { id, agent }),

    onboardMerchant: () => svc("payments", "POST", "/merchant/onboard", {}),
    createPayment: (orderId: string, amount: number, customer: string) =>
      svc("payments", "POST", "/payments", {
        idempotencyKey: `burrow-${orderId}`,
        amount,
        currency: CURRENCY,
        source: { service: "content", ref: orderId },
        subject: customer,
        method: "fake:ok",
      }),
    confirmPayment: (paymentId: string) =>
      svc("payments", "POST", `/payments/${encodeURIComponent(paymentId)}/confirm`, {
        method: "fake:ok",
      }),

    createOrderTemplate: () =>
      svc("notify", "POST", "/templates", {
        key: ORDER_TEMPLATE,
        transactional: true,
        variables: { orderRef: { type: "string" }, message: { type: "string" } },
        content: { in_app: { title: "Order {{orderRef}}", body: "{{message}}" } },
      }),
    notifyOrder: (userId: string, orderRef: string, status: string, message: string) =>
      svc("notify", "POST", "/send", {
        template: ORDER_TEMPLATE,
        to: { userId },
        variables: { orderRef, message },
        channels: ["in_app"],
        idempotencyKey: `burrow-${orderRef}-${status}`,
      }),
    readInbox: (userId: string) => svc("notify", "GET", `/inbox/${encodeURIComponent(userId)}`),
  };
}

export type Requests = ReturnType<typeof requestsFor>;
