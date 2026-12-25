import { z } from "zod";
import {
  CURRENCY,
  DELIVERY_FEE,
  formatMoney,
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

/** The id of a relation the API may return expanded (`{ id, label }`) or as a bare id. */
export const refId = (ref: z.infer<typeof idLabel> | null | undefined): string | undefined =>
  typeof ref === "string" ? ref : ref?.id;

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
    task_id: z.string().nullish(),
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
  }),
});
export type CourierEntry = z.infer<typeof courierSchema>;

export const taskSchema = z.object({
  id: z.string(),
  status: z.enum(["searching", "offered", "assigned", "completed", "cancelled", "expired"]),
  stage: z.string().nullish(),
  agent: z.string().nullish(),
  data: z.object({ orderId: z.string() }),
});
export type DeliveryTask = z.infer<typeof taskSchema>;

const offerSchema = z.object({
  id: z.string(),
  task: z.string(),
  agent: z.string(),
  status: z.string(),
  expiresAt: z.number(),
});
export type DeliveryOffer = z.infer<typeof offerSchema>;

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

  /** The restaurant's next step (accept, prepare, ready). Ready also opens a delivery task: Dispatch offers it to nearby couriers. */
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
    if (next === "ready") await this.requestDelivery(id);
    return moved;
  }

  /** Creates the Dispatch task for a ready order: pickup at the kitchen, drop-off at the customer. */
  async requestDelivery(id: string): Promise<DeliveryTask> {
    const order = await this.order(id);
    if (!order.data.destination)
      throw new ApiError("orders.requestDelivery", 409, "the order has no destination");
    const rest = (await this.restaurants()).find((x) => x.id === refId(order.data.restaurant));
    if (!rest) throw new Error(`restaurant ${refId(order.data.restaurant)} not found`);
    const task = await send(
      "dispatch.tasks.create",
      this.r.createTask(id, rest.data.location, order.data.destination),
      taskSchema,
      this.fetchFn,
    );
    await this.update(id, { task_id: task.id });
    return task;
  }

  /** The delivery task behind an order: who holds it and how far along it is. */
  async delivery(id: string): Promise<DeliveryTask | null> {
    const order = await this.order(id);
    if (!order.data.task_id) return null;
    return send("dispatch.tasks.get", this.r.getTask(order.data.task_id), taskSchema, this.fetchFn);
  }

  /** Puts a courier on shift: an online Dispatch agent, then its first position. */
  async goOnline(courier: string, location: LatLng): Promise<void> {
    await send(
      "dispatch.agents.put",
      this.r.putAgent(courier, "online"),
      z.unknown(),
      this.fetchFn,
    );
    await this.locate(courier, location);
  }

  /** Reports a courier position to Dispatch, which forwards it to Geo. */
  private async locate(courier: string, location: LatLng): Promise<void> {
    try {
      await send(
        "dispatch.agents.locate",
        this.r.locateAgent(courier, location),
        z.unknown(),
        this.fetchFn,
      );
    } catch (e) {
      // Tracking still works from Content when Geo is down; any other refusal is a real failure.
      if (!isServiceDown(e)) throw e;
    }
  }

  /** The courier's open offers, each with the order it is for. */
  async offersFor(courier: string): Promise<{ offer: DeliveryOffer; order: Order }[]> {
    const { items } = await send(
      "dispatch.offers.list",
      this.r.listOffers(courier),
      z.object({ items: z.array(offerSchema) }),
      this.fetchFn,
    );
    return Promise.all(
      items.map(async (offer) => {
        const task = await send(
          "dispatch.tasks.get",
          this.r.getTask(offer.task),
          taskSchema,
          this.fetchFn,
        );
        return { offer, order: await this.order(task.data.orderId) };
      }),
    );
  }

  /** The courier takes the delivery; the order records who. */
  async acceptOffer(offerId: string, courier: string): Promise<Order> {
    const { task } = await send(
      "dispatch.offers.accept",
      this.r.acceptOffer(offerId, courier),
      z.object({ task: taskSchema }),
      this.fetchFn,
    );
    await this.update(task.data.orderId, { courier });
    return this.order(task.data.orderId);
  }

  /** The courier passes; Dispatch offers the delivery to the next one. */
  async declineOffer(offerId: string, courier: string): Promise<void> {
    await send(
      "dispatch.offers.decline",
      this.r.declineOffer(offerId, courier),
      z.unknown(),
      this.fetchFn,
    );
  }

  /** Orders a courier holds and has not delivered yet. */
  async activeFor(courier: string): Promise<Order[]> {
    const mine = await this.orders();
    return mine.filter(
      (o) => refId(o.data.courier) === courier && ["ready", "picked_up"].includes(o.data.status),
    );
  }

  /** The courier collects the order at the restaurant. */
  async pickUp(id: string): Promise<Order> {
    const taskId = await this.taskOf(id);
    await send(
      "dispatch.tasks.advance",
      this.r.advanceTask(taskId, "picked_up"),
      z.unknown(),
      this.fetchFn,
    );
    return this.move(id, "picked_up");
  }

  private async taskOf(id: string): Promise<string> {
    const order = await this.order(id);
    if (!order.data.task_id || !order.data.courier)
      throw new ApiError("orders.delivery", 409, "no courier has accepted this order yet");
    return order.data.task_id;
  }

  /** One courier ping: stores the position on the order and reports it through Dispatch (Geo fences fire there). */
  async ping(id: string, location: LatLng): Promise<void> {
    const order = await this.order(id);
    const courier = refId(order.data.courier);
    if (!courier) throw new ApiError("orders.ping", 409, "the order has no courier yet");
    await this.update(id, { courier_location: location });
    await this.locate(courier, location);
  }

  /** Drives the courier from the restaurant to the customer in `steps` pings, then delivers. */
  async deliver(id: string, steps = 4): Promise<Order> {
    const order = await this.order(id);
    if (!order.data.destination)
      throw new ApiError("orders.deliver", 409, "the order has no destination");
    const rest = (await this.restaurants()).find((x) => x.id === refId(order.data.restaurant));
    if (!rest) throw new Error(`restaurant ${refId(order.data.restaurant)} not found`);
    for (let i = 1; i <= steps; i++) {
      await this.ping(id, stepToward(rest.data.location, order.data.destination, i / steps));
    }
    await send(
      "dispatch.tasks.complete",
      this.r.completeTask(await this.taskOf(id)),
      z.unknown(),
      this.fetchFn,
    );
    return this.move(id, "delivered");
  }
}
