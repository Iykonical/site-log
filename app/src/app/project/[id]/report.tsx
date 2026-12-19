import { useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { errorMessage, isOffline } from "../../../lib/api";
import { localDate } from "../../../lib/media";
import { shareReport } from "../../../lib/report";
import { useLocalQuery } from "../../../sync/local";
import { getProject } from "../../../sync/store";
import { Banner, Button, colors } from "../../../ui";
import { isPlanLimit } from "../../../lib/plan";
import { SeePlans } from "../../../see-plans";

const MAX_DAYS = 31;

const shiftDay = (date: string, days: number) => {
  const [y, m, d] = date.split("-").map(Number);
  return localDate(new Date(y!, m! - 1, d! + days));
};
const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;

// Pick a period, get a PDF of it with every entry and photo, and share it.
export default function ReportScreen() {
  const { id: projectId } = useLocalSearchParams<{ id: string }>();
  const project = useLocalQuery((db) => getProject(db, projectId), [projectId]);
  const today = localDate();
  const [to, setTo] = useState(today);
  const [from, setFrom] = useState(shiftDay(today, -6));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [limited, setLimited] = useState(false);

  const days = daysBetween(from, to);

  async function create() {
    setBusy(true);
    setError(null);
    try {
      const name = (project?.name ?? "site").replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "-") || "site";
      await shareReport(projectId, from, to, `${name}-${from}-to-${to}.pdf`);
    } catch (err) {
      setError(isOffline(err) ? "Creating a report needs a connection. Try again when you're online." : errorMessage(err));
      setLimited(isPlanLimit(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <ScrollView contentContainerStyle={styles.form}>
      <Text style={styles.intro}>
        A PDF of every entry and photo in the period, grouped by day. Share it by email, WhatsApp, or save it to your files.
      </Text>
      {error && <Banner>{error}</Banner>}
      {limited && <SeePlans />}

      <DayStepper
        label="From"
        value={from}
        onChange={setFrom}
        canBack={daysBetween(shiftDay(from, -1), to) <= MAX_DAYS}
        canForward={from < to}
      />
      <DayStepper label="To" value={to} onChange={setTo} canBack={to > from} canForward={to < today && daysBetween(from, shiftDay(to, 1)) <= MAX_DAYS} />
      <Text style={styles.muted}>{`${days} ${days === 1 ? "day" : "days"} (up to ${MAX_DAYS})`}</Text>

      <View style={styles.row}>
        {[7, 14, 31].map((n) => (
          <Button
            key={n}
            title={`${n} days`}
            variant="secondary"
            style={{ flex: 1 }}
            onPress={() => {
              setTo(today);
              setFrom(shiftDay(today, -(n - 1)));
            }}
          />
        ))}
      </View>

      <Button title={busy ? "Creating report…" : "Create and share PDF"} onPress={create} disabled={busy} />
    </ScrollView>
  );
}

function DayStepper(props: { label: string; value: string; onChange: (d: string) => void; canBack: boolean; canForward: boolean }) {
  return (
    <View style={styles.stepper}>
      <Text style={styles.label}>{props.label}</Text>
      <View style={styles.stepperRow}>
        <Step label="‹" a11y={`${props.label}: previous day`} disabled={!props.canBack} onPress={() => props.onChange(shiftDay(props.value, -1))} />
        <Text style={styles.day}>{props.value}</Text>
        <Step label="›" a11y={`${props.label}: next day`} disabled={!props.canForward} onPress={() => props.onChange(shiftDay(props.value, 1))} />
      </View>
    </View>
  );
}

function Step(props: { label: string; a11y: string; disabled: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={props.onPress}
      disabled={props.disabled}
      accessibilityRole="button"
      accessibilityLabel={props.a11y}
      hitSlop={8}
      style={[styles.step, props.disabled && { opacity: 0.3 }]}
    >
      <Text style={styles.stepText}>{props.label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  form: { padding: 16, gap: 16, width: "100%", maxWidth: 720, alignSelf: "center" },
  intro: { color: colors.text, fontSize: 15, lineHeight: 21 },
  muted: { color: colors.muted, fontSize: 13 },
  label: { fontSize: 14, fontWeight: "600", color: colors.text },
  row: { flexDirection: "row", gap: 8 },
  stepper: { gap: 6 },
  stepperRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  day: { fontSize: 17, fontWeight: "700", color: colors.text },
  step: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
  },
  stepText: { fontSize: 22, color: colors.text, marginTop: -2 },
});
