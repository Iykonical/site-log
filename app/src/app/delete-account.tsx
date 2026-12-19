import { useCallback, useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, Text } from "react-native";
import { useAuth, useUser } from "../auth";
import { api, errorMessage } from "../lib/api";
import type { Challenge } from "../lib/types";
import { useRemote } from "../lib/use-remote";
import { useDb, useLocalQuery } from "../sync/local";
import { deleteAllPhotoFiles } from "../sync/photo-files";
import { pendingChangeCount, wipeLocalData } from "../sync/store";
import { requestSync, stopSync } from "../sync/sync-service";
import { Banner, Button, Card, CodeField, colors, Field, SectionTitle } from "../ui";

// Account › Delete account. Shows what deleting does for this person, then asks for the
// password and the emailed code. What the server does: server/src/lib/account-deletion.ts.

type Named = { id: string; name: string };
type DeletionPlan = {
  blockers: string[];
  deleteProjects: Named[];
  leaveProjects: Named[];
  deleteFirm: Named | null;
  leaveFirm: Named | null;
};

const list = (items: Named[]) => items.map((p) => p.name).join(", ");

export default function DeleteAccountScreen() {
  const user = useUser();
  const { logout } = useAuth();
  const db = useDb();
  const fetcher = useCallback(() => api<DeletionPlan>("/account/deletion"), []);
  const { data: plan, error: loadError } = useRemote(fetcher, "You're offline. Deleting your account needs a connection.");
  const unsent = useLocalQuery(pendingChangeCount, []);

  const [password, setPassword] = useState("");
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function start() {
    if (!password) return setError("Enter your password.");
    setBusy(true);
    setError(null);
    try {
      await requestSync(); // anything still on this phone goes up first, if it can
      const res = await api<{ challenge: Challenge }>("/account/deletion/start", { method: "POST", body: { password } });
      setChallenge(res.challenge);
      setPassword("");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function resend() {
    if (!challenge) return;
    setError(null);
    try {
      const res = await api<{ challenge: Challenge }>("/auth/challenge/resend", {
        method: "POST",
        body: { challengeId: challenge.id },
        auth: false,
      });
      setChallenge(res.challenge);
      setNotice(`A new code is on its way to ${res.challenge.email}.`);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function confirmDelete() {
    if (!challenge || code.length !== 6) return setError("Enter the 6-digit code from the email.");
    setBusy(true);
    setError(null);
    try {
      await api("/account/deletion", { method: "POST", body: { challengeId: challenge.id, code } });
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
      return;
    }
    // Gone on the server: clear this phone too, then back to the start.
    stopSync();
    await wipeLocalData(db);
    deleteAllPhotoFiles();
    await logout();
  }

  return (
    <ScrollView contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
      <Text style={styles.title}>Delete your account</Text>
      <Text style={styles.muted}>{`${user.name} · ${user.email}`}</Text>

      {loadError && <Banner kind="info">{loadError}</Banner>}
      {!plan && !loadError && <ActivityIndicator color={colors.accent} />}

      {plan && (
        <>
          <SectionTitle>What is deleted</SectionTitle>
          <Card>
            <Text style={styles.item}>Your name, email address and password. You can make a new account with the same email later.</Text>
            <Text style={styles.item}>{"Every phone and browser you're signed in on."}</Text>
            {plan.deleteProjects.length > 0 && (
              <Text style={styles.item}>
                {`${plan.deleteProjects.length === 1 ? "This project, which only you are on" : "These projects, which only you are on"}, with all ${plan.deleteProjects.length === 1 ? "its" : "their"} entries and photos: ${list(plan.deleteProjects)}.`}
              </Text>
            )}
            {plan.deleteFirm && <Text style={styles.item}>{`Your firm, ${plan.deleteFirm.name}.`}</Text>}
            {plan.leaveFirm && <Text style={styles.item}>{`Your place on the staff of ${plan.leaveFirm.name}.`}</Text>}
            {plan.leaveProjects.length > 0 && (
              <Text style={styles.item}>{`Your place on ${list(plan.leaveProjects)}.`}</Text>
            )}
          </Card>

          {plan.leaveProjects.length > 0 && (
            <>
              <SectionTitle>What stays</SectionTitle>
              <Card>
                <Text style={styles.muted}>
                  {`What you did on ${plan.leaveProjects.length === 1 ? "that project" : "those projects"} stays on ${plan.leaveProjects.length === 1 ? "its" : "their"} record, because others rely on it: entries with their photos and locations, sign-offs, approvals, questions and replies. They show as "Former team member" or "Former client" instead of your name.`}
                </Text>
              </Card>
            </>
          )}

          {plan.blockers.length > 0 ? (
            <>
              <SectionTitle>First, sort out</SectionTitle>
              {plan.blockers.map((b) => (
                <Banner key={b} kind="warn">
                  {b}
                </Banner>
              ))}
            </>
          ) : (
            <>
              <SectionTitle>Confirm</SectionTitle>
              {!!unsent && (
                <Banner kind="warn">
                  {`${unsent} ${unsent === 1 ? "entry on this phone hasn't" : "entries on this phone haven't"} reached the server. Deleting your account deletes ${unsent === 1 ? "it" : "them"} too.`}
                </Banner>
              )}
              {error && <Banner>{error}</Banner>}
              {notice && <Banner kind="info">{notice}</Banner>}
              {challenge ? (
                <Card>
                  <Text style={styles.muted}>{`Enter the code we sent to ${challenge.email}. This can't be undone.`}</Text>
                  <CodeField value={code} onChangeText={setCode} onSubmit={confirmDelete} />
                  <Button title="Delete my account" variant="danger" icon="trash-2" onPress={confirmDelete} loading={busy} />
                  <Button title="Send a new code" variant="ghost" onPress={resend} />
                </Card>
              ) : (
                <Card>
                  <Field
                    label="Your password"
                    value={password}
                    onChangeText={setPassword}
                    secureTextEntry
                    autoComplete="current-password"
                    onSubmitEditing={start}
                  />
                  <Button title="Email me a code" variant="danger" onPress={start} loading={busy} />
                </Card>
              )}
            </>
          )}
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { padding: 16, gap: 10, paddingBottom: 48, width: "100%", maxWidth: 720, alignSelf: "center" },
  title: { fontSize: 22, fontWeight: "800", color: colors.text },
  muted: { color: colors.muted, fontSize: 14, lineHeight: 20 },
  item: { color: colors.text, fontSize: 15, lineHeight: 22 },
});
