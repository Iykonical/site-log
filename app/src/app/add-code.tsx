import { router, Stack } from "expo-router";
import { useState } from "react";
import { ScrollView, StyleSheet, Text } from "react-native";
import { useUser } from "../auth";
import { api, errorMessage, isOffline } from "../lib/api";
import { requestSync } from "../sync/sync-service";
import { Banner, Button, colors, Field } from "../ui";

// A client who's already signed in adds another project with the code from its invite
// email. The code works only for the email this account uses.
export default function AddCodeScreen() {
  const user = useUser();
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    if (!code.trim()) return setError("Enter the code from your invite email.");
    setBusy(true);
    setError(null);
    try {
      const { projectId } = await api<{ projectId: string; projectName: string }>("/client-invites/redeem", {
        method: "POST",
        body: { code },
      });
      // The project reaches the phone with the next sync; open it once it's there.
      await requestSync();
      router.replace({ pathname: "/project/[id]", params: { id: projectId } });
    } catch (err) {
      setError(isOffline(err) ? "Adding a project needs a connection." : errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <ScrollView contentContainerStyle={styles.form} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
      <Stack.Screen options={{ title: "Add a project" }} />
      <Text style={styles.lead}>
        {`Enter the code from the invite email your builder sent to ${user.email}.`}
      </Text>
      {error && <Banner>{error}</Banner>}
      <Field
        label="Invite code"
        value={code}
        onChangeText={setCode}
        autoCapitalize="characters"
        autoCorrect={false}
        autoFocus
        placeholder="K7QM-4XPA-9CRT"
        onSubmitEditing={submit}
      />
      <Button title="Add project" icon="plus" onPress={submit} loading={busy} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  form: { padding: 24, gap: 16, width: "100%", maxWidth: 440, alignSelf: "center" },
  lead: { fontSize: 15, color: colors.muted, lineHeight: 21 },
});
