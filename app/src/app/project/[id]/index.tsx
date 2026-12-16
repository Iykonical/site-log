import { router, Stack, useLocalSearchParams } from "expo-router";
import { useMemo, useState } from "react";
import {
  Pressable,
  RefreshControl,
  ScrollView,
  SectionList,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useUser } from "../../../auth";
import { EvidenceWarnings } from "../../../evidence";
import { InviteClient } from "../../../invite-client";
import { SitePanel } from "../../../site-panel";
import { stageName, StageSummary } from "../../../stage-summary";
import { SyncBar } from "../../../sync-bar";
import { useLocalQuery } from "../../../sync/local";
import { getProject, listEntries, type EntryView } from "../../../sync/store";
import { requestSync } from "../../../sync/sync-service";
import { siteOf, stagesOf, type Site } from "../../../sync/types";
import { Thumb } from "../../../thumb";
import { Centered, colors } from "../../../ui";

export default function ProjectScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const user = useUser();
  const project = useLocalQuery((db) => getProject(db, id), [id]);
  const entries = useLocalQuery((db) => listEntries(db, id), [id]);
  const [refreshing, setRefreshing] = useState(false);

  // Group entries by site day, newest day first (the query already sorts them).
  const sections = useMemo(() => {
    const byDate = new Map<string, EntryView[]>();
    for (const e of entries ?? [])
      byDate.set(e.date, [...(byDate.get(e.date) ?? []), e]);
    return [...byDate].map(([date, data]) => ({
      title: formatDay(date),
      data,
    }));
  }, [entries]);

  if (project === null) {
    // Removed from the project, or it was deleted, since this screen opened.
    return (
      <Centered>
        <Text style={styles.empty}>
          {"This project isn't available any more."}
        </Text>
      </Centered>
    );
  }

  const isClient = project?.role === "CLIENT";
  // Clients read only; the server refuses their changes too.
  const canEdit = (e: EntryView) =>
    !isClient && (project?.role === "MANAGER" || e.authorId === user.id);

  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen
        options={{
          title: project?.name ?? "",
          headerRight: () => (
            <Pressable
              onPress={() =>
                router.push({
                  pathname: "/project/[id]/report",
                  params: { id },
                })
              }
              accessibilityRole="button"
              hitSlop={8}
            >
              <Text style={styles.headerLink}>Report</Text>
            </Pressable>
          ),
        }}
      />
      <SectionList
        sections={sections}
        keyExtractor={(e) => e.id}
        contentContainerStyle={styles.list}
        stickySectionHeadersEnabled={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={async () => {
              setRefreshing(true);
              await requestSync();
              setRefreshing(false);
            }}
          />
        }
        ListHeaderComponent={
          <View style={{ gap: 8, marginBottom: 8 }}>
            {project?.address ? (
              <Text style={styles.muted}>{project.address}</Text>
            ) : null}
            {project && entries && (
              <StageSummary
                projectId={id}
                stages={stagesOf(project)}
                entries={entries}
              />
            )}
            {project && <SitePanel project={project} />}
            {project && <InviteClient project={project} />}
            <SyncBar />
          </View>
        }
        ListEmptyComponent={
          entries ? (
            <Text style={styles.empty}>
              {isClient
                ? "No entries yet."
                : "No entries yet. Log today's progress with the button below."}
            </Text>
          ) : undefined
        }
        renderSectionHeader={({ section }) => (
          <Text style={styles.day}>{section.title}</Text>
        )}
        renderItem={({ item }) => (
          <EntryCard
            entry={item}
            site={project ? siteOf(project) : null}
            stage={project ? stageName(stagesOf(project), item.stageId) : null}
            onPress={
              canEdit(item)
                ? () =>
                    router.push({
                      pathname: "/project/[id]/entry",
                      params: { id, entryId: item.id },
                    })
                : undefined
            }
          />
        )}
      />
      {!isClient && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="New entry"
          style={({ pressed }) => [styles.fab, pressed && { opacity: 0.85 }]}
          onPress={() =>
            router.push({ pathname: "/project/[id]/entry", params: { id } })
          }
        >
          <Text style={styles.fabText}>+ New entry</Text>
        </Pressable>
      )}
    </View>
  );
}

const BADGES = {
  pending: { text: "Waiting to upload", color: colors.muted },
  conflict: {
    text: "Changed on another device: tap to choose",
    color: colors.danger,
  },
  failed: {
    text: "Not saved to the server: tap for details",
    color: colors.danger,
  },
} as const;

function EntryCard({
  entry,
  site,
  stage,
  onPress,
}: {
  entry: EntryView;
  site: Site | null;
  stage: string | null;
  onPress?: () => void;
}) {
  const time = new Date(entry.recordedAt).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
  const badge = entry.status === "synced" ? null : BADGES[entry.status];
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? "button" : undefined}
      style={({ pressed }) => [
        styles.card,
        badge?.color === colors.danger && styles.cardAlert,
        pressed && { opacity: 0.85 },
      ]}
    >
      <Text style={styles.meta}>
        {entry.authorName} · {time}
        {entry.latitude !== null
          ? ` · Location${entry.accuracyM !== null ? ` ±${Math.round(entry.accuracyM)} m` : ""}`
          : ""}
      </Text>
      {stage && <Text style={styles.stage}>{stage}</Text>}
      <Text style={styles.note}>{entry.note}</Text>
      {entry.photos.length > 0 && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 8 }}
        >
          {entry.photos.map((p) => (
            <Thumb key={p.id} photo={p} />
          ))}
        </ScrollView>
      )}
      <EvidenceWarnings entry={entry} site={site} />
      {badge && (
        <Text style={[styles.badge, { color: badge.color }]}>{badge.text}</Text>
      )}
    </Pressable>
  );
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
  list: {
    padding: 16,
    paddingBottom: 112,
    gap: 12,
    width: "100%",
    maxWidth: 720,
    alignSelf: "center",
  },
  muted: { color: colors.muted },
  headerLink: {
    color: colors.accent,
    fontWeight: "600",
    fontSize: 16,
    paddingHorizontal: 8,
  },
  empty: {
    color: colors.muted,
    textAlign: "center",
    marginTop: 32,
    paddingHorizontal: 24,
  },
  day: {
    fontSize: 13,
    fontWeight: "700",
    color: colors.muted,
    textTransform: "uppercase",
    marginTop: 12,
    marginBottom: 4,
  },
  card: {
    backgroundColor: colors.card,
    borderRadius: 12,
    padding: 16,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 8,
  },
  cardAlert: { borderColor: colors.danger },
  meta: { fontSize: 13, color: colors.muted },
  note: { fontSize: 16, color: colors.text, lineHeight: 22 },
  stage: {
    fontSize: 12,
    fontWeight: "700",
    color: colors.accent,
    textTransform: "uppercase",
    letterSpacing: 0.4,
  },
  badge: { fontSize: 13, fontWeight: "600" },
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
