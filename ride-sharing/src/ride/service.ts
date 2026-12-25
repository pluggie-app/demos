import { z } from "zod";
import { Dispatch, DispatchRefused, type TaskOut } from "./dispatch";
import type { Gateway } from "./gateway";
import { haversineKm, type LatLng } from "./geo";
import {
  CHARGES_ACCOUNT,
  DriverData,
  entry,
  page,
  PLATFORM_ACCOUNT,
  RatingData,
  TripData,
  ZoneData,
  driverAccount,
  driverUser,
  riderUser,
  type DriverStatus,
  type DriverView,
  type Entry,
  type TripStatus,
  type TripView,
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

export type Trip = Entry<TripView>;
export type Driver = Entry<DriverView>;

const ZONE_SLUG = "dubai";
const CURRENCY = "aed";
const Any = z.unknown();
const TripEntry = entry(TripData);
const Balance = z.object({ posted: z.number(), available: z.number() });
const PaymentOut = z
  .object({ payment: z.object({ id: z.string(), status: z.string() }) })
  .transform((o) => o.payment);
const ChatOut = z
  .object({ conversation: z.object({ id: z.string() }) })
  .transform((o) => o.conversation);

const fmt = (fils: number): string => `${(fils / 100).toFixed(2)} AED`;

/** What the rider sees: the Dispatch task's state, in the words the app has always used. */
function statusOf(task: TaskOut): TripStatus {
  switch (task.status) {
    case "searching":
    case "offered":
      return "requested";
    case "assigned":
      if (task.stage === "arrived") return "arrived";
      return task.stage === "in_progress" ? "in_progress" : "accepted";
    default:
      return task.status;
  }
}

export class Rides {
  private readonly dispatch: Dispatch;

  constructor(
    private readonly g: Gateway,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.dispatch = new Dispatch(g);
  }

  /** A Dispatch refusal (offer gone, task settled) is a conflict for the caller, not a gateway fault. */
  private async asked<T>(f: () => Promise<T>): Promise<T> {
    try {
      return await f();
    } catch (e) {
      if (e instanceof DispatchRefused) throw new RideError(e.code, e.message);
      throw e;
    }
  }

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

  private async driverEntries(): Promise<Array<Entry<DriverData>>> {
    const p = await this.g.mcp(
      "query_entries",
      { collection: "drivers", limit: 100 },
      page(DriverData),
    );
    return p.entries;
  }

  /** Online, busy or offline is the driver's Dispatch agent: busy while it holds a task. */
  async drivers(status?: DriverStatus): Promise<Driver[]> {
    const [entries, agents] = await Promise.all([
      this.driverEntries(),
      this.asked(() => this.dispatch.agents()),
    ]);
    const byHandle = new Map(agents.map((a) => [a.id, a]));
    const all = entries.map((d): Driver => {
      const a = byHandle.get(d.data.handle);
      const live: DriverStatus = !a ? "offline" : a.activeTask ? "busy" : a.status;
      return { id: d.id, data: { ...d.data, status: live } };
    });
    return status ? all.filter((d) => d.data.status === status) : all;
  }

  /** A trip with the state its Dispatch task is in. */
  private async view(e: Entry<TripData>, task?: TaskOut): Promise<Trip> {
    const t = task ?? (await this.asked(() => this.dispatch.getTask(e.data.task_id)));
    return { id: e.id, data: { ...e.data, status: statusOf(t) } };
  }

  async getTrip(id: string): Promise<Trip> {
    return this.view(await this.g.mcp("get_entry", { collection: "trips", id }, TripEntry));
  }

  private async byTask(taskId: string): Promise<Entry<TripData> | undefined> {
    const p = await this.g.mcp(
      "query_entries",
      { collection: "trips", where: [{ field: "task_id", op: "eq", value: taskId }], limit: 1 },
      page(TripData),
    );
    return p.entries[0];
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
    return Promise.all(p.entries.map((e) => this.view(e)));
  }

  /** The offers waiting on a driver, plus the trip they are on. */
  async driverTrips(handle: string): Promise<Trip[]> {
    const [offers, agent] = await Promise.all([
      this.asked(() => this.dispatch.pendingOffers(handle)),
      this.asked(() => this.dispatch.agent(handle)),
    ]);
    const offered = await Promise.all(
      offers.map(async (o): Promise<Trip[]> => {
        const e = await this.byTask(o.task);
        if (!e) return [];
        const trip = await this.view(e);
        return trip.data.status === "requested"
          ? [{ id: trip.id, data: { ...trip.data, driver_id: handle } }]
          : [];
      }),
    );
    const active = agent?.activeTask ? await this.byTask(agent.activeTask) : undefined;
    return [...offered.flat(), ...(active ? [await this.view(active)] : [])];
  }

  async allTrips(limit = 50): Promise<Trip[]> {
    const p = await this.g.mcp("query_entries", { collection: "trips", limit }, page(TripData));
    const sorted = p.entries.sort((a, b) => b.data.requested_at.localeCompare(a.data.requested_at));
    return Promise.all(sorted.map((e) => this.view(e)));
  }

  // ---- rider -------------------------------------------------------------

  async request(rider: { id: string; name: string }, pickup: Stop, drop: Stop, tier: Tier) {
    const zone = await this.zone();
    const q = quote(this.rates(zone.data), tier, pickup, drop);
    if (q.distanceKm < 0.3)
      throw new RideError("E_VALIDATION", "pickup and drop-off are too close");
    const task = await this.asked(() =>
      this.dispatch.createTask({ pickup, drop, tier, riderId: rider.id }),
    );
    try {
      const trip = await this.g.mcp(
        "create_entry",
        {
          collection: "trips",
          data: TripData.parse({
            rider_id: rider.id,
            rider_name: rider.name,
            tier,
            task_id: task.id,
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
      return await this.view(trip, task);
    } catch (e) {
      await this.dispatch.cancelTask(task.id);
      throw e;
    }
  }

  async cancel(tripId: string, riderId: string): Promise<Trip> {
    const trip = await this.ownedByRider(tripId, riderId);
    const { status } = trip.data;
    if (["in_progress", "completed", "cancelled", "expired"].includes(status))
      throw new RideError("E_CONFLICT", `a ${status} trip cannot become cancelled`);
    const task = await this.asked(() => this.dispatch.cancelTask(trip.data.task_id));
    return { id: trip.id, data: { ...trip.data, status: statusOf(task) } };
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
    const d = (await this.drivers()).find((x) => x.data.handle === handle);
    if (!d) throw new RideError("E_NOT_FOUND", `no driver "${handle}"`);
    return d;
  }

  private async driverEntry(handle: string): Promise<Entry<DriverData>> {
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
    await this.asked(() => this.dispatch.putAgent(handle, d.data.tier, online));
    const spot =
      at ??
      (d.data.lat !== undefined && d.data.lng !== undefined
        ? { lat: d.data.lat, lng: d.data.lng }
        : undefined);
    if (online && spot) await this.asked(() => this.dispatch.locate(handle, spot));
    if (online && at)
      await this.g.mcp(
        "update_entry",
        { collection: "drivers", id: d.id, data: { lat: at.lat, lng: at.lng } },
        Any,
      );
    return {
      id: d.id,
      data: {
        ...d.data,
        ...(online && at ? { lat: at.lat, lng: at.lng } : {}),
        status: online ? "online" : "offline",
      },
    };
  }

  async accept(tripId: string, handle: string): Promise<Trip> {
    const trip = await this.getTrip(tripId);
    const offer = await this.pendingOffer(trip, handle);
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
    const { task } = await this.asked(() => this.dispatch.accept(offer, handle));
    const next = await this.update(
      trip,
      { driver_id: handle, driver_name: driver.data.name, chat_id: chat.id },
      statusOf(task),
    );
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

  /** The driver passes: Dispatch offers the ride to the next driver in range. */
  async decline(tripId: string, handle: string): Promise<Trip> {
    const trip = await this.getTrip(tripId);
    const offer = await this.pendingOffer(trip, handle);
    await this.asked(() => this.dispatch.decline(offer, handle));
    return this.getTrip(tripId);
  }

  async arrive(tripId: string, handle: string): Promise<Trip> {
    const trip = await this.ownedByDriver(tripId, handle, "accepted", "arrived");
    const task = await this.asked(() => this.dispatch.advance(trip.data.task_id, "arrived"));
    const next = await this.update(trip, { progress: 0 }, statusOf(task));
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
    const trip = await this.ownedByDriver(tripId, handle, "arrived", "in_progress");
    const task = await this.asked(() => this.dispatch.advance(trip.data.task_id, "in_progress"));
    return this.update(trip, { progress: 0 }, statusOf(task));
  }

  async complete(tripId: string, handle: string): Promise<Trip> {
    const trip = await this.ownedByDriver(tripId, handle, "in_progress", "completed");
    const task = await this.asked(() => this.dispatch.complete(trip.data.task_id));
    const next = await this.update(
      trip,
      {
        progress: 1,
        fare_final: trip.data.fare_estimate,
        completed_at: this.now().toISOString(),
      },
      statusOf(task),
    );
    const driver = await this.driverEntry(handle);
    await this.g.mcp(
      "update_entry",
      {
        collection: "drivers",
        id: driver.id,
        data: {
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
    // Last, so a Geo outage cannot cost the rider the receipt.
    await this.asked(() =>
      this.dispatch.locate(handle, { lat: trip.data.drop_lat, lng: trip.data.drop_lng }),
    );
    return next;
  }

  /** The driver's phone reports where it is; progress follows from the leg being driven. */
  async position(tripId: string, handle: string, at: LatLng): Promise<Trip> {
    const trip = await this.ownedByDriver(tripId, handle);
    const driver = await this.driverEntry(handle);
    await this.asked(() => this.dispatch.locate(handle, at));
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
    const drivers = await this.driverEntries();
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

  /** Surge from open requests against free online drivers; the cron job calls it every few minutes. */
  async recomputeSurge(): Promise<{ surge: number; open: number; online: number }> {
    const zone = await this.zone();
    const [searching, offered, agents] = await this.asked(() =>
      Promise.all([
        this.dispatch.tasks("searching"),
        this.dispatch.tasks("offered"),
        this.dispatch.agents(),
      ]),
    );
    const open = searching.length + offered.length;
    const online = agents.filter((a) => a.status === "online" && !a.activeTask).length;
    const surge = surgeFor(open, online);
    await this.g.mcp("update_entry", { collection: "zones", id: zone.id, data: { surge } }, Any);
    return { surge, open, online };
  }

  // ---- internals ---------------------------------------------------------

  /** The driver's open offer for this trip, or a conflict when it was withdrawn, expired or never theirs. */
  private async pendingOffer(trip: Trip, handle: string): Promise<string> {
    if (trip.data.status !== "requested")
      throw new RideError("E_CONFLICT", "this offer is no longer yours");
    const offers = await this.asked(() => this.dispatch.pendingOffers(handle, trip.data.task_id));
    const offer = offers.find((o) => o.task === trip.data.task_id);
    if (!offer) throw new RideError("E_CONFLICT", "this offer is no longer yours");
    return offer.id;
  }

  private async ownedByRider(id: string, riderId: string): Promise<Trip> {
    const trip = await this.getTrip(id);
    if (trip.data.rider_id !== riderId) throw new RideError("E_FORBIDDEN", "this is not your trip");
    return trip;
  }

  /** The trip, once it is this driver's; `from` and `to` name the step being taken. */
  private async ownedByDriver(
    id: string,
    handle: string,
    from?: TripStatus,
    to?: TripStatus,
  ): Promise<Trip> {
    const trip = await this.getTrip(id);
    if (trip.data.driver_id !== handle) throw new RideError("E_FORBIDDEN", "this is not your trip");
    if (from && trip.data.status !== from)
      throw new RideError("E_CONFLICT", `a ${trip.data.status} trip cannot become ${to ?? from}`);
    return trip;
  }

  private async update(
    trip: Trip,
    patch: Record<string, unknown>,
    status: TripStatus = trip.data.status,
  ): Promise<Trip> {
    const next = await this.g.mcp(
      "update_entry",
      { collection: "trips", id: trip.id, data: patch },
      TripEntry,
    );
    return { id: next.id, data: { ...next.data, status } };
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
