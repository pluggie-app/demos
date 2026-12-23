import { z } from "zod";
import { Tier } from "./pricing";

export const TripStatus = z.enum([
  "requested",
  "accepted",
  "arrived",
  "in_progress",
  "completed",
  "cancelled",
  "expired",
]);
export type TripStatus = z.infer<typeof TripStatus>;

/** Where a trip may go next; anything else is refused. */
export const NEXT: Record<TripStatus, readonly TripStatus[]> = {
  requested: ["accepted", "cancelled", "expired"],
  accepted: ["arrived", "cancelled"],
  arrived: ["in_progress", "cancelled"],
  in_progress: ["completed"],
  completed: [],
  cancelled: [],
  expired: [],
};

export const ZoneData = z.object({
  name: z.string(),
  slug: z.string(),
  base_fare: z.number(),
  per_km: z.number(),
  per_min: z.number(),
  min_fare: z.number(),
  surge: z.number().optional(),
  center_lat: z.number(),
  center_lng: z.number(),
});
export type ZoneData = z.infer<typeof ZoneData>;

export const DriverStatus = z.enum(["offline", "online", "busy"]);

export const DriverData = z.object({
  name: z.string(),
  handle: z.string(),
  vehicle: z.string(),
  plate: z.string(),
  tier: Tier,
  status: DriverStatus,
  lat: z.number().optional(),
  lng: z.number().optional(),
  rating: z.number().optional(),
  trip_count: z.number().optional(),
});
export type DriverData = z.infer<typeof DriverData>;

export const TripData = z.object({
  rider_id: z.string(),
  rider_name: z.string().optional(),
  tier: Tier,
  status: TripStatus,
  pickup_label: z.string(),
  pickup_lat: z.number(),
  pickup_lng: z.number(),
  drop_label: z.string(),
  drop_lat: z.number(),
  drop_lng: z.number(),
  distance_km: z.number(),
  duration_min: z.number(),
  surge: z.number(),
  fare_estimate: z.number(),
  fare_final: z.number().optional(),
  driver_id: z.string().optional(),
  driver_name: z.string().optional(),
  tried_driver_ids: z.string().optional(),
  payment_id: z.string().optional(),
  progress: z.number().optional(),
  offer_expires_at: z.string().optional(),
  chat_id: z.string().optional(),
  requested_at: z.string(),
  completed_at: z.string().optional(),
});
export type TripData = z.infer<typeof TripData>;

export const RatingData = z.object({
  trip_id: z.string(),
  driver_id: z.string(),
  rider_id: z.string(),
  stars: z.number().int().min(1).max(5),
  comment: z.string().optional(),
});
export type RatingData = z.infer<typeof RatingData>;

export const entry = <S extends z.ZodType>(data: S) => z.object({ id: z.string(), data });
export const page = <S extends z.ZodType>(data: S) =>
  z.object({ entries: z.array(entry(data)), hasMore: z.boolean().optional() });

export interface Entry<D> {
  id: string;
  data: D;
}

/** Ledger accounts and notification templates the app relies on. */
export const LEDGER_UNIT = "aed_fils";
export const PLATFORM_ACCOUNT = "platform";
export const CHARGES_ACCOUNT = "rider-charges";
export const driverAccount = (handle: string): string => `driver-${handle}`;
export const driverUser = (handle: string): string => `driver:${handle}`;
export const riderUser = (id: string): string => `rider:${id}`;
