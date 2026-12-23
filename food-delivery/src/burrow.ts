import { z } from "zod";
import {
  CURRENCY,
  DELIVERY_FEE,
  formatMoney,
  nearest,
  nextStatus,
  orderTotal,
  stepToward,
  type CartLine,
  type LatLng,
  type OrderStatus,
} from "./data.js";
import type { Config } from "./env.js";
import { ApiError, isServiceDown, send } from "./http.js";
import { callTool } from "./mcp.js";
import { requestsFor, type Requests } from "./requests.js";

const point = z.object({ lat: z.number(), lng: z.number() });
const idLabel = z.object({ id: z.string(), label: z.string().optional() }).or(z.string());

export const orderSchema = z.object({
  id: z.string(),
  data: z.object({
    customer: z.string(),
    restaurant: idLabel,
    courier: idLabel.nullish(),
    lines: z.array(z.object({ sku: z.string(), qty: z.number() })),
    total: z.number(),
    currency: z.string(),
    payment_id: z.string().nullish(),
    address: z.string().nullish(),
    destination: point.nullish(),
    courier_location: point.nullish(),
    status: z.string(),
    picked_up_at: z.string().nullish(),
    delivered_at: z.string().nullish(),
  }),
});
export type Order = z.infer<typeof orderSchema>;

export const restaurantSchema = z.object({
  id: z.string(),
  data: z.object({
    name: z.string(),
    slug: z.string(),
    cuisine: z.string(),
    blurb: z.string().nullish(),
    rating: z.number().nullish(),
    eta_minutes: z.number().nullish(),
    is_open: z.boolean().nullish(),
    location: point,
  }),
});
export type RestaurantEntry = z.infer<typeof restaurantSchema>;

export const courierSchema = z.object({
  id: z.string(),
  data: z.object({
    name: z.string(),
    vehicle: z.string(),
    availability: z.string(),
    location: point.nullish(),
  }),
});
export type CourierEntry = z.infer<typeof courierSchema>;

const page = <T extends z.ZodType>(item: T) => z.object({ entries: z.array(item) });
const paymentSchema = z.object({ payment: z.object({ id: z.string(), status: z.string() }) });
const pricesSchema = z.object({
  items: z.array(z.object({ sku: z.string(), amount: z.number() })),
});
const inboxSchema = z.object({ items: z.array(z.object({ title: z.string(), body: z.string() })) });

export interface Gateway {
  baseUrl: string;
  /** An environment token (mcp scope). Server-side only. */
  token: string;
}

const STATUS_MESSAGE: Record<OrderStatus, string> = {
  placed: "We got your order and paid the kitchen.",
  accepted: "The restaurant accepted your order.",
  preparing: "Your food is being prepared.",
  ready: "Your order is ready; a courier is on the way to pick it up.",
  picked_up: "Your courier picked up the order and is heading to you.",
  delivered: "Delivered. Enjoy your meal!",
  cancelled: "Your order was cancelled.",
};

/** The app's business logic: orders, couriers and notifications over Pluggie. Used by the web server and the flow script. */
export class Burrow {
  private readonly r: Requests;

  constructor(
    gateway: Gateway,
    private readonly fetchFn: typeof fetch = fetch,
  ) {
    const cfg: Config = { baseUrl: gateway.baseUrl, token: "", appId: "", environment: "" };
    this.r = requestsFor(cfg, gateway.token);
  }

  async restaurants(): Promise<RestaurantEntry[]> {
    const out = await callTool(
      "restaurants",
      this.r.queryEntries("restaurants"),
      page(restaurantSchema),
      this.fetchFn,
    );
    return out.entries;
  }

  async couriers(): Promise<CourierEntry[]> {
    const out = await callTool(
      "couriers",
      this.r.queryEntries("couriers"),
      page(courierSchema),
      this.fetchFn,
    );
    return out.entries;
  }

  /** Unit prices from Catalog's price list, by SKU. */
  async prices(skus: readonly string[]): Promise<Map<string, number>> {
    const out = await send(
      "catalog.prices.resolve",
      this.r.resolvePrices(skus.map((sku) => ({ sku, qty: 1 }))),
      pricesSchema,
      this.fetchFn,
    );
    return new Map(out.items.map((i) => [i.sku, i.amount]));
  }

  async order(id: string): Promise<Order> {
    return callTool("order", this.r.getEntry("orders", id), orderSchema, this.fetchFn);
  }

  async orders(customer?: string | null): Promise<Order[]> {
    const out = await callTool(
      "orders",
      this.r.queryEntries(
        "orders",
        customer ? [{ field: "customer", op: "eq", value: customer }] : [],
      ),
      page(orderSchema),
      this.fetchFn,
    );
    return out.entries;
  }

  async inbox(userId: string): Promise<{ title: string; body: string }[]> {
    const out = await send("notify.inbox", this.r.readInbox(userId), inboxSchema, this.fetchFn);
    return out.items;
  }

  /** Places the order, pays it (test mode) and tells the customer. A payment failure cancels the order. */
  async place(input: {
    customer: string;
    restaurantId: string;
    lines: readonly CartLine[];
    address: string;
    destination: LatLng;
    key: string;
  }): Promise<Order> {
    const total = orderTotal(input.lines, await this.prices(input.lines.map((l) => l.sku)));
    const created = await callTool(
      "orders.create",
      this.r.createEntry(
        "orders",
        {
          customer: input.customer,
          restaurant: input.restaurantId,
          lines: input.lines,
          total,
          currency: CURRENCY,
          address: input.address,
          destination: input.destination,
          status: "placed",
        },
        input.key,
      ),
      z.object({ id: z.string() }),
      this.fetchFn,
    );
    try {
      await send("payments.merchant.onboard", this.r.onboardMerchant(), z.unknown(), this.fetchFn);
      let { payment } = await send(
        "payments.create",
        this.r.createPayment(created.id, total, input.customer),
        paymentSchema,
        this.fetchFn,
      );
      if (payment.status !== "succeeded") {
        ({ payment } = await send(
          "payments.confirm",
          this.r.confirmPayment(payment.id),
          paymentSchema,
          this.fetchFn,
        ));
      }
      if (payment.status !== "succeeded")
        throw new Error(`payment ${payment.id} is ${payment.status}`);
      await this.update(created.id, { payment_id: payment.id });
    } catch (err) {
      await this.move(created.id, "cancelled", input.customer);
      throw err;
    }
    await this.notify(
      input.customer,
      created.id,
      "placed",
      `${STATUS_MESSAGE.placed} Total ${formatMoney(total)} (delivery ${formatMoney(DELIVERY_FEE)} included).`,
    );
    return this.order(created.id);
  }

  private async update(id: string, data: Record<string, unknown>): Promise<void> {
    await callTool(
      "orders.update",
      this.r.updateEntry("orders", id, data),
      z.unknown(),
      this.fetchFn,
    );
  }

  private async notify(
    userId: string,
    orderId: string,
    status: string,
    message: string,
  ): Promise<void> {
    await send(
      "notify.send",
      this.r.notifyOrder(userId, orderId.slice(0, 8), status, message),
      z.unknown(),
      this.fetchFn,
    );
  }

  /** Moves an order along its workflow and tells the customer. */
  async move(id: string, status: OrderStatus, notifyUser?: string): Promise<Order> {
    await this.update(id, { status });
    const order = await this.order(id);
    await this.notify(notifyUser ?? order.data.customer, id, status, STATUS_MESSAGE[status]);
    return order;
  }

  /** The restaurant's next step (accept, prepare, ready). Ready also hands the order to the nearest free courier. */
  async advance(id: string): Promise<Order> {
    const order = await this.order(id);
    const status = order.data.status as OrderStatus;
    const next = nextStatus(status);
    if (next === null || next === "picked_up" || next === "delivered") {
      throw new ApiError(
        "orders.advance",
        409,
        `the restaurant cannot move an order from ${status}`,
      );
    }
    const moved = await this.move(id, next);
    if (next === "ready") await this.assignCourier(id);
    return moved;
  }

  /** Gives the order to the nearest available courier, based on the courier entries' locations. */
  async assignCourier(id: string): Promise<CourierEntry> {
    const order = await this.order(id);
    const restaurants = await this.restaurants();
    const restId =
      typeof order.data.restaurant === "string" ? order.data.restaurant : order.data.restaurant.id;
    const rest = restaurants.find((x) => x.id === restId);
    if (!rest) throw new Error(`restaurant ${restId} not found`);
    const free = (await this.couriers())
      .filter((c) => c.data.availability === "available" && c.data.location)
      .map((c) => ({ ...c, location: c.data.location as LatLng }));
    const pick = nearest(free, rest.data.location);
    if (!pick) throw new ApiError("orders.assignCourier", 409, "no courier is available");
    await callTool(
      "couriers.update",
      this.r.updateEntry("couriers", pick.id, { availability: "busy" }),
      z.unknown(),
      this.fetchFn,
    );
    await this.update(id, { courier: pick.id });
    return pick;
  }

  /** The courier collects the order at the restaurant. */
  async pickUp(id: string): Promise<Order> {
    return this.move(id, "picked_up");
  }

  /** One courier ping: stores the position on the order and in Geo (fences fire here). */
  async ping(id: string, location: LatLng): Promise<void> {
    const order = await this.order(id);
    const courier =
      typeof order.data.courier === "string" ? order.data.courier : order.data.courier?.id;
    if (!courier) throw new ApiError("orders.ping", 409, "the order has no courier yet");
    await this.update(id, { courier_location: location });
    await callTool(
      "couriers.update",
      this.r.updateEntry("couriers", courier, { location }),
      z.unknown(),
      this.fetchFn,
    );
    try {
      await send(
        "geo.positions",
        this.r.ping(`courier-${courier}`, location),
        z.unknown(),
        this.fetchFn,
      );
    } catch (e) {
      // Tracking still works from Content when Geo is down; any other refusal is a real failure.
      if (!isServiceDown(e)) throw e;
    }
  }

  /** Drives the courier from the restaurant to the customer in `steps` pings, then delivers. */
  async deliver(id: string, steps = 4): Promise<Order> {
    const order = await this.order(id);
    if (!order.data.destination)
      throw new ApiError("orders.deliver", 409, "the order has no destination");
    const restId =
      typeof order.data.restaurant === "string" ? order.data.restaurant : order.data.restaurant.id;
    const rest = (await this.restaurants()).find((x) => x.id === restId);
    if (!rest) throw new Error(`restaurant ${restId} not found`);
    for (let i = 1; i <= steps; i++) {
      await this.ping(id, stepToward(rest.data.location, order.data.destination, i / steps));
    }
    const done = await this.move(id, "delivered");
    const courier =
      typeof done.data.courier === "string" ? done.data.courier : done.data.courier?.id;
    if (courier) {
      await callTool(
        "couriers.update",
        this.r.updateEntry("couriers", courier, { availability: "available" }),
        z.unknown(),
        this.fetchFn,
      );
    }
    return done;
  }
}
