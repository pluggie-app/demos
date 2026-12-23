import { describe, expect, it } from "vitest";
import { parseEnv } from "../src/env";
import { haversineKm, lerp } from "../src/ride/geo";
import { quote, split, surgeFor, TIERS } from "../src/ride/pricing";

const a = { lat: 25.08, lng: 55.14 };
const b = { lat: 25.19, lng: 55.27 };
const rates = { baseFare: 500, perKm: 190, perMin: 30, minFare: 1200, surge: 1 };

describe("geo", () => {
  it("measures a known distance", () => {
    expect(haversineKm(a, b)).toBeGreaterThan(15);
    expect(haversineKm(a, b)).toBeLessThan(22);
    expect(haversineKm(a, a)).toBe(0);
  });
  it("interpolates", () => {
    expect(lerp(a, b, 0)).toEqual(a);
    expect(lerp(a, b, 1)).toEqual(b);
  });
});

describe("pricing", () => {
  it("prices whole fils, tiers ascending, surge multiplies", () => {
    const go = quote(rates, "economy", a, b);
    const xl = quote(rates, "xl", a, b);
    const surged = quote({ ...rates, surge: 2 }, "economy", a, b);
    expect(Number.isInteger(go.fare)).toBe(true);
    expect(xl.fare).toBeGreaterThan(go.fare);
    expect(surged.fare).toBe(go.fare * 2);
    expect(TIERS.xl.seats).toBe(6);
  });
  it("applies the minimum fare", () => {
    expect(quote(rates, "economy", a, { lat: 25.0801, lng: 55.1401 }).fare).toBe(rates.minFare);
  });
  it("splits 20% to the platform with nothing lost", () => {
    const { driver, platform } = split(3333);
    expect(driver + platform).toBe(3333);
    expect(platform).toBe(667);
  });
  it("surges with demand, capped at 2x", () => {
    expect(surgeFor(0, 5)).toBe(1);
    expect(surgeFor(3, 2)).toBeGreaterThan(1);
    expect(surgeFor(100, 1)).toBe(2);
    expect(surgeFor(1, 0)).toBe(2);
  });
});

describe("parseEnv", () => {
  const base = { PLUGGIE_URL: "https://p.example.com/", PLUGGIE_TOKEN: "x", PLUGGIE_APP_ID: "app" };
  it("trims the url and defaults the environment", () => {
    const c = parseEnv({ ...base, WORKER_URL: "" });
    expect(c.baseUrl).toBe("https://p.example.com");
    expect(c.environment).toBe("dev");
    expect(c.workerUrl).toBeUndefined();
  });
  it("lists every problem", () => {
    expect(() => parseEnv({})).toThrow(/PLUGGIE_URL[\s\S]*PLUGGIE_TOKEN/);
  });
  it("needs a job key with a worker url", () => {
    expect(() => parseEnv({ ...base, WORKER_URL: "https://w.example.com" })).toThrow(/JOB_KEY/);
  });
});
