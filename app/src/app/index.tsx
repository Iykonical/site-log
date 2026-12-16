import { router, Stack } from "expo-router";
import { useState } from "react";
import { ActivityIndicator, FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import { useAuth, useUser } from "../auth";
import { api, errorMessage, isOffline } from "../lib/api";
import { SyncBar } from "../sync-bar";
import { useDb, useLocalQuery, useSyncStatus } from "../sync/local";
import { deleteAllPhotoFiles } from "../sync/photo-files";
import { listProjects, pendingChangeCount, wipeLocalData } from "../sync/store";
import { requestSync, stopSync } from "../sync/sync-service";
import { Banner, Button, colors, confirm, Field } from "../ui";

type ProjectItem = Awaited<ReturnType<typeof listProjects>>[number];

export default function ProjectsScreen() {
  const { logout } = useAuth();
  const user = useUser();
  const db = useDb();
  const projects = useLocalQuery(listProjects, []);
  const sync = useSyncStatus();
  const [creating, setCreating] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  async function onLogout() {
    await requestSync(); // last chance to upload
    const unsent = await pendingChangeCount(db);
    if (
      unsent > 0 &&
      !(await confirm(
        "Log out?",
        `${unsent} ${unsent === 1 ? "entry hasn't" : "entries haven't"} reached the server yet. Logging out deletes ${unsent === 1 ? "it" : "them"} from this phone.`,
        "Log out anyway",
      ))
    ) {
      return;
    }
    stopSync();
    await wipeLocalData(db);
    deleteAllPhotoFiles();
    await logout();
  }

  const firstLoad = projects?.length === 0 && sync.lastSyncedAt === null && sync.state === "syncing";

  return (
    <>
      <Stack.Screen
        options={{
          headerRight: () => (
            <Pressable onPress={onLogout} accessibilityRole="button" hitSlop={8}>
              <Text style={styles.headerLink}>Log out</Text>
            </Pressable>
          ),
        }}
      />
      <FlatList
        data={projects ?? []}
        keyExtractor={(p) => p.id}
        contentContainerStyle={styles.list}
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
          <View style={styles.header}>
            <Text style={styles.greeting}>Hi {user.name.split(" ")[0]}</Text>
            <SyncBar />
            {creating ? (
              <NewProjectForm onDone={() => setCreating(false)} />
            ) : (
              <Button title="+ New project" variant="secondary" onPress={() => setCreating(true)} />
            )}
          </View>
        }
        ListEmptyComponent={
          projects === undefined || firstLoad ? (
            <ActivityIndicator color={colors.accent} style={{ marginTop: 32 }} />
          ) : (
            <Text style={styles.empty}>No projects yet. Create one, or ask a manager to add you to theirs.</Text>
          )
        }
        renderItem={({ item }) => <ProjectRow project={item} />}
      />
    </>
  );
}

function ProjectRow({ project }: { project: ProjectItem }) {
  return (
    <Pressable
      accessibilityRole="button"
      style={({ pressed }) => [styles.card, pressed && { opacity: 0.8 }]}
      onPress={() => router.push({ pathname: "/project/[id]", params: { id: project.id } })}
    >
      <Text style={styles.cardTitle}>{project.name}</Text>
      {project.address ? <Text style={styles.muted}>{project.address}</Text> : null}
      <Text style={styles.meta}>
        {project.entryCount} {project.entryCount === 1 ? "entry" : "entries"} ·{" "}
        {ROLE_LABELS[project.role]}
        {project.pendingCount > 0 ? ` · ${project.pendingCount} waiting to upload` : ""}
      </Text>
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
    <View style={[styles.card, { gap: 12 }]}>
      {error && <Banner>{error}</Banner>}
      <Field label="Project name" value={name} onChangeText={setName} placeholder="Riverside Apartments" autoFocus />
      <Field label="Site address (optional)" value={address} onChangeText={setAddress} placeholder="KN 5 Rd, Kigali" />
      <View style={styles.row}>
        <Button title="Cancel" variant="secondary" onPress={onDone} style={{ flex: 1 }} />
        <Button title="Create" onPress={create} loading={busy} disabled={!name.trim()} style={{ flex: 1 }} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  list: { padding: 16, gap: 12, width: "100%", maxWidth: 720, alignSelf: "center" },
  header: { gap: 12, marginBottom: 4 },
  greeting: { fontSize: 24, fontWeight: "700", color: colors.text },
  headerLink: { color: colors.accent, fontWeight: "600", fontSize: 16, paddingHorizontal: 8 },
  card: { backgroundColor: colors.card, borderRadius: 12, padding: 16, borderWidth: 1, borderColor: colors.border, gap: 4 },
  cardTitle: { fontSize: 17, fontWeight: "700", color: colors.text },
  muted: { color: colors.muted },
  meta: { color: colors.muted, fontSize: 13, marginTop: 4 },
  empty: { color: colors.muted, textAlign: "center", marginTop: 32, paddingHorizontal: 24 },
  row: { flexDirection: "row", gap: 12 },
});

const ROLE_LABELS = { MANAGER: "Manager", SUPERVISOR: "Supervisor", CLIENT: "Client (view only)" } as const;
