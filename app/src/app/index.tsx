import { router } from "expo-router";
import { useMemo, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useUser } from "../auth";
import { api, errorMessage, isOffline } from "../lib/api";
import { localDate } from "../lib/media";
import { relativeDay } from "../lib/dates";
import { SyncChip } from "../sync-bar";
import { useLocalQuery, useSyncStatus } from "../sync/local";
import { currentStage, progressText, stageProgress } from "../sync/stage-progress";
import { listEntryDays, listProjects, type ProjectListItem } from "../sync/store";
import { requestSync } from "../sync/sync-service";
import { stagesOf } from "../sync/types";
import { Thumb } from "../thumb";
import { Banner, BrandMark, Button, Card, colors, EmptyState, Field, Icon, Pill, ProgressBar, radius, shadow } from "../ui";

export default function ProjectsScreen() {
  const user = useUser();
  const insets = useSafeAreaInsets();
  const projects = useLocalQuery(listProjects, []);
  const days = useLocalQuery(listEntryDays, []);
  const sync = useSyncStatus();
  const [creating, setCreating] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const firm = projects?.find((p) => p.firm)?.firm ?? null;
  const firstLoad = projects?.length === 0 && sync.lastSyncedAt === null && sync.state === "syncing";

  const header = (
    <View>
      <View style={[styles.hero, { paddingTop: insets.top + 12 }]}>
        <View style={styles.heroTop}>
          <View style={styles.brandRow}>
            <BrandMark size={30} />
            <Text style={styles.brand}>Site Log</Text>
          </View>
          <Pressable
            onPress={() => router.push("/account")}
            accessibilityRole="button"
            accessibilityLabel="Account"
            hitSlop={8}
            style={({ pressed }) => [styles.avatar, pressed && { opacity: 0.8 }]}
          >
            <Icon name="user" size={18} color={colors.inkText} />
          </Pressable>
        </View>
        <Text style={styles.greeting}>{`${greeting()}, ${user.name.split(" ")[0]}`}</Text>
        {firm && <Text style={styles.firm}>{firm}</Text>}
        <SyncChip />
      </View>
      <View style={styles.listHead}>
        <Text style={styles.sectionTitle}>Your projects</Text>
        {!creating && (
          <Button title="New project" icon="plus" variant="ghost" onPress={() => setCreating(true)} style={{ paddingHorizontal: 4 }} />
        )}
      </View>
      {creating && <NewProjectForm onDone={() => setCreating(false)} />}
    </View>
  );

  return (
    <FlatList
      data={projects ?? []}
      keyExtractor={(p) => p.id}
      style={{ backgroundColor: colors.bg }}
      contentContainerStyle={styles.list}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          tintColor={colors.accent}
          onRefresh={async () => {
            setRefreshing(true);
            await requestSync();
            setRefreshing(false);
          }}
        />
      }
      ListHeaderComponent={header}
      ListEmptyComponent={
        projects === undefined || firstLoad ? (
          <ActivityIndicator color={colors.accent} style={{ marginTop: 32 }} />
        ) : creating ? undefined : (
          <EmptyState
            icon="home"
            title="Start your first project"
            body="Create a project for a site you run. Joining a firm or someone else's site? Ask them to add you, or enter your firm's code under Account."
            action={<Button title="New project" icon="plus" onPress={() => setCreating(true)} />}
          />
        )
      }
      renderItem={({ item }) => <ProjectCard project={item} days={days ?? []} />}
    />
  );
}

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}

function ProjectCard({ project, days }: { project: ProjectListItem; days: { projectId: string; date: string; stageId: string | null }[] }) {
  const { stage, done, total, line, behind } = useMemo(() => {
    const stages = stagesOf(project);
    const mine = days.filter((d) => d.projectId === project.id);
    const current = currentStage(stages, mine);
    const progress = current ? stageProgress(current, mine, localDate()) : null;
    return {
      stage: current,
      done: stages.filter((s) => s.completedAt).length,
      total: stages.length,
      line: progress ? progressText(progress) : null,
      behind: progress?.kind === "in-progress" && progress.behindBy > 0,
    };
  }, [project, days]);

  const cover = project.coverPhotoId ? { id: project.coverPhotoId, localUri: project.coverLocalUri } : null;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => router.push({ pathname: "/project/[id]", params: { id: project.id } })}
      style={({ pressed }) => [styles.card, pressed && { opacity: 0.92, transform: [{ scale: 0.995 }] }]}
    >
      {cover ? (
        <Thumb photo={cover} style={styles.cover} />
      ) : (
        <View style={[styles.cover, styles.noCover]}>
          <Icon name="image" size={22} color={colors.faint} />
          <Text style={styles.noCoverText}>No photos yet</Text>
        </View>
      )}
      <View style={styles.cardBody}>
        <View style={styles.titleRow}>
          <Text style={styles.cardTitle} numberOfLines={1}>
            {project.name}
          </Text>
          {project.role !== "MANAGER" && <Pill label={ROLE_LABELS[project.role]} />}
        </View>
        {project.address ? (
          <Text style={styles.muted} numberOfLines={1}>
            {project.address}
          </Text>
        ) : null}
        {total > 0 && (
          <View style={{ gap: 6, marginTop: 6 }}>
            <Text style={[styles.stage, behind && { color: colors.warn }]} numberOfLines={1}>
              {stage ? `${stage.name}${line ? ` · ${line.toLowerCase()}` : ""}` : "All stages signed off"}
            </Text>
            <ProgressBar value={done / total} />
          </View>
        )}
        <View style={styles.metaRow}>
          <Text style={styles.meta}>{total > 0 ? `${done} of ${total} stages` : `${project.entryCount} entries`}</Text>
          <Text style={styles.meta}>
            {project.pendingCount > 0
              ? `${project.pendingCount} waiting to upload`
              : project.lastEntryAt
                ? `Logged ${relativeDay(project.lastEntryAt)}`
                : "Nothing logged yet"}
          </Text>
        </View>
      </View>
    </Pressable>
  );
}

// Creating a project needs the server (it decides who's a member), so it's online-only.
function NewProjectForm({ onDone }: { onDone: () => void }) {
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function create() {
    if (!name.trim()) return setError("Give the project a name.");
    setBusy(true);
    setError(null);
    try {
      await api("/projects", { method: "POST", body: { name, address } });
      await requestSync();
      onDone();
    } catch (err) {
      setError(isOffline(err) ? "Creating a project needs a connection. Try again when you're online." : errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card style={{ gap: 12, marginBottom: 12 }}>
      {error && <Banner>{error}</Banner>}
      <Field label="Project name" value={name} onChangeText={setName} placeholder="Riverside Apartments" autoFocus />
      <Field label="Site address (optional)" value={address} onChangeText={setAddress} placeholder="KN 5 Rd, Kigali" />
      <View style={styles.row}>
        <Button title="Cancel" variant="secondary" onPress={onDone} style={{ flex: 1 }} />
        <Button title="Create" onPress={create} loading={busy} style={{ flex: 1 }} />
      </View>
    </Card>
  );
}

const ROLE_LABELS = { MANAGER: "Manager", SUPERVISOR: "Supervisor", CLIENT: "View only" } as const;

const styles = StyleSheet.create({
  list: { paddingBottom: 40, width: "100%", maxWidth: 720, alignSelf: "center" },
  hero: {
    backgroundColor: colors.ink,
    paddingHorizontal: 20,
    paddingBottom: 22,
    gap: 6,
    borderBottomLeftRadius: 24,
    borderBottomRightRadius: 24,
  },
  heroTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 14 },
  brandRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  brand: { color: colors.inkText, fontSize: 17, fontWeight: "800" },
  avatar: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: colors.inkLine,
    alignItems: "center",
    justifyContent: "center",
  },
  greeting: { color: colors.inkText, fontSize: 26, fontWeight: "800" },
  firm: { color: colors.accentBright, fontSize: 15, fontWeight: "700" },
  listHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 4,
    minHeight: 56,
  },
  sectionTitle: { fontSize: 18, fontWeight: "800", color: colors.text },
  card: { marginHorizontal: 16, marginBottom: 14, backgroundColor: colors.card, borderRadius: radius.lg, overflow: "hidden", ...shadow },
  cover: { width: "100%", height: 140, borderRadius: 0 },
  noCover: { alignItems: "center", justifyContent: "center", gap: 6, backgroundColor: colors.sunken, height: 88 },
  noCoverText: { color: colors.muted, fontSize: 13 },
  cardBody: { padding: 16, gap: 2 },
  titleRow: { flexDirection: "row", alignItems: "center", gap: 8, justifyContent: "space-between" },
  cardTitle: { fontSize: 18, fontWeight: "800", color: colors.text, flexShrink: 1 },
  muted: { color: colors.muted, fontSize: 14 },
  stage: { fontSize: 14, fontWeight: "700", color: colors.text },
  metaRow: { flexDirection: "row", justifyContent: "space-between", marginTop: 10, gap: 8 },
  meta: { color: colors.muted, fontSize: 13 },
  row: { flexDirection: "row", gap: 12 },
});
