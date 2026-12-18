import { router, Stack, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { useAuth } from "../auth";
import { errorMessage } from "../lib/api";
import { Banner, Button, CodeField, colors, Icon } from "../ui";

const TITLES = {
  VERIFY_EMAIL: { title: "Confirm your email", lead: "to confirm it's your address" },
  LOGIN: { title: "Enter your sign-in code", lead: "to finish signing in" },
  RESET_PASSWORD: { title: "Reset your password", lead: "to reset your password" },
} as const;

// The emailed code, after login or signup. Signing in moves the app to the projects
// screen by itself (the signed-out screens disappear).
export default function VerifyScreen() {
  const params = useLocalSearchParams<{ id: string; email: string; purpose: keyof typeof TITLES }>();
  const { verifyCode, resendCode } = useAuth();
  const [challengeId, setChallengeId] = useState(params.id);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(60);
  const text = TITLES[params.purpose] ?? TITLES.LOGIN;

  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  async function submit(value = code) {
    if (value.length !== 6) return setError("Enter the 6-digit code from the email.");
    setBusy(true);
    setError(null);
    try {
      await verifyCode(challengeId, value);
    } catch (err) {
      setError(errorMessage(err));
      setCode("");
      setBusy(false);
    }
  }

  async function resend() {
    setError(null);
    setNotice(null);
    try {
      const next = await resendCode(challengeId);
      setChallengeId(next.id);
      setNotice(`New code sent to ${next.email}. Only the newest code works.`);
      setWait(60);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <ScrollView contentContainerStyle={styles.form} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
      <Stack.Screen options={{ title: "" }} />
      <View style={styles.iconWrap}>
        <Icon name="mail" size={26} color={colors.accent} />
      </View>
      <Text style={styles.title}>{text.title}</Text>
      <Text style={styles.lead}>
        We sent a 6-digit code to <Text style={styles.email}>{params.email}</Text>. Enter it {text.lead}. It expires in
        15 minutes.
      </Text>
      {error && <Banner>{error}</Banner>}
      {notice && <Banner kind="success">{notice}</Banner>}
      <CodeField
        value={code}
        onChangeText={(v) => {
          setCode(v);
          if (v.length === 6 && !busy) void submit(v); // autofill and paste finish by themselves
        }}
        onSubmit={() => submit()}
      />
      <Button title="Continue" onPress={() => submit()} loading={busy} />
      <Button
        title={wait > 0 ? `Send a new code in ${wait}s` : "Send a new code"}
        variant="ghost"
        disabled={wait > 0}
        onPress={resend}
      />
      <Text style={styles.small}>{"Can't find it? Check spam, or the Promotions tab in Gmail."}</Text>
      <Button title="Back to log in" variant="ghost" onPress={() => router.dismissTo("/login")} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  form: { padding: 24, gap: 16, width: "100%", maxWidth: 440, alignSelf: "center" },
  iconWrap: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: colors.accentBg,
    alignItems: "center",
    justifyContent: "center",
  },
  title: { fontSize: 26, fontWeight: "800", color: colors.text },
  lead: { fontSize: 16, color: colors.muted, lineHeight: 23 },
  email: { color: colors.text, fontWeight: "700" },
  small: { fontSize: 13, color: colors.muted, textAlign: "center" },
});
