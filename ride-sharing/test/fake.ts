import type { z } from "zod";
import { PluggieError, type Gateway } from "../src/ride/gateway";
import { haversineKm } from "../src/ride/geo";
import { ZONE, DRIVERS } from "../src/requests";

interface Row {
  id: string;
  data: Record<string, unknown>;
}
interface Agent {
  id: string;
  status: "online" | "offline";
  tags: string[];
  activeTask?: string;
  lat?: number;
  lng?: number;
}
interface Task {
  id: string;
  status: "searching" | "offered" | "assigned" | "completed" | "cancelled" | "expired";
  stage: string | null;
  agent?: string;
  pickup: { lat: number; lng: number };
  requiredTags: string[];
}
interface Offer {
  id: string;
  task: string;
  agent: string;
  status: "pending" | "accepted" | "declined" | "withdrawn";
}
const STAGES = ["arrived", "in_progress"];
const MAX_OFFERS = 3;

interface Where {
  field: string;
  op: string;
  value: unknown;
}

/** An in-memory Pluggie: content tools and the services the ride flow calls. */
export class FakeGateway implements Gateway {
  readonly rows: Record<string, Row[]> = { zones: [], drivers: [], trips: [], ratings: [] };
  readonly sent: Array<{ template: string; userId: string; variables: Record<string, string> }> =
    [];
  readonly postings: Array<{ entries: Array<{ account: string; amount: number }> }> = [];
  readonly payments: Array<{ amount: number; status: string }> = [];
  readonly messages: string[] = [];
  readonly agents = new Map<string, Agent>();
  readonly tasks = new Map<string, Task>();
  readonly offers: Offer[] = [];
  private next = 1;

  constructor(opts: { online?: readonly string[] } = {}) {
    const online = opts.online ?? DRIVERS.map((d) => d.handle);
    this.rows.zones?.push({ id: "z1", data: { ...ZONE } });
    for (const d of DRIVERS) {
      this.rows.drivers?.push({ id: `d-${d.handle}`, data: { ...d } });
      this.agents.set(d.handle, {
        id: d.handle,
        status: online.includes(d.handle) ? "online" : "offline",
        tags: [d.tier],
        lat: d.lat,
        lng: d.lng,
      });
    }
  }

  /** Stands in for the Dispatch clock: a task nobody took within its wait expires. */
  expire(taskId: string): void {
    const t = this.task(taskId);
    for (const o of this.offers)
      if (o.task === t.id && o.status === "pending") o.status = "withdrawn";
    t.status = "expired";
  }

  private task(id: string): Task {
    const t = this.tasks.get(id);
    if (!t) throw new PluggieError("fake", 404, "E_NOT_FOUND", `no task ${id}`);
    return t;
  }

  private conflict(detail: string): never {
    throw new PluggieError("fake", 409, "E_CONFLICT", detail);
  }

  /** The nearest free online agent with the tags that was never offered this task gets an offer. */
  private offerTask(t: Task): void {
    if (t.status !== "searching") return;
    if (this.offers.filter((o) => o.task === t.id).length >= MAX_OFFERS) return;
    const asked = new Set(this.offers.filter((o) => o.task === t.id).map((o) => o.agent));
    const next = [...this.agents.values()]
      .filter(
        (a) =>
          a.status === "online" &&
          !a.activeTask &&
          !asked.has(a.id) &&
          a.lat !== undefined &&
          a.lng !== undefined &&
          t.requiredTags.every((tag) => a.tags.includes(tag)),
      )
      .sort(
        (x, y) =>
          haversineKm(t.pickup, { lat: x.lat ?? 0, lng: x.lng ?? 0 }) -
          haversineKm(t.pickup, { lat: y.lat ?? 0, lng: y.lng ?? 0 }),
      )[0];
    if (!next) return;
    this.offers.push({ id: `offer-${this.next++}`, task: t.id, agent: next.id, status: "pending" });
    t.status = "offered";
  }

  private taskOut(t: Task) {
    return { id: t.id, status: t.status, stage: t.stage, agent: t.agent ?? null };
  }

  private dispatchSvc(method: string, fullPath: string, b: Record<string, unknown>): unknown {
    const [path = "", query = ""] = fullPath.split("?");
    const q = new URLSearchParams(query);
    const [, kind, id, action] = path.split("/");
    if (kind === "agents") {
      if (method === "GET" && !id)
        return {
          items: [...this.agents.values()].map((a) => ({
            id: a.id,
            status: a.status,
            activeTask: a.activeTask ?? null,
          })),
        };
      const handle = decodeURIComponent(id ?? "");
      if (method === "PUT") {
        const old = this.agents.get(handle);
        const agent: Agent = {
          ...old,
          id: handle,
          status: b.status === "offline" ? "offline" : "online",
          tags: b.tags as string[],
        };
        this.agents.set(handle, agent);
        for (const t of this.tasks.values()) this.offerTask(t);
        return { id: handle, status: agent.status, activeTask: agent.activeTask ?? null };
      }
      const agent = this.agents.get(handle);
      if (!agent) throw new PluggieError("fake", 404, "E_NOT_FOUND", `no agent ${handle}`);
      if (method === "GET")
        return { id: agent.id, status: agent.status, activeTask: agent.activeTask ?? null };
      agent.lat = Number(b.lat);
      agent.lng = Number(b.lng);
      for (const t of this.tasks.values()) this.offerTask(t);
      return { agent: { id: agent.id }, task: null, live: false };
    }
    if (kind === "tasks") {
      if (method === "POST" && !id) {
        const pickup = b.pickup as { lat: number; lng: number };
        const t: Task = {
          id: `task-${this.next++}`,
          status: "searching",
          stage: null,
          pickup,
          requiredTags: (b.requiredTags as string[] | undefined) ?? [],
        };
        this.tasks.set(t.id, t);
        this.offerTask(t);
        return this.taskOut(t);
      }
      if (method === "GET" && !id)
        return {
          items: [...this.tasks.values()]
            .filter((t) => !q.get("status") || t.status === q.get("status"))
            .map((t) => this.taskOut(t)),
        };
      const t = this.task(decodeURIComponent(id ?? ""));
      if (method === "GET") return this.taskOut(t);
      if (action === "cancel") {
        if (["completed", "cancelled", "expired"].includes(t.status))
          this.conflict(`task is ${t.status}`);
        for (const o of this.offers)
          if (o.task === t.id && o.status === "pending") o.status = "withdrawn";
        const holder = t.agent ? this.agents.get(t.agent) : undefined;
        if (holder) delete holder.activeTask;
        t.status = "cancelled";
        return this.taskOut(t);
      }
      if (action === "advance") {
        if (t.status !== "assigned") this.conflict("task is not assigned");
        const at = t.stage === null ? -1 : STAGES.indexOf(t.stage);
        if (STAGES[at + 1] !== b.to) this.conflict(`cannot advance to ${String(b.to)}`);
        t.stage = String(b.to);
        return this.taskOut(t);
      }
      if (action === "complete") {
        if (t.status !== "assigned" || t.stage !== "in_progress")
          this.conflict("task is not in progress");
        const holder = t.agent ? this.agents.get(t.agent) : undefined;
        if (holder) delete holder.activeTask;
        t.status = "completed";
        return this.taskOut(t);
      }
    }
    if (kind === "offers") {
      if (method === "GET")
        return {
          items: this.offers.filter(
            (o) =>
              (!q.get("agent") || o.agent === q.get("agent")) &&
              (!q.get("status") || o.status === q.get("status")) &&
              (!q.get("task") || o.task === q.get("task")),
          ),
        };
      const o = this.offers.find((x) => x.id === decodeURIComponent(id ?? ""));
      if (!o) throw new PluggieError("fake", 404, "E_NOT_FOUND", "no such offer");
      if (o.status !== "pending" || o.agent !== b.agent) this.conflict("the offer is settled");
      const t = this.task(o.task);
      if (action === "decline") {
        o.status = "declined";
        t.status = "searching";
        this.offerTask(t);
        return { offer: o };
      }
      o.status = "accepted";
      for (const other of this.offers)
        if (other.task === t.id && other.status === "pending") other.status = "withdrawn";
      t.status = "assigned";
      t.agent = o.agent;
      const agent = this.agents.get(o.agent);
      if (agent) agent.activeTask = t.id;
      return { offer: o, task: this.taskOut(t) };
    }
    throw new Error(`fake: unsupported dispatch ${method} ${fullPath}`);
  }

  private table(name: unknown): Row[] {
    const t = typeof name === "string" ? this.rows[name] : undefined;
    if (!t) throw new PluggieError("fake", 404, "E_NOT_FOUND", `no collection ${String(name)}`);
    return t;
  }

  private matches(row: Row, where: Where[] = []): boolean {
    return where.every((w) => {
      const v = row.data[w.field];
      if (w.op === "eq") return v === w.value;
      if (w.op === "in") return Array.isArray(w.value) && w.value.includes(v);
      throw new Error(`fake: unsupported op ${w.op}`);
    });
  }

  async mcp<S extends z.ZodType>(
    tool: string,
    args: Record<string, unknown>,
    schema: S,
  ): Promise<z.infer<S>> {
    const t = this.table(args.collection);
    const where = args.where as Where[] | undefined;
    const find = (): Row => {
      const r = t.find((x) => x.id === args.id);
      if (!r) throw new PluggieError(tool, 404, "E_NOT_FOUND", "no such entry");
      return r;
    };
    let out: unknown;
    switch (tool) {
      case "create_entry": {
        const row = { id: `${args.collection}-${this.next++}`, data: { ...(args.data as object) } };
        t.push(row);
        out = structuredClone(row);
        break;
      }
      case "get_entry":
        out = structuredClone(find());
        break;
      case "update_entry":
        Object.assign(find().data, args.data);
        out = structuredClone(find());
        break;
      case "update_entry_if": {
        const row = find();
        if (!this.matches(row, args.if as Where[]))
          throw new PluggieError(tool, 409, "E_CONFLICT", "condition failed");
        Object.assign(row.data, args.data);
        out = structuredClone(row);
        break;
      }
      case "query_entries":
        out = { entries: structuredClone(t.filter((r) => this.matches(r, where))), hasMore: false };
        break;
      case "count_entries":
        out = { count: t.filter((r) => this.matches(r, where)).length };
        break;
      default:
        throw new Error(`fake: unsupported tool ${tool}`);
    }
    return schema.parse(out);
  }

  async svc<S extends z.ZodType>(
    service: string,
    method: string,
    path: string,
    body: unknown,
    schema: S,
  ): Promise<z.infer<S>> {
    const b = (body ?? {}) as Record<string, unknown>;
    let out: unknown;
    if (service === "notify" && path === "/send") {
      this.sent.push({
        template: String(b.template),
        userId: (b.to as { userId: string }).userId,
        variables: b.variables as Record<string, string>,
      });
      out = { messages: [] };
    } else if (service === "notify" && path.startsWith("/inbox/")) {
      const user = decodeURIComponent(path.slice(7));
      out = {
        items: this.sent
          .filter((s) => s.userId === user)
          .map((s, i) => ({ id: String(i), title: s.template, body: "" })),
      };
    } else if (service === "payments" && path === "/payments") {
      this.payments.push({ amount: Number(b.amount), status: "requires_confirmation" });
      out = { payment: { id: `pay-${this.payments.length}`, status: "requires_confirmation" } };
    } else if (service === "payments" && path.endsWith("/confirm")) {
      const p = this.payments.at(-1);
      if (p) p.status = "succeeded";
      out = { payment: { id: "pay-1", status: "succeeded" } };
    } else if (service === "ledger" && path === "/postings") {
      this.postings.push({ entries: b.entries as Array<{ account: string; amount: number }> });
      out = { posting: { id: "post-1" } };
    } else if (service === "ledger" && path.endsWith("/balance")) {
      const acct = path.split("/")[2] ?? "";
      const posted = this.postings
        .flatMap((p) => p.entries)
        .filter((e) => e.account === acct)
        .reduce((n, e) => n + e.amount, 0);
      out = { posted, available: posted };
    } else if (service === "chat" && path === "/conversations") {
      out = { conversation: { id: "chat-1" } };
    } else if (service === "chat" && method === "POST") {
      this.messages.push(String(b.body));
      out = { message: { id: "m1" } };
    } else if (service === "chat" && method === "GET") {
      out = {
        items: this.messages.map((m, i) => ({ id: String(i), body: m, senderId: "rider:amira" })),
      };
    } else if (service === "dispatch") {
      out = this.dispatchSvc(method, path, b);
    } else {
      throw new Error(`fake: unsupported ${service} ${method} ${path}`);
    }
    return schema.parse(out);
  }
}
