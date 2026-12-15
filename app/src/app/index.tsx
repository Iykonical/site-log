import { useMutation, useQueryClient } from "@tanstack/react-query";
import { router, Stack } from "expo-router";
import { useState } from "react";
import { ActivityIndicator, FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import { useAuth, useUser } from "../auth";
import { api, errorMessage, isOffline } from "../lib/api";
import { projectsKey, useProjects } from "../lib/queries";
import type { ProjectSummary } from "../lib/types";
import { Banner, Button, colors, Field } from "../ui";

export default function ProjectsScreen() {
  const { logout } = useAuth();
  const user = useUser();
  const projects = useProjects();
  const [creating, setCreating] = useState(false);

  return (
    <>
      <Stack.Screen
        options={{
          headerRight: () => (
            <Pressable onPress={logout} accessibilityRole="button" hitSlop={8}>
              <Text style={styles.headerLink}>Log out</Text>
            </Pressable>
          ),
        }}
      />
      <FlatList
        data={projects.data ?? []}
        keyExtractor={(p) => p.id}
        contentContainerStyle={styles.list}
        refreshControl={<RefreshControl refreshing={projects.isRefetching} onRefresh={() => void projects.refetch()} />}
        ListHeaderComponent={
          <View style={styles.header}>
            <Text style={styles.greeting}>Hi {user.name.split(" ")[0]}</Text>
            {projects.error && (
              <Banner kind={isOffline(projects.error) ? "info" : "error"}>
                {isOffline(projects.error) ? "You're offline. Pull down to try again." : errorMessage(projects.error)}
              </Banner>
            )}
            {creating ? (
              <NewProjectForm onDone={() => setCreating(false)} />
            ) : (
              <Button title="+ New project" variant="secondary" onPress={() => setCreating(true)} />
            )}
          </View>
        }
        ListEmptyComponent={
          projects.isPending ? (
            <ActivityIndicator color={colors.accent} style={{ marginTop: 32 }} />
          ) : projects.data ? (
            <Text style={styles.empty}>No projects yet. Create one, or ask a manager to add you to theirs.</Text>
          ) : undefined
        }
        renderItem={({ item }) => <ProjectRow project={item} />}
      />
    </>
  );
}

function ProjectRow({ project }: { project: ProjectSummary }) {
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
        {project.role === "MANAGER" ? "Manager" : "Supervisor"}
      </Text>
    </Pressable>
  );
}

function NewProjectForm({ onDone }: { onDone: () => void }) {
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const create = useMutation({
    mutationFn: () => api("/projects", { method: "POST", body: { name, address } }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: projectsKey });
      onDone();
    },
  });

  return (
    <View style={[styles.card, { gap: 12 }]}>
      {create.error && <Banner>{errorMessage(create.error)}</Banner>}
      <Field label="Project name" value={name} onChangeText={setName} placeholder="Riverside Apartments" autoFocus />
      <Field label="Site address (optional)" value={address} onChangeText={setAddress} placeholder="KN 5 Rd, Kigali" />
      <View style={styles.row}>
        <Button title="Cancel" variant="secondary" onPress={onDone} style={{ flex: 1 }} />
        <Button
          title="Create"
          onPress={() => create.mutate()}
          loading={create.isPending}
          disabled={!name.trim()}
          style={{ flex: 1 }}
        />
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
