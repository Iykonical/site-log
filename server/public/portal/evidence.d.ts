// Types for evidence.js, which the server also uses (weekly email, PDF report).
export type Located = { latitude: number | null; longitude: number | null; accuracyM: number | null; mockedLocation: boolean };
export type Site = { latitude: number; longitude: number; radiusM: number };
export const MAX_ACCURACY_ALLOWANCE_M: number;
export function distanceM(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }): number;
export function formatDistance(m: number): string;
export function evidenceWarnings(entry: Located, site: Site | null): string[];
