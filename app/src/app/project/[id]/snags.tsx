import { Stack, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { api, errorMessage } from "../../../lib/api";
import { formatDay } from "../../../lib/dates";
import { whenShort } from "../../../lib/queries";
import { useRemote } from "../../../lib/use-remote";
import { useLocalQuery } from "../../../sync/local";
import { getProject, listEntries, type EntryView } from "../../../sync/store";
import { stagesOf } from "../../../sync/types";
import { Thumb } from "../../../thumb";
import { Banner, Button, Card, colors, EmptyState, Field, Pill, radius, type PillTone } from "../../../ui";

// The snag list: defects to put right before handover. Anyone on the project raises
// one; the team marks it fixed by pointing at an entry whose photos show the fix; whoever
// raised it accepts the fix or reopens it.

type Person = { id: string; name: string };
type EntryRef = { id: string; date: string; deleted: boolean } | null;
type Snag = {
  id: string;
  title: string;
  note: string;
  status: "OPEN" | "FIXED" | "CLOSED";
  byClient: boolean;
  createdAt: string;
  raisedBy: Person;
  stage: { id: string; name: string } | null;
  entry: EntryRef;
  events: { id: string; kind: "RAISED" | "FIXED" | "REOPENED" | "CLOSED"; note: string; at: string; by: Person; entry: EntryRef }[];
  can: { fix: boolean; close: boolean; reopen: boolean };
};

const STATUS: Record<Snag["status"], { label: string; tone: PillTone }> = {
  OPEN: { label: "Open", tone: "danger" },
  FIXED: { label: "Fixed: waiting to be accepted", tone: "accent" },
  CLOSED: { label: "Closed", tone: "success" },
};
const DID: Record<Snag["events"][number]["kind"], string> = {
  RAISED: "raised it",
  FIXED: "marked it fixed",
  REOPENED: "reopened it",
  CLOSED: "accepted it",
};

export default function SnagsScreen() {
  const { id: projectId } = useLocalSearchParams<{ id: string }>();
  const project = useLocalQuery((db) => getProject(db, projectId), [projectId]);
  const entries = useLocalQuery((db) => listEntries(db, projectId), [projectId]);
  const fetchSnags = useCallback(() => api<{ snags: Snag[] }>(`/projects/${projectId}/snags`), [projectId]);
  const { data, error, reload, setData } = useRemote(fetchSnags, "The snag list needs a connection. Pull down to try again.");
  useFocusEffect(
    useCallback(() => {
      reload();
    }, [reload]),
  );
  const [refreshing, setRefreshing] = useState(false);
  const [showClosed, setShowClosed] = useState(false);

  // A changed snag comes back from the server; swap it into the list.
  const replace = (snag: Snag) => data && setData({ snags: data.snags.map((s) => (s.id === snag.id ? snag : s)) });
  const open = data?.snags.filter((s) => s.status !== "CLOSED") ?? [];
  const closed = data?.snags.filter((s) => s.status === "CLOSED") ?? [];

  return (
    <ScrollView
      contentContainerStyle={styles.page}
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          tintColor={colors.accent}
          onRefresh={async () => {
            setRefreshing(true);
            await reload();
            setRefreshing(false);
          }}
        />
      }
    >
      <Stack.Screen options={{ title: "Snags" }} />
      {error && <Banner kind="warn">{error}</Banner>}
      {project && data && <Raise projectId={projectId} stages={stagesOf(project)} onRaised={reload} />}
      {data && open.length === 0 && (
        <EmptyState icon="check-circle" title="No open snags" body="Anything that needs putting right before handover goes here." />
      )}
      {open.map((s) => (
        <SnagCard key={s.id} snag={s} projectId={projectId} entries={entries ?? []} onChanged={replace} />
      ))}
      {closed.length > 0 && (
        <Button
          title={showClosed ? "Hide closed snags" : `Show closed snags (${closed.length})`}
          variant="ghost"
          onPress={() => setShowClosed(!showClosed)}
        />
      )}
      {showClosed &&
        closed.map((s) => <SnagCard key={s.id} snag={s} projectId={projectId} entries={entries ?? []} onChanged={replace} />)}
    </ScrollView>
  );
}

function Raise({ projectId, stages, onRaised }: { projectId: string; stages: { id: string; name: string }[]; onRaised: () => void }) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const [stageId, setStageId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return <Button title="Add a snag" icon="plus" onPress={() => setOpen(true)} />;

  async function raise() {
    setBusy(true);
    setError(null);
    try {
      await api(`/projects/${projectId}/snags`, { method: "POST", body: { title: title.trim(), note: note.trim(), stageId } });
      setTitle("");
      setNote("");
      setStageId(null);
      setOpen(false);
      onRaised();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card style={{ gap: 10 }}>
      {error && <Banner>{error}</Banner>}
      <Field label="What needs fixing?" value={title} onChangeText={setTitle} placeholder="Crack above the kitchen window" editable={!busy} />
      <Field label="Details (optional)" value={note} onChangeText={setNote} placeholder="Where exactly, how big" multiline editable={!busy} />
      {stages.length > 0 && (
        <View style={{ gap: 6 }}>
          <Text style={styles.label}>Stage (optional)</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
            {stages.map((s) => (
              <Pressable
                key={s.id}
                onPress={() => setStageId(stageId === s.id ? null : s.id)}
                accessibilityRole="button"
                accessibilityState={{ selected: stageId === s.id }}
                style={[styles.chip, stageId === s.id && styles.chipOn]}
              >
                <Text style={[styles.chipText, stageId === s.id && { color: colors.inkText }]}>{s.name}</Text>
              </Pressable>
            ))}
          </ScrollView>
        </View>
      )}
      <View style={styles.row}>
        <Button title="Cancel" variant="secondary" onPress={() => setOpen(false)} disabled={busy} style={{ flex: 1 }} />
        <Button title="Add snag" onPress={raise} disabled={busy || title.trim().length < 3} style={{ flex: 1 }} />
      </View>
    </Card>
  );
}

function SnagCard({
  snag: s,
  projectId,
  entries,
  onChanged,
}: {
  snag: Snag;
  projectId: string;
  entries: EntryView[];
  onChanged: (s: Snag) => void;
}) {
  const [mode, setMode] = useState<"fix" | "reopen" | null>(null);
  const [note, setNote] = useState("");
  const [proof, setProof] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const status = STATUS[s.status];
  const fixedWith = [...s.events].reverse().find((e) => e.kind === "FIXED")?.entry;
  const proofEntry = fixedWith ? entries.find((e) => e.id === fixedWith.id) : undefined;

  // Entries that can prove a fix: on the server, with an uploaded photo, logged since.
  const candidates = entries
    .filter((e) => e.serverVersion !== null && e.photos.some((p) => p.uploaded) && e.recordedAt >= s.createdAt)
    .slice(0, 8);

  async function act(path: "fix" | "close" | "reopen", body: Record<string, unknown>) {
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ snag: Snag }>(`/projects/${projectId}/snags/${s.id}/${path}`, { method: "POST", body });
      setMode(null);
      setNote("");
      setProof(null);
      onChanged(res.snag);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card style={{ gap: 10 }}>
      <View style={styles.pills}>
        <Pill label={status.label} tone={status.tone} />
        {s.stage && <Pill label={s.stage.name} icon="layers" />}
        {s.byClient && <Pill label="From the client" icon="user" />}
      </View>
      <Text style={styles.title}>{s.title}</Text>
      {s.note ? <Text style={styles.note}>{s.note}</Text> : null}

      {s.status !== "OPEN" && proofEntry && proofEntry.photos.length > 0 && (
        <View style={{ gap: 6 }}>
          <Text style={styles.label}>{`The fix · ${formatDay(proofEntry.date)}`}</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
            {proofEntry.photos.map((p) => (
              <Thumb key={p.id} photo={p} size={88} />
            ))}
          </ScrollView>
        </View>
      )}
      {s.status !== "OPEN" && fixedWith && !proofEntry && (
        <Text style={styles.muted}>{`The fix is shown in the entry of ${formatDay(fixedWith.date)}.`}</Text>
      )}

      <View style={{ gap: 3 }}>
        {s.events.map((e) => (
          <Text key={e.id} style={styles.muted}>
            {`${e.by.name} ${DID[e.kind]} · ${whenShort(e.at)}`}
            {e.note && e.kind !== "RAISED" ? `: ${e.note}` : ""}
          </Text>
        ))}
      </View>

      {error && <Banner>{error}</Banner>}

      {mode === "fix" && (
        <View style={{ gap: 8 }}>
          <Text style={styles.label}>Which entry shows the fix?</Text>
          {candidates.length === 0 ? (
            <Text style={styles.muted}>
              Log an entry with a photo of the fix first. Once it has uploaded, it appears here.
            </Text>
          ) : (
            candidates.map((e) => (
              <Pressable
                key={e.id}
                onPress={() => setProof(e.id)}
                accessibilityRole="radio"
                accessibilityState={{ checked: proof === e.id }}
                style={[styles.candidate, proof === e.id && styles.candidateOn]}
              >
                <Thumb photo={e.photos[0]} size={48} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.candidateDay}>{formatDay(e.date)}</Text>
                  <Text style={styles.muted} numberOfLines={1}>
                    {e.note}
                  </Text>
                </View>
              </Pressable>
            ))
          )}
          <Field label="Note (optional)" value={note} onChangeText={setNote} placeholder="What was done" editable={!busy} />
          <View style={styles.row}>
            <Button title="Cancel" variant="secondary" onPress={() => setMode(null)} disabled={busy} style={{ flex: 1 }} />
            <Button
              title="Mark fixed"
              onPress={() => act("fix", { entryId: proof, note: note.trim() })}
              disabled={busy || !proof}
              style={{ flex: 1 }}
            />
          </View>
        </View>
      )}

      {mode === "reopen" && (
        <View style={{ gap: 8 }}>
          <Field label="What's still wrong?" value={note} onChangeText={setNote} editable={!busy} multiline />
          <View style={styles.row}>
            <Button title="Cancel" variant="secondary" onPress={() => setMode(null)} disabled={busy} style={{ flex: 1 }} />
            <Button
              title="Reopen"
              variant="danger"
              onPress={() => act("reopen", { note: note.trim() })}
              disabled={busy || note.trim().length < 3}
              style={{ flex: 1 }}
            />
          </View>
        </View>
      )}

      {mode === null && (s.can.fix || s.can.close || s.can.reopen) && (
        <View style={styles.row}>
          {s.can.fix && <Button title="Mark fixed" icon="check" variant="secondary" onPress={() => setMode("fix")} style={{ flex: 1 }} />}
          {s.can.reopen && <Button title="Reopen" variant="ghost" onPress={() => setMode("reopen")} style={{ flex: 1 }} />}
          {s.can.close && (
            <Button
              title={s.status === "FIXED" ? "Accept the fix" : "Close"}
              icon="check-circle"
              onPress={() => act("close", {})}
              disabled={busy}
              style={{ flex: 1 }}
            />
          )}
        </View>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  page: { padding: 16, gap: 12, width: "100%", maxWidth: 720, alignSelf: "center" },
  pills: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  title: { fontSize: 17, fontWeight: "700", color: colors.text },
  note: { fontSize: 15, color: colors.text, lineHeight: 21 },
  label: { fontSize: 14, fontWeight: "600", color: colors.text },
  muted: { fontSize: 13, color: colors.muted },
  row: { flexDirection: "row", gap: 10 },
  chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.border },
  chipOn: { backgroundColor: colors.ink, borderColor: colors.ink },
  chipText: { fontSize: 14, fontWeight: "600", color: colors.text },
  candidate: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    padding: 8,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
  },
  candidateOn: { borderColor: colors.accent, borderWidth: 2, backgroundColor: colors.accentBg },
  candidateDay: { fontSize: 14, fontWeight: "700", color: colors.text },
});
