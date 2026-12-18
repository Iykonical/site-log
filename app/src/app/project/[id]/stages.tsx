import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { localDate } from "../../../lib/media";
import { changeStages, stageError } from "../../../stage-api";
import { useDb, useLocalQuery } from "../../../sync/local";
import { progressText, stageProgress } from "../../../sync/stage-progress";
import { getProject, listEntries } from "../../../sync/store";
import { stagesOf } from "../../../sync/types";
import { Banner, Button, colors, Field, ProgressBar } from "../../../ui";

// Every stage of the project in order, with where each stands.
export default function StagesScreen() {
  const { id: projectId } = useLocalSearchParams<{ id: string }>();
  const db = useDb();
  const project = useLocalQuery((db) => getProject(db, projectId), [projectId]);
  const entries = useLocalQuery(
    (db) => listEntries(db, projectId),
    [projectId],
  );
  const [newName, setNewName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!project || !entries) return null;
  const stages = stagesOf(project);
  const isManager = project.role === "MANAGER";
  const today = localDate();
  const done = stages.filter((s) => s.completedAt).length;

  async function addStage() {
    setBusy(true);
    setError(null);
    try {
      await changeStages(db, projectId, "", {
        method: "POST",
        body: { name: newName.trim() },
      });
      setNewName("");
    } catch (err) {
      setError(stageError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <ScrollView contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
      <View style={styles.summary}>
        <Text
          style={styles.summaryText}
        >{`${done} of ${stages.length} stages signed off`}</Text>
        <ProgressBar value={stages.length ? done / stages.length : 0} />
      </View>
      {error && <Banner>{error}</Banner>}
      {stages.map((stage, i) => {
        const progress = stageProgress(stage, entries, today);
        const behind = progress.kind === "in-progress" && progress.behindBy > 0;
        return (
          <Pressable
            key={stage.id}
            accessibilityRole="button"
            onPress={() =>
              router.push({
                pathname: "/project/[id]/stage",
                params: { id: projectId, stageId: stage.id },
              })
            }
            style={({ pressed }) => [styles.row, pressed && { opacity: 0.85 }]}
          >
            <View style={[styles.dot, styles[progress.kind]]}>
              <Text style={styles.dotText}>
                {progress.kind === "complete" ? "✓" : i + 1}
              </Text>
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={styles.name}>{stage.name}</Text>
              <Text
                style={[
                  styles.muted,
                  behind && { color: colors.warn, fontWeight: "600" },
                ]}
              >
                {progressText(progress)}
              </Text>
            </View>
            <Text style={styles.chevron}>›</Text>
          </Pressable>
        );
      })}
      {isManager && (
        <View style={styles.add}>
          <Field
            label="Add a stage"
            value={newName}
            onChangeText={setNewName}
            placeholder="e.g. Fence and gate"
          />
          <Button
            title="Add stage"
            onPress={addStage}
            disabled={busy || !newName.trim()}
          />
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { padding: 16, gap: 8 },
  summary: { gap: 8, marginBottom: 8 },
  summaryText: { fontSize: 15, fontWeight: "700", color: colors.text },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: colors.card,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 12,
  },
  dot: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  "not-started": { backgroundColor: colors.border },
  "in-progress": { backgroundColor: colors.accent },
  complete: { backgroundColor: "#2E7D32" },
  dotText: { color: "#fff", fontWeight: "700", fontSize: 12 },
  name: { fontSize: 15, fontWeight: "600", color: colors.text },
  muted: { color: colors.muted, fontSize: 13 },
  chevron: { color: colors.muted, fontSize: 22 },
  add: { gap: 8, marginTop: 12 },
});
