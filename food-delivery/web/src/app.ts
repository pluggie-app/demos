import { z } from "zod";
import { Burrow } from "../../src/burrow";
import { ALL_DISHES, RESTAURANTS, DELIVERY_FEE, type LatLng } from "../../src/data";
import { ApiError } from "../../src/http";
import { authIssuer, isAuthStep, relayAuth, signedIn } from "./auth";
import { configFromEnv, createPluggie, PluggieConfigError, PluggieError, unwrap } from "./pluggie";

/**
 * Burrow's web server: a `fetch(request, env)` handler. The browser talks only to it; the
 * environment token stays here. Customer, restaurant and courier are views over the same API;
 * a customer signs in through Pluggie Auth and orders as that user.
 */

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const placeBody = z.object({
  restaurant: z.string().min(1),
  lines: z.array(z.object({ sku: z.string(), qty: z.number().int().min(1).max(20) })).min(1),
  address: z.string().min(3),
  key: z.string().min(1),
});

const courierBody = z.object({ courier: z.string().min(1) });

const homeDestination: LatLng = { lat: 52.3742, lng: 4.8892 };

export interface AppOptions {
  /** The page served at `/`; the Node entry reads it from disk. */
  page: string;
  fetch?: (request: Request) => Promise<Response>;
}

async function route(
  request: Request,
  env: Record<string, unknown>,
  options: AppOptions,
): Promise<Response> {
  const url = new URL(request.url);
  const parts = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  if (request.method === "GET" && parts.length === 0) {
    return new Response(options.page, { headers: { "content-type": "text/html; charset=utf-8" } });
  }
  if (parts[0] !== "api") return json({ error: "not found", code: "E_NOT_FOUND" }, 404);

  const config = configFromEnv(env);
  const [, resource, id, action] = parts;
  if (request.method === "POST" && resource === "auth" && isAuthStep(id)) {
    return relayAuth(authIssuer(config.baseUrl, env), id, request, options.fetch);
  }
  const userToken = request.headers.get("x-user-token");
  const pluggie = createPluggie({
    ...config,
    userToken: userToken ?? undefined,
    fetch: options.fetch,
  });
  const app = new Burrow({ baseUrl: config.baseUrl, token: config.token });

  if (request.method === "GET" && resource === "me") {
    return json(await signedIn(pluggie, userToken));
  }

  if (request.method === "GET" && resource === "restaurants") {
    const prices = await app.prices(ALL_DISHES.map((d) => d.sku));
    const entries = await app.restaurants();
    return json(
      entries.map((e) => {
        const menu = RESTAURANTS.find((r) => r.slug === e.data.slug)?.dishes ?? [];
        return {
          id: e.id,
          ...e.data,
          menu: menu.map((d) => ({
            sku: d.sku,
            title: d.title,
            description: d.description,
            price: prices.get(d.sku) ?? d.price,
          })),
        };
      }),
    );
  }

  if (request.method === "GET" && resource === "search") {
    const q = url.searchParams.get("q") ?? "";
    const res = await unwrap(
      pluggie.search.POST("/query", { body: { index: "dishes", q, limit: 12 } }),
    );
    return json(res.hits.map((h) => h.document));
  }

  if (request.method === "GET" && resource === "inbox") {
    const customer = await signedIn(pluggie, userToken);
    const inbox = await unwrap(
      pluggie.notify.GET("/inbox/{userId}", { params: { path: { userId: customer.id } } }),
    );
    return json(inbox);
  }

  if (resource === "orders") {
    if (request.method === "GET" && id === undefined) {
      const customer = url.searchParams.get("customer");
      return json(await app.orders(customer));
    }
    if (request.method === "GET" && id !== undefined) return json(await app.order(id));
    if (request.method === "POST" && id === undefined) {
      const customer = await signedIn(pluggie, userToken);
      const body = placeBody.parse(await request.json());
      const rest = (await app.restaurants()).find((r) => r.data.slug === body.restaurant);
      if (!rest) return json({ error: "unknown restaurant", code: "E_NOT_FOUND" }, 404);
      const order = await app.place({
        customer: customer.id,
        restaurantId: rest.id,
        lines: body.lines,
        address: body.address,
        destination: homeDestination,
        key: body.key,
      });
      return json({ ...order, deliveryFee: DELIVERY_FEE }, 201);
    }
    if (request.method === "GET" && id !== undefined && action === "delivery")
      return json(await app.delivery(id));
    if (request.method === "POST" && id !== undefined && action === "advance")
      return json(await app.advance(id));
    if (request.method === "POST" && id !== undefined && action === "pickup")
      return json(await app.pickUp(id));
    if (request.method === "POST" && id !== undefined && action === "deliver")
      return json(await app.deliver(id));
  }

  if (resource === "couriers") {
    if (request.method === "GET" && id === undefined) return json(await app.couriers());
    if (request.method === "GET" && id !== undefined && action === "work")
      return json({ offers: await app.offersFor(id), active: await app.activeFor(id) });
  }

  if (request.method === "POST" && resource === "offers" && id !== undefined) {
    const { courier } = courierBody.parse(await request.json());
    if (action === "accept") return json(await app.acceptOffer(id, courier));
    if (action === "decline") {
      await app.declineOffer(id, courier);
      return json({ declined: true });
    }
  }

  return json(
    { error: `no route for ${request.method} ${url.pathname}`, code: "E_NOT_FOUND" },
    404,
  );
}

/** The app. Errors become `{ error, code }` answers, the same shape Pluggie uses. */
export function createApp(options: AppOptions) {
  return {
    async fetch(request: Request, env: Record<string, unknown>): Promise<Response> {
      try {
        return await route(request, env, options);
      } catch (e) {
        if (e instanceof z.ZodError) return json({ error: e.message, code: "E_VALIDATION" }, 422);
        if (e instanceof PluggieError) return json({ error: e.message, code: e.code }, e.status);
        if (e instanceof ApiError)
          return json({ error: e.detail, code: `E_${e.status}` }, e.status);
        if (e instanceof PluggieConfigError)
          return json({ error: e.message, code: "E_UNCONFIGURED" }, 503);
        throw e;
      }
    },
  };
}
