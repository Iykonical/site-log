import { router, useFocusEffect } from "expo-router";
import { setStatusBarStyle } from "expo-status-bar";
import { useCallback, useMemo, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useAuth, useUser, type Welcome } from "../auth";
import { api, errorMessage, isOffline } from "../lib/api";
import { localDate } from "../lib/media";
import { relativeDay } from "../lib/dates";
import { FIRM_ROLES } from "../lib/firm";
import type { Firm } from "../lib/types";
import { useRemote } from "../lib/use-remote";
import { SyncChip } from "../sync-bar";
import { useLocalQuery, useSyncStatus } from "../sync/local";
import { currentStage, progressText, stageProgress } from "../sync/stage-progress";
import { listEntryDays, listProjects, type ProjectListItem } from "../sync/store";
import { requestSync } from "../sync/sync-service";
import { stagesOf } from "../sync/types";
import { Thumb } from "../thumb";
import { Banner, BrandMark, Button, Card, colors, EmptyState, Field, Icon, Pill, ProgressBar, radius, shadow } from "../ui";
import { isPlanLimit } from "../lib/plan";
import { SeePlans } from "../see-plans";

export default function ProjectsScreen() {
  const user = useUser();
  const insets = useSafeAreaInsets();
  const projects = useLocalQuery(listProjects, []);
  const days = useLocalQuery(listEntryDays, []);
  const sync = useSyncStatus();
  const [creating, setCreating] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const { welcome, clearWelcome } = useAuth();
  // The dark header runs under the status bar: light icons here, dark again elsewhere.
  useFocusEffect(
    useCallback(() => {
      setStatusBarStyle("light");
      return () => setStatusBarStyle("dark");
    }, []),
  );
  // The firm from the server, so staff with no projects yet still see it; offline, the
  // name stored with the projects.
  const fetchFirm = useCallback(() => api<{ firm: Firm | null }>("/firms/mine"), []);
  const myFirm = useRemote(fetchFirm, "").data?.firm;
  const firm = myFirm?.name ?? projects?.find((p) => p.firm)?.firm ?? null;
  // Someone who only follows builds: no firm, and a client on every project they have.
  const isClient = !myFirm && !!projects?.length && projects.every((p) => p.role === "CLIENT");
  // Supervisors in a firm log on the firm's projects; they don't create their own.
  const canCreate = !isClient && myFirm?.role !== "SUPERVISOR";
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
      {welcome && <WelcomeNote welcome={welcome} onDismiss={clearWelcome} />}
      <View style={styles.listHead}>
        <Text style={styles.sectionTitle}>Your projects</Text>
        {!creating && canCreate && (
          <Button title="New project" icon="plus" variant="ghost" onPress={() => setCreating(true)} style={{ paddingHorizontal: 4 }} />
        )}
        {isClient && (
          <Button title="Add a project" icon="key" variant="ghost" onPress={() => router.push("/add-code")} style={{ paddingHorizontal: 4 }} />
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
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets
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
          <NoProjects firm={myFirm ?? null} onCreate={() => setCreating(true)} />
        )
      }
      renderItem={({ item }) => <ProjectCard project={item} days={days ?? []} />}
    />
  );
}

// Once, after signing up: how the firm step chosen on the welcome screen went, or the
// project a client just joined.
function WelcomeNote({ welcome, onDismiss }: { welcome: Welcome; onDismiss: () => void }) {
  const { firm, setupError, clientProject } = welcome;
  const text = clientProject
    ? `You're following ${clientProject}. Every photo, note and stage your builder logs shows up here. Questions go to the builder from the project, and they're answered by email and in the app.`
    : setupError
    ? `Your account is ready, but you're not in the firm yet: ${setupError} Enter a new code under Account.`
    : firm?.role === "OWNER"
      ? `${firm.name} is set up and you're its owner. Next, invite your staff and create your sites.`
      : firm
        ? `You've joined ${firm.name} as ${FIRM_ROLES[firm.role]}.`
        : "";
  return (
    <View style={styles.welcome}>
      <Banner kind={setupError ? "warn" : "success"}>{text}</Banner>
      <View style={styles.welcomeActions}>
        {setupError && <Button title="Enter a code" variant="secondary" onPress={() => router.push("/account")} />}
        <Button title="OK" variant="ghost" onPress={onDismiss} />
      </View>
    </View>
  );
}

const openStaff = (firm: Firm) =>
  router.push({ pathname: "/firm", params: { id: firm.id, name: firm.name, role: firm.role } });

// What to do next when there are no projects, by where the person stands.
function NoProjects({ firm, onCreate }: { firm: Firm | null; onCreate: () => void }) {
  if (firm?.role === "SUPERVISOR") {
    return (
      <EmptyState
        icon="clock"
        title="Waiting for your first site"
        body={`An owner or admin of ${firm.name} will add you to the sites you work on. Pull down to refresh.`}
      />
    );
  }
  if (firm) {
    return (
      <EmptyState
        icon="home"
        title="Create your firm's first project"
        body={`Projects you create belong to ${firm.name}, so the firm's owner and admins can see them.`}
        action={
          <View style={styles.emptyActions}>
            <Button title="New project" icon="plus" onPress={onCreate} />
            {(firm.role === "OWNER" || firm.role === "ADMIN") && (
              <Button title="Invite staff" icon="users" variant="secondary" onPress={() => openStaff(firm)} />
            )}
          </View>
        }
      />
    );
  }
  return (
    <EmptyState
      icon="home"
      title="Start your first project"
      body="Create a project for a site you run. Working for a building firm? Join it with your invite code first, so your sites belong to the firm."
      action={
        <View style={styles.emptyActions}>
          <Button title="New project" icon="plus" onPress={onCreate} />
          <Button title="Join or set up a firm" icon="briefcase" variant="secondary" onPress={() => router.push("/account")} />
        </View>
      }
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
  const [limited, setLimited] = useState(false);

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
      setLimited(isPlanLimit(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card style={{ gap: 12, marginBottom: 12 }}>
      {error && <Banner>{error}</Banner>}
      {limited && <SeePlans />}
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
  welcome: { paddingHorizontal: 16, paddingTop: 16, gap: 8 },
  welcomeActions: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  emptyActions: { gap: 10, alignSelf: "stretch" },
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
