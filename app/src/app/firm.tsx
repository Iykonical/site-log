import { router, Stack, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, Share, StyleSheet, Text, View } from "react-native";
import { useUser } from "../auth";
import { IS_WEB } from "../lib/config";
import { api, errorMessage } from "../lib/api";
import { FIRM_ROLES } from "../lib/firm";
import type { FirmRole } from "../lib/types";
import { useRemote } from "../lib/use-remote";
import { requestSync } from "../sync/sync-service";
import { Banner, Button, Card, colors, confirm, Field, Icon, Pill, SectionTitle } from "../ui";
import { isPlanLimit } from "../lib/plan";
import { SeePlans } from "../see-plans";

type StaffMember = {
  id: string;
  name: string;
  email: string;
  role: FirmRole;
  projects: { id: string; name: string }[];
};
type Invite = { id: string; role: FirmRole; expiresAt: string; createdBy: string };
type Staff = { staff: StaffMember[]; invites: Invite[]; projects: { id: string; name: string }[] };
type NewInvite = { code: string; role: FirmRole; expiresAt: string };

const shortDate = (iso: string) => new Date(iso).toLocaleDateString([], { day: "numeric", month: "short" });

// The firm's staff, for its owner and admins: invite people by code, choose who works
// on which project, change roles, remove people. Needs a connection.
export default function FirmScreen() {
  const { id, name, role } = useLocalSearchParams<{ id: string; name: string; role: FirmRole }>();
  const fetcher = useCallback(() => api<Staff>(`/firms/${id}/staff`), [id]);
  const { data, error, reload: load } = useRemote(fetcher, "You're offline. Staff settings need a connection.");
  const [refreshing, setRefreshing] = useState(false);

  return (
    <ScrollView
      contentContainerStyle={styles.page}
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={async () => {
            setRefreshing(true);
            await load();
            setRefreshing(false);
          }}
        />
      }
    >
      <Stack.Screen options={{ title: name ?? "Staff" }} />
      {error && <Banner kind="info">{error}</Banner>}
      <InviteStaff firmId={id} isOwner={role === "OWNER"} onCreated={load} />
      {!data && !error && <ActivityIndicator color={colors.accent} />}
      {data && (
        <>
          {data.invites.length > 0 && (
            <>
              <SectionTitle>Waiting to join</SectionTitle>
              {data.invites.map((i) => (
                <OpenInvite key={i.id} firmId={id} invite={i} onChange={load} />
              ))}
            </>
          )}
          <SectionTitle>{`Staff (${data.staff.length})`}</SectionTitle>
          {data.staff.map((m) => (
            <Member key={m.id} firmId={id} member={m} myRole={role} projects={data.projects} onChange={load} />
          ))}
        </>
      )}
    </ScrollView>
  );
}

function InviteStaff({ firmId, isOwner, onCreated }: { firmId: string; isOwner: boolean; onCreated: () => void }) {
  const roles: FirmRole[] = isOwner ? ["SUPERVISOR", "MANAGER", "ADMIN"] : ["SUPERVISOR", "MANAGER"];
  const [role, setRole] = useState<FirmRole>("SUPERVISOR");
  const [invite, setInvite] = useState<NewInvite | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [limited, setLimited] = useState(false);

  async function create() {
    setBusy(true);
    setError(null);
    setLimited(false);
    try {
      const res = await api<{ invite: NewInvite }>(`/firms/${firmId}/invites`, { method: "POST", body: { role } });
      setInvite(res.invite);
      onCreated();
    } catch (err) {
      setError(errorMessage(err));
      setLimited(isPlanLimit(err));
    } finally {
      setBusy(false);
    }
  }

  // The office web app has no share sheet on most desktops: it copies the message instead.
  const [copied, setCopied] = useState<"no" | "yes" | "failed">("no");
  const message = (i: NewInvite) =>
    `Join our firm on Site Log as ${FIRM_ROLES[i.role].toLowerCase()}. Install Site Log, create an account, then go to Account › Join with a code and enter: ${i.code}\n\nThe code works once and expires on ${shortDate(i.expiresAt)}.`;

  if (invite) {
    return (
      <Card style={styles.inviteCard}>
        <Text style={styles.inviteLabel}>{`Invite code for a ${FIRM_ROLES[invite.role].toLowerCase()}`}</Text>
        <Text style={styles.code} selectable>
          {invite.code}
        </Text>
        <Text style={styles.inviteMuted}>
          {`Works once, until ${shortDate(invite.expiresAt)}. Send it only to the person joining: anyone with it can join your firm. It won't be shown again.`}
        </Text>
        {IS_WEB ? (
          <Button
            title={
              copied === "yes"
                ? "Copied: paste it into an email or message"
                : copied === "failed"
                  ? "This browser blocked copying: select the code above"
                  : "Copy the invite message"
            }
            icon={copied === "yes" ? "check" : "copy"}
            onPress={() =>
              navigator.clipboard.writeText(message(invite)).then(
                () => setCopied("yes"),
                () => setCopied("failed"),
              )
            }
          />
        ) : (
          <Button title="Share the code" icon="share-2" onPress={() => Share.share({ message: message(invite) }).catch(() => {})} />
        )}
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            setInvite(null);
            setCopied("no");
          }}
          style={styles.done}
          hitSlop={6}
        >
          <Text style={styles.doneText}>Done</Text>
        </Pressable>
      </Card>
    );
  }
  return (
    <Card>
      <Text style={styles.cardTitle}>Invite staff</Text>
      <Text style={styles.muted}>They create a Site Log account, then enter the code under Account.</Text>
      {error && <Banner>{error}</Banner>}
      {limited && <SeePlans />}
      <View style={styles.segment} accessibilityRole="radiogroup">
        {roles.map((r) => (
          <Pressable
            key={r}
            accessibilityRole="radio"
            accessibilityState={{ checked: role === r }}
            onPress={() => setRole(r)}
            style={[styles.segmentItem, role === r && styles.segmentOn]}
          >
            <Text style={[styles.segmentText, role === r && styles.segmentTextOn]}>{FIRM_ROLES[r]}</Text>
          </Pressable>
        ))}
      </View>
      <Text style={styles.small}>{ROLE_HELP[role]}</Text>
      <Button title="Create invite code" icon="user-plus" onPress={create} loading={busy} />
    </Card>
  );
}

const ROLE_HELP: Record<FirmRole, string> = {
  OWNER: "",
  ADMIN: "Sees and manages every project and the staff. Needs an emailed code at each sign-in.",
  MANAGER: "Runs the projects you put them on, and creates new ones for the firm.",
  SUPERVISOR: "Logs progress on the projects you put them on.",
};

function OpenInvite({ firmId, invite, onChange }: { firmId: string; invite: Invite; onChange: () => void }) {
  async function revoke() {
    if (!(await confirm("Cancel this invite?", "The code will stop working.", "Cancel invite"))) return;
    await api(`/firms/${firmId}/invites/${invite.id}`, { method: "DELETE" }).catch(() => {});
    onChange();
  }
  return (
    <Card style={styles.inviteRow}>
      <Icon name="clock" size={18} color={colors.muted} />
      <View style={{ flex: 1 }}>
        <Text style={styles.rowTitle}>{FIRM_ROLES[invite.role]}</Text>
        <Text style={styles.small}>{`Code by ${invite.createdBy} · expires ${shortDate(invite.expiresAt)}`}</Text>
      </View>
      <Button title="Cancel" variant="ghost" onPress={revoke} />
    </Card>
  );
}

function Member({
  firmId,
  member,
  myRole,
  projects,
  onChange,
}: {
  firmId: string;
  member: StaffMember;
  myRole: FirmRole;
  projects: { id: string; name: string }[];
  onChange: () => void;
}) {
  const me = useUser();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const isFirmWide = member.role === "OWNER" || member.role === "ADMIN";
  // The owner manages everyone else; admins manage managers and supervisors.
  const canManage = member.id !== me.id && member.role !== "OWNER" && (myRole === "OWNER" || member.role !== "ADMIN");
  const roles: FirmRole[] = myRole === "OWNER" ? ["SUPERVISOR", "MANAGER", "ADMIN"] : ["SUPERVISOR", "MANAGER"];

  async function run(key: string, action: () => Promise<unknown>) {
    setBusy(key);
    setError(null);
    try {
      await action();
      await requestSync();
      onChange();
    } catch (err) {
      setError(isPlanLimit(err) ? `${errorMessage(err)} See Account › Plan.` : errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  const onProject = (projectId: string) => member.projects.some((p) => p.id === projectId);
  const toggleProject = (projectId: string) =>
    run(projectId, () =>
      onProject(projectId)
        ? api(`/projects/${projectId}/members/${member.id}`, { method: "DELETE" })
        : api(`/projects/${projectId}/members`, {
            method: "POST",
            body: { email: member.email, role: member.role === "MANAGER" ? "MANAGER" : "SUPERVISOR" },
          }),
    );

  async function remove() {
    const ok = await confirm(
      `Remove ${member.name}?`,
      `They leave the firm and every one of its projects. Their entries stay on the projects.`,
      "Remove",
    );
    if (ok) await run("remove", () => api(`/firms/${firmId}/staff/${member.id}`, { method: "DELETE" }));
  }

  return (
    <Card style={{ padding: 0, overflow: "hidden", gap: 0 }}>
      <Pressable
        onPress={() => setOpen(!open)}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        style={({ pressed }) => [styles.memberHead, pressed && { backgroundColor: colors.sunken }]}
      >
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={styles.rowTitle}>{member.id === me.id ? `${member.name} (you)` : member.name}</Text>
          <Text style={styles.small}>
            {isFirmWide
              ? "Every project"
              : member.projects.length === 0
                ? "No projects yet"
                : member.projects.map((p) => p.name).join(", ")}
          </Text>
        </View>
        <Pill label={FIRM_ROLES[member.role]} tone={isFirmWide ? "accent" : "neutral"} />
        <Icon name={open ? "chevron-up" : "chevron-down"} size={18} color={colors.faint} />
      </Pressable>
      {open && (
        <View style={styles.memberBody}>
          <Text style={styles.small}>{member.email}</Text>
          {error && <Banner>{error}</Banner>}
          {!isFirmWide && (
            <>
              <Text style={styles.label}>Works on</Text>
              {projects.length === 0 && <Text style={styles.small}>The firm has no projects yet.</Text>}
              {projects.map((p) => (
                <Pressable
                  key={p.id}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: onProject(p.id), busy: busy === p.id }}
                  onPress={() => toggleProject(p.id)}
                  disabled={busy !== null}
                  style={styles.check}
                >
                  {busy === p.id ? (
                    <ActivityIndicator size="small" color={colors.accent} />
                  ) : (
                    <View style={[styles.box, onProject(p.id) && styles.boxOn]}>
                      {onProject(p.id) && <Icon name="check" size={14} color={colors.accentText} />}
                    </View>
                  )}
                  <Text style={styles.checkText}>{p.name}</Text>
                </Pressable>
              ))}
            </>
          )}
          {canManage && (
            <>
              <Text style={styles.label}>Role</Text>
              <View style={styles.segment}>
                {roles.map((r) => (
                  <Pressable
                    key={r}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: member.role === r }}
                    disabled={busy !== null || member.role === r}
                    onPress={() => run("role", () => api(`/firms/${firmId}/staff/${member.id}`, { method: "PATCH", body: { role: r } }))}
                    style={[styles.segmentItem, member.role === r && styles.segmentOn]}
                  >
                    <Text style={[styles.segmentText, member.role === r && styles.segmentTextOn]}>{FIRM_ROLES[r]}</Text>
                  </Pressable>
                ))}
              </View>
              <Text style={styles.small}>
                {"Changing someone's firm role doesn't change their role on projects they're already on."}
              </Text>
              <Button title="Remove from firm" variant="danger" icon="user-x" onPress={remove} loading={busy === "remove"} />
            </>
          )}
          {myRole === "OWNER" && member.id !== me.id && <MakeOwner firmId={firmId} member={member} />}
        </View>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  page: { padding: 16, gap: 10, paddingBottom: 48, width: "100%", maxWidth: 720, alignSelf: "center" },
  cardTitle: { fontSize: 16, fontWeight: "700", color: colors.text },
  muted: { color: colors.muted, fontSize: 14, lineHeight: 20 },
  small: { color: colors.muted, fontSize: 13, lineHeight: 18 },
  label: { fontSize: 13, fontWeight: "700", color: colors.text, marginTop: 6 },
  rowTitle: { fontSize: 16, fontWeight: "600", color: colors.text },
  inviteCard: { backgroundColor: colors.ink, gap: 10 },
  inviteLabel: { color: colors.inkMuted, fontSize: 14, fontWeight: "600" },
  code: { color: colors.accentBright, fontSize: 28, fontWeight: "800", letterSpacing: 2, fontVariant: ["tabular-nums"] },
  inviteMuted: { color: colors.inkMuted, fontSize: 13, lineHeight: 19 },
  done: { alignItems: "center", paddingVertical: 10 },
  doneText: { color: colors.accentBright, fontWeight: "700", fontSize: 16 },
  inviteRow: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 8 },
  segment: { flexDirection: "row", backgroundColor: colors.sunken, borderRadius: 10, padding: 3, gap: 3 },
  segmentItem: { flex: 1, paddingVertical: 9, borderRadius: 8, alignItems: "center" },
  segmentOn: { backgroundColor: colors.card },
  segmentText: { fontSize: 14, fontWeight: "600", color: colors.muted },
  segmentTextOn: { color: colors.text },
  memberHead: { flexDirection: "row", alignItems: "center", gap: 10, padding: 16 },
  memberBody: { paddingHorizontal: 16, paddingBottom: 16, gap: 8 },
  check: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 8 },
  box: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: colors.faint,
    alignItems: "center",
    justifyContent: "center",
  },
  boxOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  checkText: { fontSize: 15, color: colors.text, flex: 1 },
});

// The owner hands the firm to someone on its staff, with their password. Needed before
// an owner can delete their account. The owner stays on as an admin (or a manager on a
// plan without admins), so this screen no longer fits: back to Account, which reloads.
function MakeOwner({ firmId, member }: { firmId: string; member: StaffMember }) {
  const [asking, setAsking] = useState(false);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    if (!password) return setError("Enter your password.");
    const ok = await confirm(
      `Make ${member.name} the owner?`,
      "They'll manage the firm, its admins and its plan. You stay on as an admin, or a manager if the plan has no admins. Only they can hand it back.",
      "Make owner",
    );
    if (!ok) return;
    setBusy(true);
    setError(null);
    try {
      await api(`/firms/${firmId}/owner`, { method: "POST", body: { userId: member.id, password } });
      router.back();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  if (!asking) return <Button title="Make owner" variant="ghost" icon="key" onPress={() => setAsking(true)} />;
  return (
    <View style={{ gap: 10 }}>
      <Text style={styles.label}>Make owner</Text>
      {error && <Banner>{error}</Banner>}
      <Field label="Your password" value={password} onChangeText={setPassword} secureTextEntry autoComplete="current-password" autoFocus />
      <View style={{ flexDirection: "row", gap: 10 }}>
        <Button title="Cancel" variant="secondary" onPress={() => setAsking(false)} style={{ flex: 1 }} />
        <Button title="Make owner" onPress={submit} loading={busy} style={{ flex: 1 }} />
      </View>
    </View>
  );
}
