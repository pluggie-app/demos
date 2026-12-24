import { z } from "zod";
import { applyQuery, facetCounts, querySchema } from "../../src/browse.ts";
import { createShopperAuth, type ShopperAuth } from "../../src/auth.ts";
import { hmac } from "../../src/hmac.ts";
import { createMcp, McpError, type Mcp } from "../../src/mcp.ts";
import {
  approveAction,
  changePlan,
  getMembership,
  listPlans,
  portalUrl,
  previewChange,
  setCancelAtPeriodEnd,
  shippingFor,
  subscribe,
  subscribeInput,
  type Deps,
} from "../../src/membership.ts";
import { CHANNEL, CURRENCY, SHIPPING_CENTS } from "../../src/model.ts";
import { createRest, RestError } from "../../src/rest.ts";
import { createInbox, createPluggie, PluggieError, unwrap } from "./pluggie/index.ts";
import {
  addReview,
  addToCart,
  advanceOrder,
  getCart,
  getWishlist,
  lineSchema,
  listOrders,
  listProducts,
  listReviews,
  placeOrder,
  priceLines,
  saveCart,
  ratingSummary,
  remindAbandonedCarts,
  reviewInput,
  ShopError,
  shipToSchema,
  skuTitles,
  toggleWish,
  upsertCustomer,
} from "../../src/shop.ts";

/** The Loomhaven BFF: serves the JSON the pages need, and keeps the Pluggie token out of the browser. */

export interface Env {
  ASSETS: { fetch(req: Request): Promise<Response> };
  PLUGGIE_API_URL: string;
  /** An environment token with the mcp scope. A Worker secret. */
  PLUGGIE_TOKEN: string;
  /** The environment id: the contact form lives in it, and so does the shoppers' Pluggie Auth pool. */
  PLUGGIE_PROJECT: string;
  /** Signs the shopper cookie. A Worker secret. */
  SESSION_SECRET: string;
  /** Shared with the Pluggie cron job that calls /jobs/abandoned-carts. A Worker secret. */
  JOB_SECRET: string;
}

const COOKIE = "lh_session";
const WEEK = 7 * 24 * 3600;

const sessionSchema = z.object({ email: z.email(), name: z.string().min(1).max(100) });
type Session = z.infer<typeof sessionSchema>;

export async function signSession(secret: string, s: Session): Promise<string> {
  const body = btoa(JSON.stringify(s));
  return `${body}.${await hmac(secret, body)}`;
}

export async function readSession(
  secret: string,
  cookieHeader: string | null,
): Promise<Session | null> {
  const raw = cookieHeader
    ?.split(/;\s*/)
    .find((c) => c.startsWith(`${COOKIE}=`))
    ?.slice(COOKIE.length + 1);
  const [body, sig] = raw?.split(".") ?? [];
  if (!body || !sig || (await hmac(secret, body)) !== sig) return null;
  try {
    const parsed = sessionSchema.safeParse(JSON.parse(atob(body)));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function json(data: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", ...headers },
  });
}

const STATUS: Record<ShopError["code"], number> = {
  not_found: 404,
  invalid: 403,
  conflict: 409,
  payment_failed: 402,
  empty_cart: 422,
  unavailable: 503,
};

async function body<S extends z.ZodType>(req: Request, schema: S): Promise<z.infer<S>> {
  return schema.parse(await req.json());
}

const loginInput = sessionSchema;
const contactInput = z.object({
  name: z.string().trim().min(1).max(100),
  email: z.email(),
  message: z.string().trim().min(1).max(2000),
});
const setCartInput = z.object({ lines: z.array(lineSchema).max(50) });
const checkoutInput = z.object({ shipTo: shipToSchema });
const advanceInput = z.object({ to: z.enum(["shipped", "delivered"]) });
const approveInput = z.object({ subscriptionId: z.string().min(1), paymentId: z.string().min(1) });
const changeInput = z.object({ subscriptionId: z.string().min(1), price: z.string().min(1) });
const subscriptionInput = z.object({ subscriptionId: z.string().min(1) });

const pageSchema = z.object({
  entries: z.array(z.object({ id: z.string(), data: z.record(z.string(), z.unknown()) })),
});

const sdk = (env: Env) => createPluggie({ baseUrl: env.PLUGGIE_API_URL, token: env.PLUGGIE_TOKEN });

let broker: { issuer: string; auth: ShopperAuth } | undefined;

/** One broker per isolate, so signed-in shoppers keep their short-lived tokens between requests. */
function shopperAuth(env: Env): ShopperAuth {
  const issuer = `${env.PLUGGIE_API_URL}/api/v1/_svc/auth/id/${env.PLUGGIE_PROJECT}`;
  if (broker?.issuer !== issuer)
    broker = { issuer, auth: createShopperAuth(issuer, env.SESSION_SECRET) };
  return broker.auth;
}

const depsOf = (env: Env, mcp: Mcp): Deps => ({
  mcp,
  rest: createRest(env.PLUGGIE_API_URL, env.PLUGGIE_TOKEN, "subscriptions"),
  auth: shopperAuth(env),
});

async function handle(req: Request, env: Env, mcp: Mcp): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname;
  const method = req.method;
  const session = await readSession(env.SESSION_SECRET, req.headers.get("cookie"));
  const need = (): Session => {
    if (!session) throw new ShopError("invalid", "sign in first");
    return session;
  };

  if (path === "/api/session" && method === "POST") {
    const s = await body(req, loginInput);
    await upsertCustomer(mcp, s.email, s.name);
    const cookie = `${COOKIE}=${await signSession(env.SESSION_SECRET, s)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${WEEK}`;
    return json(s, 200, { "set-cookie": cookie });
  }
  if (path === "/api/session" && method === "DELETE") {
    return json({ ok: true }, 200, {
      "set-cookie": `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`,
    });
  }
  if (path === "/api/me") return json({ session });

  if (path === "/api/products" && method === "GET") {
    const q = querySchema.parse(Object.fromEntries(url.searchParams));
    const [products, reviews] = await Promise.all([listProducts(mcp), listReviews(mcp)]);
    const ratings = ratingSummary(reviews);
    const hits = applyQuery(products, q).map((p) => ({
      ...p,
      rating: ratings.get(p.handle) ?? null,
    }));
    return json({ products: hits, total: products.length, facets: facetCounts(products, q) });
  }

  const product = /^\/api\/products\/([a-z0-9-]+)$/.exec(path);
  if (product && method === "GET") {
    const handleName = product[1] ?? "";
    const found = (await listProducts(mcp)).find((p) => p.handle === handleName);
    if (!found) throw new ShopError("not_found", "no such product");
    const skus = found.skus.map((s) => s.code);
    const [priced, stock, reviews] = await Promise.all([
      priceLines(
        mcp,
        skus.map((sku) => ({ sku, qty: 1 })),
        new Map(),
      ),
      unwrap(sdk(env).catalog.POST("/stock/availability", { body: { skus, channel: CHANNEL } })),
      listReviews(mcp, handleName),
    ]);
    const variants = found.skus.map((s) => ({
      ...s,
      price: priced.lines.find((l) => l.sku === s.code)?.unit ?? 0,
      available: stock.items.find((i) => i.sku === s.code)?.available ?? 0,
    }));
    return json({
      product: found,
      variants,
      currency: CURRENCY,
      reviews,
      rating: ratingSummary(reviews).get(handleName) ?? null,
    });
  }

  if (path === "/api/pages" && method === "GET") {
    const out = await mcp.call("query_entries", { collection: "pages", limit: 50 }, pageSchema);
    return json({ pages: out.entries.map((e) => e.data).filter((d) => d.status === "published") });
  }

  if (path === "/api/cart" && method === "GET") {
    const email = need().email;
    const [cart, products] = await Promise.all([getCart(mcp, email), listProducts(mcp)]);
    if (cart.lines.length === 0)
      return json({ lines: [], subtotal: 0, shipping: 0, total: 0, currency: CURRENCY });
    const [priced, shipping] = await Promise.all([
      priceLines(mcp, cart.lines, skuTitles(products)),
      shippingFor(depsOf(env, mcp), email),
    ]);
    return json({
      lines: priced.lines,
      subtotal: priced.total,
      shipping,
      freeShipping: shipping < SHIPPING_CENTS,
      total: priced.total + shipping,
      currency: CURRENCY,
    });
  }
  if (path === "/api/cart/add" && method === "POST") {
    return json({ lines: await addToCart(mcp, need().email, await body(req, lineSchema)) });
  }
  if (path === "/api/cart" && method === "PUT") {
    const email = need().email;
    const { lines } = await body(req, setCartInput);
    await saveCart(mcp, email, lines);
    return json({ lines });
  }

  if (path === "/api/wishlist" && method === "GET")
    return json(await getWishlist(mcp, need().email));
  const wish = /^\/api\/wishlist\/([a-z0-9-]+)$/.exec(path);
  if (wish && method === "POST")
    return json({ handles: await toggleWish(mcp, need().email, wish[1] ?? "") });

  if (path === "/api/checkout" && method === "POST") {
    const s = need();
    const { shipTo } = await body(req, checkoutInput);
    const titles = skuTitles(await listProducts(mcp));
    const shipping = await shippingFor(depsOf(env, mcp), s.email);
    return json({
      order: await placeOrder(mcp, { email: s.email, name: s.name, shipTo, titles, shipping }),
    });
  }

  if (path === "/api/membership/plans" && method === "GET")
    return json({ plans: await listPlans(mcp) });
  if (path.startsWith("/api/membership")) return membership(req, env, mcp, need());

  // Notifications go through the Pluggie TypeScript SDK (the starter kit), not the MCP door.
  if (path === "/api/inbox" && (method === "GET" || method === "POST")) {
    const inbox = createInbox(sdk(env).notify, need().email);
    if (method === "POST") return json({ unread: await inbox.markAllRead() });
    const page = await inbox.list({ limit: 30 });
    return json({
      unread: page.unread,
      items: page.items.map((i) => ({ id: i.id, title: i.title, body: i.body, at: i.createdAt })),
    });
  }
  if (path === "/api/orders" && method === "GET")
    return json({ orders: await listOrders(mcp, need().email) });
  const advance = /^\/api\/orders\/([A-Z0-9-]+)\/advance$/.exec(path);
  if (advance && method === "POST") {
    const s = need();
    const number = advance[1] ?? "";
    const mine = (await listOrders(mcp, s.email)).find((o) => o.number === number);
    if (!mine) throw new ShopError("not_found", "no such order");
    const { to } = await body(req, advanceInput);
    return json({ order: await advanceOrder(mcp, number, to, s.name) });
  }

  if (path === "/api/reviews" && method === "POST") {
    const s = need();
    return json(
      { review: await addReview(mcp, s.email, s.name, await body(req, reviewInput)) },
      201,
    );
  }

  if (path === "/api/contact" && method === "POST") {
    const input = await body(req, contactInput);
    const res = await fetch(
      `${env.PLUGGIE_API_URL}/api/v1/_project/${env.PLUGGIE_PROJECT}/_forms/contact`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ answers: input }),
      },
    );
    if (!res.ok)
      throw new Error(`contact form refused: ${res.status} ${(await res.text()).slice(0, 200)}`);
    return json({ ok: true }, 201);
  }

  if (path === "/jobs/abandoned-carts" && method === "POST") {
    if (url.searchParams.get("key") !== env.JOB_SECRET) return json({ error: "forbidden" }, 403);
    return json({ reminded: await remindAbandonedCarts(mcp, Date.now()) });
  }

  return json({ error: "not found" }, 404);
}

/** The Makers' Circle routes: thin over membership.ts, which holds the logic. */
async function membership(req: Request, env: Env, mcp: Mcp, s: Session): Promise<Response> {
  const path = new URL(req.url).pathname;
  const deps = depsOf(env, mcp);
  if (path === "/api/membership" && req.method === "GET") {
    const user = await deps.auth.find(s.email);
    const m = user
      ? await getMembership(deps, user)
      : { subscription: null, incomplete: null, entitlements: [] };
    return json(m);
  }
  if (req.method === "GET" && path === "/api/membership/portal") {
    const origin = new URL(req.url).origin;
    const user = await deps.auth.find(s.email);
    if (!user) throw new ShopError("not_found", "you have no membership yet");
    try {
      const url = await portalUrl(deps, user, `${origin}/#/account`);
      return new Response(null, {
        status: 303,
        headers: { location: url, "cache-control": "no-store" },
      });
    } catch (err) {
      if (!(err instanceof ShopError) || err.code !== "unavailable") throw err;
      return new Response(null, {
        status: 303,
        headers: { location: `${origin}/#/account?notice=portal`, "cache-control": "no-store" },
      });
    }
  }
  if (req.method !== "POST") return json({ error: "not found" }, 404);
  if (path === "/api/membership/subscribe") {
    const input = await body(req, subscribeInput);
    return json(await subscribe(deps, await deps.auth.ensure(s.email, s.name), input), 201);
  }
  const user = await deps.auth.find(s.email);
  if (!user) throw new ShopError("not_found", "you have no membership yet");
  if (path === "/api/membership/approve")
    return json(await approveAction(deps, user, await body(req, approveInput)));
  if (path === "/api/membership/preview")
    return json(await previewChange(deps, user, await body(req, changeInput)));
  if (path === "/api/membership/change")
    return json(await changePlan(deps, user, await body(req, changeInput)));
  if (path === "/api/membership/cancel" || path === "/api/membership/resume") {
    const { subscriptionId } = await body(req, subscriptionInput);
    const cancel = path.endsWith("/cancel");
    return json({ subscription: await setCancelAtPeriodEnd(deps, user, subscriptionId, cancel) });
  }
  return json({ error: "not found" }, 404);
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const path = new URL(req.url).pathname;
    if (!path.startsWith("/api/") && !path.startsWith("/jobs/")) return env.ASSETS.fetch(req);
    const mcp = createMcp(env.PLUGGIE_API_URL, env.PLUGGIE_TOKEN);
    try {
      return await handle(req, env, mcp);
    } catch (err) {
      if (err instanceof ShopError)
        return json({ error: err.message, code: err.code }, STATUS[err.code]);
      if (err instanceof z.ZodError)
        return json(
          {
            error: "invalid input",
            issues: err.issues.map((i) => `${i.path.join(".")}: ${i.message}`),
          },
          422,
        );
      if (err instanceof PluggieError) {
        console.error(JSON.stringify({ level: "error", code: err.code, requestId: err.requestId }));
        return json({ error: "the backend refused the request" }, 502);
      }
      if (err instanceof RestError) {
        console.error(JSON.stringify({ level: "error", code: err.code, status: err.status }));
        return json(
          { error: "the backend refused the request", code: err.code },
          err.status === 429 ? 429 : 502,
        );
      }
      if (err instanceof McpError) {
        console.error(JSON.stringify({ level: "error", tool: err.tool, detail: err.detail }));
        return json({ error: "the backend refused the request" }, 502);
      }
      console.error(
        JSON.stringify({
          level: "error",
          message: err instanceof Error ? err.message : String(err),
        }),
      );
      return json({ error: "something went wrong" }, 500);
    }
  },
};
