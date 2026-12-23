import type { LatLng } from "./geo";

export interface Place extends LatLng {
  id: string;
  name: string;
}

/** Pickup and drop-off spots the rider app offers (Dubai). */
export const PLACES: readonly Place[] = [
  { id: "marina", name: "Dubai Marina Walk", lat: 25.0805, lng: 55.1403 },
  { id: "jbr", name: "JBR Beach", lat: 25.0785, lng: 55.133 },
  { id: "palm", name: "Palm West Beach", lat: 25.1124, lng: 55.1387 },
  { id: "barsha", name: "Mall of the Emirates", lat: 25.1181, lng: 55.2007 },
  { id: "downtown", name: "Burj Khalifa", lat: 25.1972, lng: 55.2744 },
  { id: "difc", name: "DIFC Gate Village", lat: 25.2131, lng: 55.2796 },
  { id: "bay", name: "Business Bay Metro", lat: 25.1853, lng: 55.2619 },
  { id: "airport", name: "Dubai Airport T3", lat: 25.2532, lng: 55.3657 },
];

export const placeById = (id: string): Place => {
  const place = PLACES.find((p) => p.id === id);
  if (!place) throw new Error(`unknown place "${id}"`);
  return place;
};
