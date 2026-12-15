import { Image } from "expo-image";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useMemo } from "react";
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, SectionList, StyleSheet, Text, View } from "react-native";
import { errorMessage, isOffline } from "../../../lib/api";
import { usePhotoSource } from "../../../lib/photo-source";
import { useEntries, useProject } from "../../../lib/queries";
import type { Entry } from "../../../lib/types";
import { Banner, Centered, colors } from "../../../ui";

export default function ProjectScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const project = useProject(id);
  const entries = useEntries(id);

  // Group entries by site day, newest day first.
  const sections = useMemo(() => {
    const byDate = new Map<string, Entry[]>();
    for (const e of entries.data ?? []) byDate.set(e.date, [...(byDate.get(e.date) ?? []), e]);
    return [...byDate].map(([date, data]) => ({ title: formatDay(date), data }));
  }, [entries.data]);

  const error = project.error ?? entries.error;

  if (project.isPending && !error) {
    return (
      <Centered>
        <ActivityIndicator color={colors.accent} />
      </Centered>
    );
  }

  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen options={{ title: project.data?.name ?? "" }} />
      <SectionList
        sections={sections}
        keyExtractor={(e) => e.id}
        contentContainerStyle={styles.list}
        stickySectionHeadersEnabled={false}
        refreshControl={
          <RefreshControl
            refreshing={entries.isRefetching}
            onRefresh={() => {
              void project.refetch();
              void entries.refetch();
            }}
          />
        }
        ListHeaderComponent={
          <View style={{ gap: 8, marginBottom: 8 }}>
            {project.data?.address ? <Text style={styles.muted}>{project.data.address}</Text> : null}
            {error && (
              <Banner kind={isOffline(error) ? "info" : "error"}>
                {isOffline(error) ? "You're offline. Pull down to try again." : errorMessage(error)}
              </Banner>
            )}
          </View>
        }
        ListEmptyComponent={
          entries.isPending ? (
            <ActivityIndicator color={colors.accent} style={{ marginTop: 32 }} />
          ) : (
            <Text style={styles.empty}>{"No entries yet. Log today's progress with the button below."}</Text>
          )
        }
        renderSectionHeader={({ section }) => <Text style={styles.day}>{section.title}</Text>}
        renderItem={({ item }) => <EntryCard entry={item} />}
      />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="New entry"
        style={({ pressed }) => [styles.fab, pressed && { opacity: 0.85 }]}
        onPress={() => router.push({ pathname: "/project/[id]/new", params: { id } })}
      >
        <Text style={styles.fabText}>+ New entry</Text>
      </Pressable>
    </View>
  );
}

function EntryCard({ entry }: { entry: Entry }) {
  const time = new Date(entry.recordedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return (
    <View style={styles.card}>
      <Text style={styles.meta}>
        {entry.author.name} · {time}
        {entry.latitude !== null ? ` · Location${entry.accuracyM !== null ? ` ±${Math.round(entry.accuracyM)} m` : ""}` : ""}
      </Text>
      <Text style={styles.note}>{entry.note}</Text>
      {entry.photos.length > 0 && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
          {entry.photos.map((p) => (
            <Thumb key={p.id} photoId={p.id} />
          ))}
        </ScrollView>
      )}
    </View>
  );
}

function Thumb({ photoId }: { photoId: string }) {
  const source = usePhotoSource(photoId);
  return <Image source={source} style={styles.thumb} contentFit="cover" transition={150} accessibilityLabel="Site photo" />;
}

// "2026-12-15" → "Tue 15 Dec 2026", read as a calendar day (no time zone shift).
function formatDay(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(y!, m! - 1, d!).toLocaleDateString([], {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

const styles = StyleSheet.create({
  list: { padding: 16, paddingBottom: 112, gap: 12, width: "100%", maxWidth: 720, alignSelf: "center" },
  muted: { color: colors.muted },
  empty: { color: colors.muted, textAlign: "center", marginTop: 32, paddingHorizontal: 24 },
  day: { fontSize: 13, fontWeight: "700", color: colors.muted, textTransform: "uppercase", marginTop: 12, marginBottom: 4 },
  card: { backgroundColor: colors.card, borderRadius: 12, padding: 16, borderWidth: 1, borderColor: colors.border, gap: 8 },
  meta: { fontSize: 13, color: colors.muted },
  note: { fontSize: 16, color: colors.text, lineHeight: 22 },
  thumb: { width: 96, height: 96, borderRadius: 8, backgroundColor: colors.border },
  fab: {
    position: "absolute",
    right: 20,
    bottom: 32,
    backgroundColor: colors.accent,
    borderRadius: 28,
    paddingHorizontal: 22,
    paddingVertical: 16,
    elevation: 4,
    shadowColor: "#000",
    shadowOpacity: 0.2,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 3 },
  },
  fabText: { color: colors.accentText, fontWeight: "700", fontSize: 16 },
});
