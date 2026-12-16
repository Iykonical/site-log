import { router } from "expo-router";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { localDate } from "./lib/media";
import {
  currentStage,
  progressText,
  stageProgress,
} from "./sync/stage-progress";
import type { EntryRow, Stage } from "./sync/types";
import { colors, ProgressBar } from "./ui";

// The project at a glance: how many stages are signed off, and where the current one stands.
export function StageSummary({
  projectId,
  stages,
  entries,
}: {
  projectId: string;
  stages: Stage[];
  entries: EntryRow[];
}) {
  if (stages.length === 0) return null;
  const done = stages.filter((s) => s.completedAt).length;
  const current = currentStage(stages, entries);
  const progress = current
    ? stageProgress(current, entries, localDate())
    : null;
  const behind = progress?.kind === "in-progress" && progress.behindBy > 0;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() =>
        router.push({
          pathname: "/project/[id]/stages",
          params: { id: projectId },
        })
      }
      style={({ pressed }) => [styles.card, pressed && { opacity: 0.85 }]}
    >
      <View style={styles.row}>
        <Text style={styles.title}>
          {current ? `Now: ${current.name}` : "All stages signed off"}
        </Text>
        <Text style={styles.link}>All stages ›</Text>
      </View>
      {progress && (
        <Text style={[styles.muted, behind && styles.behind]}>
          {progressText(progress)}
        </Text>
      )}
      <ProgressBar value={done / stages.length} />
      <Text
        style={styles.muted}
      >{`${done} of ${stages.length} stages signed off`}</Text>
    </Pressable>
  );
}

export function stageName(stages: Stage[], id: string | null) {
  return id ? (stages.find((s) => s.id === id)?.name ?? null) : null;
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.card,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 14,
    gap: 6,
  },
  row: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 8,
  },
  title: { fontSize: 15, fontWeight: "700", color: colors.text, flexShrink: 1 },
  link: { color: colors.accent, fontWeight: "600", fontSize: 13 },
  muted: { color: colors.muted, fontSize: 13 },
  behind: { color: colors.warn, fontWeight: "600" },
});
