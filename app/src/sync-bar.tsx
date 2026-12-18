import { StyleSheet, Text, View } from "react-native";
import { useSyncStatus } from "./sync/local";
import { Banner, colors, Icon, type IconName } from "./ui";

const changes = (n: number) => `${n} ${n === 1 ? "change" : "changes"}`;

// One line saying whether everything on this phone has reached the server.
export function SyncBar() {
  const s = useSyncStatus();

  if (s.attention > 0) {
    return (
      <Banner>{`${s.attention} ${s.attention === 1 ? "entry needs" : "entries need"} your attention (marked below).`}</Banner>
    );
  }
  if (s.state === "offline") {
    return (
      <Banner kind="info">
        {s.pending > 0
          ? `Offline. ${changes(s.pending)} saved on this phone will upload when you're back online.`
          : "Offline. Showing what's saved on this phone."}
      </Banner>
    );
  }
  if (s.state === "error") {
    return <Banner kind="info">{`Can't sync right now (${s.error ?? "server error"}). Retrying automatically.`}</Banner>;
  }
  return null;
}

// The same status, as a small chip for the dark header boards.
export function SyncChip() {
  const s = useSyncStatus();
  let icon: IconName = "check-circle";
  let text = "Up to date";
  let tone = colors.inkMuted;
  if (s.attention > 0) {
    icon = "alert-circle";
    text = `${s.attention} ${s.attention === 1 ? "entry needs" : "entries need"} attention`;
    tone = colors.accentBright;
  } else if (s.state === "offline") {
    icon = "wifi-off";
    text = s.pending > 0 ? `Offline · ${changes(s.pending)} saved on this phone` : "Offline · showing saved data";
  } else if (s.state === "error") {
    icon = "cloud-off";
    text = "Can't sync right now · retrying";
  } else if (s.pending > 0) {
    icon = "upload-cloud";
    text = s.state === "syncing" ? `Uploading ${changes(s.pending)}…` : `${changes(s.pending)} waiting to upload`;
  } else if (s.state === "syncing" && !s.lastSyncedAt) {
    icon = "refresh-cw";
    text = "Syncing…";
  } else if (s.lastSyncedAt) {
    const time = new Date(s.lastSyncedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    text = `Up to date · synced ${time}`;
  }
  return (
    <View style={styles.chip} accessibilityRole="text" accessibilityLiveRegion="polite">
      <Icon name={icon} size={14} color={tone} />
      <Text style={[styles.chipText, { color: tone }]}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  chip: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 4 },
  chipText: { fontSize: 13, fontWeight: "600" },
});
