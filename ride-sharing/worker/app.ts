import { z } from "zod";
import { createGateway, PluggieError, type Gateway } from "../src/ride/gateway";
import { PLACES } from "../src/ride/places";
import { Tier, TIERS } from "../src/ride/pricing";
import { RideError, Rides } from "../src/ride/service";

/** Server env: the Pluggie URL and the environment token (a Worker secret), plus the job key. */
export const EnvSchema = z.object({
  PLUGGIE_API_URL: z.url(),
  PLUGGIE_TOKEN: z.string().min(1),
  JOB_KEY: z.string().min(8),
});

const Stop = z.object({ label: z.string().min(1), lat: z.number(), lng: z.number() });
const Rider = z.object({ id: z.string().min(1), name: z.string().min(1) });
const Coord = z.object({ lat: z.number(), lng: z.number() });

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const STATUS = { E_NOT_FOUND: 404, E_CONFLICT: 409, E_VALIDATION: 422, E_FORBIDDEN: 403 } as const;

export interface AppOptions {
  /** Test seam: a ready gateway instead of one built from the env. */
  gateway?: Gateway;
  now?: () => Date;
}

async function body<S extends z.ZodType>(request: Request, schema: S): Promise<z.infer<S>> {
  const raw: unknown = await request.json().catch(() => {
    throw new RideError("E_VALIDATION", "the body must be JSON");
  });
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new RideError("E_VALIDATION", z.prettifyError(parsed.error));
  return parsed.data;
}

async function route(
  request: Request,
  env: Record<string, unknown>,
  options: AppOptions,
): Promise<Response> {
  const url = new URL(request.url);
  const parts = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  if (parts[0] !== "api") return json({ error: "not found", code: "E_NOT_FOUND" }, 404);
  const [, a, b, c] = parts;
  const m = request.method;

  const cfg = EnvSchema.safeParse(env);
  if (!options.gateway && !cfg.success) {
    return json(
      { error: `not configured: ${z.prettifyError(cfg.error)}`, code: "E_UNCONFIGURED" },
      503,
    );
  }
  const gateway =
    options.gateway ??
    (cfg.success
      ? createGateway({ baseUrl: cfg.data.PLUGGIE_API_URL, token: cfg.data.PLUGGIE_TOKEN })
      : undefined);
  if (!gateway) return json({ error: "no gateway", code: "E_UNCONFIGURED" }, 503);
  const rides = new Rides(gateway, options.now);

  if (m === "GET" && a === "config" && !b) {
    const zone = await rides.zone();
    return json({
      places: PLACES,
      tiers: TIERS,
      surge: zone.data.surge ?? 1,
      currency: "AED",
      note: "Routes and ETAs are straight-line estimates; the map is a schematic.",
    });
  }
  if (m === "POST" && a === "estimate" && !b) {
    const { pickup, drop } = await body(request, z.object({ pickup: Coord, drop: Coord }));
    return json(await rides.estimate(pickup, drop));
  }
  if (m === "GET" && a === "drivers" && !b) {
    return json((await rides.drivers()).map((d) => ({ id: d.id, ...d.data })));
  }
  if (m === "GET" && a === "drivers" && b === "nearby") {
    const at = Coord.parse({
      lat: Number(url.searchParams.get("lat")),
      lng: Number(url.searchParams.get("lng")),
    });
    const tierParam = url.searchParams.get("tier");
    const tier = tierParam ? Tier.parse(tierParam) : undefined;
    return json(
      (await rides.nearby(at, tier)).map((d) => ({
        id: d.id,
        ...d.data,
        km: Math.round(d.km * 10) / 10,
      })),
    );
  }
  if (a === "drivers" && b && c === "trips" && m === "GET") {
    return json(await rides.driverTrips(b));
  }
  if (a === "drivers" && b && c === "online" && m === "POST") {
    const input = await body(request, z.object({ online: z.boolean(), at: Coord.optional() }));
    return json(await rides.setOnline(b, input.online, input.at));
  }

  if (a === "riders" && b && c === "trips" && m === "GET") return json(await rides.tripsFor(b));

  if (a === "trips" && !b && m === "POST") {
    const input = await body(
      request,
      z.object({ rider: Rider, pickup: Stop, drop: Stop, tier: Tier }),
    );
    return json(await rides.request(input.rider, input.pickup, input.drop, input.tier), 201);
  }
  if (a === "trips" && b && !c && m === "GET") return json(await rides.getTrip(b));
  if (a === "trips" && b && c && m === "POST") {
    switch (c) {
      case "cancel":
        return json(
          await rides.cancel(b, (await body(request, z.object({ rider_id: z.string() }))).rider_id),
        );
      case "pay":
        return json(
          await rides.pay(b, (await body(request, z.object({ rider_id: z.string() }))).rider_id),
        );
      case "rate": {
        const i = await body(
          request,
          z.object({
            rider_id: z.string(),
            stars: z.number().int().min(1).max(5),
            comment: z.string().max(500).optional(),
          }),
        );
        return json(await rides.rate(b, i.rider_id, i.stars, i.comment), 201);
      }
      case "say": {
        const i = await body(
          request,
          z.object({ user_id: z.string(), body: z.string().min(1).max(500) }),
        );
        await rides.say(b, i.user_id, i.body);
        return json({ ok: true }, 201);
      }
      case "accept":
      case "decline":
      case "arrive":
      case "start":
      case "complete": {
        const { driver } = await body(request, z.object({ driver: z.string() }));
        return json(await rides[c](b, driver));
      }
      case "position": {
        const i = await body(
          request,
          z.object({ driver: z.string(), lat: z.number(), lng: z.number() }),
        );
        return json(await rides.position(b, i.driver, { lat: i.lat, lng: i.lng }));
      }
    }
  }
  if (a === "trips" && b && c === "messages" && m === "GET") return json(await rides.messages(b));

  if (m === "GET" && a === "inbox" && b) return json(await rides.inbox(b));

  if (m === "GET" && a === "admin" && b === "trips") return json(await rides.allTrips());
  if (m === "GET" && a === "admin" && b === "payouts") return json(await rides.payouts());

  if (m === "POST" && a === "jobs" && (b === "sweep" || b === "surge")) {
    const key = cfg.success ? cfg.data.JOB_KEY : undefined;
    if (!key || request.headers.get("x-job-key") !== key) {
      return json({ error: "bad job key", code: "E_FORBIDDEN" }, 403);
    }
    return json(b === "sweep" ? await rides.sweep() : await rides.recomputeSurge());
  }

  return json({ error: `no route for ${m} ${url.pathname}`, code: "E_NOT_FOUND" }, 404);
}

export function createApp(options: AppOptions = {}) {
  return {
    async fetch(request: Request, env: Record<string, unknown>): Promise<Response> {
      try {
        return await route(request, env, options);
      } catch (e) {
        if (e instanceof RideError) return json({ error: e.message, code: e.code }, STATUS[e.code]);
        if (e instanceof PluggieError)
          return json({ error: e.message, code: e.code }, e.status === 404 ? 404 : 502);
        if (e instanceof z.ZodError)
          return json({ error: z.prettifyError(e), code: "E_VALIDATION" }, 422);
        throw e;
      }
    },
  };
}
