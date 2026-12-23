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
      {
        id: "c1",
        data: {
          name: "Ines",
          vehicle: "bike",
          availability: "available",
          location: { lat: 52.3718, lng: 4.8931 },
        },
      },
      {
        id: "c2",
        data: {
          name: "Kofi",
          vehicle: "scooter",
          availability: "available",
          location: { lat: 52.3665, lng: 4.9033 },
        },
      },
    ],
    orders: [],
  };
  const calls: string[] = [];
  const inbox: Record<string, { title: string; body: string }[]> = {};
  const payments: { id: string; status: string }[] = [];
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
    if (url.pathname.endsWith("/positions"))
      return ok({ entered: [], left: [], inside: [], stale: false });
    return new Response(`unexpected ${url.pathname}`, { status: 500 });
  }) as typeof fetch;
  return { fetchFn, entries, calls };
}

describe("Burrow order flow", () => {
  it("places, pays, prepares, hands to the nearest courier and delivers", async () => {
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

    await app.advance(placed.id);
    await app.advance(placed.id);
    const ready = await app.advance(placed.id);
    expect(ready.data.status).toBe("ready");
    const order = await app.order(placed.id);
    expect(order.data.courier).toBe("c1");
    expect(f.entries.couriers![0]!.data.availability).toBe("busy");

    await app.pickUp(placed.id);
    const done = await app.deliver(placed.id, 2);
    expect(done.data.status).toBe("delivered");
    expect(f.entries.couriers![0]!.data.availability).toBe("available");
    expect((await app.inbox("ann")).map((m) => m.body)).toHaveLength(6);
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
