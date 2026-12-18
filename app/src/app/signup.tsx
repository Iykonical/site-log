import { useState } from "react";
import { ScrollView, StyleSheet, Text } from "react-native";
import { useAuth } from "../auth";
import { errorMessage } from "../lib/api";
import { goToCode } from "../lib/code-nav";
import { Banner, Button, colors, Field } from "../ui";

export default function SignupScreen() {
  const { signup } = useAuth();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    if (!name.trim() || !email.trim()) return setError("Enter your name and email.");
    if (password.length < 8) return setError("Use a password of at least 8 characters.");
    setBusy(true);
    setError(null);
    try {
      const challenge = await signup(name, email, password);
      setBusy(false);
      if (challenge) goToCode(challenge);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <ScrollView contentContainerStyle={styles.form} keyboardShouldPersistTaps="handled">
      <Text style={styles.lead}>
        {"We'll email you a code to confirm your address. Joining a firm? Create your account first, then enter the firm's invite code."}
      </Text>
      {error && <Banner>{error}</Banner>}
      <Field label="Your name" value={name} onChangeText={setName} autoComplete="name" textContentType="name" placeholder="Amaka Obi" />
      <Field
        label="Email"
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
      <Button title="Create account" onPress={submit} loading={busy} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  form: { padding: 24, gap: 16, width: "100%", maxWidth: 440, alignSelf: "center" },
  lead: { fontSize: 15, color: colors.muted, lineHeight: 21 },
});
