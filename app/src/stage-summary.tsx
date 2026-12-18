import type { Stage } from "./sync/types";

export function stageName(stages: Stage[], id: string | null) {
  return id ? (stages.find((s) => s.id === id)?.name ?? null) : null;
}
