import { Stack, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { useUser } from "../../../auth";
import { api, errorMessage, isOffline } from "../../../lib/api";
import { aboutText, whenShort, type Query, type QueryPerson } from "../../../lib/queries";
import { useRemote } from "../../../lib/use-remote";
import { useLocalQuery } from "../../../sync/local";
import { getProject } from "../../../sync/store";
import { Banner, Button, Card, Centered, colors, Field, Pill, radius } from "../../../ui";

// One query and its replies. Anyone on the project replies; the person who asked or a
// manager marks it resolved, and a later reply opens it again.
export default function QueryScreen() {
  const { id: projectId, queryId } = useLocalSearchParams<{ id: string; queryId: string }>();
  const user = useUser();
  const project = useLocalQuery((db) => getProject(db, projectId), [projectId]);
  const fetchQuery = useCallback(() => api<{ query: Query }>(`/projects/${projectId}/queries/${queryId}`), [projectId, queryId]);
  const { data, error, reload, setData } = useRemote(fetchQuery, "This query needs a connection. Pull down to try again.");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const query = data?.query;
  if (!query) {
    return <Centered>{error ? <Banner kind="warn">{error}</Banner> : <Text style={styles.small}>Loading…</Text>}</Centered>;
  }
  const canResolve = !query.resolvedAt && (project?.role === "MANAGER" || query.author.id === user.id);
  const about = aboutText(query);

  async function act(path: string, body?: unknown) {
    setBusy(true);
    setActionError(null);
    try {
      setData(await api<{ query: Query }>(`/projects/${projectId}/queries/${queryId}${path}`, { method: "POST", body }));
      return true;
    } catch (err) {
      setActionError(isOffline(err) ? "This needs a connection." : errorMessage(err));
      return false;
    } finally {
      setBusy(false);
    }
  }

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
      <Stack.Screen options={{ title: "Query" }} />
      <View style={styles.head}>
        <Pill
          label={query.resolvedAt ? `Resolved by ${query.resolvedBy?.name ?? "someone"}` : "Open"}
          tone={query.resolvedAt ? "success" : "warn"}
          icon={query.resolvedAt ? "check" : "help-circle"}
        />
        {about && <Text style={styles.about}>{about}</Text>}
        {query.entry && <Text style={styles.small} numberOfLines={2}>{`“${query.entry.note}”${query.entry.deleted ? " (entry since deleted)" : ""}`}</Text>}
      </View>

      <Message who={query.author} at={query.createdAt} body={query.body} mine={query.author.id === user.id} />
      {query.replies.map((r) => (
        <Message key={r.id} who={r.author} at={r.createdAt} body={r.body} mine={r.author.id === user.id} />
      ))}

      {actionError && <Banner>{actionError}</Banner>}
      <Card>
        <Field
          label={query.resolvedAt ? "Reply (opens the query again)" : "Reply"}
          value={text}
          onChangeText={setText}
          multiline
          maxLength={2000}
          style={styles.multiline}
        />
        <Button
          title="Send reply"
          icon="send"
          loading={busy}
          disabled={!text.trim()}
          onPress={async () => {
            if (await act("/replies", { body: text })) setText("");
          }}
        />
        {canResolve && <Button title="Mark resolved" icon="check" variant="secondary" disabled={busy} onPress={() => act("/resolve")} />}
      </Card>
    </ScrollView>
  );
}

// A message, labelled with who wrote it: the client, or someone from the builder's side.
function Message({ who, at, body, mine }: { who: QueryPerson; at: string; body: string; mine: boolean }) {
  return (
    <View style={[styles.bubble, who.isClient ? styles.client : styles.builder, mine && styles.mine]}>
      <Text style={styles.who}>{`${mine ? "You" : who.name} · ${who.isClient ? "client" : "builder"} · ${whenShort(at)}`}</Text>
      <Text style={styles.body} selectable>
        {body}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { padding: 16, gap: 12, width: "100%", maxWidth: 640, alignSelf: "center" },
  head: { gap: 6 },
  about: { fontSize: 14, fontWeight: "600", color: colors.accent },
  small: { fontSize: 13, color: colors.muted },
  bubble: { padding: 12, borderRadius: radius.md, gap: 4, maxWidth: "92%" },
  client: { backgroundColor: colors.card, alignSelf: "flex-start", borderWidth: 1, borderColor: colors.border },
  builder: { backgroundColor: colors.accentBg, alignSelf: "flex-end" },
  mine: { borderWidth: 1, borderColor: colors.accentFill },
  who: { fontSize: 12, fontWeight: "600", color: colors.muted },
  body: { fontSize: 15, color: colors.text, lineHeight: 21 },
  multiline: { minHeight: 80, paddingTop: 12, textAlignVertical: "top" },
});
