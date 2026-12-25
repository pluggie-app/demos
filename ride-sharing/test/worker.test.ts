import { describe, expect, it } from "vitest";
import { createApp } from "../worker/app";
import { FakeGateway } from "./fake";

const ENV = {
  PLUGGIE_API_URL: "https://pluggi.example.com",
  PLUGGIE_TOKEN: "t",
  JOB_KEY: "job-key-123",
};
const app = () => createApp({ gateway: new FakeGateway() });

async function call(
  a: ReturnType<typeof createApp>,
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
) {
  const res = await a.fetch(
    new Request(`https://x.test${path}`, {
      method,
      headers: { "content-type": "application/json", ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    ENV,
  );
  return { status: res.status, body: (await res.json()) as Record<string, any> };
}

const marina = { label: "Dubai Marina", lat: 25.08, lng: 55.14 };
const downtown = { label: "Downtown", lat: 25.19, lng: 55.27 };

describe("worker api", () => {
  it("runs a whole ride over HTTP", async () => {
    const a = app();
    const cfg = await call(a, "GET", "/api/config");
    expect(cfg.status).toBe(200);
    expect(cfg.body.places.length).toBeGreaterThan(3);

    const est = await call(a, "POST", "/api/estimate", { pickup: marina, drop: downtown });
    expect(est.body.economy.fare).toBeGreaterThan(0);

    const t = await call(a, "POST", "/api/trips", {
      rider: { id: "amira", name: "Amira" },
      pickup: marina,
      drop: downtown,
      tier: "economy",
    });
    expect(t.status).toBe(201);
    const id = t.body.id as string;
    expect(t.body.data.status).toBe("requested");
    // Dispatch offers the ride to the nearest economy driver, who sees it in their queue.
    const handle = "khalid";
    const queue = await call(a, "GET", `/api/drivers/${handle}/trips`);
    expect(queue.body.map((x: { id: string }) => x.id)).toEqual([id]);

    for (const step of ["accept", "arrive", "start", "complete"]) {
      const r = await call(a, "POST", `/api/trips/${id}/${step}`, { driver: handle });
      expect(r.status).toBe(200);
    }
    expect(
      (await call(a, "POST", `/api/trips/${id}/pay`, { rider_id: "amira" })).body.data.payment_id,
    ).toBeTruthy();
    expect(
      (await call(a, "POST", `/api/trips/${id}/rate`, { rider_id: "amira", stars: 5 })).body.rating,
    ).toBe(5);
    expect((await call(a, "GET", "/api/admin/trips")).body).toHaveLength(1);
    const payouts = await call(a, "GET", "/api/admin/payouts");
    expect(payouts.body.platform).toBeGreaterThan(0);
  });

  it("maps errors to status codes", async () => {
    const a = app();
    expect((await call(a, "POST", "/api/estimate", { nope: 1 })).status).toBe(422);
    expect((await call(a, "GET", "/api/trips/missing")).status).toBe(404);
    expect((await call(a, "GET", "/nope")).status).toBe(404);
    expect((await call(a, "GET", "/api/zzz")).status).toBe(404);
  });

  it("guards the job endpoints with the job key", async () => {
    const a = app();
    expect((await call(a, "POST", "/api/jobs/surge")).status).toBe(403);
    expect(
      (await call(a, "POST", "/api/jobs/surge", undefined, { "x-job-key": "wrong-key-1" })).status,
    ).toBe(403);
    expect(
      (await call(a, "POST", "/api/jobs/sweep", undefined, { "x-job-key": ENV.JOB_KEY })).status,
    ).toBe(404);
    const ok = await call(a, "POST", "/api/jobs/surge", undefined, { "x-job-key": ENV.JOB_KEY });
    expect(ok.status).toBe(200);
    expect(ok.body.surge).toBeGreaterThanOrEqual(1);
  });

  it("answers 503 when it is not configured and has no gateway", async () => {
    const res = await createApp().fetch(new Request("https://x.test/api/config"), {});
    expect(res.status).toBe(503);
  });
});
