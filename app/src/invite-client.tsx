import { useState } from "react";
import { Pressable, Share, StyleSheet, Text, View } from "react-native";
import { api, isOffline } from "./lib/api";
import { API_URL } from "./lib/config";
import type { ProjectRow } from "./sync/types";
import { Banner, Button, colors } from "./ui";

type InviteResponse = { invite: { path: string; expiresAt: string } };

// Managers create a one-time link that gives a client read-only access to this
// project, then send it however they already talk to the client (usually WhatsApp).
export function InviteClient({ project }: { project: ProjectRow }) {
  const [open, setOpen] = useState(false);
  const [link, setLink] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (project.role !== "MANAGER") return null;

  if (!open) {
    return (
      <Pressable
        onPress={() => setOpen(true)}
        accessibilityRole="button"
        hitSlop={8}
      >
        <Text style={styles.link}>Invite a client to follow this project</Text>
      </Pressable>
    );
  }

  const message = (url: string) =>
    `Follow the progress of ${project.name} on Site Log: photos, notes and where each was logged.\n${url}\n` +
    "The link works once and expires in 7 days.";

  async function create() {
    setBusy(true);
    setError(null);
    try {
      const { invite } = await api<InviteResponse>(
        `/projects/${project.id}/invites`,
        { method: "POST" },
      );
      const url = `${API_URL}${invite.path}`;
      setLink(url);
      await share(url);
    } catch (err) {
      setError(
        isOffline(err)
          ? "Creating an invite needs a connection."
          : err instanceof Error
            ? err.message
            : "Couldn't create the invite.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function share(url: string) {
    try {
      await Share.share({ message: message(url) });
    } catch {
      // No share sheet (e.g. a desktop browser): the link is shown below to copy.
    }
  }

  return (
    <View style={styles.panel}>
      <Text style={styles.title}>Invite a client</Text>
      <Text style={styles.muted}>
        {
          "They'll see every entry, photo, warning and edit on this project, and can download reports. They can't change anything."
        }
      </Text>
      {error && <Banner>{error}</Banner>}
      {link ? (
        <>
          <Text selectable style={styles.linkText}>
            {link}
          </Text>
          <Text style={styles.muted}>
            Works for one person, once, for 7 days. Create a new link for each
            client.
          </Text>
          <Button title="Share the link again" onPress={() => share(link)} />
          <Button
            title="Create another link"
            variant="secondary"
            onPress={create}
            disabled={busy}
          />
        </>
      ) : (
        <Button
          title={busy ? "Creating link…" : "Create invite link"}
          onPress={create}
          disabled={busy}
        />
      )}
      <Button
        title="Close"
        variant="secondary"
        onPress={() => {
          setOpen(false);
          setLink(null);
          setError(null);
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  link: { color: colors.accent, fontWeight: "600", fontSize: 13 },
  panel: {
    backgroundColor: colors.card,
    borderRadius: 12,
    padding: 16,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 10,
  },
  title: { fontSize: 15, fontWeight: "700", color: colors.text },
  muted: { color: colors.muted, fontSize: 13 },
  linkText: {
    color: colors.text,
    fontSize: 13,
    backgroundColor: colors.bg,
    padding: 8,
    borderRadius: 6,
  },
});
