import { Link } from "expo-router";
import { useState } from "react";
import { KeyboardAvoidingView, Platform, StyleSheet, Text, View } from "react-native";
import { useAuth } from "../auth";
import { errorMessage } from "../lib/api";
import { Banner, Button, colors, Field } from "../ui";

export default function LoginScreen() {
  const { login } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      await login(email, password);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <View style={styles.form}>
        <Text style={styles.brand}>Site Log</Text>
        <Text style={styles.tagline}>Daily progress from every site, even offline.</Text>
        {error && <Banner>{error}</Banner>}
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
          label="Password"
          value={password}
          onChangeText={setPassword}
          secureTextEntry
          autoComplete="current-password"
          textContentType="password"
          onSubmitEditing={submit}
        />
        <Button title="Log in" onPress={submit} loading={busy} disabled={!email || !password} />
        <Link href="/signup" style={styles.link}>
          New here? Create an account
        </Link>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, justifyContent: "center", backgroundColor: colors.bg },
  form: { padding: 24, gap: 16, width: "100%", maxWidth: 440, alignSelf: "center" },
  brand: { fontSize: 32, fontWeight: "800", color: colors.text },
  tagline: { fontSize: 16, color: colors.muted, marginBottom: 8 },
  link: { color: colors.accent, fontWeight: "600", textAlign: "center", padding: 8 },
});
