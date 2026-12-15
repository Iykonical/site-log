import { StyleSheet, Text, View } from "react-native";
import { checkSite, formatDistance } from "./sync/site-check";
import type { EntryRow, Site } from "./sync/types";
import { colors } from "./ui";

// Warnings a reader should see next to an entry. Shown, never blocking: a site manager
// with a weak signal must still be able to log, and the reader judges the warning.
export function evidenceWarnings(entry: EntryRow, site: Site | null): string[] {
  const warnings: string[] = [];
  if (entry.mockedLocation) warnings.push("Fake GPS: the phone reported its location as simulated");
  const check = checkSite(entry, site);
  if (check.kind === "off-site") warnings.push(`Logged ${formatDistance(check.distanceM)} from the site`);
  if (check.kind === "no-location") warnings.push("No location recorded");
  return warnings;
}

export function EvidenceWarnings({ entry, site }: { entry: EntryRow; site: Site | null }) {
  const warnings = evidenceWarnings(entry, site);
  if (warnings.length === 0) return null;
  return (
    <View style={styles.box}>
      {warnings.map((w) => (
        <Text key={w} style={styles.warning}>
          ⚠ {w}
        </Text>
      ))}
    </View>
  );
}

const dateTime = (iso: string) =>
  new Date(iso).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

// The phone's clock can be set to anything; the server's time can't be changed by
// the phone. Both are shown so a backdated entry is visible.
export function EvidenceTimes({ entry }: { entry: EntryRow }) {
  return (
    <View style={{ gap: 2 }}>
      <Text style={styles.time}>Logged on the phone: {dateTime(entry.recordedAt)}</Text>
      <Text style={styles.time}>
        Received by the server: {entry.receivedAt ? dateTime(entry.receivedAt) : "not yet (waiting to upload)"}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { backgroundColor: colors.warnBg, borderRadius: 8, paddingVertical: 6, paddingHorizontal: 10, gap: 2 },
  warning: { color: colors.warn, fontSize: 13, fontWeight: "600" },
  time: { color: colors.muted, fontSize: 13 },
});
