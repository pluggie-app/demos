import { z } from "zod";
import { driveMinutes, roadKm, type LatLng } from "./geo";

export const Tier = z.enum(["economy", "comfort", "xl"]);
export type Tier = z.infer<typeof Tier>;

export const TIERS: Record<Tier, { label: string; multiplier: number; seats: number }> = {
  economy: { label: "Wayfare Go", multiplier: 1, seats: 4 },
  comfort: { label: "Wayfare Plus", multiplier: 1.35, seats: 4 },
  xl: { label: "Wayfare XL", multiplier: 1.8, seats: 6 },
};

/** Money is whole fils (1 AED = 100 fils) everywhere, so nothing is ever a float. */
export interface Rates {
  baseFare: number;
  perKm: number;
  perMin: number;
  minFare: number;
  surge: number;
}

export interface Quote {
  tier: Tier;
  distanceKm: number;
  durationMin: number;
  surge: number;
  fare: number;
}

export const round2 = (n: number): number => Math.round(n * 100) / 100;

export function quote(rates: Rates, tier: Tier, pickup: LatLng, drop: LatLng): Quote {
  const distanceKm = round2(roadKm(pickup, drop));
  const durationMin = Math.max(1, Math.round(driveMinutes(distanceKm)));
  const surge = Math.max(1, rates.surge);
  const raw = rates.baseFare + rates.perKm * distanceKm + rates.perMin * durationMin;
  const fare = Math.max(rates.minFare, Math.round(raw * TIERS[tier].multiplier * surge));
  return { tier, distanceKm, durationMin, surge, fare };
}

/** The platform keeps 20%; the rest is the driver's. */
export const PLATFORM_SHARE = 0.2;

export function split(fare: number): { driver: number; platform: number } {
  const platform = Math.round(fare * PLATFORM_SHARE);
  return { driver: fare - platform, platform };
}

/** Surge from demand: open requests per online driver, 1.0x to 2.0x in 0.1 steps. */
export function surgeFor(openRequests: number, onlineDrivers: number): number {
  if (onlineDrivers === 0) return 2;
  const ratio = openRequests / onlineDrivers;
  return Math.min(2, Math.round((1 + Math.max(0, ratio - 0.5) * 0.5) * 10) / 10);
}
