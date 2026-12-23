import type { z } from "zod";
import { PluggieError, type Gateway } from "../src/ride/gateway";
import { ZONE, DRIVERS } from "../src/requests";

interface Row {
  id: string;
  data: Record<string, unknown>;
}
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
  private next = 1;

  constructor(opts: { online?: readonly string[] } = {}) {
    const online = opts.online ?? DRIVERS.map((d) => d.handle);
    this.rows.zones?.push({ id: "z1", data: { ...ZONE } });
    for (const d of DRIVERS) {
      this.rows.drivers?.push({
        id: `d-${d.handle}`,
        data: { ...d, status: online.includes(d.handle) ? "online" : "offline" },
      });
    }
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
    } else {
      throw new Error(`fake: unsupported ${service} ${method} ${path}`);
    }
    return schema.parse(out);
  }
}
