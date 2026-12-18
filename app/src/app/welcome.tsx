import { router } from "expo-router";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { SignupPath } from "../lib/firm";
import { BrandMark, Button, colors, Icon, type IconName, radius, shadow } from "../ui";

const CHOICES: { path: SignupPath; icon: IconName; title: string; body: string }[] = [
  {
    path: "firm",
    icon: "briefcase",
    title: "We're a building firm",
    body: "Set up your firm, invite your managers and supervisors, and see every site in one place.",
  },
  {
    path: "join",
    icon: "users",
    title: "I'm joining my firm",
    body: "You have an invite code from your firm's owner or admin.",
  },
  {
    path: "solo",
    icon: "user",
    title: "I work on my own",
    body: "Log your own sites. You can set up or join a firm later.",
  },
];

// The first screen for someone signed out: who they are decides how their account is set up,
// so firm staff don't end up with personal accounts and projects outside their firm.
export default function WelcomeScreen() {
  const insets = useSafeAreaInsets();
  return (
    <ScrollView
      style={{ backgroundColor: colors.bg }}
      contentContainerStyle={[styles.page, { paddingTop: insets.top + 24, paddingBottom: insets.bottom + 24 }]}
    >
      <View style={styles.brandRow}>
        <BrandMark />
        <Text style={styles.brand}>Site Log</Text>
      </View>
      <Text style={styles.title}>Every site, every day, on record.</Text>
      <Text style={styles.lead}>How will you use Site Log?</Text>

      <View style={styles.choices}>
        {CHOICES.map((c) => (
          <Pressable
            key={c.path}
            accessibilityRole="button"
            accessibilityLabel={`${c.title}. ${c.body}`}
            onPress={() => router.push({ pathname: "/signup", params: { path: c.path } })}
            style={({ pressed }) => [styles.choice, pressed && styles.pressed]}
          >
            <View style={styles.choiceIcon}>
              <Icon name={c.icon} size={22} color={colors.accent} />
            </View>
            <View style={styles.choiceText}>
              <Text style={styles.choiceTitle}>{c.title}</Text>
              <Text style={styles.choiceBody}>{c.body}</Text>
            </View>
            <Icon name="chevron-right" size={20} color={colors.faint} />
          </Pressable>
        ))}
      </View>

      <Button title="I already have an account" icon="log-in" variant="secondary" onPress={() => router.push("/login")} />
      <Text style={styles.client}>
        {"Following a build as a client? You don't need the app: open the invite link your builder sent you."}
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { padding: 24, gap: 16, width: "100%", maxWidth: 480, alignSelf: "center" },
  brandRow: { flexDirection: "row", alignItems: "center", gap: 12, marginBottom: 8 },
  brand: { fontSize: 22, fontWeight: "800", color: colors.text },
  title: { fontSize: 28, fontWeight: "800", color: colors.text, lineHeight: 34 },
  lead: { fontSize: 17, color: colors.muted, fontWeight: "600" },
  choices: { gap: 12, marginBottom: 8 },
  choice: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    padding: 16,
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    ...shadow,
  },
  pressed: { borderColor: colors.accentFill, backgroundColor: colors.accentBg },
  choiceIcon: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.accentBg,
    alignItems: "center",
    justifyContent: "center",
  },
  choiceText: { flex: 1, gap: 3 },
  choiceTitle: { fontSize: 17, fontWeight: "700", color: colors.text },
  choiceBody: { fontSize: 14, color: colors.muted, lineHeight: 19 },
  client: { fontSize: 14, color: colors.muted, lineHeight: 20, textAlign: "center", marginTop: 4 },
});
