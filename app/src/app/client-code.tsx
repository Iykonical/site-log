import { Stack } from "expo-router";
import { useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { useAuth } from "../auth";
import { api, errorMessage } from "../lib/api";
import { goToCode } from "../lib/code-nav";
import { Banner, Button, Card, colors, Field, Icon } from "../ui";

export type ClientInvite = {
  projectName: string;
  builder: string;
  invitedBy: string;
  name: string;
  email: string;
  expiresAt: string;
  hasAccount: boolean;
};

// "I'm a client": the code from the builder's invite email, then a password. The code
// was sent to one email address, so the account is that address and needs no second code.
export default function ClientCodeScreen() {
  const { acceptClientInvite } = useAuth();
  const [code, setCode] = useState("");
  const [invite, setInvite] = useState<ClientInvite | null>(null);
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function check() {
    if (!code.trim()) return setError("Enter the code from your invite email.");
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ invite: ClientInvite }>("/client-invites/check", { method: "POST", body: { code }, auth: false });
      setInvite(res.invite);
      setName(res.invite.name);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function submit() {
    if (!invite) return;
    if (!invite.hasAccount && !name.trim()) return setError("Enter your name.");
    if (!invite.hasAccount && password.length < 8) return setError("Use a password of at least 8 characters.");
    if (!password) return setError("Enter your password.");
    setBusy(true);
    setError(null);
    try {
      const challenge = await acceptClientInvite(code, password, invite.hasAccount ? undefined : name, invite.projectName);
      setBusy(false);
      // Only an account that asks for a sign-in code gets here with one.
      if (challenge) goToCode(challenge);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <ScrollView contentContainerStyle={styles.form} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
      <Stack.Screen options={{ title: invite ? "Your project" : "I'm a client" }} />
      {!invite && (
        <Text style={styles.lead}>
          Your builder adds you to Site Log, and we email you a code. Enter it here to follow your project.
        </Text>
      )}
      {error && <Banner>{error}</Banner>}

      {invite ? (
        <>
          <Card style={styles.project}>
            <View style={styles.projectIcon}>
              <Icon name="home" size={22} color={colors.accent} />
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={styles.projectName}>{invite.projectName}</Text>
              <Text style={styles.muted}>{`Built by ${invite.builder}`}</Text>
            </View>
            <Button
              title="Change"
              variant="ghost"
              onPress={() => {
                setInvite(null);
                setPassword("");
                setError(null);
              }}
            />
          </Card>
          <Text style={styles.lead}>
            {invite.hasAccount
              ? `${invite.email} already has a Site Log account. Enter its password to add this project.`
              : `You'll sign in as ${invite.email}. You'll see every photo, note and stage, can ask questions and approve finished stages, but can't change the record.`}
          </Text>
          {!invite.hasAccount && (
            <Field label="Your name" value={name} onChangeText={setName} autoComplete="name" textContentType="name" />
          )}
          <Field
            label={invite.hasAccount ? "Password" : "Choose a password"}
            hint={invite.hasAccount ? undefined : "At least 8 characters."}
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            autoComplete={invite.hasAccount ? "current-password" : "new-password"}
            textContentType={invite.hasAccount ? "password" : "newPassword"}
            onSubmitEditing={submit}
          />
          <Button title={invite.hasAccount ? "Sign in and open project" : "Create account and open project"} onPress={submit} loading={busy} />
        </>
      ) : (
        <>
          <Field
            label="Invite code"
            value={code}
            onChangeText={setCode}
            autoCapitalize="characters"
            autoCorrect={false}
            autoFocus
            placeholder="K7QM-4XPA-9CRT"
            onSubmitEditing={check}
          />
          <Button title="Continue" icon="arrow-right" onPress={check} loading={busy} />
          <View style={styles.help}>
            <Icon name="mail" size={16} color={colors.muted} />
            <Text style={[styles.muted, { flex: 1 }]}>
              {"No email? Ask your builder to add you as a client in Site Log. Check spam or the Promotions tab too."}
            </Text>
          </View>
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  form: { padding: 24, gap: 16, width: "100%", maxWidth: 440, alignSelf: "center" },
  lead: { fontSize: 15, color: colors.muted, lineHeight: 21 },
  muted: { fontSize: 14, color: colors.muted, lineHeight: 20 },
  project: { flexDirection: "row", alignItems: "center", gap: 12 },
  projectIcon: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.accentBg,
    alignItems: "center",
    justifyContent: "center",
  },
  projectName: { fontSize: 17, fontWeight: "700", color: colors.text },
  help: { flexDirection: "row", gap: 8, alignItems: "flex-start" },
});
