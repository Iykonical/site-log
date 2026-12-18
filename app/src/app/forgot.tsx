import { router } from "expo-router";
import { useState } from "react";
import { ScrollView, StyleSheet, Text } from "react-native";
import { useAuth } from "../auth";
import { errorMessage } from "../lib/api";
import type { Challenge } from "../lib/types";
import { Banner, Button, CodeField, colors, Field } from "../ui";

// Two steps: the email, then the emailed code with a new password. Resetting signs
// out every phone and browser, then the user logs in with the new password.
export default function ForgotScreen() {
  const { forgotPassword, resetPassword } = useAuth();
  const [email, setEmail] = useState("");
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  async function sendCode() {
    if (!email.trim()) return setError("Enter the email you signed up with.");
    setBusy(true);
    setError(null);
    try {
      setChallenge(await forgotPassword(email));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function reset() {
    if (code.length !== 6) return setError("Enter the 6-digit code from the email.");
    if (password.length < 8) return setError("Use a password of at least 8 characters.");
    setBusy(true);
    setError(null);
    try {
      await resetPassword(challenge!.id, code, password);
      setDone(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <ScrollView contentContainerStyle={styles.form}>
        <Banner kind="success">Password changed. You were signed out everywhere; log in with the new password.</Banner>
        <Button title="Log in" onPress={() => router.dismissTo("/login")} />
      </ScrollView>
    );
  }

  return (
    <ScrollView contentContainerStyle={styles.form} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
      {error && <Banner>{error}</Banner>}
      {!challenge ? (
        <>
          <Text style={styles.lead}>Enter your account email. If it has a Site Log account, we will email it a 6-digit code.</Text>
          <Field
            label="Email"
            value={email}
            onChangeText={setEmail}
            autoCapitalize="none"
            autoComplete="email"
            keyboardType="email-address"
            textContentType="emailAddress"
            onSubmitEditing={sendCode}
            autoFocus
          />
          <Button title="Email me a code" onPress={sendCode} loading={busy} />
        </>
      ) : (
        <>
          <Text style={styles.lead}>
            If <Text style={styles.strong}>{challenge.email}</Text> has an account, a code is on its way. It expires in 15
            minutes.
          </Text>
          <Text style={styles.label}>Code from the email</Text>
          <CodeField value={code} onChangeText={setCode} />
          <Field
            label="New password"
            hint="At least 8 characters."
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            autoComplete="new-password"
            textContentType="newPassword"
            onSubmitEditing={reset}
          />
          <Button title="Set new password" onPress={reset} loading={busy} />
          <Button title="Use a different email" variant="ghost" onPress={() => setChallenge(null)} />
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  form: { padding: 24, gap: 16, width: "100%", maxWidth: 440, alignSelf: "center" },
  lead: { fontSize: 16, color: colors.muted, lineHeight: 23 },
  strong: { color: colors.text, fontWeight: "700" },
  label: { fontSize: 14, fontWeight: "600", color: colors.text, marginBottom: -8 },
});
