import { useCallback, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { api, errorMessage, isOffline } from "./lib/api";
import { useRemote } from "./lib/use-remote";
import type { ProjectRow } from "./sync/types";
import { Banner, Button, Card, colors, confirm, Field, Row, shadow } from "./ui";
import { isPlanLimit } from "./lib/plan";
import { SeePlans } from "./see-plans";

type PendingInvite = { id: string; name: string; email: string; expiresAt: string; invitedBy: string };

// Managers add a client by name and email. Site Log emails the client a one-time code;
// the manager never handles the code, so invites travel only by email.
export function InviteClient({ project }: { project: ProjectRow }) {
  const [open, setOpen] = useState(false);
  if (project.role !== "MANAGER") return null;
  if (!open) {
    return (
      <Card style={styles.rowCard}>
        <Row icon="user-plus" title="Add a client" detail="We email them a code to follow the build" onPress={() => setOpen(true)} />
      </Card>
    );
  }
  return <AddClient projectId={project.id} onClose={() => setOpen(false)} />;
}

function AddClient({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const fetchInvites = useCallback(() => api<{ invites: PendingInvite[] }>(`/projects/${projectId}/invites`), [projectId]);
  const pending = useRemote(fetchInvites, "Invites need a connection.");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [limited, setLimited] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);

  async function send() {
    if (!name.trim() || !email.trim()) return setError("Enter the client's name and email.");
    setBusy(true);
    setError(null);
    setLimited(false);
    setSentTo(null);
    try {
      const res = await api<{ invite: PendingInvite; invites: PendingInvite[] }>(`/projects/${projectId}/invites`, {
        method: "POST",
        body: { name, email },
      });
      pending.setData({ invites: res.invites });
      setSentTo(res.invite.email);
      setName("");
      setEmail("");
    } catch (err) {
      setError(isOffline(err) ? "Adding a client needs a connection." : errorMessage(err));
      setLimited(isPlanLimit(err));
    } finally {
      setBusy(false);
    }
  }

  async function cancel(invite: PendingInvite) {
    if (!(await confirm("Cancel this invite?", `The code sent to ${invite.email} will stop working.`, "Cancel invite"))) return;
    try {
      await api(`/projects/${projectId}/invites/${invite.id}`, { method: "DELETE" });
      await pending.reload();
    } catch (err) {
      setError(isOffline(err) ? "Cancelling needs a connection." : errorMessage(err));
    }
  }

  return (
    <View style={styles.panel}>
      <Text style={styles.title}>Add a client</Text>
      <Text style={styles.muted}>
        {"We email them a code that works once, for 7 days, and only for that email. They'll see every entry, photo and stage, can ask you questions and approve stages, but can't change anything."}
      </Text>
      {error && <Banner>{error}</Banner>}
      {limited && <SeePlans />}
      {sentTo && <Banner kind="success">{`Invite emailed to ${sentTo}.`}</Banner>}
      <Field label="Client's name" value={name} onChangeText={setName} autoComplete="off" placeholder="Chidi Okafor" />
      <Field
        label="Client's email"
        value={email}
        onChangeText={setEmail}
        autoCapitalize="none"
        autoComplete="off"
        keyboardType="email-address"
        placeholder="chidi@example.com"
        onSubmitEditing={send}
      />
      <Button title="Email the invite" icon="mail" onPress={send} loading={busy} />

      {pending.data && pending.data.invites.length > 0 && (
        <View style={styles.pending}>
          <Text style={styles.subtitle}>Waiting to join</Text>
          {pending.data.invites.map((i) => (
            <View key={i.id} style={styles.inviteRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.inviteName}>{i.name || i.email}</Text>
                <Text style={styles.muted}>{`${i.email} · expires ${new Date(i.expiresAt).toLocaleDateString([], { day: "numeric", month: "short" })}`}</Text>
              </View>
              <Button title="Cancel" variant="ghost" onPress={() => cancel(i)} />
            </View>
          ))}
          <Text style={styles.muted}>To send a new code, add the same email again: the old code stops working.</Text>
        </View>
      )}
      <Button title="Close" variant="secondary" onPress={onClose} />
    </View>
  );
}

const styles = StyleSheet.create({
  rowCard: { padding: 0, overflow: "hidden" },
  panel: { backgroundColor: colors.card, borderRadius: 16, padding: 16, gap: 10, ...shadow },
  title: { fontSize: 15, fontWeight: "700", color: colors.text },
  subtitle: { fontSize: 14, fontWeight: "700", color: colors.text },
  muted: { color: colors.muted, fontSize: 13, lineHeight: 18 },
  pending: { gap: 8, marginTop: 4 },
  inviteRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  inviteName: { fontSize: 15, fontWeight: "600", color: colors.text },
});
