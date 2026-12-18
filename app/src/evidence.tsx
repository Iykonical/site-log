import { StyleSheet, Text, View } from "react-native";
import { checkSite, formatDistance } from "./sync/site-check";
import type { EntryRow, Site } from "./sync/types";
import { colors, Pill, type IconName } from "./ui";

// Warnings a reader should see next to an entry. Shown, never blocking: a site manager
// with a weak signal must still be able to log, and the reader judges the warning.
export function evidenceWarnings(entry: EntryRow, site: Site | null): string[] {
  return warningItems(entry, site).map((w) => w.text);
}

function warningItems(entry: EntryRow, site: Site | null): { text: string; icon: IconName }[] {
  const warnings: { text: string; icon: IconName }[] = [];
  if (entry.mockedLocation) warnings.push({ text: "Fake GPS: the phone reported its location as simulated", icon: "alert-octagon" });
  const check = checkSite(entry, site);
  if (check.kind === "off-site") warnings.push({ text: `Logged ${formatDistance(check.distanceM)} from the site`, icon: "map-pin" });
  if (check.kind === "no-location") warnings.push({ text: "No location recorded", icon: "map-pin" });
  return warnings;
}

export function EvidenceWarnings({ entry, site }: { entry: EntryRow; site: Site | null }) {
  const warnings = warningItems(entry, site);
  if (warnings.length === 0) return null;
  return (
    <View style={styles.pills}>
      {warnings.map((w) => (
        <Pill key={w.text} label={w.text} tone="warn" icon={w.icon} />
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
  pills: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  time: { color: colors.muted, fontSize: 13 },
});
