import { router } from "expo-router";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import Animated, {
  FadeIn,
  FadeInDown,
  LinearTransition,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { SignupPath } from "../lib/firm";
import { BrandMark, Button, colors, Icon, type IconName, radius, shadow } from "../ui";

// "client" isn't a signup: clients come in with the code from their builder's email.
type Path = SignupPath | "client";
type Choice = { path: Path; icon: IconName; title: string; body: string; steps: string[]; cta: string };

const CHOICES: Choice[] = [
  {
    path: "firm",
    icon: "briefcase",
    title: "We're a building firm",
    body: "Set up your firm, invite your managers and supervisors, and see every site in one place.",
    steps: ["Name your firm and create your account", "Confirm your email with a 6-digit code", "Invite your staff with one-time codes"],
    cta: "Set up my firm",
  },
  {
    path: "join",
    icon: "users",
    title: "I'm joining my firm",
    body: "You have an invite code from your firm's owner or admin.",
    steps: ["Enter the code your firm sent you", "Create your account", "Confirm your email, and you're in"],
    cta: "Join my firm",
  },
  {
    path: "solo",
    icon: "user",
    title: "I work on my own",
    body: "Log your own sites. You can set up or join a firm later.",
    steps: ["Create your account", "Confirm your email", "Add your first site"],
    cta: "Get started",
  },
  {
    path: "client",
    icon: "home",
    title: "I'm a client",
    body: "Your builder emailed you a code to follow your project.",
    steps: ["Enter the code from your builder's email", "Choose a password", "Follow every stage, ask questions, approve"],
    cta: "Enter my code",
  },
];

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

// The first screen for someone signed out: who they are decides how their account is set up,
// so firm staff don't end up with personal accounts and projects outside their firm.
// Tapping a choice opens it to show what happens next; the others step back.
export default function WelcomeScreen() {
  const insets = useSafeAreaInsets();
  const reduceMotion = useReducedMotion();
  const [selected, setSelected] = useState<Path | null>(null);
  // Entrances run once, top to bottom; none when the phone asks for less motion.
  const enter = (i: number) => (reduceMotion ? undefined : FadeInDown.delay(80 + i * 90).duration(450));

  return (
    <ScrollView
      style={{ backgroundColor: colors.bg }}
      contentContainerStyle={[styles.page, { paddingTop: insets.top + 24, paddingBottom: insets.bottom + 24 }]}
    >
      <Animated.View entering={enter(0)} style={styles.brandRow}>
        <BrandMark />
        <Text style={styles.brand}>Site Log</Text>
      </Animated.View>
      <Animated.Text entering={enter(1)} style={styles.title}>
        Every site, every day, on record.
      </Animated.Text>
      <Animated.Text entering={enter(2)} style={styles.lead}>
        How will you use Site Log?
      </Animated.Text>

      <View style={styles.choices}>
        {CHOICES.map((c, i) => (
          <Animated.View key={c.path} entering={enter(3 + i)}>
            <ChoiceCard
              choice={c}
              open={selected === c.path}
              dimmed={selected !== null && selected !== c.path}
              reduceMotion={reduceMotion}
              onPress={() => setSelected((s) => (s === c.path ? null : c.path))}
            />
          </Animated.View>
        ))}
      </View>

      <Animated.View entering={enter(7)} layout={reduceMotion ? undefined : LinearTransition.duration(250)} style={styles.footer}>
        <Button title="I already have an account" icon="log-in" variant="secondary" onPress={() => router.push("/login")} />
      </Animated.View>
    </ScrollView>
  );
}

function ChoiceCard({
  choice,
  open,
  dimmed,
  reduceMotion,
  onPress,
}: {
  choice: Choice;
  open: boolean;
  dimmed: boolean;
  reduceMotion: boolean;
  onPress: () => void;
}) {
  const scale = useSharedValue(1);
  const pressStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.get() }] }));
  const fadeStyle = useAnimatedStyle(() => ({ opacity: withTiming(dimmed ? 0.55 : 1, { duration: 200 }) }));
  const chevronStyle = useAnimatedStyle(
    () => ({ transform: [{ rotate: withTiming(open ? "90deg" : "0deg", { duration: reduceMotion ? 0 : 220 }) }] }),
  );

  return (
    <Animated.View
      layout={reduceMotion ? undefined : LinearTransition.springify().damping(18)}
      style={[styles.card, open && styles.cardOpen, fadeStyle]}
    >
      <AnimatedPressable
        accessibilityRole="button"
        accessibilityLabel={`${choice.title}. ${choice.body}`}
        accessibilityState={{ expanded: open }}
        onPress={onPress}
        onPressIn={() => {
          if (!reduceMotion) scale.set(withSpring(0.97, { damping: 15, stiffness: 300 }));
        }}
        onPressOut={() => {
          scale.set(withSpring(1, { damping: 12, stiffness: 220 }));
        }}
        style={[styles.choiceHead, pressStyle]}
      >
        <View style={[styles.choiceIcon, open && styles.choiceIconOpen]}>
          <Icon name={choice.icon} size={22} color={open ? colors.onAccent : colors.accent} />
        </View>
        <View style={styles.choiceText}>
          <Text style={styles.choiceTitle}>{choice.title}</Text>
          <Text style={styles.choiceBody}>{choice.body}</Text>
        </View>
        <Animated.View style={chevronStyle}>
          <Icon name="chevron-right" size={20} color={open ? colors.accent : colors.faint} />
        </Animated.View>
      </AnimatedPressable>

      {open && (
        <Animated.View entering={reduceMotion ? undefined : FadeIn.duration(250).delay(80)} style={styles.details}>
          {choice.steps.map((step, i) => (
            <Animated.View
              key={step}
              entering={reduceMotion ? undefined : FadeInDown.delay(120 + i * 70).duration(300)}
              style={styles.step}
            >
              <View style={styles.stepNumber}>
                <Text style={styles.stepNumberText}>{i + 1}</Text>
              </View>
              <Text style={styles.stepText}>{step}</Text>
            </Animated.View>
          ))}
          <Button
            title={choice.cta}
            icon="arrow-right"
            onPress={() =>
              choice.path === "client"
                ? router.push("/client-code")
                : router.push({ pathname: "/signup", params: { path: choice.path } })
            }
          />
        </Animated.View>
      )}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  page: { padding: 24, gap: 16, width: "100%", maxWidth: 480, alignSelf: "center" },
  brandRow: { flexDirection: "row", alignItems: "center", gap: 12, marginBottom: 8 },
  brand: { fontSize: 22, fontWeight: "800", color: colors.text },
  title: { fontSize: 28, fontWeight: "800", color: colors.text, lineHeight: 34 },
  lead: { fontSize: 17, color: colors.muted, fontWeight: "600" },
  choices: { gap: 12, marginBottom: 8 },
  card: {
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    borderWidth: 1.5,
    borderColor: colors.border,
    overflow: "hidden",
    ...shadow,
  },
  cardOpen: { borderColor: colors.accentFill },
  choiceHead: { flexDirection: "row", alignItems: "center", gap: 14, padding: 16 },
  choiceIcon: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.accentBg,
    alignItems: "center",
    justifyContent: "center",
  },
  choiceIconOpen: { backgroundColor: colors.accentFill },
  choiceText: { flex: 1, gap: 3 },
  choiceTitle: { fontSize: 17, fontWeight: "700", color: colors.text },
  choiceBody: { fontSize: 14, color: colors.muted, lineHeight: 19 },
  details: { paddingHorizontal: 16, paddingBottom: 16, gap: 10 },
  step: { flexDirection: "row", alignItems: "center", gap: 12 },
  stepNumber: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: colors.ink,
    alignItems: "center",
    justifyContent: "center",
  },
  stepNumberText: { color: colors.inkText, fontSize: 13, fontWeight: "800" },
  stepText: { flex: 1, fontSize: 15, color: colors.text },
  footer: { gap: 16 },
});
