import { describe, expect, it } from "vitest";
import { checkSite, distanceM, formatDistance } from "../../../app/src/sync/site-check.ts";

// The app's on-site check (app/src/sync/site-check.ts), tested here with the rest of
// the shared sync code.

const SITE = { latitude: 6.4474, longitude: 3.4723, radiusM: 150 };
// ~111 m per 0.001° of latitude.
const north = (m: number) => SITE.latitude + m / 111_195;
const at = (metresNorth: number, accuracyM: number | null = 10) => ({
  latitude: north(metresNorth),
  longitude: SITE.longitude,
  accuracyM,
});

describe("site check", () => {
  it("measures distance accurately at site scale", () => {
    expect(distanceM(SITE, { latitude: north(1000), longitude: SITE.longitude })).toBeCloseTo(1000, 0);
  });

  it("needs a site and a GPS fix", () => {
    expect(checkSite(at(0), null).kind).toBe("no-site");
    expect(checkSite({ latitude: null, longitude: null, accuracyM: null }, SITE).kind).toBe("no-location");
  });

  it("counts entries inside the radius as on site", () => {
    expect(checkSite(at(0), SITE).kind).toBe("on-site");
    expect(checkSite(at(140), SITE).kind).toBe("on-site");
  });

  it("flags entries outside the radius, with the distance", () => {
    const result = checkSite(at(500), SITE);
    expect(result.kind).toBe("off-site");
    expect(result.kind === "off-site" && Math.round(result.distanceM)).toBe(500);
  });

  it("gives a weak fix at the edge the benefit of the doubt", () => {
    // 200 m out, but the fix is only good to ±80 m: it may have been inside.
    expect(checkSite(at(200, 80), SITE).kind).toBe("on-site");
    expect(checkSite(at(200, 10), SITE).kind).toBe("off-site");
  });

  it("caps that allowance, so a hopeless fix can't excuse being far away", () => {
    // 2 km out with a claimed accuracy of 5 km: the allowance is capped at 200 m.
    expect(checkSite(at(2000, 5000), SITE).kind).toBe("off-site");
  });

  it("formats distances for warnings", () => {
    expect(formatDistance(320.4)).toBe("320 m");
    expect(formatDistance(4230)).toBe("4.2 km");
  });
});
