import { z } from "zod";
import type { Gateway } from "./gateway";
import { PluggieError } from "./gateway";
import type { LatLng } from "./geo";
import type { Tier } from "./pricing";

/** The pool pluggie.yaml declares: Dispatch finds drivers near a pickup through Geo and offers the ride. */
export const POOL = "rides";

export const TaskStatus = z.enum([
  "searching",
  "offered",
  "assigned",
  "completed",
  "cancelled",
  "expired",
]);
export type TaskStatus = z.infer<typeof TaskStatus>;

/** The two stages of an assigned ride, in the order pluggie.yaml lists them. */
export type Stage = "arrived" | "in_progress";

export const TaskOut = z.object({
  id: z.string(),
  status: TaskStatus,
  stage: z.string().nullish(),
  agent: z.string().nullish(),
});
export type TaskOut = z.infer<typeof TaskOut>;

export const AgentOut = z.object({
  id: z.string(),
  status: z.enum(["online", "offline"]),
  activeTask: z.string().nullish(),
});
export type AgentOut = z.infer<typeof AgentOut>;

export const OfferOut = z.object({
  id: z.string(),
  task: z.string(),
  agent: z.string(),
  status: z.string(),
});
export type OfferOut = z.infer<typeof OfferOut>;

const Tasks = z.object({ items: z.array(TaskOut) });
const Agents = z.object({ items: z.array(AgentOut) });
const Offers = z.object({ items: z.array(OfferOut) });
const Accepted = z.object({ offer: OfferOut, task: TaskOut });
const Any = z.unknown();

/** What a Dispatch refusal means to the app: a trip that cannot move, not a broken gateway. */
export class DispatchRefused extends Error {
  constructor(
    readonly code: "E_NOT_FOUND" | "E_CONFLICT" | "E_VALIDATION",
    message: string,
  ) {
    super(message);
  }
}

/** Dispatch over the gateway: one typed method per operation the ride flow uses. */
export class Dispatch {
  constructor(private readonly g: Gateway) {}

  private async call<S extends z.ZodType>(
    method: "GET" | "POST" | "PUT",
    path: string,
    body: unknown,
    schema: S,
  ): Promise<z.infer<S>> {
    try {
      return await this.g.svc("dispatch", method, path, body, schema);
    } catch (e) {
      if (
        e instanceof PluggieError &&
        ["E_NOT_FOUND", "E_CONFLICT", "E_VALIDATION"].includes(e.code)
      )
        throw new DispatchRefused(e.code as DispatchRefused["code"], e.message);
      throw e;
    }
  }

  /** A driver on or off shift. The tier is a tag, so a task that requires it only reaches matching drivers. */
  putAgent(handle: string, tier: Tier, online: boolean): Promise<AgentOut> {
    return this.call(
      "PUT",
      `/agents/${encodeURIComponent(handle)}`,
      { id: handle, pool: POOL, status: online ? "online" : "offline", tags: [tier] },
      AgentOut,
    );
  }

  /** The agent, or null when the driver never went on shift. */
  async agent(handle: string): Promise<AgentOut | null> {
    try {
      return await this.call("GET", `/agents/${encodeURIComponent(handle)}`, undefined, AgentOut);
    } catch (e) {
      if (e instanceof DispatchRefused && e.code === "E_NOT_FOUND") return null;
      throw e;
    }
  }

  async agents(): Promise<AgentOut[]> {
    return (await this.call("GET", `/agents?pool=${POOL}&limit=200`, undefined, Agents)).items;
  }

  /** Reports a driver position; Dispatch passes it to Geo, which is how nearby drivers are found. */
  async locate(handle: string, at: LatLng): Promise<void> {
    await this.call(
      "POST",
      `/agents/${encodeURIComponent(handle)}/location`,
      { id: handle, lat: at.lat, lng: at.lng },
      Any,
    );
  }

  createTask(input: {
    pickup: LatLng;
    drop: LatLng;
    tier: Tier;
    riderId: string;
  }): Promise<TaskOut> {
    return this.call(
      "POST",
      "/tasks",
      {
        pool: POOL,
        kind: "ride",
        pickup: { lat: input.pickup.lat, lng: input.pickup.lng },
        dropoff: { lat: input.drop.lat, lng: input.drop.lng },
        requiredTags: [input.tier],
        data: { rider_id: input.riderId, tier: input.tier },
      },
      TaskOut,
    );
  }

  getTask(id: string): Promise<TaskOut> {
    return this.call("GET", `/tasks/${encodeURIComponent(id)}`, undefined, TaskOut);
  }

  /** Open tasks in a state, for the surge count. */
  async tasks(status: "searching" | "offered"): Promise<TaskOut[]> {
    return (
      await this.call("GET", `/tasks?pool=${POOL}&status=${status}&limit=100`, undefined, Tasks)
    ).items;
  }

  cancelTask(id: string): Promise<TaskOut> {
    return this.call("POST", `/tasks/${encodeURIComponent(id)}/cancel`, { id }, TaskOut);
  }

  advance(id: string, to: Stage): Promise<TaskOut> {
    return this.call("POST", `/tasks/${encodeURIComponent(id)}/advance`, { id, to }, TaskOut);
  }

  complete(id: string): Promise<TaskOut> {
    return this.call("POST", `/tasks/${encodeURIComponent(id)}/complete`, { id }, TaskOut);
  }

  /** The driver's open offers, or the one for a single task. */
  async pendingOffers(handle: string, task?: string): Promise<OfferOut[]> {
    const query = `agent=${encodeURIComponent(handle)}&status=pending${task ? `&task=${encodeURIComponent(task)}` : ""}`;
    return (await this.call("GET", `/offers?${query}`, undefined, Offers)).items;
  }

  accept(offerId: string, handle: string): Promise<{ offer: OfferOut; task: TaskOut }> {
    return this.call(
      "POST",
      `/offers/${encodeURIComponent(offerId)}/accept`,
      { id: offerId, agent: handle },
      Accepted,
    );
  }

  async decline(offerId: string, handle: string): Promise<void> {
    await this.call(
      "POST",
      `/offers/${encodeURIComponent(offerId)}/decline`,
      { id: offerId, agent: handle },
      Any,
    );
  }
}
