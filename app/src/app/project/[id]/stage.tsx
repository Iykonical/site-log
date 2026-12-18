import { router, Stack, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useUser } from "../../../auth";
import { api } from "../../../lib/api";
import { localDate } from "../../../lib/media";
import { changeStages, stageError } from "../../../stage-api";
import { useDb, useLocalQuery } from "../../../sync/local";
import { progressText, stageProgress } from "../../../sync/stage-progress";
import { getProject, listEntries, type EntryView } from "../../../sync/store";
import { stagesOf } from "../../../sync/types";
import { Thumb } from "../../../thumb";
import { Banner, Button, colors, confirm, Field } from "../../../ui";

type StageEvent = {
  kind: "COMPLETED" | "REOPENED";
  note: string;
  at: string;
  by: { name: string };
};

const when = (iso: string) =>
  new Date(iso).toLocaleString([], {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

// One stage: where it stands, its entries, and (for managers) planning and sign-off.
export default function StageScreen() {
  const { id: projectId, stageId } = useLocalSearchParams<{
    id: string;
    stageId: string;
  }>();
  const db = useDb();
  const user = useUser();
  const project = useLocalQuery((db) => getProject(db, projectId), [projectId]);
  const entries = useLocalQuery(
    (db) => listEntries(db, projectId),
    [projectId],
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [events, setEvents] = useState<StageEvent[] | null>(null);

  const stages = project ? stagesOf(project) : [];
  const stage = stages.find((s) => s.id === stageId);
  const signedOffAt = stage?.completedAt ?? null;

  // The sign-off history comes from the server; offline it's simply not shown.
  useEffect(() => {
    api<{ events: StageEvent[] }>(
      `/projects/${projectId}/stages/${stageId}/events`,
    )
      .then((r) => setEvents(r.events))
      .catch(() => setEvents(null));
  }, [projectId, stageId, signedOffAt]);

  if (!project || !entries) return null;
  if (!stage) {
    return (
      <View style={styles.page}>
        <Text style={styles.muted}>This stage was removed.</Text>
      </View>
    );
  }

  const isManager = project.role === "MANAGER";
  const inStage = entries.filter((e) => e.stageId === stage.id);
  const progress = stageProgress(stage, entries, localDate());
  const photosById = new Map(
    inStage.flatMap((e) => e.photos.map((p) => [p.id, p] as const)),
  );

  async function act(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(stageError(err));
    } finally {
      setBusy(false);
    }
  }
  const change = (
    path: string,
    method: "POST" | "PATCH" | "DELETE",
    body?: unknown,
  ) => changeStages(db, projectId, path, { method, body });

  return (
    <ScrollView
      contentContainerStyle={styles.page}
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets
    >
      <Stack.Screen options={{ title: stage.name }} />
      {error && <Banner>{error}</Banner>}

      <View style={styles.card}>
        <Text style={styles.status}>{progressText(progress)}</Text>
        {progress.kind === "in-progress" && progress.expectedFinish && (
          <Text
            style={styles.muted}
          >{`Planned to finish ${progress.expectedFinish}`}</Text>
        )}
        {stage.completedAt && (
          <>
            <Text style={styles.muted}>
              {`Signed off by ${stage.completedBy?.name ?? "a manager"} on ${when(stage.completedAt)}`}
            </Text>
            {stage.completionNote ? (
              <Text style={styles.note}>{stage.completionNote}</Text>
            ) : null}
            <View style={styles.thumbs}>
              {stage.closingPhotoIds.map((id) => {
                const photo = photosById.get(id);
                return photo ? (
                  <Thumb key={id} photo={photo} size={88} />
                ) : null;
              })}
            </View>
            {(stage.approvals ?? []).map((a) => (
              <Text key={a.by.id} style={styles.approved}>
                {`✓ Approved by ${a.by.id === user.id ? "you" : a.by.name} on ${when(a.at)}`}
              </Text>
            ))}
          </>
        )}
      </View>

      {project.role === "CLIENT" && (
        <View style={styles.card}>
          {stage.completedAt && !(stage.approvals ?? []).some((a) => a.by.id === user.id) && (
            <>
              <Text style={styles.heading}>Is this stage done to your satisfaction?</Text>
              <Text style={styles.muted}>
                Look at the sign-off photos first. Approving tells the builder you accept this stage. Something not right? Ask instead.
              </Text>
              <Button
                title="Approve this stage"
                icon="thumbs-up"
                disabled={busy}
                onPress={() =>
                  act(async () => {
                    if (await confirm(`Approve ${stage.name}?`, "The builder sees your approval, and it stays on the record.", "Approve", false)) {
                      await change(`/${stage.id}/approve`, "POST");
                    }
                  })
                }
              />
            </>
          )}
          <Button
            title="Ask about this stage"
            icon="message-circle"
            variant="secondary"
            onPress={() => router.push({ pathname: "/project/[id]/queries", params: { id: projectId, stageId: stage.id } })}
          />
        </View>
      )}

      {isManager && (
        <ManagerTools
          key={`${stage.id}-${stage.completedAt ?? "open"}`}
          stage={stage}
          entries={inStage}
          isFirst={stages[0]?.id === stage.id}
          isLast={stages.at(-1)?.id === stage.id}
          busy={busy}
          act={act}
          change={change}
        />
      )}

      {events && events.length > 0 && (
        <View style={{ gap: 6 }}>
          <Text style={styles.heading}>Sign-off history</Text>
          {events.map((e, i) => (
            <Text key={i} style={styles.muted}>
              {`${e.kind === "COMPLETED" ? "Signed off" : "Reopened"} by ${e.by.name}, ${when(e.at)}${e.note ? `: ${e.note}` : ""}`}
            </Text>
          ))}
        </View>
      )}

      <Text style={styles.heading}>{`Entries (${inStage.length})`}</Text>
      {inStage.length === 0 && (
        <Text style={styles.muted}>Nothing logged against this stage yet.</Text>
      )}
      {inStage.map((e) => (
        <View key={e.id} style={styles.card}>
          <Text style={styles.muted}>{`${e.date} · ${e.authorName}`}</Text>
          <Text style={styles.note} numberOfLines={3}>
            {e.note}
          </Text>
        </View>
      ))}
    </ScrollView>
  );
}

function ManagerTools({
  stage,
  entries,
  isFirst,
  isLast,
  busy,
  act,
  change,
}: {
  stage: ReturnType<typeof stagesOf>[number];
  entries: EntryView[];
  isFirst: boolean;
  isLast: boolean;
  busy: boolean;
  act: (action: () => Promise<void>) => Promise<void>;
  change: (
    path: string,
    method: "POST" | "PATCH" | "DELETE",
    body?: unknown,
  ) => Promise<void>;
}) {
  const [name, setName] = useState(stage.name);
  const [planned, setPlanned] = useState(
    stage.plannedDays ? String(stage.plannedDays) : "",
  );
  const [selected, setSelected] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const [reason, setReason] = useState("");
  const base = `/${stage.id}`;
  // Only photos already on the server can be chosen: the server checks them.
  const candidates = entries.flatMap((e) =>
    e.photos.filter((p) => p.uploaded === 1),
  );
  const plannedDays = planned.trim() === "" ? null : Number(planned);
  const plannedValid =
    plannedDays === null ||
    (Number.isInteger(plannedDays) && plannedDays >= 1 && plannedDays <= 1000);

  return (
    <View style={{ gap: 16 }}>
      <View style={styles.card}>
        <Text style={styles.heading}>Plan</Text>
        <Field label="Stage name" value={name} onChangeText={setName} />
        <Field
          label="Planned duration (days)"
          value={planned}
          onChangeText={setPlanned}
          keyboardType="number-pad"
          placeholder="e.g. 21"
        />
        <Button
          title="Save"
          disabled={busy || !name.trim() || !plannedValid}
          onPress={() =>
            act(() => change(base, "PATCH", { name: name.trim(), plannedDays }))
          }
        />
        <View style={styles.row}>
          <Button
            title="Move up"
            variant="secondary"
            style={{ flex: 1 }}
            disabled={busy || isFirst}
            onPress={() =>
              act(() => change(`${base}/move`, "POST", { direction: "up" }))
            }
          />
          <Button
            title="Move down"
            variant="secondary"
            style={{ flex: 1 }}
            disabled={busy || isLast}
            onPress={() =>
              act(() => change(`${base}/move`, "POST", { direction: "down" }))
            }
          />
        </View>
        {entries.length === 0 && !stage.completedAt && (
          <Pressable
            accessibilityRole="button"
            disabled={busy}
            onPress={() =>
              act(async () => {
                if (
                  await confirm(
                    `Remove ${stage.name}?`,
                    "Nothing has been logged against it.",
                    "Remove",
                  )
                ) {
                  await change(base, "DELETE");
                  router.back();
                }
              })
            }
          >
            <Text style={styles.danger}>Remove this stage</Text>
          </Pressable>
        )}
      </View>

      {!stage.completedAt ? (
        <View style={styles.card}>
          <Text style={styles.heading}>Sign off this stage</Text>
          <Text style={styles.muted}>
            Choose the photos that show it finished. Clients see the sign-off
            and these photos.
          </Text>
          {candidates.length === 0 ? (
            <Text style={styles.muted}>
              No uploaded photos in this stage yet.
            </Text>
          ) : (
            <View style={styles.thumbs}>
              {candidates.map((p) => {
                const on = selected.includes(p.id);
                return (
                  <Pressable
                    key={p.id}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: on }}
                    onPress={() =>
                      setSelected((all) =>
                        on
                          ? all.filter((x) => x !== p.id)
                          : [...all, p.id].slice(-12),
                      )
                    }
                    style={[styles.pick, on && styles.pickOn]}
                  >
                    <Thumb photo={p} size={84} />
                    {on && <Text style={styles.tick}>✓</Text>}
                  </Pressable>
                );
              })}
            </View>
          )}
          <Field
            label="Note (optional)"
            value={note}
            onChangeText={setNote}
            placeholder="e.g. Inspected by the engineer"
          />
          <Button
            title={
              selected.length
                ? `Sign off with ${selected.length} photo${selected.length === 1 ? "" : "s"}`
                : "Choose photos to sign off"
            }
            disabled={busy || selected.length === 0}
            onPress={() =>
              act(async () => {
                if (
                  await confirm(
                    `Sign off ${stage.name}?`,
                    "Clients will see it as complete.",
                    "Sign off",
                  )
                ) {
                  await change(`${base}/complete`, "POST", {
                    photoIds: selected,
                    note: note.trim(),
                  });
                }
              })
            }
          />
        </View>
      ) : (
        <View style={styles.card}>
          <Text style={styles.heading}>Reopen this stage</Text>
          <Text style={styles.muted}>
            The reason is recorded and clients can see it.
          </Text>
          <Field
            label="Reason"
            value={reason}
            onChangeText={setReason}
            placeholder="e.g. Engineer asked for rework"
          />
          <Button
            title="Reopen stage"
            variant="secondary"
            disabled={busy || reason.trim().length < 3}
            onPress={() =>
              act(() =>
                change(`${base}/reopen`, "POST", { reason: reason.trim() }),
              )
            }
          />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  approved: { fontSize: 14, fontWeight: "600", color: colors.success },
  page: { padding: 16, gap: 12 },
  card: {
    backgroundColor: colors.card,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 14,
    gap: 8,
  },
  status: { fontSize: 16, fontWeight: "700", color: colors.text },
  heading: { fontSize: 15, fontWeight: "700", color: colors.text },
  muted: { color: colors.muted, fontSize: 13 },
  note: { color: colors.text, fontSize: 15 },
  thumbs: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  row: { flexDirection: "row", gap: 8 },
  pick: { borderRadius: 10, borderWidth: 3, borderColor: "transparent" },
  pickOn: { borderColor: colors.accent },
  tick: {
    position: "absolute",
    top: 4,
    right: 6,
    color: "#fff",
    fontWeight: "800",
    fontSize: 16,
  },
  danger: { color: colors.danger, fontWeight: "600" },
});
