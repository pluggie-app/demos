import { z } from "zod";
import type { Gateway } from "./gateway";
import { lerp, haversineKm, type LatLng } from "./geo";
import {
  CHARGES_ACCOUNT,
  DriverData,
  entry,
  NEXT,
  page,
  PLATFORM_ACCOUNT,
  RatingData,
  TripData,
  ZoneData,
  driverAccount,
  driverUser,
  riderUser,
  type Entry,
  type TripStatus,
} from "./model";
import { quote, split, surgeFor, type Quote, type Tier } from "./pricing";

export class RideError extends Error {
  constructor(
    readonly code: "E_NOT_FOUND" | "E_CONFLICT" | "E_VALIDATION" | "E_FORBIDDEN",
    message: string,
  ) {
    super(message);
  }
}

export interface Stop extends LatLng {
  label: string;
}

export type Trip = Entry<TripData>;
export type Driver = Entry<DriverData>;

const ZONE_SLUG = "dubai";
export const OFFER_TTL_MS = 45_000;
export const MAX_OFFERS = 3;
const CURRENCY = "aed";
const Any = z.unknown();
const TripEntry = entry(TripData);
const DriverEntry = entry(DriverData);
const Balance = z.object({ posted: z.number(), available: z.number() });
const PaymentOut = z
  .object({ payment: z.object({ id: z.string(), status: z.string() }) })
  .transform((o) => o.payment);
const ChatOut = z
  .object({ conversation: z.object({ id: z.string() }) })
  .transform((o) => o.conversation);

const fmt = (fils: number): string => `${(fils / 100).toFixed(2)} AED`;

export class Rides {
  constructor(
    private readonly g: Gateway,
    private readonly now: () => Date = () => new Date(),
  ) {}

  // ---- reads -------------------------------------------------------------

  async zone(): Promise<Entry<ZoneData>> {
    const p = await this.g.mcp(
      "query_entries",
      { collection: "zones", where: [{ field: "slug", op: "eq", value: ZONE_SLUG }], limit: 1 },
      page(ZoneData),
    );
    const zone = p.entries[0];
    if (!zone) throw new RideError("E_NOT_FOUND", `zone "${ZONE_SLUG}" is not seeded`);
    return zone;
  }

  private rates(zone: ZoneData) {
    return {
      baseFare: zone.base_fare,
      perKm: zone.per_km,
      perMin: zone.per_min,
      minFare: zone.min_fare,
      surge: zone.surge ?? 1,
    };
  }

  async estimate(pickup: LatLng, drop: LatLng): Promise<Record<Tier, Quote>> {
    const zone = await this.zone();
    const rates = this.rates(zone.data);
    return {
      economy: quote(rates, "economy", pickup, drop),
      comfort: quote(rates, "comfort", pickup, drop),
      xl: quote(rates, "xl", pickup, drop),
    };
  }

  async drivers(status?: "online" | "busy" | "offline"): Promise<Driver[]> {
    const where = status ? [{ field: "status", op: "eq", value: status }] : [];
    const p = await this.g.mcp(
      "query_entries",
      { collection: "drivers", where, limit: 100 },
      page(DriverData),
    );
    return p.entries;
  }

  async nearby(at: LatLng, tier?: Tier): Promise<Array<Driver & { km: number }>> {
    const online = await this.drivers("online");
    return online
      .filter((d) => (tier ? d.data.tier === tier : true))
      .flatMap((d) =>
        d.data.lat === undefined || d.data.lng === undefined
          ? []
          : [{ ...d, km: haversineKm(at, { lat: d.data.lat, lng: d.data.lng }) }],
      )
      .sort((a, b) => a.km - b.km);
  }

  async getTrip(id: string): Promise<Trip> {
    const trip = await this.g.mcp("get_entry", { collection: "trips", id }, TripEntry);
    return this.expireIfStale(trip);
  }

  async tripsFor(riderId: string): Promise<Trip[]> {
    const p = await this.g.mcp(
      "query_entries",
      {
        collection: "trips",
        where: [{ field: "rider_id", op: "eq", value: riderId }],
        limit: 20,
      },
      page(TripData),
    );
    return this.refresh(p.entries);
  }

  /** Open offers for a driver, plus the trip they are on. */
  async driverTrips(handle: string): Promise<Trip[]> {
    const p = await this.g.mcp(
      "query_entries",
      {
        collection: "trips",
        where: [
          { field: "driver_id", op: "eq", value: handle },
          { field: "status", op: "in", value: ["requested", "accepted", "arrived", "in_progress"] },
        ],
        limit: 20,
      },
      page(TripData),
    );
    return this.refresh(p.entries);
  }

  async allTrips(limit = 50): Promise<Trip[]> {
    const p = await this.g.mcp("query_entries", { collection: "trips", limit }, page(TripData));
    return p.entries.sort((a, b) => b.data.requested_at.localeCompare(a.data.requested_at));
  }

  // ---- rider -------------------------------------------------------------

  async request(rider: { id: string; name: string }, pickup: Stop, drop: Stop, tier: Tier) {
    const zone = await this.zone();
    const q = quote(this.rates(zone.data), tier, pickup, drop);
    if (q.distanceKm < 0.3)
      throw new RideError("E_VALIDATION", "pickup and drop-off are too close");
    const trip = await this.g.mcp(
      "create_entry",
      {
        collection: "trips",
        data: TripData.parse({
          rider_id: rider.id,
          rider_name: rider.name,
          tier,
          status: "requested",
          pickup_label: pickup.label,
          pickup_lat: pickup.lat,
          pickup_lng: pickup.lng,
          drop_label: drop.label,
          drop_lat: drop.lat,
          drop_lng: drop.lng,
          distance_km: q.distanceKm,
          duration_min: q.durationMin,
          surge: q.surge,
          fare_estimate: q.fare,
          requested_at: this.now().toISOString(),
        }),
      },
      TripEntry,
    );
    return this.dispatch(trip);
  }

  async cancel(tripId: string, riderId: string): Promise<Trip> {
    const trip = await this.ownedByRider(tripId, riderId);
    return this.move(trip, "cancelled", {}, () => this.releaseDriver(trip));
  }

  async pay(tripId: string, riderId: string): Promise<Trip> {
    const trip = await this.ownedByRider(tripId, riderId);
    if (trip.data.status !== "completed")
      throw new RideError("E_CONFLICT", "the trip is not complete yet");
    if (trip.data.payment_id) throw new RideError("E_CONFLICT", "the trip is already paid");
    const fare = trip.data.fare_final ?? trip.data.fare_estimate;
    const handle = trip.data.driver_id;
    if (!handle) throw new RideError("E_CONFLICT", "the trip has no driver");
    let payment = await this.g.svc(
      "payments",
      "POST",
      "/payments",
      {
        idempotencyKey: `wayfare-trip-${trip.id}`,
        amount: fare,
        currency: CURRENCY,
        source: { service: "wayfare", ref: trip.id },
        subject: riderUser(riderId),
        method: "fake:ok",
      },
      PaymentOut,
    );
    if (payment.status !== "succeeded") {
      payment = await this.g.svc(
        "payments",
        "POST",
        `/payments/${encodeURIComponent(payment.id)}/confirm`,
        { method: "fake:ok" },
        PaymentOut,
      );
    }
    if (payment.status !== "succeeded") {
      throw new RideError("E_CONFLICT", `the payment ended ${payment.status}`);
    }
    const share = split(fare);
    await this.g.svc(
      "ledger",
      "POST",
      "/postings",
      {
        idempotencyKey: `wayfare-trip-${trip.id}`,
        memo: `Trip ${trip.id}: ${trip.data.pickup_label} to ${trip.data.drop_label}`,
        entries: [
          { account: CHARGES_ACCOUNT, amount: -fare },
          { account: driverAccount(handle), amount: share.driver },
          { account: PLATFORM_ACCOUNT, amount: share.platform },
        ],
      },
      Any,
    );
    await this.notify(
      "ride-payout",
      driverUser(handle),
      {
        amount: fmt(share.driver),
        drop: trip.data.drop_label,
      },
      `payout-${trip.id}`,
    );
    return this.update(trip, { payment_id: payment.id });
  }

  async rate(tripId: string, riderId: string, stars: number, comment?: string) {
    const trip = await this.ownedByRider(tripId, riderId);
    if (trip.data.status !== "completed")
      throw new RideError("E_CONFLICT", "only a finished trip can be rated");
    const handle = trip.data.driver_id;
    if (!handle) throw new RideError("E_CONFLICT", "the trip has no driver");
    const data = RatingData.parse({
      trip_id: trip.id,
      driver_id: handle,
      rider_id: riderId,
      stars,
      ...(comment ? { comment } : {}),
    });
    await this.g.mcp("create_entry", { collection: "ratings", data }, entry(RatingData));
    const all = await this.g.mcp(
      "query_entries",
      {
        collection: "ratings",
        where: [{ field: "driver_id", op: "eq", value: handle }],
        limit: 500,
      },
      page(RatingData),
    );
    const avg = all.entries.reduce((s, r) => s + r.data.stars, 0) / all.entries.length;
    const driver = await this.driver(handle);
    await this.g.mcp(
      "update_entry",
      { collection: "drivers", id: driver.id, data: { rating: Math.round(avg * 100) / 100 } },
      Any,
    );
    return { rating: Math.round(avg * 100) / 100, ratings: all.entries.length };
  }

  // ---- driver ------------------------------------------------------------

  async driver(handle: string): Promise<Driver> {
    const p = await this.g.mcp(
      "query_entries",
      { collection: "drivers", where: [{ field: "handle", op: "eq", value: handle }], limit: 1 },
      page(DriverData),
    );
    const d = p.entries[0];
    if (!d) throw new RideError("E_NOT_FOUND", `no driver "${handle}"`);
    return d;
  }

  async setOnline(handle: string, online: boolean, at?: LatLng): Promise<Driver> {
    const d = await this.driver(handle);
    if (d.data.status === "busy")
      throw new RideError("E_CONFLICT", "finish the current trip first");
    const data = {
      status: online ? "online" : "offline",
      ...(online && at ? { lat: at.lat, lng: at.lng } : {}),
    };
    return this.g.mcp("update_entry", { collection: "drivers", id: d.id, data }, DriverEntry);
  }

  async accept(tripId: string, handle: string): Promise<Trip> {
    const trip = await this.getTrip(tripId);
    if (trip.data.status !== "requested" || trip.data.driver_id !== handle) {
      throw new RideError("E_CONFLICT", "this offer is no longer yours");
    }
    const driver = await this.driver(handle);
    const chat = await this.g.svc(
      "chat",
      "POST",
      "/conversations",
      {
        kind: "direct",
        ref: `wayfare-trip-${trip.id}`,
        title: `Trip ${trip.data.pickup_label} to ${trip.data.drop_label}`,
        memberIds: [riderUser(trip.data.rider_id), driverUser(handle)],
        userId: riderUser(trip.data.rider_id),
      },
      ChatOut,
    );
    await this.g.mcp(
      "update_entry",
      { collection: "drivers", id: driver.id, data: { status: "busy" } },
      Any,
    );
    const next = await this.move(trip, "accepted", {
      driver_name: driver.data.name,
      chat_id: chat.id,
    });
    await this.notify(
      "ride-accepted",
      riderUser(trip.data.rider_id),
      {
        driver: driver.data.name,
        vehicle: driver.data.vehicle,
        plate: driver.data.plate,
      },
      `accepted-${trip.id}`,
    );
    return next;
  }

  async decline(tripId: string, handle: string): Promise<Trip> {
    const trip = await this.getTrip(tripId);
    if (trip.data.status !== "requested" || trip.data.driver_id !== handle) {
      throw new RideError("E_CONFLICT", "this offer is no longer yours");
    }
    return this.dispatch(trip);
  }

  async arrive(tripId: string, handle: string): Promise<Trip> {
    const trip = await this.ownedByDriver(tripId, handle);
    const next = await this.move(trip, "arrived", { progress: 0 });
    await this.notify(
      "ride-arrived",
      riderUser(trip.data.rider_id),
      {
        driver: trip.data.driver_name ?? "Your driver",
        pickup: trip.data.pickup_label,
      },
      `arrived-${trip.id}`,
    );
    return next;
  }

  async start(tripId: string, handle: string): Promise<Trip> {
    const trip = await this.ownedByDriver(tripId, handle);
    return this.move(trip, "in_progress", { progress: 0 });
  }

  async complete(tripId: string, handle: string): Promise<Trip> {
    const trip = await this.ownedByDriver(tripId, handle);
    const next = await this.move(trip, "completed", {
      progress: 1,
      fare_final: trip.data.fare_estimate,
      completed_at: this.now().toISOString(),
    });
    const driver = await this.driver(handle);
    await this.g.mcp(
      "update_entry",
      {
        collection: "drivers",
        id: driver.id,
        data: {
          status: "online",
          lat: trip.data.drop_lat,
          lng: trip.data.drop_lng,
          trip_count: (driver.data.trip_count ?? 0) + 1,
        },
      },
      Any,
    );
    await this.notify(
      "ride-receipt",
      riderUser(trip.data.rider_id),
      {
        drop: trip.data.drop_label,
        fare: fmt(trip.data.fare_estimate),
        driver: trip.data.driver_name ?? "your driver",
      },
      `receipt-${trip.id}`,
    );
    return next;
  }

  /** The driver's phone reports where it is; progress follows from the leg being driven. */
  async position(tripId: string, handle: string, at: LatLng): Promise<Trip> {
    const trip = await this.ownedByDriver(tripId, handle);
    const driver = await this.driver(handle);
    await this.g.mcp(
      "update_entry",
      { collection: "drivers", id: driver.id, data: { lat: at.lat, lng: at.lng } },
      Any,
    );
    if (trip.data.status !== "in_progress") return trip;
    const total = haversineKm(
      { lat: trip.data.pickup_lat, lng: trip.data.pickup_lng },
      { lat: trip.data.drop_lat, lng: trip.data.drop_lng },
    );
    const left = haversineKm(at, { lat: trip.data.drop_lat, lng: trip.data.drop_lng });
    return this.update(trip, {
      progress: Math.round(Math.min(1, Math.max(0, 1 - left / total)) * 100) / 100,
    });
  }

  // ---- chat --------------------------------------------------------------

  async messages(tripId: string) {
    const trip = await this.getTrip(tripId);
    if (!trip.data.chat_id) return [];
    const out = await this.g.svc(
      "chat",
      "GET",
      `/conversations/${encodeURIComponent(trip.data.chat_id)}/messages`,
      undefined,
      z.object({
        items: z.array(
          z.object({
            id: z.string(),
            body: z.string(),
            senderId: z.string().optional(),
            createdAt: z.string().optional(),
          }),
        ),
      }),
    );
    return out.items;
  }

  async say(tripId: string, userId: string, body: string): Promise<void> {
    const trip = await this.getTrip(tripId);
    if (!trip.data.chat_id) throw new RideError("E_CONFLICT", "chat opens when a driver accepts");
    await this.g.svc(
      "chat",
      "POST",
      `/conversations/${encodeURIComponent(trip.data.chat_id)}/messages`,
      { body, userId },
      Any,
    );
  }

  // ---- notifications -----------------------------------------------------

  async inbox(userId: string) {
    const out = await this.g.svc(
      "notify",
      "GET",
      `/inbox/${encodeURIComponent(userId)}`,
      undefined,
      z.object({
        items: z.array(
          z
            .object({ id: z.string(), title: z.string().optional(), body: z.string().optional() })
            .loose(),
        ),
      }),
    );
    return out.items;
  }

  // ---- admin -------------------------------------------------------------

  async payouts() {
    const drivers = await this.drivers();
    const rows = await Promise.all(
      drivers.map(async (d) => {
        const b = await this.g.svc(
          "ledger",
          "GET",
          `/accounts/${driverAccount(d.data.handle)}/balance`,
          undefined,
          Balance,
        );
        return {
          handle: d.data.handle,
          name: d.data.name,
          earned: b.posted,
          trips: d.data.trip_count ?? 0,
        };
      }),
    );
    const platform = await this.g.svc(
      "ledger",
      "GET",
      `/accounts/${PLATFORM_ACCOUNT}/balance`,
      undefined,
      Balance,
    );
    return { drivers: rows, platform: platform.posted, currency: CURRENCY };
  }

  // ---- scheduled jobs ----------------------------------------------------

  /** Expires stale offers and re-offers them; the cron job calls it every minute. */
  async sweep(): Promise<{ checked: number; expired: number }> {
    const p = await this.g.mcp(
      "query_entries",
      {
        collection: "trips",
        where: [{ field: "status", op: "eq", value: "requested" }],
        limit: 100,
      },
      page(TripData),
    );
    const before = p.entries.length;
    const after = await this.refresh(p.entries);
    return { checked: before, expired: after.filter((t) => t.data.status === "expired").length };
  }

  /** Surge from open requests against online drivers; the cron job calls it every few minutes. */
  async recomputeSurge(): Promise<{ surge: number; open: number; online: number }> {
    const zone = await this.zone();
    const open = (
      await this.g.mcp(
        "count_entries",
        { collection: "trips", where: [{ field: "status", op: "eq", value: "requested" }] },
        z.object({ count: z.number() }),
      )
    ).count;
    const online = (await this.drivers("online")).length;
    const surge = surgeFor(open, online);
    await this.g.mcp("update_entry", { collection: "zones", id: zone.id, data: { surge } }, Any);
    return { surge, open, online };
  }

  // ---- internals ---------------------------------------------------------

  /** Offers the trip to the nearest online driver not yet asked; expires it when none is left. */
  private async dispatch(trip: Trip): Promise<Trip> {
    const tried = (trip.data.tried_driver_ids ?? "").split(",").filter(Boolean);
    const pickup = { lat: trip.data.pickup_lat, lng: trip.data.pickup_lng };
    const next = (await this.nearby(pickup, trip.data.tier)).find(
      (d) => !tried.includes(d.data.handle),
    );
    if (!next || tried.length >= MAX_OFFERS) {
      const done = await this.update(trip, { status: "expired" });
      await this.notify(
        "ride-no-driver",
        riderUser(trip.data.rider_id),
        { pickup: trip.data.pickup_label },
        `nodriver-${trip.id}`,
      );
      return done;
    }
    const offered = await this.update(trip, {
      driver_id: next.data.handle,
      tried_driver_ids: [...tried, next.data.handle].join(","),
      offer_expires_at: new Date(this.now().getTime() + OFFER_TTL_MS).toISOString(),
    });
    await this.notify(
      "ride-offer",
      driverUser(next.data.handle),
      {
        rider: trip.data.rider_name ?? "A rider",
        pickup: trip.data.pickup_label,
        drop: trip.data.drop_label,
        fare: fmt(trip.data.fare_estimate),
      },
      `offer-${trip.id}-${tried.length}`,
    );
    return offered;
  }

  private async expireIfStale(trip: Trip): Promise<Trip> {
    const { status, offer_expires_at } = trip.data;
    if (status !== "requested" || !offer_expires_at) return trip;
    if (Date.parse(offer_expires_at) > this.now().getTime()) return trip;
    return this.dispatch(trip);
  }

  private refresh(trips: Trip[]): Promise<Trip[]> {
    return Promise.all(trips.map((t) => this.expireIfStale(t)));
  }

  private async releaseDriver(trip: Trip): Promise<void> {
    const handle = trip.data.driver_id;
    if (!handle || trip.data.status === "requested") return;
    const d = await this.driver(handle);
    await this.g.mcp(
      "update_entry",
      { collection: "drivers", id: d.id, data: { status: "online" } },
      Any,
    );
  }

  private async ownedByRider(id: string, riderId: string): Promise<Trip> {
    const trip = await this.getTrip(id);
    if (trip.data.rider_id !== riderId) throw new RideError("E_FORBIDDEN", "this is not your trip");
    return trip;
  }

  private async ownedByDriver(id: string, handle: string): Promise<Trip> {
    const trip = await this.getTrip(id);
    if (trip.data.driver_id !== handle) throw new RideError("E_FORBIDDEN", "this is not your trip");
    return trip;
  }

  /** A guarded move: the write only lands while the trip is still in the state we read. */
  private async move(
    trip: Trip,
    to: TripStatus,
    patch: Record<string, unknown>,
    after?: () => Promise<void>,
  ): Promise<Trip> {
    if (!NEXT[trip.data.status].includes(to)) {
      throw new RideError("E_CONFLICT", `a ${trip.data.status} trip cannot become ${to}`);
    }
    const next = await this.g.mcp(
      "update_entry_if",
      {
        collection: "trips",
        id: trip.id,
        if: [{ field: "status", op: "eq", value: trip.data.status }],
        data: { ...patch, status: to },
      },
      TripEntry,
    );
    if (after) await after();
    return next;
  }

  private async update(trip: Trip, patch: Record<string, unknown>): Promise<Trip> {
    return this.g.mcp("update_entry", { collection: "trips", id: trip.id, data: patch }, TripEntry);
  }

  private async notify(
    template: string,
    userId: string,
    variables: Record<string, string>,
    key: string,
  ): Promise<void> {
    await this.g.svc(
      "notify",
      "POST",
      "/send",
      {
        template,
        to: { userId },
        variables,
        channels: ["in_app"],
        idempotencyKey: `wayfare-${key}`,
      },
      Any,
    );
  }
}
