import type { Stage } from "./types";

// Where a building stage stands, from the entries logged against it. Shared by the
// project screen, the stage screens and (as a plain-JS copy) the client web page.
// Days are site days ("YYYY-MM-DD"), counted inclusively: started today = day 1.

export type StageProgress =
  | { kind: "not-started" }
  | {
      kind: "in-progress";
      day: number;
      plannedDays: number | null;
      behindBy: number;
      expectedFinish: string | null;
    }
  | { kind: "complete"; tookDays: number | null; plannedDays: number | null };

type Dated = { stageId: string | null; date: string; photos?: { id: string }[] };

const DAY_MS = 24 * 60 * 60 * 1000;
const toUtc = (ymd: string) => Date.parse(`${ymd}T00:00:00Z`);
export const daysBetween = (from: string, to: string) =>
  Math.round((toUtc(to) - toUtc(from)) / DAY_MS);
export const addDays = (ymd: string, days: number) =>
  new Date(toUtc(ymd) + days * DAY_MS).toISOString().slice(0, 10);

// The local calendar day of a moment, e.g. when a stage was signed off.
export const localDay = (iso: string | Date) => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

export function firstDayOf(
  stage: Pick<Stage, "id">,
  entries: Dated[],
): string | null {
  let first: string | null = null;
  for (const e of entries)
    if (e.stageId === stage.id && (first === null || e.date < first))
      first = e.date;
  return first;
}

// The site day the stage finished: the latest entry holding a sign-off photo (the work
// shown in it), not the moment the manager pressed the button, which can come days later.
function finishedOn(stage: Stage, entries: Dated[]): string {
  let last: string | null = null;
  for (const e of entries) {
    if (e.photos?.some((p) => stage.closingPhotoIds.includes(p.id)) && (last === null || e.date > last)) last = e.date;
  }
  return last ?? localDay(stage.completedAt!);
}

export function stageProgress(stage: Stage, entries: Dated[], today: string): StageProgress {
  const first = firstDayOf(stage, entries);
  if (stage.completedAt) {
    const done = finishedOn(stage, entries);
    return {
      kind: "complete",
      tookDays: first && first <= done ? daysBetween(first, done) + 1 : null,
      plannedDays: stage.plannedDays,
    };
  }
  if (!first) return { kind: "not-started" };
  const day = Math.max(1, daysBetween(first, today) + 1);
  const planned = stage.plannedDays;
  return {
    kind: "in-progress",
    day,
    plannedDays: planned,
    behindBy: planned ? Math.max(0, day - planned) : 0,
    expectedFinish: planned ? addDays(first, planned - 1) : null,
  };
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export function progressText(p: StageProgress): string {
  switch (p.kind) {
    case "not-started":
      return "Not started";
    case "in-progress":
      if (!p.plannedDays) return `In progress · day ${p.day}`;
      return p.behindBy > 0
        ? `Day ${p.day} of ${p.plannedDays} · ${plural(p.behindBy, "day")} behind`
        : `Day ${p.day} of ${p.plannedDays} · on track`;
    case "complete":
      if (p.tookDays === null) return "Complete";
      return p.plannedDays
        ? `Complete · took ${plural(p.tookDays, "day")} (${p.plannedDays} planned)`
        : `Complete · took ${plural(p.tookDays, "day")}`;
  }
}

// The stage new entries most likely belong to: the earliest stage in progress, else the
// first one not signed off. Null when every stage is complete (or there are none).
export function currentStage(stages: Stage[], entries: Dated[]): Stage | null {
  const open = stages.filter((s) => !s.completedAt);
  return open.find((s) => firstDayOf(s, entries) !== null) ?? open[0] ?? null;
}
