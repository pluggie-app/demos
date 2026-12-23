import { describe, expect, it } from "vitest";
import { OFFER_TTL_MS, RideError, Rides } from "../src/ride/service";
import { placeById } from "../src/ride/places";
import { FakeGateway } from "./fake";

const stop = (id: string) => {
  const p = placeById(id);
  return { label: p.name, lat: p.lat, lng: p.lng };
};
const amira = { id: "amira", name: "Amira" };

function setup(online?: readonly string[]) {
  const g = new FakeGateway(online ? { online } : {});
  let t = Date.parse("2026-12-23T10:00:00Z");
  const rides = new Rides(g, () => new Date(t));
  return { g, rides, advance: (ms: number) => (t += ms) };
}

describe("a full ride", () => {
  it("goes estimate, request, accept, drive, complete, pay and rate", async () => {
    const { g, rides } = setup();
    const quotes = await rides.estimate(placeById("marina"), placeById("downtown"));
    expect(quotes.comfort.fare).toBeGreaterThan(quotes.economy.fare);

    const trip = await rides.request(amira, stop("marina"), stop("downtown"), "economy");
    expect(trip.data.status).toBe("requested");
    expect(trip.data.driver_id).toBe("khalid");
    expect(g.sent.some((s) => s.template === "ride-offer" && s.userId === "driver:khalid")).toBe(
      true,
    );

    const accepted = await rides.accept(trip.id, "khalid");
    expect(accepted.data.status).toBe("accepted");
    expect(accepted.data.chat_id).toBe("chat-1");
    expect((await rides.driver("khalid")).data.status).toBe("busy");

    await rides.arrive(trip.id, "khalid");
    await rides.start(trip.id, "khalid");
    const mid = await rides.position(trip.id, "khalid", { lat: 25.14, lng: 55.21 });
    expect(mid.data.progress).toBeGreaterThan(0);
    const done = await rides.complete(trip.id, "khalid");
    expect(done.data.fare_final).toBe(done.data.fare_estimate);
    expect((await rides.driver("khalid")).data.status).toBe("online");

    const paid = await rides.pay(trip.id, "amira");
    expect(paid.data.payment_id).toBe("pay-1");
    expect(g.payments[0]).toEqual({ amount: done.data.fare_estimate, status: "succeeded" });
    const entries = g.postings[0]?.entries ?? [];
    expect(entries.reduce((n, e) => n + e.amount, 0)).toBe(0);
    const payouts = await rides.payouts();
    expect(payouts.drivers.find((d) => d.handle === "khalid")?.earned).toBeGreaterThan(0);

    const rated = await rides.rate(trip.id, "amira", 4, "Smooth");
    expect(rated).toEqual({ rating: 4, ratings: 1 });
    expect(g.sent.map((s) => s.template)).toEqual(
      expect.arrayContaining(["ride-accepted", "ride-arrived", "ride-receipt", "ride-payout"]),
    );
  });

  it("refuses payment before completion and a second payment", async () => {
    const { rides } = setup();
    const trip = await rides.request(amira, stop("marina"), stop("downtown"), "economy");
    await expect(rides.pay(trip.id, "amira")).rejects.toThrow(/not complete/);
    await rides.accept(trip.id, "khalid");
    await rides.arrive(trip.id, "khalid");
    await rides.start(trip.id, "khalid");
    await rides.complete(trip.id, "khalid");
    await rides.pay(trip.id, "amira");
    await expect(rides.pay(trip.id, "amira")).rejects.toThrow(/already paid/);
  });

  it("keeps one rider out of another's trip", async () => {
    const { rides } = setup();
    const trip = await rides.request(amira, stop("marina"), stop("downtown"), "economy");
    await expect(rides.cancel(trip.id, "omar")).rejects.toMatchObject({ code: "E_FORBIDDEN" });
    await expect(rides.accept(trip.id, "reem")).rejects.toBeInstanceOf(RideError);
  });

  it("rejects an illegal move", async () => {
    const { rides } = setup();
    const trip = await rides.request(amira, stop("marina"), stop("downtown"), "economy");
    await rides.accept(trip.id, "khalid");
    await expect(rides.complete(trip.id, "khalid")).rejects.toThrow(/cannot become completed/);
  });
});

describe("dispatch", () => {
  it("offers the nearest online driver of the tier first, then the next on decline", async () => {
    const { rides } = setup();
    const trip = await rides.request(amira, stop("marina"), stop("jbr"), "economy");
    expect(trip.data.driver_id).toBe("khalid");
    const next = await rides.decline(trip.id, "khalid");
    expect(next.data.driver_id).not.toBe("khalid");
    expect(next.data.tried_driver_ids).toContain("khalid");
  });

  it("re-offers a stale offer when read, and expires when drivers run out", async () => {
    const { rides, advance } = setup(["khalid", "reem"]);
    const trip = await rides.request(amira, stop("marina"), stop("downtown"), "economy");
    advance(OFFER_TTL_MS + 1000);
    const second = await rides.getTrip(trip.id);
    expect(second.data.driver_id).toBe("reem");
    advance(OFFER_TTL_MS + 1000);
    expect((await rides.getTrip(trip.id)).data.status).toBe("expired");
  });

  it("expires at once with no driver online", async () => {
    const { rides, g } = setup([]);
    const trip = await rides.request(amira, stop("marina"), stop("downtown"), "economy");
    expect(trip.data.status).toBe("expired");
    expect(g.sent.at(-1)?.template).toBe("ride-no-driver");
  });

  it("the sweep job re-offers stale trips", async () => {
    const { rides, advance } = setup(["khalid"]);
    await rides.request(amira, stop("marina"), stop("downtown"), "economy");
    advance(OFFER_TTL_MS + 1000);
    expect(await rides.sweep()).toEqual({ checked: 1, expired: 1 });
  });

  it("raises surge with demand and sets it on the zone", async () => {
    const { rides } = setup(["khalid"]);
    await rides.request(amira, stop("marina"), stop("downtown"), "economy");
    await rides.request({ id: "omar", name: "Omar" }, stop("jbr"), stop("difc"), "economy");
    const r = await rides.recomputeSurge();
    expect(r.surge).toBeGreaterThan(1);
    expect((await rides.zone()).data.surge).toBe(r.surge);
  });

  it("refuses a too-short trip", async () => {
    const { rides } = setup();
    await expect(rides.request(amira, stop("marina"), stop("marina"), "economy")).rejects.toThrow(
      /too close/,
    );
  });
});

describe("driver state", () => {
  it("cannot go offline mid-trip", async () => {
    const { rides } = setup();
    const trip = await rides.request(amira, stop("marina"), stop("downtown"), "economy");
    await rides.accept(trip.id, "khalid");
    await expect(rides.setOnline("khalid", false)).rejects.toThrow(/finish the current trip/);
  });

  it("sends and lists chat messages once accepted", async () => {
    const { rides } = setup();
    const trip = await rides.request(amira, stop("marina"), stop("downtown"), "economy");
    await expect(rides.say(trip.id, "rider:amira", "hi")).rejects.toThrow(/chat opens/);
    await rides.accept(trip.id, "khalid");
    await rides.say(trip.id, "rider:amira", "I am at the gate");
    expect((await rides.messages(trip.id)).map((m) => m.body)).toEqual(["I am at the gate"]);
  });
});
