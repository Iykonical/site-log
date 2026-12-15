import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { api, isOffline } from "./lib/api";
import { getLocation } from "./lib/media";
import { requestSync } from "./sync/sync-service";
import { siteOf, type ProjectRow } from "./sync/types";
import { Banner, Button, colors } from "./ui";

const RADII = [100, 150, 300, 500];
// A fix worse than this can't place the site usefully.
const MAX_SETUP_ACCURACY_M = 50;

// The site's location, set by a manager standing on site. Entries logged outside the
// radius are flagged to everyone who reads them.
export function SitePanel({ project }: { project: ProjectRow }) {
  const site = siteOf(project);
  const isManager = project.role === "MANAGER";
  const [editing, setEditing] = useState(false);
  const [radiusM, setRadiusM] = useState(site?.radiusM ?? 150);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!isManager && !site) return null;

  async function setHere() {
    setBusy(true);
    setError(null);
    try {
      const result = await getLocation();
      if (result.status === "denied") throw new Error("Allow location access in Settings to set the site.");
      if (result.status === "unavailable") throw new Error("No GPS fix. Try again outdoors.");
      const { fix } = result;
      if (fix.mocked) throw new Error("This phone reports a fake location. Turn off any fake-GPS app and try again.");
      if (fix.accuracyM === null || fix.accuracyM > MAX_SETUP_ACCURACY_M) {
        throw new Error(
          `GPS is too weak to set the site (±${Math.round(fix.accuracyM ?? 999)} m). Try again outdoors, away from tall walls.`,
        );
      }
      await api(`/projects/${project.id}`, {
        method: "PATCH",
        body: { site: { latitude: fix.latitude, longitude: fix.longitude, radiusM } },
      });
      await requestSync(); // brings the new site down to this phone
      setEditing(false);
    } catch (err) {
      setError(isOffline(err) ? "Setting the site needs a connection." : err instanceof Error ? err.message : "Couldn't set the site.");
    } finally {
      setBusy(false);
    }
  }

  if (site && !editing) {
    return (
      <View style={styles.row}>
        <Text style={styles.muted}>{`Site location set · entries more than ${site.radiusM} m away are flagged`}</Text>
        {isManager && (
          <Pressable onPress={() => setEditing(true)} accessibilityRole="button" hitSlop={8}>
            <Text style={styles.link}>Change</Text>
          </Pressable>
        )}
      </View>
    );
  }

  return (
    <View style={styles.panel}>
      <Text style={styles.title}>{site ? "Move the site location" : "Set the site location"}</Text>
      <Text style={styles.muted}>
        Stand on site and tap below. Entries logged farther away than the radius get a warning that clients can see.
      </Text>
      {error && <Banner>{error}</Banner>}
      <View style={styles.radii}>
        {RADII.map((r) => (
          <Pressable
            key={r}
            onPress={() => setRadiusM(r)}
            accessibilityRole="button"
            accessibilityState={{ selected: r === radiusM }}
            style={[styles.radius, r === radiusM && styles.radiusOn]}
          >
            <Text style={[styles.radiusText, r === radiusM && styles.radiusTextOn]}>{r} m</Text>
          </Pressable>
        ))}
      </View>
      <Button title={busy ? "Getting location…" : "Use my current location"} onPress={setHere} disabled={busy} />
      {site && <Button title="Cancel" variant="secondary" onPress={() => setEditing(false)} disabled={busy} />}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
  muted: { color: colors.muted, fontSize: 13, flexShrink: 1 },
  link: { color: colors.accent, fontWeight: "600" },
  panel: { backgroundColor: colors.card, borderRadius: 12, padding: 16, borderWidth: 1, borderColor: colors.border, gap: 10 },
  title: { fontSize: 15, fontWeight: "700", color: colors.text },
  radii: { flexDirection: "row", gap: 8 },
  radius: {
    flex: 1,
    alignItems: "center",
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.bg,
  },
  radiusOn: { borderColor: colors.accent, backgroundColor: colors.warnBg },
  radiusText: { color: colors.text },
  radiusTextOn: { color: colors.accent, fontWeight: "700" },
});
