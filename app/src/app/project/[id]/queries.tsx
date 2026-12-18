import { router, Stack, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { api, errorMessage, isOffline } from "../../../lib/api";
import { aboutText, whenShort, type Query } from "../../../lib/queries";
import { useRemote } from "../../../lib/use-remote";
import { useLocalQuery } from "../../../sync/local";
import { getProject } from "../../../sync/store";
import { stagesOf } from "../../../sync/types";
import { Banner, Button, Card, colors, EmptyState, Field, Icon, Pill } from "../../../ui";

// A project's queries: what clients asked the builder, open ones first. Clients ask
// here, optionally about a stage or an entry (opened from that stage or entry).
export default function QueriesScreen() {
  const { id: projectId, stageId, entryId, entryDate } = useLocalSearchParams<{
    id: string;
    stageId?: string;
    entryId?: string;
    entryDate?: string;
  }>();
  const project = useLocalQuery((db) => getProject(db, projectId), [projectId]);
  const fetchQueries = useCallback(() => api<{ queries: Query[]; open: number }>(`/projects/${projectId}/queries`), [projectId]);
  const { data, error, reload } = useRemote(fetchQueries, "Queries need a connection. Pull down to try again.");
  // Again on coming back from a thread: a reply or resolve there changes this list.
  useFocusEffect(
    useCallback(() => {
      reload();
    }, [reload]),
  );
  const [refreshing, setRefreshing] = useState(false);
  const isClient = project?.role === "CLIENT";
  const stage = stageId && project ? stagesOf(project).find((s) => s.id === stageId) : undefined;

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
      <Stack.Screen options={{ title: "Queries" }} />
      {isClient && (
        <Ask
          projectId={projectId}
          about={stage ? { stageId: stage.id, label: `About ${stage.name}` } : entryId ? { entryId, label: `About the entry of ${entryDate ?? "that day"}` } : null}
          onAsked={reload}
        />
      )}
      {error && <Banner kind="warn">{error}</Banner>}
      {data && data.queries.length === 0 && (
        <EmptyState
          icon="message-circle"
          title="No queries yet"
          body={
            isClient
              ? "Ask the builder anything about the build. They get an email and answer here, so the whole conversation stays on record."
              : "When a client asks about the build, it shows up here and you get an email. Answers you give here are emailed to them."
          }
        />
      )}
      {data?.queries.map((q) => (
        <QueryCard key={q.id} query={q} onPress={() => router.push({ pathname: "/project/[id]/query", params: { id: projectId, queryId: q.id } })} />
      ))}
    </ScrollView>
  );
}

function Ask({
  projectId,
  about,
  onAsked,
}: {
  projectId: string;
  about: { stageId?: string; entryId?: string; label: string } | null;
  onAsked: () => Promise<void>;
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  async function send() {
    if (!text.trim()) return setError("Write your question first.");
    setBusy(true);
    setError(null);
    try {
      await api(`/projects/${projectId}/queries`, {
        method: "POST",
        body: { body: text, stageId: about?.stageId ?? null, entryId: about?.entryId ?? null },
      });
      setText("");
      setSent(true);
      await onAsked();
    } catch (err) {
      setError(isOffline(err) ? "Sending a query needs a connection." : errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <Text style={styles.heading}>Ask the builder</Text>
      {about && <Pill label={about.label} tone="accent" icon="corner-down-right" />}
      {error && <Banner>{error}</Banner>}
      {sent && !error && <Banner kind="success">{"Sent. The builder got an email, and you'll get one when they answer."}</Banner>}
      <Field
        label="Your question"
        value={text}
        onChangeText={(v) => {
          setText(v);
          setSent(false);
        }}
        multiline
        maxLength={2000}
        placeholder="e.g. Why is the slab thinner on the east side?"
        style={styles.multiline}
      />
      <Button title="Send query" icon="send" onPress={send} loading={busy} />
    </Card>
  );
}

function QueryCard({ query, onPress }: { query: Query; onPress: () => void }) {
  const about = aboutText(query);
  const last = query.replies.at(-1);
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [pressed && { opacity: 0.85 }]}>
      <Card>
        <View style={styles.cardHead}>
          <Pill label={query.resolvedAt ? "Resolved" : "Open"} tone={query.resolvedAt ? "success" : "warn"} icon={query.resolvedAt ? "check" : "help-circle"} />
          <Text style={styles.small}>{whenShort(query.lastActivity)}</Text>
        </View>
        {about && <Text style={styles.about}>{about}</Text>}
        <Text style={styles.body} numberOfLines={3}>
          {query.body}
        </Text>
        <View style={styles.cardFoot}>
          <Icon name="message-circle" size={14} color={colors.muted} />
          <Text style={styles.small}>
            {last
              ? `${query.replies.length} ${query.replies.length === 1 ? "reply" : "replies"} · last from ${last.author.name}`
              : `Asked by ${query.author.name} · no reply yet`}
          </Text>
        </View>
      </Card>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  page: { padding: 16, gap: 12, width: "100%", maxWidth: 640, alignSelf: "center" },
  heading: { fontSize: 16, fontWeight: "700", color: colors.text },
  multiline: { minHeight: 96, paddingTop: 12, textAlignVertical: "top" },
  cardHead: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  cardFoot: { flexDirection: "row", gap: 6, alignItems: "center" },
  about: { fontSize: 13, fontWeight: "600", color: colors.accent },
  body: { fontSize: 15, color: colors.text, lineHeight: 21 },
  small: { fontSize: 13, color: colors.muted },
});
