import { randomUUID } from "expo-crypto";
import { Image } from "expo-image";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useUser } from "../../../auth";
import { EvidenceTimes, EvidenceWarnings } from "../../../evidence";
import { IS_WEB } from "../../../lib/config";
import { formatDay } from "../../../lib/dates";
import {
  GOOD_FIX_M,
  watchLocation,
  localDate,
  takePhoto,
  type FixResult,
  type PickedPhoto,
} from "../../../lib/media";
import { useDb, useLocalQuery } from "../../../sync/local";
import { deletePhotoFiles, keepPhoto } from "../../../sync/photo-files";
import {
  getProject,
  deleteEntry,
  discardFailed,
  getEntry,
  keepMine,
  listEntries,
  retryFailed,
  saveEntry,
  takeTheirs,
  type EntryView,
} from "../../../sync/store";
import { requestSync } from "../../../sync/sync-service";
import { currentStage } from "../../../sync/stage-progress";
import { linesOf, materialsOf, siteOf, stagesOf, type ServerEntry } from "../../../sync/types";
import { MaterialsEditor, readLines, toDrafts, type LineDraft } from "../../../materials-lines";
import { StagePicker } from "../../../stage-picker";
import { Thumb } from "../../../thumb";
import { Banner, Button, Centered, colors, confirm } from "../../../ui";

// New entry (no entryId) or edit an existing one. Saving writes to the phone's
// database and returns at once; the sync service uploads in the background.
export default function EntryScreen() {
  const { id: projectId, entryId } = useLocalSearchParams<{
    id: string;
    entryId?: string;
  }>();
  const existing = useLocalQuery(
    (db) => (entryId ? getEntry(db, entryId) : Promise.resolve(null)),
    [entryId],
  );

  // Logging is on site only: an office laptop has no site location or camera evidence.
  if (IS_WEB) {
    return (
      <Centered>
        <Text style={styles.muted}>Entries are logged on site, with the Site Log phone app.</Text>
      </Centered>
    );
  }
  if (entryId && existing === undefined) return null; // loading (a fast local read)
  if (entryId && existing === null) {
    return (
      <Centered>
        <Text style={styles.muted}>This entry was deleted.</Text>
      </Centered>
    );
  }
  return <EntryForm projectId={projectId} existing={existing ?? null} />;
}

type NewPhoto = PickedPhoto & { id: string };

function EntryForm({
  projectId,
  existing,
}: {
  projectId: string;
  existing: EntryView | null;
}) {
  const db = useDb();
  const user = useUser();
  const project = useLocalQuery((db) => getProject(db, projectId), [projectId]);
  const site = project ? siteOf(project) : null;
  const stages = project ? stagesOf(project) : [];
  const materials = project ? materialsOf(project) : [];
  const entries = useLocalQuery(
    (db) => listEntries(db, projectId),
    [projectId],
  );

  // A new entry's id and time are fixed when the form opens.
  const entryId = useRef(existing?.id ?? randomUUID()).current;
  const recordedAt = useRef(
    existing?.recordedAt ?? new Date().toISOString(),
  ).current;

  const [date, setDate] = useState(existing?.date ?? localDate());
  const [note, setNote] = useState(existing?.note ?? "");
  const [newPhotos, setNewPhotos] = useState<NewPhoto[]>([]);
  const [lines, setLines] = useState<LineDraft[]>(() => toDrafts(existing ? linesOf(existing) : []));
  // undefined: not chosen yet, so suggest the stage work is currently on.
  const [chosenStageId, setChosenStageId] = useState<string | null | undefined>(
    existing ? existing.stageId : undefined,
  );
  const stageId =
    chosenStageId === undefined
      ? (currentStage(stages, entries ?? [])?.id ?? null)
      : chosenStageId;
  // Editing keeps the original position: the edit may be made somewhere else.
  const [location, setLocation] = useState<FixResult | "locating" | "kept">(
    existing ? "kept" : "locating",
  );
  const [watching, setWatching] = useState(!existing);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Keeps the most precise GPS reading while the entry is filled in; saving uses the
  // best one so far.
  useEffect(() => {
    if (existing) return;
    return watchLocation((result, stillWatching) => {
      setLocation(result);
      setWatching(stillWatching);
    });
  }, [existing]);

  async function addPhoto() {
    setError(null);
    try {
      const picked = await takePhoto();
      if (picked === "denied") {
        setError("Allow camera access in Settings to add photos.");
      } else if (picked) {
        setNewPhotos((p) => [...p, { ...picked, id: randomUUID() }]);
      }
    } catch {
      setError("Couldn't add that photo.");
    }
  }

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
      setBusy(false);
    }
  }

  const save = () =>
    run(async () => {
      if (stages.length > 0 && !stageId)
        throw new Error("Choose the stage this entry is about.");
      const delivered = readLines(lines, materials);
      if (typeof delivered === "string") throw new Error(delivered);
      const fix =
        typeof location === "object" && location.status === "ok"
          ? location.fix
          : null;
      const kept = await Promise.all(
        newPhotos.map(async (p) => ({
          id: p.id,
          localUri: await keepPhoto(p.uri, p.id),
        })),
      );
      await saveEntry(
        db,
        {
          id: entryId,
          projectId,
          date,
          note: note.trim(),
          latitude: existing ? existing.latitude : (fix?.latitude ?? null),
          longitude: existing ? existing.longitude : (fix?.longitude ?? null),
          accuracyM: existing ? existing.accuracyM : (fix?.accuracyM ?? null),
          mockedLocation: existing
            ? existing.mockedLocation === 1
            : (fix?.mocked ?? false),
          stageId,
          recordedAt,
          materials: delivered,
          author: existing
            ? { id: existing.authorId, name: existing.authorName }
            : { id: user.id, name: user.name },
        },
        kept,
      );
      void requestSync();
      router.back();
    });

  // Photos a manager chose to sign off a stage; their entry can't go while it stands.
  const signsOff = existing
    ? stages.find((s) =>
        existing.photos.some((p) => s.closingPhotoIds.includes(p.id)),
      )
    : undefined;

  const remove = () =>
    run(async () => {
      if (signsOff) {
        throw new Error(
          `This entry's photos are the sign-off for ${signsOff.name}. A manager must reopen that stage first.`,
        );
      }
      if (
        !(await confirm(
          "Delete this entry?",
          "It's removed for everyone on the project.",
          "Delete",
        ))
      ) {
        setBusy(false);
        return;
      }
      deletePhotoFiles(await deleteEntry(db, entryId));
      void requestSync();
      router.back();
    });

  const conflict =
    existing?.status === "conflict" && existing.conflictJson
      ? (JSON.parse(existing.conflictJson) as ServerEntry)
      : null;

  return (
    <ScrollView
      contentContainerStyle={styles.form}
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets
    >
      <Stack.Screen
        options={{ title: existing ? "Edit entry" : "New entry" }}
      />
      {error && <Banner>{error}</Banner>}

      {conflict && existing && (
        <ConflictPanel
          mine={existing}
          theirs={conflict}
          busy={busy}
          onKeepMine={() =>
            run(async () => {
              await keepMine(db, existing.id, randomUUID);
              void requestSync();
              router.back();
            })
          }
          onUseTheirs={() =>
            run(async () => {
              deletePhotoFiles(await takeTheirs(db, existing.id));
              void requestSync();
              router.back();
            })
          }
        />
      )}

      {existing?.status === "failed" && (
        <View style={styles.panel}>
          <Text style={styles.panelTitle}>
            {"The server didn't accept this change"}
          </Text>
          <Text style={styles.muted}>
            {existing.error ?? "Unknown reason."}
          </Text>
          <View style={styles.row}>
            <Button
              title="Discard my change"
              variant="secondary"
              disabled={busy}
              style={{ flex: 1 }}
              onPress={() =>
                run(async () => {
                  deletePhotoFiles(await discardFailed(db, existing.id));
                  void requestSync();
                  router.back();
                })
              }
            />
            <Button
              title="Try again"
              disabled={busy}
              style={{ flex: 1 }}
              onPress={() =>
                run(async () => {
                  await retryFailed(db, existing.id);
                  void requestSync();
                  router.back();
                })
              }
            />
          </View>
        </View>
      )}

      {!conflict && (
        <>
          <View style={styles.dayRow}>
            <DayButton
              label="‹"
              onPress={() => setDate(shiftDay(date, -1))}
              accessibilityLabel="Previous day"
            />
            <Text style={styles.day}>
              {formatDay(date) === "Today" || formatDay(date) === "Yesterday"
                ? `${formatDay(date)} · ${new Date(`${date}T12:00:00`).toLocaleDateString([], { day: "numeric", month: "short" })}`
                : formatDay(date)}
            </Text>
            <DayButton
              label="›"
              onPress={() => setDate(shiftDay(date, 1))}
              disabled={date >= localDate()}
              accessibilityLabel="Next day"
            />
          </View>

          {stages.length > 0 && (
            <StagePicker
              stages={stages}
              value={stageId}
              onChange={setChosenStageId}
              disabled={busy}
            />
          )}

          <View style={{ gap: 6 }}>
            <Text style={styles.label}>What happened on site?</Text>
            <TextInput
              value={note}
              onChangeText={setNote}
              multiline
              placeholder="Work done, crew size, deliveries, delays, safety issues…"
              placeholderTextColor={colors.muted}
              style={styles.note}
              textAlignVertical="top"
              editable={!busy}
            />
          </View>

          <MaterialsEditor materials={materials} value={lines} onChange={setLines} disabled={busy} />

          <View style={{ gap: 8 }}>
            <Text style={styles.label}>Photos</Text>
            {(existing?.photos.length ?? 0) + newPhotos.length > 0 && (
              <ScrollView
                horizontal
                contentContainerStyle={{ gap: 8 }}
                showsHorizontalScrollIndicator={false}
              >
                {existing?.photos.map((p) => (
                  <Thumb key={p.id} photo={p} size={88} />
                ))}
                {newPhotos.map((p) => (
                  <View key={p.id}>
                    <Image
                      source={{ uri: p.uri }}
                      style={styles.thumb}
                      contentFit="cover"
                      accessibilityLabel="New photo"
                    />
                    {!busy && (
                      <Pressable
                        style={styles.removePhoto}
                        onPress={() =>
                          setNewPhotos((all) =>
                            all.filter((x) => x.id !== p.id),
                          )
                        }
                        accessibilityLabel="Remove photo"
                        hitSlop={8}
                      >
                        <Text style={styles.removePhotoText}>✕</Text>
                      </Pressable>
                    )}
                  </View>
                ))}
              </ScrollView>
            )}
            <Button
              title="Take photo"
              icon="camera"
              variant="secondary"
              onPress={addPhoto}
              disabled={busy}
            />
            <Text style={styles.muted}>
              Photos must be taken now, with the camera, so clients can trust
              them.
            </Text>
          </View>

          <Text style={styles.muted}>{locationText(location, watching)}</Text>
          {existing && (
            <View style={{ gap: 8 }}>
              <EvidenceWarnings entry={existing} site={site} />
              <EvidenceTimes entry={existing} />
            </View>
          )}

          <Button
            title="Save entry"
            icon="check"
            onPress={save}
            disabled={busy || !note.trim()}
          />
          {existing && (
            <Button
              title="Delete entry"
              variant="secondary"
              onPress={remove}
              disabled={busy}
            />
          )}
        </>
      )}
    </ScrollView>
  );
}

function ConflictPanel(props: {
  mine: EntryView;
  theirs: ServerEntry;
  busy: boolean;
  onKeepMine: () => void;
  onUseTheirs: () => void;
}) {
  const deleted = props.theirs.deletedAt !== null;
  return (
    <View style={styles.panel}>
      <Text style={styles.panelTitle}>
        {deleted
          ? "Someone deleted this entry while you were editing it"
          : "This entry was changed on another device"}
      </Text>
      <Text style={styles.label}>Your version</Text>
      <Text style={styles.quote}>{props.mine.note}</Text>
      {!deleted && (
        <>
          <Text
            style={styles.label}
          >{`Their version (${props.theirs.author.name})`}</Text>
          <Text style={styles.quote}>{props.theirs.note}</Text>
        </>
      )}
      <View style={styles.row}>
        <Button
          title={deleted ? "Let it go" : "Use theirs"}
          variant="secondary"
          disabled={props.busy}
          onPress={props.onUseTheirs}
          style={{ flex: 1 }}
        />
        <Button
          title={deleted ? "Keep as new entry" : "Keep mine"}
          disabled={props.busy}
          onPress={props.onKeepMine}
          style={{ flex: 1 }}
        />
      </View>
    </View>
  );
}

function DayButton(props: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  accessibilityLabel: string;
}) {
  return (
    <Pressable
      onPress={props.onPress}
      disabled={props.disabled}
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel}
      style={[styles.dayButton, props.disabled && { opacity: 0.3 }]}
      hitSlop={8}
    >
      <Text style={styles.dayButtonText}>{props.label}</Text>
    </Pressable>
  );
}

function locationText(location: FixResult | "locating" | "kept", watching: boolean): string {
  if (location === "kept")
    return "Location: kept from when the entry was made.";
  if (location === "locating") return "Getting location…";
  if (location.status === "ok") {
    const acc = location.fix.accuracyM;
    if (location.fix.mocked)
      return "Location recorded, but the phone reports it as faked. Readers will see a warning.";
    const recorded = `Location recorded${acc !== null ? ` (±${Math.round(acc)} m)` : ""}`;
    return watching && (acc === null || acc > GOOD_FIX_M)
      ? `${recorded}, getting a more precise fix… Outdoors and away from walls is quickest.`
      : recorded;
  }
  if (location.status === "denied")
    return "No location: permission denied. The entry saves without it.";
  return "No location fix (indoors or GPS off). The entry saves without it.";
}

function shiftDay(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return localDate(new Date(y!, m! - 1, d! + days));
}

const styles = StyleSheet.create({
  form: {
    padding: 16,
    gap: 20,
    width: "100%",
    maxWidth: 720,
    alignSelf: "center",
  },
  label: { fontSize: 14, fontWeight: "600", color: colors.text },
  muted: { color: colors.muted, fontSize: 13 },
  dayRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  day: { fontSize: 17, fontWeight: "700", color: colors.text },
  dayButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
  },
  dayButtonText: { fontSize: 22, color: colors.text, marginTop: -2 },
  note: {
    minHeight: 140,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    padding: 12,
    fontSize: 16,
    backgroundColor: colors.card,
    color: colors.text,
  },
  row: { flexDirection: "row", gap: 12 },
  thumb: {
    width: 88,
    height: 88,
    borderRadius: 8,
    backgroundColor: colors.border,
  },
  removePhoto: {
    position: "absolute",
    top: 4,
    right: 4,
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: "rgba(0,0,0,0.6)",
    alignItems: "center",
    justifyContent: "center",
  },
  removePhotoText: { color: "#fff", fontSize: 12, fontWeight: "700" },
  panel: {
    backgroundColor: colors.card,
    borderRadius: 12,
    padding: 16,
    borderWidth: 1,
    borderColor: colors.danger,
    gap: 10,
  },
  panelTitle: { fontSize: 16, fontWeight: "700", color: colors.text },
  quote: {
    fontSize: 15,
    color: colors.text,
    backgroundColor: colors.bg,
    padding: 10,
    borderRadius: 8,
  },
});
