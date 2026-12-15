// Whether an entry was logged at the site. Computed when shown, not stored, so a site
// location set or corrected later applies to every entry.

export type Site = { latitude: number; longitude: number; radiusM: number };

export type SiteCheck =
  | { kind: "no-site" } // the manager hasn't set the site's location
  | { kind: "no-location" } // the phone had no GPS fix when the entry was made
  | { kind: "on-site"; distanceM: number }
  | { kind: "off-site"; distanceM: number };

type Located = { latitude: number | null; longitude: number | null; accuracyM: number | null };

// Great-circle distance in metres (haversine). Accurate to well under a metre at
// site scale, which is far below GPS error.
export function distanceM(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }) {
  const R = 6_371_000;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.latitude - a.latitude);
  const dLon = rad(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

// Off-site only when even the near edge of the GPS error circle is outside the site:
// a weak fix at the gate shouldn't accuse anyone. The error allowance is capped, so a
// fix that claims 5 km accuracy can't make anywhere count as on site.
export const MAX_ACCURACY_ALLOWANCE_M = 200;

export function checkSite(entry: Located, site: Site | null): SiteCheck {
  if (!site) return { kind: "no-site" };
  if (entry.latitude === null || entry.longitude === null) return { kind: "no-location" };
  const d = distanceM(site, { latitude: entry.latitude, longitude: entry.longitude });
  const allowance = Math.min(entry.accuracyM ?? 0, MAX_ACCURACY_ALLOWANCE_M);
  return d - allowance > site.radiusM ? { kind: "off-site", distanceM: d } : { kind: "on-site", distanceM: d };
}

// "320 m" / "4.2 km", for warnings.
export function formatDistance(m: number): string {
  return m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`;
}
