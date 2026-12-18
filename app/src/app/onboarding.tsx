import { router } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import Animated, {
  Extrapolation,
  interpolate,
  useAnimatedReaction,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { scheduleOnRN } from "react-native-worklets";
import { useOnboarding } from "../lib/onboarding";
import { BrandMark, Button, colors, Icon, type IconName, radius, shadow } from "../ui";

type Chip = { icon: IconName; text: string; tone: "good" | "warn" | "plain" };
type Slide = { icon: IconName; title: string; body: string; chips: [Chip, Chip] };

// What Site Log does, one idea per slide. The chips are the app's own labels.
const SLIDES: Slide[] = [
  {
    icon: "camera",
    title: "Log from site in seconds",
    body: "Photos straight from the camera, a short note and the stage. No signal? It saves on your phone and syncs when you're back online.",
    chips: [
      { icon: "camera", text: "Photo taken 07:42", tone: "plain" },
      { icon: "wifi-off", text: "Saved · will sync", tone: "warn" },
    ],
  },
  {
    icon: "map-pin",
    title: "Proof your client can trust",
    body: "Every entry carries where and when it was made. Reused photos and entries logged away from site are flagged for everyone to see.",
    chips: [
      { icon: "map-pin", text: "On site · 40 m away", tone: "good" },
      { icon: "alert-triangle", text: "Reused photo flagged", tone: "warn" },
    ],
  },
  {
    icon: "layers",
    title: "Every stage, on track",
    body: "Plan the build in stages, sign each one off with photos, and see at a glance what's on track and what's behind.",
    chips: [
      { icon: "check-circle", text: "Foundation signed off", tone: "good" },
      { icon: "clock", text: "Roofing · 3 days behind", tone: "warn" },
    ],
  },
  {
    icon: "mail",
    title: "Clients stay in the loop",
    body: "Clients follow progress on a web page and get a Monday email. Send a PDF report whenever you need one.",
    chips: [
      { icon: "mail", text: "Weekly update sent", tone: "good" },
      { icon: "file-text", text: "Progress report.pdf", tone: "plain" },
    ],
  },
  {
    icon: "users",
    title: "Your whole firm, together",
    body: "Invite your managers and supervisors, choose who works on which site, and see every project in one place.",
    chips: [
      { icon: "user-plus", text: "Bola joined · Supervisor", tone: "good" },
      { icon: "briefcase", text: "6 sites", tone: "plain" },
    ],
  },
];

// The feature carousel shown the first time the app opens on a phone. Skip (bottom right)
// or Continue on the last slide leads to "How will you use Site Log?", and it isn't shown
// again on this phone.
export default function OnboardingScreen() {
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { finish } = useOnboarding();
  const scrollX = useSharedValue(0);
  const [index, setIndex] = useState(0);
  const last = index === SLIDES.length - 1;

  const onScroll = useAnimatedScrollHandler((e) => {
    scrollX.value = e.contentOffset.x;
  });
  // The slide in view, for the buttons: rounded so it switches halfway through a swipe.
  useAnimatedReaction(
    () => Math.round(scrollX.value / width),
    (i, prev) => {
      if (i !== prev) scheduleOnRN(setIndex, i);
    },
    [width],
  );

  const done = () => {
    finish();
    router.replace("/welcome");
  };

  return (
    <View style={[styles.screen, { paddingTop: insets.top + 12 }]}>
      <View style={styles.brandRow}>
        <BrandMark size={30} />
        <Text style={styles.brand}>Site Log</Text>
      </View>

      <Animated.ScrollView
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onScroll={onScroll}
        scrollEventThrottle={16}
        style={{ flex: 1 }}
      >
        {SLIDES.map((slide, i) => (
          <SlideView key={slide.title} slide={slide} i={i} width={width} scrollX={scrollX} />
        ))}
      </Animated.ScrollView>

      <View style={[styles.bar, { paddingBottom: insets.bottom + 16 }]}>
        <View style={styles.dots} accessibilityLabel={`Slide ${index + 1} of ${SLIDES.length}`}>
          {SLIDES.map((s, i) => (
            <Dot key={s.title} i={i} width={width} scrollX={scrollX} />
          ))}
        </View>
        {last ? (
          <Button title="Continue" icon="arrow-right" onPress={done} style={styles.continue} />
        ) : (
          <Pressable onPress={done} accessibilityRole="button" hitSlop={12} style={styles.skip}>
            <Text style={styles.skipText}>Skip</Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}

function SlideView({ slide, i, width, scrollX }: { slide: Slide; i: number; width: number; scrollX: SharedValue<number> }) {
  const range = [(i - 1) * width, i * width, (i + 1) * width];
  // The picture drifts slower than the page (parallax); the text fades as it leaves.
  const art = useAnimatedStyle(() => ({
    transform: [
      { translateX: interpolate(scrollX.value, range, [width * 0.35, 0, -width * 0.35], Extrapolation.CLAMP) },
      { scale: interpolate(scrollX.value, range, [0.85, 1, 0.85], Extrapolation.CLAMP) },
    ],
  }));
  const text = useAnimatedStyle(() => ({
    opacity: interpolate(scrollX.value, range, [0, 1, 0], Extrapolation.CLAMP),
    transform: [{ translateY: interpolate(scrollX.value, range, [16, 0, 16], Extrapolation.CLAMP) }],
  }));

  return (
    <View style={[styles.slide, { width }]}>
      <View style={styles.stage}>
        <Animated.View style={[styles.art, art]}>
          <View style={styles.halo}>
            <View style={styles.circle}>
              <Icon name={slide.icon} size={54} color={colors.onAccent} />
            </View>
          </View>
          <FloatingChip chip={slide.chips[0]} style={styles.chipTop} delay={0} />
          <FloatingChip chip={slide.chips[1]} style={styles.chipBottom} delay={700} />
        </Animated.View>
      </View>
      <Animated.View style={[styles.copy, text]}>
        <Text style={styles.title}>{slide.title}</Text>
        <Text style={styles.body}>{slide.body}</Text>
      </Animated.View>
    </View>
  );
}

const TONES = {
  good: { fg: colors.success, bg: colors.successBg },
  warn: { fg: colors.warn, bg: colors.warnBg },
  plain: { fg: colors.text, bg: colors.sunken },
} as const;

// A label from the app that bobs gently, as if pinned to the picture.
function FloatingChip({ chip, style, delay }: { chip: Chip; style: object; delay: number }) {
  const reduceMotion = useReducedMotion();
  const y = useSharedValue(0);
  useEffect(() => {
    if (reduceMotion) return;
    const t = setTimeout(() => {
      y.set(withRepeat(withSequence(withTiming(-6, { duration: 1400 }), withTiming(0, { duration: 1400 })), -1));
    }, delay);
    return () => clearTimeout(t);
  }, [delay, reduceMotion, y]);
  const float = useAnimatedStyle(() => ({ transform: [{ translateY: y.get() }] }));
  const tone = TONES[chip.tone];
  return (
    <Animated.View style={[styles.chip, style, float]}>
      <View style={[styles.chipIcon, { backgroundColor: tone.bg }]}>
        <Icon name={chip.icon} size={14} color={tone.fg} />
      </View>
      <Text style={styles.chipText}>{chip.text}</Text>
    </Animated.View>
  );
}

function Dot({ i, width, scrollX }: { i: number; width: number; scrollX: SharedValue<number> }) {
  const style = useAnimatedStyle(() => {
    const t = interpolate(scrollX.value, [(i - 1) * width, i * width, (i + 1) * width], [0, 1, 0], Extrapolation.CLAMP);
    return { width: 8 + 16 * t, opacity: 0.35 + 0.65 * t };
  });
  return <Animated.View style={[styles.dot, style]} />;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  brandRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 24, paddingBottom: 8 },
  brand: { fontSize: 18, fontWeight: "800", color: colors.text },
  slide: { flex: 1, paddingHorizontal: 24 },
  stage: {
    flex: 1,
    maxHeight: 400,
    marginTop: 8,
    borderRadius: radius.lg * 1.5,
    backgroundColor: colors.ink,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  art: { width: 280, height: 280, alignItems: "center", justifyContent: "center" },
  halo: {
    width: 190,
    height: 190,
    borderRadius: 95,
    backgroundColor: "rgba(242, 140, 40, 0.16)",
    alignItems: "center",
    justifyContent: "center",
  },
  circle: {
    width: 124,
    height: 124,
    borderRadius: 62,
    backgroundColor: colors.accentFill,
    alignItems: "center",
    justifyContent: "center",
  },
  chip: {
    position: "absolute",
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingVertical: 8,
    paddingLeft: 8,
    paddingRight: 12,
    borderRadius: radius.pill,
    backgroundColor: colors.card,
    ...shadow,
  },
  chipTop: { top: 22, left: -6 },
  chipBottom: { bottom: 26, right: -6 },
  chipIcon: { width: 24, height: 24, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  chipText: { fontSize: 13, fontWeight: "700", color: colors.text },
  copy: { paddingTop: 28, paddingBottom: 12, gap: 10, maxWidth: 520 },
  title: { fontSize: 28, fontWeight: "800", color: colors.text, lineHeight: 34 },
  body: { fontSize: 16, color: colors.muted, lineHeight: 23 },
  bar: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 24, paddingTop: 8 },
  dots: { flexDirection: "row", gap: 6, alignItems: "center" },
  dot: { height: 8, borderRadius: 4, backgroundColor: colors.accentFill },
  skip: { paddingVertical: 12, paddingHorizontal: 8 },
  skipText: { fontSize: 16, fontWeight: "700", color: colors.muted },
  continue: { paddingHorizontal: 22 },
});
