import type { Config } from "./env.js";
import { buildRequest, type ApiRequest, type Method } from "./http.js";

/** The features the store needs, in the order they are switched on. */
export const FEATURES = ["media", "catalog", "commerce", "payments", "notify"] as const;

export const CURRENCY = "usd";
export const CHANNEL = "web";
export const LOCATION = "main";
export const PRICE_LIST = "web-usd";
export const CUSTOMER = "demo-customer";
export const TEMPLATE = "order-paid";

/** A 1x1 PNG, so the Media step needs no file on disk. */
export const PIXEL_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

export interface DemoProduct {
  handle: string;
  title: string;
  sku: string;
  /** Minor units (cents). */
  price: number;
  stock: number;
}

export const PRODUCTS: readonly DemoProduct[] = [
  { handle: "demo-mug", title: "Demo mug", sku: "DEMO-MUG", price: 1200, stock: 40 },
  { handle: "demo-tee", title: "Demo t-shirt", sku: "DEMO-TEE", price: 2500, stock: 25 },
  { handle: "demo-cap", title: "Demo cap", sku: "DEMO-CAP", price: 1800, stock: 10 },
];

/** Cart lines: what the demo customer buys. */
export const CART_LINES: readonly { sku: string; qty: number }[] = [
  { sku: "DEMO-MUG", qty: 2 },
  { sku: "DEMO-TEE", qty: 1 },
];

/** Builds the requests of one run: management calls with the user token, gateway calls with the minted one. */
export function requestsFor(cfg: Config, gatewayToken: string | null) {
  const manageBase = `${cfg.baseUrl}/api/manage/v1/apps/${encodeURIComponent(cfg.appId)}/environments/${encodeURIComponent(cfg.environment)}`;
  const manage = (method: Method, path: string, body?: unknown): ApiRequest =>
    buildRequest(method, `${manageBase}${path}`, cfg.token, body);
  const svc = (service: string, method: Method, path: string, body?: unknown): ApiRequest => {
    if (gatewayToken === null) throw new Error("the gateway token is not minted yet");
    return buildRequest(method, `${cfg.baseUrl}/api/v1/_svc/${service}${path}`, gatewayToken, body);
  };

  return {
    featureOn: (feature: string) => manage("PUT", `/features/${feature}`, {}),
    mintToken: () => manage("POST", "/tokens", { label: "demo-store-seed", scope: "mcp" }),
    revokeToken: (tokenId: string) => manage("DELETE", `/tokens/${encodeURIComponent(tokenId)}`),

    uploadImage: () =>
      svc("media", "POST", "/attachments", {
        filename: "pixel.png",
        contentType: "image/png",
        visibility: "public",
        alt: "A demo product photo",
        tags: ["demo-store"],
        dataBase64: PIXEL_PNG_BASE64,
      }),
    createType: () => svc("catalog", "POST", "/types", { key: "goods", name: "Goods" }),
    createProduct: (p: DemoProduct, assetId: string) =>
      svc("catalog", "POST", "/products", {
        handle: p.handle,
        type: "goods",
        title: { en: p.title },
        media: [{ assetId, alt: p.title }],
        skus: [{ code: p.sku }],
      }),
    publish: (p: DemoProduct) =>
      svc("catalog", "POST", `/products/${encodeURIComponent(p.handle)}/publish`, {
        channels: [CHANNEL],
      }),
    createLocation: () =>
      svc("catalog", "POST", "/locations", {
        key: LOCATION,
        name: "Main warehouse",
        channels: [CHANNEL],
      }),
    adjustStock: (p: DemoProduct) =>
      svc("catalog", "POST", "/stock/adjust", {
        sku: p.sku,
        location: LOCATION,
        delta: p.stock,
        reason: "demo seed",
        key: `demo-store-stock-${p.sku}`,
      }),
    createPriceList: () =>
      svc("catalog", "POST", "/price-lists", {
        key: PRICE_LIST,
        name: "Web (USD)",
        channel: CHANNEL,
        // Catalog takes ISO 4217 in capitals; Payments and Commerce take it lowercase.
        currency: CURRENCY.toUpperCase(),
      }),
    setPrices: () =>
      svc("catalog", "PUT", `/price-lists/${PRICE_LIST}/prices`, {
        entries: PRODUCTS.map((p) => ({ sku: p.sku, amount: p.price })),
      }),

    createCart: () => svc("commerce", "POST", "/carts", { currency: CURRENCY, lines: CART_LINES }),

    onboardMerchant: () => svc("payments", "POST", "/merchant/onboard", {}),
    createPayment: (cartId: string, amount: number) =>
      svc("payments", "POST", "/payments", {
        idempotencyKey: `demo-store-${cartId}`,
        amount,
        currency: CURRENCY,
        source: { service: "commerce", ref: cartId },
        subject: CUSTOMER,
        method: "fake:ok",
      }),
    confirmPayment: (paymentId: string) =>
      svc("payments", "POST", `/payments/${encodeURIComponent(paymentId)}/confirm`, {
        method: "fake:ok",
      }),

    createTemplate: () =>
      svc("notify", "POST", "/templates", {
        key: TEMPLATE,
        transactional: true,
        variables: { orderRef: { type: "string" }, total: { type: "string" } },
        content: {
          in_app: {
            title: "Payment received",
            body: "Order {{orderRef}} is paid: {{total}}.",
          },
        },
      }),
    sendNotification: (orderRef: string, total: string) =>
      svc("notify", "POST", "/send", {
        template: TEMPLATE,
        to: { userId: CUSTOMER },
        variables: { orderRef, total },
        channels: ["in_app"],
        idempotencyKey: `demo-store-notify-${orderRef}`,
      }),
    readInbox: () => svc("notify", "GET", `/inbox/${CUSTOMER}`),
  };
}

export type Requests = ReturnType<typeof requestsFor>;

/** The amount to charge: the sum of the cart's line totals, in minor units. */
export function cartTotal(lines: readonly { lineTotal: number }[]): number {
  return lines.reduce((sum, l) => sum + l.lineTotal, 0);
}

/** The cart total from the seeded price table, for a run without Commerce. */
export const demoCartTotal = (): number =>
  cartTotal(
    CART_LINES.map((l) => {
      const p = PRODUCTS.find((x) => x.sku === l.sku);
      if (!p) throw new Error(`cart line ${l.sku} is not a demo product`);
      return { lineTotal: p.price * l.qty };
    }),
  );

export const formatMoney = (minor: number): string =>
  `${(minor / 100).toFixed(2)} ${CURRENCY.toUpperCase()}`;
