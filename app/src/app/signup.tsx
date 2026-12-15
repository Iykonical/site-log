import { useState } from "react";
import { ScrollView, StyleSheet } from "react-native";
import { useAuth } from "../auth";
import { errorMessage } from "../lib/api";
import { Banner, Button, colors, Field } from "../ui";

export default function SignupScreen() {
  const { signup } = useAuth();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      await signup(name, email, password);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <ScrollView contentContainerStyle={styles.form} keyboardShouldPersistTaps="handled">
      {error && <Banner>{error}</Banner>}
      <Field label="Name" value={name} onChangeText={setName} autoComplete="name" textContentType="name" />
      <Field
        label="Email"
        value={email}
        onChangeText={setEmail}
        autoCapitalize="none"
        autoComplete="email"
        keyboardType="email-address"
        textContentType="emailAddress"
      />
      <Field
        label="Password (at least 8 characters)"
        value={password}
        onChangeText={setPassword}
        secureTextEntry
        autoComplete="new-password"
        textContentType="newPassword"
      />
      <Button
        title="Create account"
        onPress={submit}
        loading={busy}
        disabled={!name.trim() || !email || password.length < 8}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  form: { padding: 24, gap: 16, width: "100%", maxWidth: 440, alignSelf: "center", backgroundColor: colors.bg },
});
