import { useQueryClient } from "@tanstack/react-query";
import { randomUUID } from "expo-crypto";
import { Image } from "expo-image";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { api, ApiError, errorMessage } from "../../../lib/api";
import { getLocation, localDate, pickPhoto, type FixResult, type PickedPhoto } from "../../../lib/media";
import { entriesKey, projectsKey } from "../../../lib/queries";
import { uploadPhoto } from "../../../lib/upload";
import { Banner, Button, colors } from "../../../ui";

// A photo gets its id when it's picked, so a retried save re-sends the same id.
type DraftPhoto = PickedPhoto & { id: string; uploaded: boolean };

export default function NewEntryScreen() {
  const { id: projectId } = useLocalSearchParams<{ id: string }>();
  const qc = useQueryClient();

  // Fixed for the life of this form: retrying a failed save reuses it, so the server
  // updates the same entry instead of creating a second one.
  const entryId = useRef(randomUUID()).current;
  const recordedAt = useRef(new Date().toISOString()).current;
  const [savedVersion, setSavedVersion] = useState<number | null>(null);

  const [date, setDate] = useState(localDate());
  const [note, setNote] = useState("");
  const [photos, setPhotos] = useState<DraftPhoto[]>([]);
  const [location, setLocation] = useState<FixResult | "locating">("locating");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null); // progress text while saving

  useEffect(() => {
    getLocation().then(setLocation);
  }, []);

  async function addPhoto(source: "camera" | "library") {
    setError(null);
    try {
      const picked = await pickPhoto(source);
      if (picked === "denied") {
        setError(`Allow ${source === "camera" ? "camera" : "photo library"} access in Settings to add photos.`);
      } else if (picked) {
        setPhotos((p) => [...p, { ...picked, id: randomUUID(), uploaded: false }]);
      }
    } catch {
      setError("Couldn't add that photo.");
    }
  }

  async function save() {
    setError(null);
    const fix = location !== "locating" && location.status === "ok" ? location.fix : null;
    try {
      setSaving("Saving entry…");
      const { entry } = await api<{ entry: { version: number } }>(`/projects/${projectId}/entries/${entryId}`, {
        method: "PUT",
        body: {
          date,
          note,
          latitude: fix?.latitude ?? null,
          longitude: fix?.longitude ?? null,
          accuracyM: fix?.accuracyM ?? null,
          recordedAt,
          ...(savedVersion !== null && { baseVersion: savedVersion }),
        },
      });
      setSavedVersion(entry.version);

      // Photos one at a time: friendlier to slow mobile connections than all at once.
      const pending = photos.filter((p) => !p.uploaded);
      for (const [i, photo] of pending.entries()) {
        setSaving(`Uploading photo ${i + 1} of ${pending.length}…`);
        await uploadPhoto(entryId, photo.id, photo.uri);
        setPhotos((all) => all.map((p) => (p.id === photo.id ? { ...p, uploaded: true } : p)));
      }

      await Promise.all([
        qc.invalidateQueries({ queryKey: entriesKey(projectId) }),
        qc.invalidateQueries({ queryKey: projectsKey }),
      ]);
      router.back();
    } catch (err) {
      setSaving(null);
      setError(
        err instanceof ApiError && err.status === 0
          ? "No connection. Your entry is still here: tap Save to try again. (Saving offline comes in the next version.)"
          : errorMessage(err),
      );
    }
  }

  const busy = saving !== null;

  return (
    <ScrollView contentContainerStyle={styles.form} keyboardShouldPersistTaps="handled">
      {error && <Banner>{error}</Banner>}

      <View style={styles.dayRow}>
        <DayButton label="‹" onPress={() => setDate(shiftDay(date, -1))} accessibilityLabel="Previous day" />
        <Text style={styles.day}>{date === localDate() ? `Today, ${date}` : date}</Text>
        <DayButton
          label="›"
          onPress={() => setDate(shiftDay(date, 1))}
          disabled={date >= localDate()}
          accessibilityLabel="Next day"
        />
      </View>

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

      <View style={{ gap: 8 }}>
        <Text style={styles.label}>Photos</Text>
        {photos.length > 0 && (
          <ScrollView horizontal contentContainerStyle={{ gap: 8 }} showsHorizontalScrollIndicator={false}>
            {photos.map((p) => (
              <View key={p.id}>
                <Image source={{ uri: p.uri }} style={styles.thumb} contentFit="cover" accessibilityLabel="Photo to upload" />
                {!busy && !p.uploaded && (
                  <Pressable
                    style={styles.remove}
                    onPress={() => setPhotos((all) => all.filter((x) => x.id !== p.id))}
                    accessibilityLabel="Remove photo"
                    hitSlop={8}
                  >
                    <Text style={styles.removeText}>✕</Text>
                  </Pressable>
                )}
              </View>
            ))}
          </ScrollView>
        )}
        <View style={styles.row}>
          <Button title="Take photo" variant="secondary" onPress={() => addPhoto("camera")} disabled={busy} style={{ flex: 1 }} />
          <Button title="From library" variant="secondary" onPress={() => addPhoto("library")} disabled={busy} style={{ flex: 1 }} />
        </View>
      </View>

      <Text style={styles.location}>{locationText(location)}</Text>

      <Button title={saving ?? "Save entry"} onPress={save} loading={false} disabled={busy || !note.trim()} />
    </ScrollView>
  );
}

function DayButton(props: { label: string; onPress: () => void; disabled?: boolean; accessibilityLabel: string }) {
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

function locationText(location: FixResult | "locating"): string {
  if (location === "locating") return "Getting location…";
  if (location.status === "ok") {
    const acc = location.fix.accuracyM;
    return `Location recorded${acc !== null ? ` (±${Math.round(acc)} m)` : ""}`;
  }
  if (location.status === "denied") return "No location: permission denied. The entry saves without it.";
  return "No location fix (indoors or GPS off). The entry saves without it.";
}

function shiftDay(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return localDate(new Date(y!, m! - 1, d! + days));
}

const styles = StyleSheet.create({
  form: { padding: 16, gap: 20, width: "100%", maxWidth: 720, alignSelf: "center" },
  label: { fontSize: 14, fontWeight: "600", color: colors.text },
  dayRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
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
  thumb: { width: 88, height: 88, borderRadius: 8, backgroundColor: colors.border },
  remove: {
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
  removeText: { color: "#fff", fontSize: 12, fontWeight: "700" },
  location: { color: colors.muted, fontSize: 13 },
});
