import { router } from "expo-router";
import { StyleSheet, Text, View } from "react-native";
import { Button, colors } from "./ui";

// Shown under the error when the server refuses something because of the plan.
export function SeePlans() {
  return (
    <View style={styles.box}>
      <Text style={styles.text}>See what each plan includes, and ask us to move you to a bigger one.</Text>
      <Button title="See plans" icon="star" variant="secondary" onPress={() => router.push("/plan")} />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: 8, padding: 12, borderRadius: 12, backgroundColor: colors.accentBg },
  text: { color: colors.text, fontSize: 14, lineHeight: 20 },
});
