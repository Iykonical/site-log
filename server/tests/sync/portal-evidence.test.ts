import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { checkSite, formatDistance } from "../../../app/src/sync/site-check.ts";
// @ts-expect-error plain JS module served to browsers, without type declarations
import { evidenceWarnings, formatDistance as webFormatDistance } from "../../public/portal/evidence.js";

// The client web page (public/portal/evidence.js) repeats the app's warning rules,
// because it has no build step. These tests fail if the two ever disagree.

const SITE = { latitude: 6.4474, longitude: 3.4723, radiusM: 150 };

describe("web page warnings match the app", () => {
  it("flags the same entries as off-site", () => {
    // Deterministic spread of points from on site to ~2 km away, with varied accuracy.
    for (let i = 0; i < 400; i++) {
      const entry = {
        latitude: SITE.latitude + ((i % 20) - 10) * 0.0009,
        longitude: SITE.longitude + (Math.floor(i / 20) - 10) * 0.0009,
        accuracyM: [null, 5, 40, 150, 900][i % 5]!,
        mockedLocation: false,
      };
      const app = checkSite(entry, SITE);
      const web: string[] = evidenceWarnings(entry, SITE);
      expect(web.length === 1, `point ${i}`).toBe(app.kind === "off-site");
      if (app.kind === "off-site") expect(web[0]).toBe(`Logged ${formatDistance(app.distanceM)} from the site`);
    }
  });

  it("formats distances the same way", () => {
    for (const m of [0, 12.4, 999.4, 999.6, 1000, 1549, 23_456]) expect(webFormatDistance(m)).toBe(formatDistance(m));
  });

  it("uses the same wording as the app", () => {
    const appSource = readFileSync(new URL("../../../app/src/evidence.tsx", import.meta.url), "utf8");
    const none = { latitude: null, longitude: null, accuracyM: null, mockedLocation: true };
    const [fake, noLocation] = evidenceWarnings(none, SITE) as string[];
    expect(appSource).toContain(`"${fake}"`);
    expect(appSource).toContain(`"${noLocation}"`);
    expect(evidenceWarnings({ ...none, mockedLocation: false }, null)).toEqual([]);
  });
});
