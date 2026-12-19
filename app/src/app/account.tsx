import { router, useFocusEffect } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from "react-native";
import { useAuth, useUser } from "../auth";
import { api, errorMessage } from "../lib/api";
import { FIRM_ROLES } from "../lib/firm";
import type { PlanInfo } from "../lib/plan";
import type { Firm, Security } from "../lib/types";
import { useRemote } from "../lib/use-remote";
import { useDb, useLocalQuery } from "../sync/local";
import { deleteAllPhotoFiles } from "../sync/photo-files";
import { listProjects, pendingChangeCount, wipeLocalData } from "../sync/store";
import { requestSync, stopSync } from "../sync/sync-service";
import { Banner, Button, Card, colors, confirm, Field, Pill, Row, SectionTitle } from "../ui";

type Loaded = { firm: Firm | null; security: Security; plan: PlanInfo | null };

const planSummary = (p: PlanInfo) =>
  p.limits.sites === null
    ? `${p.usage.activeSites} active sites · see plans`
    : `${p.usage.activeSites} of ${p.limits.sites} active ${p.limits.sites === 1 ? "site" : "sites"} · see plans`;

export default function AccountScreen() {
  const user = useUser();
  const fetcher = useCallback(async (): Promise<Loaded> => {
    const [mine, me, plan] = await Promise.all([
      api<{ firm: Firm | null }>("/firms/mine"),
      api<{ security: Security }>("/auth/me"),
      // A server from before plans has no /plan: the row still opens the screen.
      api<PlanInfo>("/plan").catch(() => null),
    ]);
    return { firm: mine.firm, security: me.security, plan };
  }, []);
  const { data, error, reload: load, setData } = useRemote(fetcher, "You're offline. Firm and security settings need a connection.");
  // Back from the staff screen, the firm role may have changed (a hand-over).
  const firstFocus = useRef(true);
  useFocusEffect(
    useCallback(() => {
      if (firstFocus.current) firstFocus.current = false;
      else void load();
    }, [load]),
  );
  // Someone who only follows projects as a client has no use for firm setup.
  const projects = useLocalQuery(listProjects, []);
  const onlyClient = !!projects?.length && projects.every((p) => p.role === "CLIENT");

  return (
    <ScrollView contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
      <Card style={styles.me}>
        <View style={styles.avatar}>
          <Text style={styles.avatarText}>{initials(user.name)}</Text>
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.name}>{user.name}</Text>
          <Text style={styles.muted}>{user.email}</Text>
        </View>
      </Card>

      {error && <Banner kind="info">{error}</Banner>}
      {!data && !error && <ActivityIndicator color={colors.accent} />}
      {data && (
        <>
          {(data.firm || !onlyClient) && <SectionTitle>Firm</SectionTitle>}
          {data.firm ? <FirmCard firm={data.firm} onChange={load} /> : !onlyClient && <NoFirm onChange={load} />}
          {data.firm && data.firm.role !== "SUPERVISOR" && <OutsideProjects firm={data.firm} />}
          {(data.firm || !onlyClient) && (
            <>
              <SectionTitle>Plan</SectionTitle>
              <Card style={{ padding: 0, overflow: "hidden" }}>
                <Row
                  icon="star"
                  title={data.plan ? `${data.plan.limits.name} plan` : "Plans"}
                  detail={
                    data.plan
                      ? planSummary(data.plan)
                      : "See what each plan includes"
                  }
                  onPress={() => router.push("/plan")}
                />
              </Card>
            </>
          )}
          <SectionTitle>Security</SectionTitle>
          <TwoFactor security={data.security} onChange={(security) => setData({ ...data, security })} />
        </>
      )}

      <SectionTitle>This phone</SectionTitle>
      <LogOut />
      <SectionTitle>Your account</SectionTitle>
      <Card style={{ padding: 0, overflow: "hidden" }}>
        <Row icon="trash-2" title="Delete account" tone="danger" onPress={() => router.push("/delete-account")} />
      </Card>
    </ScrollView>
  );
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");

function FirmCard({ firm, onChange }: { firm: Firm; onChange: () => void }) {
  const user = useUser();
  const admin = firm.role === "OWNER" || firm.role === "ADMIN";
  const [error, setError] = useState<string | null>(null);
  async function leave() {
    if (!(await confirm(`Leave ${firm.name}?`, "You'll be taken off all of the firm's projects.", "Leave"))) return;
    try {
      await api(`/firms/${firm.id}/staff/${user.id}`, { method: "DELETE" });
      await requestSync();
      onChange();
    } catch (err) {
      setError(errorMessage(err));
    }
  }
  return (
    <Card style={{ padding: 0, overflow: "hidden" }}>
      <View style={styles.firmHead}>
        <Text style={styles.firmName}>{firm.name}</Text>
        <Pill label={FIRM_ROLES[firm.role]} tone={admin ? "accent" : "neutral"} />
      </View>
      {error && <View style={{ paddingHorizontal: 16 }}><Banner>{error}</Banner></View>}
      {admin ? (
        <Row
          icon="users"
          title="Staff and invites"
          detail="Invite staff, choose their projects, remove people"
          onPress={() => router.push({ pathname: "/firm", params: { id: firm.id, name: firm.name, role: firm.role } })}
        />
      ) : (
        <Text style={[styles.muted, { paddingHorizontal: 16, paddingBottom: 8 }]}>
          {"The firm's owner and admins choose which projects you work on."}
        </Text>
      )}
      {firm.role !== "OWNER" && <Row icon="log-out" title="Leave the firm" tone="danger" onPress={leave} />}
    </Card>
  );
}

// Projects you manage that aren't in the firm (made before it existed, or on your own).
// Moving one lets the firm's owner and admins manage it; its team and clients stay.
function OutsideProjects({ firm }: { firm: Firm }) {
  const projects = useLocalQuery(listProjects, []);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const outside = (projects ?? []).filter((p) => !p.firm && p.role === "MANAGER");
  if (outside.length === 0) return null;

  async function move(id: string, name: string) {
    const ok = await confirm(
      `Move ${name} into ${firm.name}?`,
      "The firm's owner and admins will see and manage it. Its team and clients stay as they are. This can't be undone in the app.",
      "Move",
    );
    if (!ok) return;
    setBusy(id);
    setError(null);
    try {
      await api(`/firms/${firm.id}/projects/${id}`, { method: "POST" });
      await requestSync(); // brings the firm name down to this phone
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card>
      <Text style={styles.cardTitle}>Projects outside the firm</Text>
      <Text style={styles.muted}>{`You manage these, but ${firm.name} can't see them yet.`}</Text>
      {error && <Banner>{error}</Banner>}
      {outside.map((p) => (
        <View key={p.id} style={styles.outsideRow}>
          <Text style={styles.outsideName} numberOfLines={1}>
            {p.name}
          </Text>
          <Button title="Move in" variant="secondary" icon="briefcase" onPress={() => move(p.id, p.name)} loading={busy === p.id} />
        </View>
      ))}
    </Card>
  );
}

function NoFirm({ onChange }: { onChange: () => void }) {
  const [mode, setMode] = useState<"none" | "create" | "join">("none");
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    if (!value.trim()) return setError(mode === "create" ? "Enter the firm's name." : "Enter the invite code.");
    setBusy(true);
    setError(null);
    try {
      if (mode === "create") await api("/firms", { method: "POST", body: { name: value } });
      else await api("/firms/join", { method: "POST", body: { code: value } });
      await requestSync();
      onChange();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  if (mode === "none") {
    return (
      <Card>
        <Text style={styles.cardTitle}>Working with a building firm?</Text>
        <Text style={styles.muted}>
          A firm keeps its projects and staff together. Owners and admins see every project and choose who works on each.
        </Text>
        <View style={styles.buttons}>
          <Button title="Join with a code" variant="secondary" icon="key" onPress={() => setMode("join")} style={{ flex: 1 }} />
          <Button title="Create a firm" variant="secondary" icon="briefcase" onPress={() => setMode("create")} style={{ flex: 1 }} />
        </View>
      </Card>
    );
  }
  return (
    <Card style={{ gap: 12 }}>
      {error && <Banner>{error}</Banner>}
      {mode === "create" ? (
        <>
          <Field label="Firm name" value={value} onChangeText={setValue} placeholder="Giant Designs" autoFocus />
          <Text style={styles.muted}>
            {"You'll be the owner. Owners and admins enter a code from their email at every sign-in, because they can see every project."}
          </Text>
        </>
      ) : (
        <Field
          label="Invite code"
          hint="The 12-character code from your firm, like K7QM-4XPA-9CRT."
          value={value}
          onChangeText={setValue}
          autoCapitalize="characters"
          autoCorrect={false}
          autoFocus
        />
      )}
      <View style={styles.buttons}>
        <Button title="Cancel" variant="secondary" onPress={() => setMode("none")} style={{ flex: 1 }} />
        <Button title={mode === "create" ? "Create firm" : "Join"} onPress={submit} loading={busy} style={{ flex: 1 }} />
      </View>
    </Card>
  );
}

function TwoFactor({ security, onChange }: { security: Security; onChange: (s: Security) => void }) {
  const [password, setPassword] = useState("");
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const on = security.twoFactorEnabled;

  async function submit() {
    if (!password) return setError("Enter your password.");
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ security: Security }>("/auth/two-factor", {
        method: "POST",
        body: { enabled: !on, password },
      });
      onChange(res.security);
      setAsking(false);
      setPassword("");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <View style={styles.firmHead0}>
        <Text style={styles.cardTitle}>Sign-in codes by email</Text>
        <Pill label={on ? "On" : "Off"} tone={on ? "success" : "neutral"} icon={on ? "shield" : undefined} />
      </View>
      <Text style={styles.muted}>
        {security.twoFactorRequiredBy
          ? `Required for ${security.twoFactorRequiredBy}. Each sign-in needs your password and a code sent to your email.`
          : "Each sign-in needs your password and a code sent to your email, so a stolen password alone isn't enough."}
      </Text>
      {!security.twoFactorRequiredBy &&
        (asking ? (
          <View style={{ gap: 12 }}>
            {error && <Banner>{error}</Banner>}
            <Field
              label="Your password"
              value={password}
              onChangeText={setPassword}
              secureTextEntry
              autoComplete="current-password"
              onSubmitEditing={submit}
              autoFocus
            />
            <View style={styles.buttons}>
              <Button title="Cancel" variant="secondary" onPress={() => setAsking(false)} style={{ flex: 1 }} />
              <Button title={on ? "Turn off" : "Turn on"} onPress={submit} loading={busy} style={{ flex: 1 }} />
            </View>
          </View>
        ) : (
          <Button title={on ? "Turn off" : "Turn on"} variant="secondary" onPress={() => setAsking(true)} />
        ))}
    </Card>
  );
}

function LogOut() {
  const { logout } = useAuth();
  const db = useDb();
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
  return (
    <Card style={{ padding: 0, overflow: "hidden" }}>
      <Row icon="log-out" title="Log out" tone="danger" onPress={onLogout} />
    </Card>
  );
}

const styles = StyleSheet.create({
  page: { padding: 16, gap: 10, paddingBottom: 48, width: "100%", maxWidth: 720, alignSelf: "center" },
  me: { flexDirection: "row", alignItems: "center", gap: 14 },
  avatar: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: colors.ink,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarText: { color: colors.accentBright, fontWeight: "800", fontSize: 18 },
  name: { fontSize: 18, fontWeight: "700", color: colors.text },
  muted: { color: colors.muted, fontSize: 14, lineHeight: 20 },
  cardTitle: { fontSize: 16, fontWeight: "700", color: colors.text },
  firmHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, padding: 16, paddingBottom: 8 },
  firmHead0: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  firmName: { fontSize: 18, fontWeight: "700", color: colors.text, flexShrink: 1 },
  buttons: { flexDirection: "row", gap: 10, marginTop: 4 },
  outsideRow: { flexDirection: "row", alignItems: "center", gap: 12, paddingTop: 8 },
  outsideName: { flex: 1, fontSize: 16, fontWeight: "600", color: colors.text },
});
