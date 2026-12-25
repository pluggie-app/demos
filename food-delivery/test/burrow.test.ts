import { describe, expect, it } from "vitest";
import { Burrow } from "../src/burrow.js";
import { RESTAURANTS } from "../src/data.js";

interface Entry {
  id: string;
  data: Record<string, unknown>;
}

/** An in-memory Pluggie: Content tools over /api/mcp plus the few services the order flow calls. */
function fakePluggie() {
  const entries: Record<string, Entry[]> = {
    restaurants: RESTAURANTS.map((r, i) => ({
      id: `r${i}`,
      data: { name: r.name, slug: r.slug, cuisine: r.cuisine, location: r.location },
    })),
    couriers: [
      { id: "c1", data: { name: "Ines", vehicle: "bike" } },
      { id: "c2", data: { name: "Kofi", vehicle: "scooter" } },
    ],
    orders: [],
  };
  const calls: string[] = [];
  const inbox: Record<string, { title: string; body: string }[]> = {};
  const payments: { id: string; status: string }[] = [];
  // Dispatch in miniature: a task is offered to the first online agent, the next one after a decline.
  const agents = new Map<string, { online: boolean; position: unknown }>();
  const tasks = new Map<
    string,
    { id: string; status: string; stage: string | null; agent: string | null; data: unknown }
  >();
  const offers: { id: string; task: string; agent: string; status: string; expiresAt: number }[] =
    [];
  const text = (v: unknown) => ({ result: { content: [{ text: JSON.stringify(v) }] } });

  const fetchFn = (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, any>) : {};
    const ok = (v: unknown) => new Response(JSON.stringify(v), { status: 200 });
    calls.push(`${init?.method} ${url.pathname}`);
    if (url.pathname === "/api/mcp") {
      const { name, arguments: a } = body.params;
      const rows = (c: string) => (entries[c] ??= []);
      if (name === "query_entries") {
        const where = a.where as { field: string; value: string }[];
        return ok(
          text({
            entries: rows(a.collection).filter((e) =>
              where.every((w) => e.data[w.field] === w.value),
            ),
          }),
        );
      }
      if (name === "create_entry") {
        const e = {
          id: `${a.collection}-${rows(a.collection).length + 1}-xxxxxxxx`,
          data: { ...a.data },
        };
        rows(a.collection).push(e);
        return ok(text({ id: e.id }));
      }
      if (name === "update_entry") {
        const e = rows(a.collection).find((x) => x.id === a.id)!;
        Object.assign(e.data, a.data);
        return ok(text({ id: e.id }));
      }
      if (name === "get_entry") return ok(text(rows(a.collection).find((x) => x.id === a.id)));
    }
    if (url.pathname.endsWith("/prices/resolve")) {
      return ok({ items: (body.skus as string[]).map((sku) => ({ sku, amount: 1000 })) });
    }
    if (url.pathname.endsWith("/merchant/onboard")) return ok({});
    if (url.pathname.endsWith("/payments")) {
      payments.push({ id: "pay-1", status: "requires_confirmation" });
      return ok({ payment: payments[0] });
    }
    if (url.pathname.includes("/confirm"))
      return ok({ payment: { id: "pay-1", status: "succeeded" } });
    if (url.pathname.endsWith("/send")) {
      (inbox[body.to.userId] ??= []).push({ title: "t", body: body.variables.message });
      return ok({ messages: [] });
    }
    if (url.pathname.includes("/inbox/"))
      return ok({ items: inbox[decodeURIComponent(url.pathname.split("/").pop()!)] ?? [] });
    const dispatch = url.pathname.replace("/api/v1/_svc/dispatch", "");
    if (url.pathname.includes("/_svc/dispatch")) {
      const [, kind, id, action] = dispatch.split("/");
      if (kind === "agents" && action === undefined) {
        agents.set(id!, { online: body.status === "online", position: null });
        return ok({ id, status: body.status });
      }
      if (kind === "agents" && action === "location") {
        agents.get(id!)!.position = { lat: body.lat, lng: body.lng };
        return ok({ agent: id, live: false });
      }
      if (kind === "tasks" && id === undefined) {
        const task = {
          id: `t${tasks.size + 1}`,
          status: "offered",
          stage: null,
          agent: null,
          data: body.data,
        };
        tasks.set(task.id, task);
        const first = [...agents].find(([, a]) => a.online)?.[0];
        if (first)
          offers.push({
            id: `f${offers.length + 1}`,
            task: task.id,
            agent: first,
            status: "pending",
            expiresAt: 1,
          });
        return ok(task);
      }
      if (kind === "tasks" && action === undefined) return ok(tasks.get(id!));
      if (kind === "tasks" && action === "advance") {
        tasks.get(id!)!.stage = body.to;
        return ok(tasks.get(id!));
      }
      if (kind === "tasks" && action === "complete") {
        tasks.get(id!)!.status = "completed";
        return ok(tasks.get(id!));
      }
      if (kind === "offers" && id === undefined)
        return ok({
          items: offers.filter(
            (o) => o.agent === url.searchParams.get("agent") && o.status === "pending",
          ),
        });
      if (kind === "offers" && action === "accept") {
        const offer = offers.find((o) => o.id === id)!;
        offer.status = "accepted";
        const task = tasks.get(offer.task)!;
        Object.assign(task, { status: "assigned", agent: offer.agent });
        return ok({ offer, task });
      }
      if (kind === "offers" && action === "decline") {
        const offer = offers.find((o) => o.id === id)!;
        offer.status = "declined";
        return ok({ offer });
      }
    }
    if (url.pathname.endsWith("/positions"))
      return ok({ entered: [], left: [], inside: [], stale: false });
    return new Response(`unexpected ${url.pathname}`, { status: 500 });
  }) as typeof fetch;
  return { fetchFn, entries, calls, agents, tasks };
}

describe("Burrow order flow", () => {
  it("places, pays, prepares, opens a Dispatch task, lets the offered courier accept and delivers", async () => {
    const f = fakePluggie();
    const app = new Burrow({ baseUrl: "http://pluggie.test", token: "t" }, f.fetchFn);
    const placed = await app.place({
      customer: "ann",
      restaurantId: "r0",
      lines: [{ sku: "BAO-PORK", qty: 2 }],
      address: "Somewhere 1",
      destination: { lat: 52.38, lng: 4.88 },
      key: "k1",
    });
    expect(placed.data.total).toBe(2000 + 299);
    expect(placed.data.payment_id).toBe("pay-1");

    await app.goOnline("c1", { lat: 52.3718, lng: 4.8931 });
    await app.advance(placed.id);
    await app.advance(placed.id);
    const ready = await app.advance(placed.id);
    expect(ready.data.status).toBe("ready");
    const task = await app.delivery(placed.id);
    expect(task?.status).toBe("offered");
    expect(f.tasks.get(task!.id)?.data).toEqual({ orderId: placed.id });

    expect(await app.offersFor("c2")).toEqual([]);
    const [offer] = await app.offersFor("c1");
    expect(offer?.order.id).toBe(placed.id);
    const taken = await app.acceptOffer(offer!.offer.id, "c1");
    expect(taken.data.courier).toBe("c1");
    expect((await app.activeFor("c1")).map((o) => o.id)).toEqual([placed.id]);

    await app.pickUp(placed.id);
    expect(f.tasks.get(task!.id)?.stage).toBe("picked_up");
    const done = await app.deliver(placed.id, 2);
    expect(done.data.status).toBe("delivered");
    expect((await app.delivery(placed.id))?.status).toBe("completed");
    expect(f.agents.get("c1")?.position).toEqual(done.data.courier_location);
    expect((await app.inbox("ann")).map((m) => m.body)).toHaveLength(6);
  });

  it("lets a courier decline, and refuses to pick up before anyone accepted", async () => {
    const f = fakePluggie();
    const app = new Burrow({ baseUrl: "http://pluggie.test", token: "t" }, f.fetchFn);
    const placed = await app.place({
      customer: "bo",
      restaurantId: "r0",
      lines: [{ sku: "BAO-PORK", qty: 1 }],
      address: "Somewhere 2",
      destination: { lat: 52.38, lng: 4.88 },
      key: "k2",
    });
    await app.goOnline("c1", { lat: 52.3718, lng: 4.8931 });
    for (let i = 0; i < 3; i++) await app.advance(placed.id);
    const [offer] = await app.offersFor("c1");
    await app.declineOffer(offer!.offer.id, "c1");
    expect(await app.offersFor("c1")).toEqual([]);
    await expect(app.pickUp(placed.id)).rejects.toThrow(/accepted/);
  });

  it("refuses to move a ready order from the restaurant side", async () => {
    const f = fakePluggie();
    const app = new Burrow({ baseUrl: "http://pluggie.test", token: "t" }, f.fetchFn);
    f.entries.orders!.push({
      id: "o1",
      data: {
        customer: "x",
        status: "picked_up",
        restaurant: "r0",
        lines: [],
        total: 1,
        currency: "usd",
      },
    });
    await expect(app.advance("o1")).rejects.toThrow(/cannot move/);
  });
});
