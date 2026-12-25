import { z } from "zod";

const out = (line: string): void => void process.stdout.write(`${line}\n`);
const Trip = z
  .object({
    id: z.string(),
    data: z.object({ status: z.string(), driver_id: z.string().optional() }).loose(),
  })
  .loose();

/** Drives one whole ride through the deployed Worker's public API: the live proof the README points at. */
async function main(origin: string): Promise<void> {
  const call = async <S extends z.ZodType>(
    method: string,
    path: string,
    schema: S,
    body?: unknown,
  ): Promise<z.infer<S>> => {
    const res = await fetch(`${origin}/api${path}`, {
      method,
      headers: { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json: unknown = await res.json();
    if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${JSON.stringify(json)}`);
    return schema.parse(json);
  };
  const handles = (await call("GET", "/drivers", z.array(z.object({ handle: z.string() })))).map(
    (d) => d.handle,
  );
  /** Dispatch offers the ride on its own clock: poll each driver's open offers until it shows up. */
  const waitForOffer = async (tripId: string): Promise<string> => {
    for (let i = 0; i < 20; i++) {
      for (const handle of handles) {
        const open = await call("GET", `/drivers/${handle}/trips`, z.array(Trip));
        if (open.some((t) => t.id === tripId && t.data.status === "requested")) return handle;
      }
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
    throw new Error("no driver was offered the ride in 30 seconds");
  };
  const marina = { label: "Dubai Marina", lat: 25.0805, lng: 55.1403 };
  const downtown = { label: "Downtown Dubai", lat: 25.1972, lng: 55.2744 };

  const quotes = await call(
    "POST",
    "/estimate",
    z.record(z.string(), z.object({ fare: z.number() })),
    { pickup: marina, drop: downtown },
  );
  out(
    `1. estimate: Go ${quotes.economy?.fare} fils, Plus ${quotes.comfort?.fare}, XL ${quotes.xl?.fare}`,
  );

  const trip = await call("POST", "/trips", Trip, {
    rider: { id: "amira", name: "Amira" },
    pickup: marina,
    drop: downtown,
    tier: "economy",
  });
  out(`2. request: ${trip.id} ${trip.data.status}`);
  const driver = await waitForOffer(trip.id);
  out(`   Dispatch offered it to ${driver}`);

  for (const [step, label] of [
    ["accept", "3. accept"],
    ["arrive", "4. arrive"],
    ["start", "5. start"],
  ] as const) {
    const t = await call("POST", `/trips/${trip.id}/${step}`, Trip, { driver });
    out(`${label}: ${t.data.status}`);
  }
  const mid = await call("POST", `/trips/${trip.id}/position`, Trip, {
    driver,
    lat: 25.14,
    lng: 55.21,
  });
  out(`6. track: ${Math.round(Number(mid.data.progress ?? 0) * 100)}% of the way`);
  const done = await call("POST", `/trips/${trip.id}/complete`, Trip, { driver });
  out(`7. complete: ${done.data.status}`);
  const paid = await call("POST", `/trips/${trip.id}/pay`, Trip, { rider_id: "amira" });
  out(`8. pay (test mode): payment ${String(paid.data.payment_id)}`);
  const rated = await call("POST", `/trips/${trip.id}/rate`, z.object({ rating: z.number() }), {
    rider_id: "amira",
    stars: 5,
    comment: "Smooth ride",
  });
  out(`9. rate: ${driver} now ${rated.rating}`);
  const trips = await call("GET", "/admin/trips", z.array(Trip));
  const payouts = await call(
    "GET",
    "/admin/payouts",
    z.object({
      platform: z.number(),
      drivers: z.array(z.object({ handle: z.string(), earned: z.number() })),
    }),
  );
  out(
    `10. admin: ${trips.length} trips, platform ${payouts.platform} fils, ${driver} earned ${payouts.drivers.find((d) => d.handle === driver)?.earned} fils`,
  );
}

const origin = process.argv[2] ?? process.env.WORKER_URL;
if (!origin) throw new Error("usage: npm run ride -- <worker url>  (or set WORKER_URL)");
main(origin.replace(/\/+$/, "")).catch((err: unknown) => {
  process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
