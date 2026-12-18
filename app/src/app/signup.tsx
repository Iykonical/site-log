import { Stack, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { useAuth } from "../auth";
import { api, errorMessage } from "../lib/api";
import { goToCode } from "../lib/code-nav";
import { FIRM_ROLES, type SignupPath } from "../lib/firm";
import type { FirmRole } from "../lib/types";
import { Banner, Button, Card, colors, Field, Icon } from "../ui";

const TEXT: Record<SignupPath, { title: string; lead: string }> = {
  firm: {
    title: "Set up your firm",
    lead: "You'll be the firm's owner. Next you can invite your staff with codes and create your sites.",
  },
  join: {
    title: "Join your firm",
    lead: "Enter the invite code your firm's owner or admin sent you. It works once and lasts 7 days.",
  },
  solo: {
    title: "Create your account",
    lead: "For your own sites. You can set up or join a firm later from your account.",
  },
};

type CheckedCode = { code: string; firm: string; role: FirmRole };

// Signup for each choice on the welcome screen. The firm is created, or the code used,
// once the emailed code confirms the address (see the server's signin.ts).
export default function SignupScreen() {
  const params = useLocalSearchParams<{ path?: string }>();
  const path: SignupPath = params.path === "firm" || params.path === "join" ? params.path : "solo";
  const { signup } = useAuth();
  const [firmName, setFirmName] = useState("");
  const [code, setCode] = useState("");
  const [checked, setChecked] = useState<CheckedCode | null>(null);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const text = TEXT[path];

  async function checkCode() {
    if (!code.trim()) return setError("Enter the invite code.");
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ firm: { name: string }; role: FirmRole }>("/auth/firm-code", {
        method: "POST",
        body: { code },
        auth: false,
      });
      setChecked({ code, firm: res.firm.name, role: res.role });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function submit() {
    if (path === "firm" && firmName.trim().length < 2) return setError("Enter your firm's name.");
    if (!name.trim() || !email.trim()) return setError("Enter your name and email.");
    if (password.length < 8) return setError("Use a password of at least 8 characters.");
    setBusy(true);
    setError(null);
    try {
      const setup = path === "firm" ? { firmName } : path === "join" && checked ? { inviteCode: checked.code } : {};
      const challenge = await signup(name, email, password, setup);
      setBusy(false);
      if (challenge) goToCode(challenge);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  const needsCode = path === "join" && !checked;

  return (
    <ScrollView contentContainerStyle={styles.form} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
      <Stack.Screen options={{ title: text.title }} />
      <Text style={styles.lead}>{text.lead}</Text>
      {error && <Banner>{error}</Banner>}

      {path === "join" &&
        (checked ? (
          <Card style={styles.joining}>
            <Icon name="check-circle" size={22} color={colors.success} />
            <View style={{ flex: 1 }}>
              <Text style={styles.joiningTitle}>{`You'll join ${checked.firm}`}</Text>
              <Text style={styles.joiningBody}>{`as ${FIRM_ROLES[checked.role]}`}</Text>
            </View>
            <Button title="Change" variant="ghost" onPress={() => setChecked(null)} />
          </Card>
        ) : (
          <>
            <Field
              label="Invite code"
              value={code}
              onChangeText={setCode}
              autoCapitalize="characters"
              autoCorrect={false}
              placeholder="K7QM-4XPA-9CRT"
              onSubmitEditing={checkCode}
            />
            <Button title="Check code" icon="key" onPress={checkCode} loading={busy} />
          </>
        ))}

      {path === "firm" && (
        <Field label="Firm name" value={firmName} onChangeText={setFirmName} placeholder="Giant Designs Ltd" />
      )}

      {!needsCode && (
        <>
          <Field label="Your name" value={name} onChangeText={setName} autoComplete="name" textContentType="name" placeholder="Amaka Obi" />
          <Field
            label={path === "solo" ? "Email" : "Work email"}
            value={email}
            onChangeText={setEmail}
            autoCapitalize="none"
            autoComplete="email"
            keyboardType="email-address"
            textContentType="emailAddress"
            placeholder="you@company.com"
          />
          <Field
            label="Password"
            hint="At least 8 characters."
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            autoComplete="new-password"
            textContentType="newPassword"
            onSubmitEditing={submit}
          />
          <Text style={styles.small}>{"We'll email you a 6-digit code to confirm your address."}</Text>
          <Button title={path === "firm" ? "Create firm and account" : "Create account"} onPress={submit} loading={busy} />
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  form: { padding: 24, gap: 16, width: "100%", maxWidth: 440, alignSelf: "center" },
  lead: { fontSize: 15, color: colors.muted, lineHeight: 21 },
  small: { fontSize: 13, color: colors.muted },
  joining: { flexDirection: "row", alignItems: "center", gap: 12 },
  joiningTitle: { fontSize: 16, fontWeight: "700", color: colors.text },
  joiningBody: { fontSize: 14, color: colors.muted },
});
