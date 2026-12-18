import { Link, router } from "expo-router";
import { useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from "react-native";
import { useAuth } from "../auth";
import { errorMessage } from "../lib/api";
import { goToCode } from "../lib/code-nav";
import { Banner, BrandMark, Button, colors, Field } from "../ui";

export default function LoginScreen() {
  const { login } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    if (!email.trim() || !password) {
      setError("Enter your email and password.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const challenge = await login(email, password);
      if (challenge) {
        setBusy(false);
        goToCode(challenge);
      }
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <View style={styles.form}>
          <View style={styles.brandRow}>
            <BrandMark />
            <Text style={styles.brand}>Site Log</Text>
          </View>
          <Text style={styles.title}>Every site, every day, on record.</Text>
          <Text style={styles.tagline}>Photos, notes and stage sign-offs from site, even without signal.</Text>
          {error && <Banner>{error}</Banner>}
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
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            autoComplete="current-password"
            textContentType="password"
            onSubmitEditing={submit}
          />
          <Button title="Log in" onPress={submit} loading={busy} />
          <View style={styles.links}>
            <Link href="/forgot" style={styles.link}>
              Forgot password?
            </Link>
            {/* Back to the welcome choices underneath, rather than a second copy of them. */}
            <Text
              style={styles.link}
              accessibilityRole="link"
              onPress={() => (router.canGoBack() ? router.back() : router.replace("/welcome"))}
            >
              Create an account
            </Text>
          </View>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  scroll: { flexGrow: 1, justifyContent: "center" },
  form: { padding: 24, gap: 16, width: "100%", maxWidth: 440, alignSelf: "center" },
  brandRow: { flexDirection: "row", alignItems: "center", gap: 12, marginBottom: 12 },
  brand: { fontSize: 22, fontWeight: "800", color: colors.text },
  title: { fontSize: 28, fontWeight: "800", color: colors.text, lineHeight: 34 },
  tagline: { fontSize: 16, color: colors.muted, lineHeight: 22, marginBottom: 8 },
  links: { flexDirection: "row", justifyContent: "space-between", flexWrap: "wrap", gap: 8 },
  link: { color: colors.accent, fontWeight: "600", padding: 8, fontSize: 15 },
});
