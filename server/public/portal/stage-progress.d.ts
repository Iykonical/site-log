// Types for stage-progress.js, which the server also uses (weekly email, PDF report).
export type StageLike = {
  id: string;
  plannedDays: number | null;
  completedAt: string | Date | null;
  closingPhotoIds: string[];
};
export type Dated = { stageId: string | null; date: string; photos?: { id: string }[] };
export type StageProgress =
  | { kind: "not-started" }
  | { kind: "in-progress"; day: number; plannedDays: number | null; behindBy: number; expectedFinish: string | null }
  | { kind: "complete"; tookDays: number | null; plannedDays: number | null };
export function localDay(iso: string | Date): string;
export function stageProgress(stage: StageLike, entries: Dated[], today: string): StageProgress;
export function progressText(p: StageProgress): string;
export function currentStage<S extends StageLike>(stages: S[], entries: Dated[]): S | null;
