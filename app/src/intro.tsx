import { setStatusBarStyle } from "expo-status-bar";
import { useEffect } from "react";
import { StyleSheet, View } from "react-native";
import Animated, { FadeIn, FadeInDown, useReducedMotion, ZoomIn } from "react-native-reanimated";
import { TAGLINE } from "./lib/brand";
import { BrandMark, colors } from "./ui";

// What the app shows as it opens: the logo, the name and the tagline, on the dark board
// colour of the native splash screen, so one hands over to the other without a flash.
export function Intro() {
  const reduceMotion = useReducedMotion();
  // Light clock and battery on the dark board; the screens after it set their own.
  useEffect(() => setStatusBarStyle("light"), []);
  const anim = <T,>(a: T) => (reduceMotion ? undefined : a);
  return (
    <View style={styles.screen} accessibilityLabel={`Site Log. ${TAGLINE}`}>
      <Animated.View entering={anim(ZoomIn.springify().damping(14).mass(0.8))}>
        <BrandMark size={96} />
      </Animated.View>
      <Animated.Text entering={anim(FadeInDown.delay(250).duration(450))} style={styles.name}>
        Site Log
      </Animated.Text>
      <Animated.Text entering={anim(FadeIn.delay(550).duration(500))} style={styles.tagline}>
        {TAGLINE}
      </Animated.Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center", gap: 6 },
  name: { marginTop: 18, fontSize: 34, fontWeight: "800", color: colors.inkText, letterSpacing: -0.5 },
  tagline: { fontSize: 16, fontWeight: "600", color: colors.accentBright, letterSpacing: 0.2 },
});
