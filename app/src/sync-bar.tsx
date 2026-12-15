import { StyleSheet, Text } from "react-native";
import { useSyncStatus } from "./sync/local";
import { Banner, colors } from "./ui";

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
  if (s.pending > 0) {
    return <Text style={styles.quiet}>{s.state === "syncing" ? `Uploading ${changes(s.pending)}…` : `${changes(s.pending)} waiting to upload`}</Text>;
  }
  if (s.lastSyncedAt) {
    const time = new Date(s.lastSyncedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    return <Text style={styles.quiet}>{`Up to date · synced ${time}`}</Text>;
  }
  return null;
}

const styles = StyleSheet.create({
  quiet: { color: colors.muted, fontSize: 13 },
});
