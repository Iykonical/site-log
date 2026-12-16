// The same warning rules as the app (app/src/sync/site-check.ts and app/src/evidence.tsx).
// tests/portal-evidence.test.ts checks the two agree, so they can't drift apart.

export const MAX_ACCURACY_ALLOWANCE_M = 200;

export function distanceM(a, b) {
  const R = 6_371_000;
  const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(b.latitude - a.latitude);
  const dLon = rad(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function formatDistance(m) {
  return m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`;
}

// entry: { latitude, longitude, accuracyM, mockedLocation }; site: { latitude, longitude, radiusM } | null
export function evidenceWarnings(entry, site) {
  const warnings = [];
  if (entry.mockedLocation) warnings.push("Fake GPS: the phone reported its location as simulated");
  if (site) {
    if (entry.latitude === null || entry.longitude === null) {
      warnings.push("No location recorded");
    } else {
      const d = distanceM(site, { latitude: entry.latitude, longitude: entry.longitude });
      const allowance = Math.min(entry.accuracyM ?? 0, MAX_ACCURACY_ALLOWANCE_M);
      if (d - allowance > site.radiusM) warnings.push(`Logged ${formatDistance(d)} from the site`);
    }
  }
  return warnings;
}
