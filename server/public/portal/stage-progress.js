// The same stage rules as the app (app/src/sync/stage-progress.ts).
// tests/sync/portal-stages.test.ts checks the two agree.

const DAY_MS = 24 * 60 * 60 * 1000;
const toUtc = (ymd) => Date.parse(`${ymd}T00:00:00Z`);
const daysBetween = (from, to) => Math.round((toUtc(to) - toUtc(from)) / DAY_MS);
const addDays = (ymd, days) => new Date(toUtc(ymd) + days * DAY_MS).toISOString().slice(0, 10);

export const localDay = (iso) => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

function firstDayOf(stage, entries) {
  let first = null;
  for (const e of entries) if (e.stageId === stage.id && (first === null || e.date < first)) first = e.date;
  return first;
}

// The site day the stage finished: the latest entry holding a sign-off photo, not the
// moment the manager pressed the button.
function finishedOn(stage, entries) {
  let last = null;
  for (const e of entries) {
    if (e.photos?.some((p) => stage.closingPhotoIds.includes(p.id)) && (last === null || e.date > last)) last = e.date;
  }
  return last ?? localDay(stage.completedAt);
}

export function stageProgress(stage, entries, today) {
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

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

export function progressText(p) {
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

export function currentStage(stages, entries) {
  const open = stages.filter((s) => !s.completedAt);
  return open.find((s) => firstDayOf(s, entries) !== null) ?? open[0] ?? null;
}
