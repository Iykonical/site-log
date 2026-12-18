import Feather from "@expo/vector-icons/Feather";
import type { ComponentProps, ReactNode } from "react";
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type ViewStyle,
} from "react-native";

// Site Log's look: warm paper background, white cards, a dark "site board" header and
// safety orange for the one main action on a screen. Text colors meet WCAG AA (4.5:1)
// on the backgrounds they are used on.
export const colors = {
  bg: "#F3F1ED",
  card: "#FFFFFF",
  sunken: "#ECE9E3",
  text: "#1B1F24",
  muted: "#5C636D",
  faint: "#686F78", // placeholders and icons
  border: "#E2DED6",
  ink: "#1F242B", // header boards
  inkText: "#FFFFFF",
  inkMuted: "#B5BBC3",
  inkLine: "#3A414A",
  accent: "#A94C00", // links, selected states and orange text: 5.0:1 on bg
  accentFill: "#F28C28", // safety orange: the main button on a screen, with onAccent text (6.8:1)
  onAccent: "#1B1F24",
  accentBright: "#F59A2C", // highlights on the dark header
  inkGood: "#A6E9C1", // "on track" on the dark header
  accentBg: "#FCEBD9",
  accentText: "#FFFFFF", // on `accent`
  danger: "#B42318",
  dangerBg: "#FDECEA",
  info: "#175CD3",
  infoBg: "#EAF1FF",
  warn: "#93370D",
  warnBg: "#FEF0C7",
  success: "#067647",
  successBg: "#DCFAE6",
  disabledBg: "#DAD6CF",
  disabledText: "#6A7078",
};

export const radius = { sm: 8, md: 12, lg: 16, pill: 999 };

export const shadow: ViewStyle = Platform.select({
  web: { boxShadow: "0 1px 2px rgba(27,31,36,0.06), 0 2px 8px rgba(27,31,36,0.05)" } as ViewStyle,
  default: {
    elevation: 1,
    shadowColor: "#1B1F24",
    shadowOpacity: 0.07,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
  },
})!;

export type IconName = ComponentProps<typeof Feather>["name"];

export function Icon({ name, size = 18, color = colors.text }: { name: IconName; size?: number; color?: string }) {
  return <Feather name={name} size={size} color={color} />;
}

type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";

const BUTTON_TEXT: Record<ButtonVariant, string> = {
  primary: colors.onAccent,
  secondary: colors.text,
  ghost: colors.accent,
  danger: colors.danger,
};

export function Button({
  title,
  onPress,
  disabled,
  loading,
  variant = "primary",
  icon,
  style,
}: {
  title: string;
  onPress: () => void;
  disabled?: boolean;
  loading?: boolean;
  variant?: ButtonVariant;
  icon?: IconName;
  style?: StyleProp<ViewStyle>;
}) {
  const off = disabled || loading;
  const textColor = disabled ? colors.disabledText : BUTTON_TEXT[variant];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!off, busy: !!loading }}
      onPress={onPress}
      disabled={off}
      style={({ pressed }) => [
        styles.button,
        styles[variant],
        disabled && variant !== "ghost" && styles.disabled,
        pressed && styles.pressed,
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={textColor} />
      ) : (
        <View style={styles.buttonInner}>
          {icon && <Icon name={icon} size={18} color={textColor} />}
          <Text style={[styles.buttonText, { color: textColor }]}>{title}</Text>
        </View>
      )}
    </Pressable>
  );
}

export function Field({
  label,
  hint,
  ...input
}: TextInputProps & { label: string; hint?: string }) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput placeholderTextColor={colors.faint} {...input} style={[styles.input, input.style]} />
      {hint ? <Text style={styles.hint}>{hint}</Text> : null}
    </View>
  );
}

// Six-digit codes from email. One box, so paste and the phone's code autofill work.
export function CodeField({ value, onChangeText, onSubmit }: { value: string; onChangeText: (v: string) => void; onSubmit?: () => void }) {
  return (
    <TextInput
      value={value}
      onChangeText={(v) => onChangeText(v.replace(/\D/g, "").slice(0, 6))}
      onSubmitEditing={onSubmit}
      keyboardType="number-pad"
      textContentType="oneTimeCode"
      autoComplete="one-time-code"
      maxLength={6}
      autoFocus
      placeholder="000000"
      placeholderTextColor={colors.disabledBg}
      accessibilityLabel="Six-digit code"
      style={styles.code}
    />
  );
}

const BANNERS = {
  error: { bg: colors.dangerBg, fg: colors.danger, icon: "alert-circle" },
  info: { bg: colors.infoBg, fg: colors.info, icon: "info" },
  warn: { bg: colors.warnBg, fg: colors.warn, icon: "alert-triangle" },
  success: { bg: colors.successBg, fg: colors.success, icon: "check-circle" },
} as const;

export function Banner({ kind = "error", children }: { kind?: keyof typeof BANNERS; children: ReactNode }) {
  const b = BANNERS[kind];
  return (
    <View style={[styles.banner, { backgroundColor: b.bg }]} accessibilityRole="alert">
      <Icon name={b.icon} size={16} color={b.fg} />
      <Text style={[styles.bannerText, { color: b.fg }]}>{children}</Text>
    </View>
  );
}

const PILLS = {
  neutral: { bg: colors.sunken, fg: colors.muted },
  accent: { bg: colors.accentBg, fg: colors.accent },
  warn: { bg: colors.warnBg, fg: colors.warn },
  danger: { bg: colors.dangerBg, fg: colors.danger },
  success: { bg: colors.successBg, fg: colors.success },
  info: { bg: colors.infoBg, fg: colors.info },
} as const;

export type PillTone = keyof typeof PILLS;

export function Pill({ label, tone = "neutral", icon }: { label: string; tone?: PillTone; icon?: IconName }) {
  const p = PILLS[tone];
  return (
    <View style={[styles.pill, { backgroundColor: p.bg }]}>
      {icon && <Icon name={icon} size={12} color={p.fg} />}
      <Text style={[styles.pillText, { color: p.fg }]} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

export function Card({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.card, style]}>{children}</View>;
}

// A tappable row inside a card: icon, title, optional detail, chevron.
export function Row({
  icon,
  title,
  detail,
  onPress,
  tone = "default",
}: {
  icon: IconName;
  title: string;
  detail?: string;
  onPress?: () => void;
  tone?: "default" | "danger";
}) {
  const color = tone === "danger" ? colors.danger : colors.text;
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? "button" : undefined}
      style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.sunken }]}
    >
      <Icon name={icon} size={18} color={tone === "danger" ? colors.danger : colors.muted} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[styles.rowTitle, { color }]}>{title}</Text>
        {detail ? <Text style={styles.rowDetail}>{detail}</Text> : null}
      </View>
      {onPress && <Icon name="chevron-right" size={18} color={colors.faint} />}
    </Pressable>
  );
}

export function SectionTitle({ children }: { children: ReactNode }) {
  return <Text style={styles.sectionTitle}>{children}</Text>;
}

export function EmptyState({
  icon,
  title,
  body,
  action,
}: {
  icon: IconName;
  title: string;
  body: string;
  action?: ReactNode;
}) {
  return (
    <View style={styles.empty}>
      <View style={styles.emptyIcon}>
        <Icon name={icon} size={26} color={colors.accent} />
      </View>
      <Text style={styles.emptyTitle}>{title}</Text>
      <Text style={styles.emptyBody}>{body}</Text>
      {action}
    </View>
  );
}

// A yes/no question. Alert has no web implementation, so the browser build uses confirm().
// `destructive` colours the button red on iOS; off for a positive action like approving.
export function confirm(title: string, message: string, okLabel: string, destructive = true): Promise<boolean> {
  if (Platform.OS === "web") return Promise.resolve(window.confirm(`${title}\n\n${message}`));
  return new Promise((resolve) =>
    Alert.alert(title, message, [
      { text: "Cancel", style: "cancel", onPress: () => resolve(false) },
      { text: okLabel, style: destructive ? "destructive" : "default", onPress: () => resolve(true) },
    ], { cancelable: true, onDismiss: () => resolve(false) }),
  );
}

export function Centered({ children }: { children: ReactNode }) {
  return <View style={styles.centered}>{children}</View>;
}

export function ProgressBar({ value, dark }: { value: number; dark?: boolean }) {
  return (
    <View style={[styles.track, dark && { backgroundColor: colors.inkLine }]}>
      <View
        style={[
          styles.bar,
          { width: `${Math.round(Math.min(1, Math.max(0, value)) * 100)}%`, backgroundColor: dark ? colors.accentBright : colors.accent },
        ]}
      />
    </View>
  );
}

// The Site Log logo: a map pin (the site) holding a check (the record of it), on the orange
// tile. Same geometry as scripts/make-icons.mjs and assets/logo/*.svg, in a 100-unit box:
// pin circle at (50, 42) r 27 with its point r·√2 below, a white disc r 16.5, and the check
// 43,42.5 → 48.5,48 → 57.5,37. The tile shows the mark at 80%, centred 4 units low.
export function BrandMark({ size = 44, tile = true }: { size?: number; tile?: boolean }) {
  const k = tile ? 0.8 : 1;
  const u = (n: number) => (n / 100) * size; // units → px
  const x = (mx: number) => u(50 + (mx - 50) * k);
  const y = (my: number) => u(50 + (my - (tile ? 46 : 50)) * k);
  const pin = u(54 * k);
  const disc = u(33 * k);
  const bar = u(6 * k);
  // One stroke of the check, from a to b: a bar with round ends, turned to its angle.
  const stroke = (ax: number, ay: number, bx: number, by: number): ViewStyle => {
    const len = Math.hypot(x(bx) - x(ax), y(by) - y(ay)) + bar;
    const angle = Math.atan2(y(by) - y(ay), x(bx) - x(ax));
    return {
      position: "absolute",
      width: len,
      height: bar,
      borderRadius: bar / 2,
      backgroundColor: colors.accentFill,
      left: (x(ax) + x(bx)) / 2 - len / 2,
      top: (y(ay) + y(by)) / 2 - bar / 2,
      transform: [{ rotate: `${angle}rad` }],
    };
  };
  return (
    <View
      accessibilityRole="image"
      accessibilityLabel="Site Log"
      style={[{ width: size, height: size }, tile && { backgroundColor: colors.accentFill, borderRadius: size * 0.24 }]}
    >
      {/* A square with three round corners, turned 45° so the sharp one points down. */}
      <View
        style={{
          position: "absolute",
          width: pin,
          height: pin,
          left: x(50) - pin / 2,
          top: y(42) - pin / 2,
          backgroundColor: colors.ink,
          borderTopLeftRadius: pin / 2,
          borderTopRightRadius: pin / 2,
          borderBottomLeftRadius: pin / 2,
          transform: [{ rotate: "45deg" }],
        }}
      />
      <View
        style={{
          position: "absolute",
          width: disc,
          height: disc,
          borderRadius: disc / 2,
          left: x(50) - disc / 2,
          top: y(42) - disc / 2,
          backgroundColor: "#FFFFFF",
        }}
      />
      <View style={stroke(43, 42.5, 48.5, 48)} />
      <View style={stroke(48.5, 48, 57.5, 37)} />
    </View>
  );
}

const styles = StyleSheet.create({
  button: { minHeight: 50, borderRadius: radius.md, alignItems: "center", justifyContent: "center", paddingHorizontal: 18 },
  buttonInner: { flexDirection: "row", alignItems: "center", gap: 8 },
  primary: { backgroundColor: colors.accentFill },
  secondary: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border },
  ghost: { backgroundColor: "transparent", minHeight: 44 },
  danger: { backgroundColor: colors.dangerBg },
  buttonText: { fontSize: 16, fontWeight: "700" },
  disabled: { backgroundColor: colors.disabledBg, borderColor: colors.disabledBg },
  pressed: { opacity: 0.85, transform: [{ scale: 0.99 }] },
  field: { gap: 6 },
  label: { fontSize: 14, fontWeight: "600", color: colors.text },
  hint: { fontSize: 13, color: colors.muted },
  input: {
    minHeight: 50,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: 14,
    fontSize: 16,
    backgroundColor: colors.card,
    color: colors.text,
  },
  code: {
    height: 64,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    backgroundColor: colors.card,
    color: colors.text,
    fontSize: 30,
    fontWeight: "700",
    letterSpacing: 12,
    textAlign: "center",
  },
  banner: { flexDirection: "row", gap: 8, padding: 12, borderRadius: radius.md, alignItems: "flex-start" },
  bannerText: { flex: 1, fontSize: 14, lineHeight: 20 },
  pill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: radius.pill,
    alignSelf: "flex-start",
    maxWidth: "100%",
  },
  pillText: { fontSize: 12, fontWeight: "600" },
  card: { backgroundColor: colors.card, borderRadius: radius.lg, padding: 16, gap: 8, ...shadow },
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 14, paddingHorizontal: 16 },
  rowTitle: { fontSize: 16, fontWeight: "600" },
  rowDetail: { fontSize: 13, color: colors.muted },
  sectionTitle: { fontSize: 13, fontWeight: "700", color: colors.muted, marginTop: 12, marginBottom: 2 },
  empty: { alignItems: "center", gap: 8, paddingVertical: 32, paddingHorizontal: 24 },
  emptyIcon: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: colors.accentBg,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 4,
  },
  emptyTitle: { fontSize: 18, fontWeight: "700", color: colors.text, textAlign: "center" },
  emptyBody: { fontSize: 15, color: colors.muted, textAlign: "center", lineHeight: 21, marginBottom: 8 },
  centered: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24, gap: 12 },
  track: { height: 6, borderRadius: 3, backgroundColor: colors.sunken, overflow: "hidden" },
  bar: { height: 6, borderRadius: 3 },
});
