export interface LatLng {
  lat: number;
  lng: number;
}

const EARTH_KM = 6371;
const rad = (deg: number): number => (deg * Math.PI) / 180;

/** Great-circle distance in km. */
export function haversineKm(a: LatLng, b: LatLng): number {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_KM * Math.asin(Math.sqrt(h));
}

/** Streets are longer than the crow flies; one factor for the whole city. */
export const ROAD_FACTOR = 1.3;
export const CITY_SPEED_KMH = 36;

export const roadKm = (a: LatLng, b: LatLng): number => haversineKm(a, b) * ROAD_FACTOR;
export const driveMinutes = (km: number): number => (km / CITY_SPEED_KMH) * 60;

/** The point `t` (0..1) of the way from a to b. */
export function lerp(a: LatLng, b: LatLng, t: number): LatLng {
  const k = Math.min(1, Math.max(0, t));
  return { lat: a.lat + (b.lat - a.lat) * k, lng: a.lng + (b.lng - a.lng) * k };
}
