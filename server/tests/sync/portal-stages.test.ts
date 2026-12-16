import { describe, expect, it } from "vitest";
import * as app from "../../../app/src/sync/stage-progress.ts";
import type { Stage } from "../../../app/src/sync/types.ts";
// @ts-expect-error plain JS module served to browsers, without type declarations
import * as web from "../../public/portal/stage-progress.js";

// The client web page repeats the app's stage rules (it has no build step).
// These tests fail if the two ever disagree.

const stage = (over: Partial<Stage>): Stage => ({
  id: "s1",
  name: "Roofing",
  position: 6,
  plannedDays: null,
  completedAt: null,
  completedBy: null,
  completionNote: "",
  closingPhotoIds: [],
  ...over,
});

describe("web page stage rules match the app", () => {
  it("give the same progress and wording across many cases", () => {
    const today = "2026-12-20";
    for (const plannedDays of [null, 1, 5, 14, 30]) {
      for (const completedAt of [null, "2026-12-10T12:00:00Z", "2026-11-01T12:00:00Z"]) {
        for (const closing of [[], ["ph1"]]) {
        for (const firstOffset of [null, 0, 3, 19, 40]) {
          const entries =
            firstOffset === null
              ? [{ stageId: "other", date: "2026-12-01" }]
              : [
                  { stageId: "s1", date: app.addDays(today, -firstOffset) },
                  { stageId: "s1", date: app.addDays(today, -1), photos: [{ id: "ph1" }] },
                  { stageId: "s1", date: today },
                ];
          const s = stage({ plannedDays, completedAt, closingPhotoIds: closing });
          const a = app.stageProgress(s, entries, today);
          expect(web.stageProgress(s, entries, today)).toEqual(a);
          expect(web.progressText(a)).toBe(app.progressText(a));
        }
        }
      }
    }
  });

  it("suggest the same current stage", () => {
    const stages = [stage({ id: "a", completedAt: "2026-12-01T12:00:00Z" }), stage({ id: "b" }), stage({ id: "c" })];
    for (const entries of [[], [{ stageId: "c", date: "2026-12-02" }], [{ stageId: "b", date: "2026-12-02" }]]) {
      expect(web.currentStage(stages, entries)?.id).toBe(app.currentStage(stages, entries)?.id);
    }
  });
});
