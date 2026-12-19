import { router, Stack, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useMemo, useState } from "react";
import { Pressable, RefreshControl, ScrollView, SectionList, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useUser } from "../../../auth";
import { EvidenceWarnings } from "../../../evidence";
import { InviteClient } from "../../../invite-client";
import { api } from "../../../lib/api";
import { IS_WEB } from "../../../lib/config";
import { formatDay } from "../../../lib/dates";
import { useRemote } from "../../../lib/use-remote";
import { localDate } from "../../../lib/media";
import { SitePanel } from "../../../site-panel";
import { stageName } from "../../../stage-summary";
import { SyncBar, SyncChip } from "../../../sync-bar";
import { useLocalQuery } from "../../../sync/local";
import { currentStage, progressText, stageProgress } from "../../../sync/stage-progress";
import { getProject, listEntries, type EntryView } from "../../../sync/store";
import { requestSync } from "../../../sync/sync-service";
import { linesOf, materialsOf, siteOf, stagesOf, type Material, type ProjectRow, type Site, type Stage } from "../../../sync/types";
import { describeLines } from "../../../materials-lines";
import { Thumb } from "../../../thumb";
import { Centered, colors, EmptyState, Icon, Pill, ProgressBar, radius, shadow, type IconName } from "../../../ui";

export default function ProjectScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const user = useUser();
  const insets = useSafeAreaInsets();
  const project = useLocalQuery((db) => getProject(db, id), [id]);
  const entries = useLocalQuery((db) => listEntries(db, id), [id]);
  const [refreshing, setRefreshing] = useState(false);
  // How many queries are open, for the board's button. Offline it's just not shown.
  const fetchQueries = useCallback(() => api<{ open: number }>(`/projects/${id}/queries`), [id]);
  const queries = useRemote(fetchQueries, "");
  // Again on coming back (from the queries, say), so the count is current.
  // Snags not yet closed, for the board's button.
  const fetchSnags = useCallback(() => api<{ snags: { status: string }[] }>(`/projects/${id}/snags`), [id]);
  const snags = useRemote(fetchSnags, "");
  const openSnags = snags.data ? snags.data.snags.filter((s) => s.status !== "CLOSED").length : null;
  const reloadQueries = queries.reload;
  const reloadSnags = snags.reload;
  useFocusEffect(
    useCallback(() => {
      reloadQueries();
      reloadSnags();
    }, [reloadQueries, reloadSnags]),
  );

  const [filter, setFilter] = useState<Filter>(NO_FILTER);
  const shown = useMemo(() => (entries ? applyFilter(entries, filter) : undefined), [entries, filter]);
  const filtering = isFiltering(filter);

  // Group entries by site day, newest day first (the query already sorts them).
  const sections = useMemo(() => {
    const byDate = new Map<string, EntryView[]>();
    for (const e of shown ?? []) byDate.set(e.date, [...(byDate.get(e.date) ?? []), e]);
    return [...byDate].map(([date, data]) => ({ title: formatDay(date), data }));
  }, [shown]);

  if (project === null) {
    // Removed from the project, or it was deleted, since this screen opened.
    return (
      <Centered>
        <Text style={styles.muted}>{"This project isn't available any more."}</Text>
      </Centered>
    );
  }

  const isClient = project?.role === "CLIENT";
  // Entries are logged and edited only on site, with the phone (its camera and GPS are
  // the evidence). The web app is for the office. Clients read only.
  const canLog = !isClient && !IS_WEB;
  const canEdit = (e: EntryView) => canLog && (project?.role === "MANAGER" || e.authorId === user.id);

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <Stack.Screen
        options={{
          title: project?.name ?? "",
          headerStyle: { backgroundColor: colors.ink },
          headerTintColor: colors.inkText,
        }}
      />
      <SectionList
        sections={sections}
        keyExtractor={(e) => e.id}
        contentContainerStyle={[styles.list, { paddingBottom: 112 + insets.bottom }]}
        stickySectionHeadersEnabled={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            tintColor={colors.accent}
            onRefresh={async () => {
              setRefreshing(true);
              await Promise.all([requestSync(), queries.reload(), snags.reload()]);
              setRefreshing(false);
            }}
          />
        }
        ListHeaderComponent={
          project && entries ? (
            <View>
              <Board project={project} entries={entries} openQueries={queries.data?.open ?? null} openSnags={openSnags} />
              <View style={styles.panels}>
                <SyncBar />
                <SitePanel project={project} />
                <InviteClient project={project} />
                {entries.length > 0 && (
                  <FilterBar
                    filter={filter}
                    onChange={setFilter}
                    stages={stagesOf(project)}
                    people={[...new Set(entries.map((e) => e.authorName))].sort()}
                    count={filtering ? (shown?.length ?? 0) : null}
                  />
                )}
              </View>
            </View>
          ) : undefined
        }
        ListEmptyComponent={
          entries && filtering ? (
            <EmptyState icon="search" title="No matching entries" body="Try other words, or clear the filters." />
          ) : entries ? (
            <EmptyState
              icon="camera"
              title={canLog ? "Log the first day" : "No updates yet"}
              body={
                !canLog
                  ? "Photos and notes from site will appear here as the team logs them on their phones."
                  : "Take photos and write what happened today. It saves on this phone and uploads when there's signal."
              }
            />
          ) : undefined
        }
        renderSectionHeader={({ section }) => <Text style={styles.day}>{section.title}</Text>}
        renderItem={({ item }) => (
          <EntryCard
            entry={item}
            site={project ? siteOf(project) : null}
            stage={project ? stageName(stagesOf(project), item.stageId) : null}
            materials={project ? materialsOf(project) : []}
            onPress={
              canEdit(item)
                ? () => router.push({ pathname: "/project/[id]/entry", params: { id, entryId: item.id } })
                : undefined
            }
            onAsk={
              isClient
                ? () =>
                    router.push({
                      pathname: "/project/[id]/queries",
                      params: { id, entryId: item.id, entryDate: formatDay(item.date) },
                    })
                : undefined
            }
          />
        )}
      />
      {canLog && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Log today's progress"
          style={({ pressed }) => [styles.fab, { bottom: 24 + insets.bottom }, pressed && { opacity: 0.9 }]}
          onPress={() => router.push({ pathname: "/project/[id]/entry", params: { id } })}
        >
          <Icon name="camera" size={20} color={colors.onAccent} />
          <Text style={styles.fabText}>Log today</Text>
        </Pressable>
      )}
    </View>
  );
}

// The dark header board: where the build stands, and the project's tools.
function Board({
  project,
  entries,
  openQueries,
  openSnags,
}: {
  project: ProjectRow;
  entries: EntryView[];
  openQueries: number | null;
  openSnags: number | null;
}) {
  const stages = stagesOf(project);
  const done = stages.filter((s) => s.completedAt).length;
  const current = currentStage(stages, entries);
  const progress = current ? stageProgress(current, entries, localDate()) : null;
  const behind = progress?.kind === "in-progress" && progress.behindBy > 0;
  // "Day 10 of 14 · on track" → detail "Day 10 of 14", status "on track".
  const [detail, status] = progress ? splitProgress(progressText(progress)) : [null, null];
  const go = (
    pathname: "/project/[id]/stages" | "/project/[id]/report" | "/project/[id]/queries" | "/project/[id]/snags" | "/project/[id]/materials",
  ) =>
    router.push({ pathname, params: { id: project.id } });

  return (
    <View style={styles.board}>
      {project.address ? (
        <View style={styles.addressRow}>
          <Icon name="map-pin" size={14} color={colors.inkMuted} />
          <Text style={styles.address} numberOfLines={1}>
            {project.address}
          </Text>
        </View>
      ) : null}
      {stages.length > 0 && (
        <Pressable accessibilityRole="button" onPress={() => go("/project/[id]/stages")} style={{ gap: 6, marginTop: 8 }}>
          <Text style={styles.now}>{current ? "Now" : "Stages"}</Text>
          <View style={styles.stageRow}>
            <Text style={styles.stageName} numberOfLines={1}>
              {current ? current.name : "All signed off"}
            </Text>
            {status && (
              <Text style={[styles.status, { color: behind ? colors.accentBright : status === "on track" ? colors.inkGood : colors.inkMuted }]}>
                {status}
              </Text>
            )}
          </View>
          {detail && <Text style={styles.detail}>{detail}</Text>}
          <ProgressBar value={done / stages.length} dark />
          <Text style={styles.detail}>{`${done} of ${stages.length} stages signed off`}</Text>
        </Pressable>
      )}
      <SyncChip />
      <View style={styles.actions}>
        <Action icon="layers" label="Stages" onPress={() => go("/project/[id]/stages")} />
        <Action icon="file-text" label="Report" onPress={() => go("/project/[id]/report")} />
        <Action
          icon="message-circle"
          label={openQueries ? `Queries (${openQueries})` : "Queries"}
          onPress={() => go("/project/[id]/queries")}
        />
        <Action icon="tool" label={openSnags ? `Snags (${openSnags})` : "Snags"} onPress={() => go("/project/[id]/snags")} />
        <Action icon="truck" label="Materials" onPress={() => go("/project/[id]/materials")} />
      </View>
    </View>
  );
}

function splitProgress(text: string): [string | null, string] {
  const i = text.lastIndexOf(" · ");
  return i < 0 ? [null, text] : [text.slice(0, i), text.slice(i + 3)];
}

function Action({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.action, pressed && { backgroundColor: colors.inkLine }]}
    >
      <Icon name={icon} size={18} color={colors.inkText} />
      <Text style={styles.actionText}>{label}</Text>
    </Pressable>
  );
}

// ---- Search and filters ----------------------------------------------------------
// Done on the phone, over the entries it already holds, so it works with no signal.

type Filter = { text: string; stageId: string | null; person: string | null; deliveries: boolean; photos: boolean };
const NO_FILTER: Filter = { text: "", stageId: null, person: null, deliveries: false, photos: false };
const isFiltering = (f: Filter) => f.text.trim() !== "" || f.stageId !== null || f.person !== null || f.deliveries || f.photos;

function applyFilter(entries: EntryView[], f: Filter): EntryView[] {
  // Every word must appear in the note or the author's name, in any order.
  const words = f.text.toLowerCase().split(/\s+/).filter(Boolean);
  return entries.filter((e) => {
    if (f.stageId && e.stageId !== f.stageId) return false;
    if (f.person && e.authorName !== f.person) return false;
    if (f.deliveries && linesOf(e).length === 0) return false;
    if (f.photos && e.photos.length === 0) return false;
    const haystack = `${e.note} ${e.authorName}`.toLowerCase();
    return words.every((w) => haystack.includes(w));
  });
}

function FilterBar({
  filter,
  onChange,
  stages,
  people,
  count,
}: {
  filter: Filter;
  onChange: (f: Filter) => void;
  stages: Stage[];
  people: string[];
  count: number | null; // entries shown, when filtering
}) {
  const set = (patch: Partial<Filter>) => onChange({ ...filter, ...patch });
  return (
    <View style={{ gap: 8, marginTop: 4 }}>
      <View style={styles.search}>
        <Icon name="search" size={16} color={colors.faint} />
        <TextInput
          value={filter.text}
          onChangeText={(text) => set({ text })}
          placeholder="Search notes"
          placeholderTextColor={colors.faint}
          style={styles.searchInput}
          returnKeyType="search"
          autoCorrect={false}
          accessibilityLabel="Search entries"
        />
        {filter.text !== "" && (
          <Pressable onPress={() => set({ text: "" })} hitSlop={8} accessibilityRole="button" accessibilityLabel="Clear search">
            <Icon name="x" size={16} color={colors.muted} />
          </Pressable>
        )}
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
        <Chip label="Deliveries" icon="truck" on={filter.deliveries} onPress={() => set({ deliveries: !filter.deliveries })} />
        <Chip label="With photos" icon="image" on={filter.photos} onPress={() => set({ photos: !filter.photos })} />
        {stages.map((s) => (
          <Chip key={s.id} label={s.name} on={filter.stageId === s.id} onPress={() => set({ stageId: filter.stageId === s.id ? null : s.id })} />
        ))}
        {people.length > 1 &&
          people.map((p) => (
            <Chip key={p} label={p} icon="user" on={filter.person === p} onPress={() => set({ person: filter.person === p ? null : p })} />
          ))}
      </ScrollView>
      {count !== null && (
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
          <Text style={styles.found}>{count === 1 ? "1 entry" : `${count} entries`}</Text>
          <Pressable onPress={() => onChange(NO_FILTER)} hitSlop={8} accessibilityRole="button">
            <Text style={styles.askText}>Clear filters</Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}

function Chip({ label, icon, on, onPress }: { label: string; icon?: IconName; on: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      style={[styles.chip, on && styles.chipOn]}
    >
      {icon && <Icon name={icon} size={13} color={on ? colors.inkText : colors.muted} />}
      <Text style={[styles.chipText, on && styles.chipTextOn]}>{label}</Text>
    </Pressable>
  );
}

const BADGES = {
  pending: { text: "Waiting to upload", tone: "neutral", icon: "upload-cloud" },
  conflict: { text: "Changed on another device: tap to choose", tone: "danger", icon: "git-merge" },
  failed: { text: "Not saved to the server: tap for details", tone: "danger", icon: "alert-circle" },
} as const;

function EntryCard({
  entry,
  site,
  stage,
  materials,
  onPress,
  onAsk,
}: {
  entry: EntryView;
  site: Site | null;
  stage: string | null;
  materials: Material[];
  onPress?: () => void;
  onAsk?: () => void; // clients: ask the builder about this entry
}) {
  const time = new Date(entry.recordedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const badge = entry.status === "synced" ? null : BADGES[entry.status];
  const [first, ...rest] = entry.photos;
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? "button" : undefined}
      style={({ pressed }) => [styles.card, badge?.tone === "danger" && styles.cardAlert, pressed && { opacity: 0.92 }]}
    >
      {first && (
        <View>
          <Thumb photo={first} style={styles.hero} />
          {rest.length > 0 && (
            <View style={styles.count}>
              <Icon name="image" size={12} color="#FFFFFF" />
              <Text style={styles.countText}>{entry.photos.length}</Text>
            </View>
          )}
        </View>
      )}
      {rest.length > 0 && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.strip}>
          {rest.map((p) => (
            <Thumb key={p.id} photo={p} size={64} />
          ))}
        </ScrollView>
      )}
      <View style={styles.cardBody}>
        {(stage || badge) && (
          <View style={styles.pills}>
            {stage && <Pill label={stage} tone="accent" icon="layers" />}
            {badge && <Pill label={badge.text} tone={badge.tone} icon={badge.icon} />}
          </View>
        )}
        <Text style={styles.note}>{entry.note}</Text>
        {linesOf(entry).length > 0 && (
          <View style={styles.delivered}>
            <Icon name="truck" size={14} color={colors.accent} />
            <Text style={styles.deliveredText}>Delivered: {describeLines(linesOf(entry), materials)}</Text>
          </View>
        )}
        <EvidenceWarnings entry={entry} site={site} />
        <Text style={styles.meta}>
          {entry.authorName} · {time}
          {entry.latitude !== null && entry.accuracyM !== null ? ` · ±${Math.round(entry.accuracyM)} m` : ""}
        </Text>
        {onAsk && (
          <Pressable accessibilityRole="button" onPress={onAsk} hitSlop={8} style={styles.ask}>
            <Icon name="message-circle" size={14} color={colors.accent} />
            <Text style={styles.askText}>Ask about this entry</Text>
          </Pressable>
        )}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  ask: { flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start", paddingTop: 4 },
  askText: { fontSize: 14, fontWeight: "600", color: colors.accent },
  list: { width: "100%", maxWidth: 720, alignSelf: "center" },
  muted: { color: colors.muted, textAlign: "center" },
  board: {
    backgroundColor: colors.ink,
    paddingHorizontal: 20,
    paddingTop: 4,
    paddingBottom: 18,
    gap: 6,
    borderBottomLeftRadius: 24,
    borderBottomRightRadius: 24,
  },
  addressRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  address: { color: colors.inkMuted, fontSize: 14, flexShrink: 1 },
  now: { color: colors.inkMuted, fontSize: 12, fontWeight: "700", letterSpacing: 0.6 },
  stageRow: { flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", gap: 8 },
  stageName: { color: colors.inkText, fontSize: 24, fontWeight: "800", flexShrink: 1 },
  status: { color: colors.inkGood, fontSize: 14, fontWeight: "700" },
  detail: { color: colors.inkMuted, fontSize: 13 },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 10, marginTop: 12 },
  action: {
    flexGrow: 1,
    flexBasis: "30%",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    minHeight: 46,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.inkLine,
  },
  actionText: { color: colors.inkText, fontWeight: "700", fontSize: 15 },
  panels: { paddingHorizontal: 16, paddingTop: 12, gap: 10 },
  day: { fontSize: 15, fontWeight: "800", color: colors.text, marginTop: 18, marginBottom: 8, marginHorizontal: 16 },
  card: { marginHorizontal: 16, marginBottom: 12, backgroundColor: colors.card, borderRadius: radius.lg, overflow: "hidden", ...shadow },
  cardAlert: { borderWidth: 2, borderColor: colors.danger },
  hero: { width: "100%", height: 200, borderRadius: 0 },
  count: {
    position: "absolute",
    right: 10,
    bottom: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: "rgba(0,0,0,0.6)",
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.pill,
  },
  countText: { color: "#FFFFFF", fontSize: 12, fontWeight: "700" },
  strip: { gap: 6, paddingHorizontal: 12, paddingTop: 10 },
  cardBody: { padding: 14, gap: 8 },
  pills: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  note: { fontSize: 16, color: colors.text, lineHeight: 23 },
  meta: { fontSize: 13, color: colors.muted },
  delivered: { flexDirection: "row", alignItems: "flex-start", gap: 6 },
  deliveredText: { flex: 1, fontSize: 14, color: colors.text, fontWeight: "600" },
  search: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: colors.card,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 12,
  },
  searchInput: { flex: 1, fontSize: 16, color: colors.text, paddingVertical: 10 },
  chips: { gap: 8, paddingVertical: 2 },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
  },
  chipOn: { backgroundColor: colors.ink, borderColor: colors.ink },
  chipText: { fontSize: 14, fontWeight: "600", color: colors.text },
  chipTextOn: { color: colors.inkText },
  found: { fontSize: 13, color: colors.muted },
  fab: {
    position: "absolute",
    right: 20,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: colors.accentFill,
    borderRadius: radius.pill,
    paddingHorizontal: 22,
    paddingVertical: 16,
    elevation: 6,
    shadowColor: "#000",
    shadowOpacity: 0.25,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
  },
  fabText: { color: colors.onAccent, fontWeight: "800", fontSize: 16 },
});
