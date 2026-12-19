import { Stack, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { api, errorMessage } from "../../../lib/api";
import { formatDay } from "../../../lib/dates";
import { useRemote } from "../../../lib/use-remote";
import { useDb, useLocalQuery } from "../../../sync/local";
import { getProject, setLocalMaterials } from "../../../sync/store";
import type { Material } from "../../../sync/types";
import { Banner, Button, Card, colors, confirm, EmptyState, Field, Icon, ProgressBar, radius } from "../../../ui";

// Materials: what was planned for the build against what actually arrived on site.
// Every delivery is recorded on a dated entry, with its photos, so the client can see
// that what they paid for was delivered. Quantities only: prices stay between the
// builder and the client.

type Summary = Material & {
  delivered: number;
  deliveries: { quantity: number; entryId: string; date: string; note: string; by: string; photoCount: number }[];
};

const num = (n: number) => (Number.isInteger(n) ? n.toLocaleString() : (Math.round(n * 1000) / 1000).toLocaleString());

export default function MaterialsScreen() {
  const { id: projectId } = useLocalSearchParams<{ id: string }>();
  const db = useDb();
  const project = useLocalQuery((db) => getProject(db, projectId), [projectId]);
  const fetchSummary = useCallback(() => api<{ materials: Summary[] }>(`/projects/${projectId}/materials`), [projectId]);
  const { data, error, reload } = useRemote(fetchSummary, "Materials need a connection. Pull down to try again.");
  useFocusEffect(
    useCallback(() => {
      reload();
    }, [reload]),
  );
  const [refreshing, setRefreshing] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const isManager = project?.role === "MANAGER";

  // Manager changes return the new list; keep the phone's copy (for the entry form) in step.
  async function change(path: string, method: string, body?: unknown) {
    setActionError(null);
    try {
      const res = await api<{ materials: Material[] }>(`/projects/${projectId}/materials${path}`, { method, body });
      await setLocalMaterials(db, projectId, res.materials);
      await reload();
      return true;
    } catch (err) {
      setActionError(errorMessage(err));
      return false;
    }
  }

  const planned = data?.materials.filter((m) => m.planned !== null) ?? [];
  const over = planned.filter((m) => m.delivered > m.planned!);

  return (
    <ScrollView
      contentContainerStyle={styles.page}
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          tintColor={colors.accent}
          onRefresh={async () => {
            setRefreshing(true);
            await reload();
            setRefreshing(false);
          }}
        />
      }
    >
      <Stack.Screen options={{ title: "Materials" }} />
      <Text style={styles.intro}>
        {project?.role === "CLIENT"
          ? "What the builder planned to use, and what has arrived on site. Each delivery links to the day it was logged, with photos."
          : "Record deliveries on the day's entry, with a photo of the load and the delivery note. Clients see these totals."}
      </Text>
      {error && <Banner kind="warn">{error}</Banner>}
      {actionError && <Banner>{actionError}</Banner>}
      {over.length > 0 && (
        <Banner kind="warn">{`More delivered than planned: ${over.map((m) => m.name).join(", ")}.`}</Banner>
      )}
      {data && data.materials.length === 0 && (
        <EmptyState icon="truck" title="No materials listed" body="A manager can add the materials this build uses." />
      )}
      {data?.materials.map((m) => (
        <MaterialCard key={m.id} material={m} isManager={isManager} change={change} />
      ))}
      {isManager && data && <AddMaterial change={change} />}
    </ScrollView>
  );
}

function MaterialCard({
  material: m,
  isManager,
  change,
}: {
  material: Summary;
  isManager: boolean;
  change: (path: string, method: string, body?: unknown) => Promise<boolean>;
}) {
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(m.name);
  const [unit, setUnit] = useState(m.unit);
  const [planned, setPlanned] = useState(m.planned === null ? "" : String(m.planned));
  const [busy, setBusy] = useState(false);
  const share = m.planned ? m.delivered / m.planned : null;
  const overBy = m.planned !== null && m.delivered > m.planned ? m.delivered - m.planned : 0;

  async function save() {
    const p = planned.trim() === "" ? null : Number(planned.replace(",", "."));
    if (p !== null && (!Number.isFinite(p) || p <= 0)) return;
    setBusy(true);
    if (await change(`/${m.id}`, "PATCH", { name: name.trim(), unit: unit.trim(), planned: p })) setEditing(false);
    setBusy(false);
  }

  async function remove() {
    if (!(await confirm(`Remove ${m.name}?`, "It comes off this project's list.", "Remove"))) return;
    setBusy(true);
    await change(`/${m.id}`, "DELETE");
    setBusy(false);
  }

  return (
    <Card style={{ gap: 10 }}>
      <Pressable
        onPress={() => setOpen(!open)}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        style={{ gap: 8 }}
      >
        <View style={styles.head}>
          <Text style={styles.name}>{m.name}</Text>
          <Text style={styles.total}>
            {num(m.delivered)}
            {m.planned !== null ? ` of ${num(m.planned)}` : ""} {m.unit}
          </Text>
        </View>
        {share !== null && <ProgressBar value={Math.min(share, 1)} />}
        <Text style={[styles.muted, overBy > 0 && { color: colors.warn, fontWeight: "700" }]}>
          {overBy > 0
            ? `${num(overBy)} ${m.unit} more than planned`
            : share !== null
              ? `${Math.round(share * 100)}% of the planned amount delivered`
              : m.delivered > 0
                ? "No planned amount set"
                : "Nothing delivered yet"}
          {m.deliveries.length > 0 ? ` · ${m.deliveries.length} ${m.deliveries.length === 1 ? "delivery" : "deliveries"}` : ""}
        </Text>
      </Pressable>

      {open &&
        m.deliveries.map((d, i) => (
          <View key={`${d.entryId}-${i}`} style={styles.delivery}>
            <View style={styles.head}>
              <Text style={styles.deliveryQty}>
                {num(d.quantity)} {m.unit}
              </Text>
              <Text style={styles.muted}>{formatDay(d.date)}</Text>
            </View>
            {d.note ? (
              <Text style={styles.deliveryNote} numberOfLines={2}>
                {d.note}
              </Text>
            ) : null}
            <View style={styles.metaRow}>
              <Text style={styles.muted}>{d.by}</Text>
              {d.photoCount > 0 ? (
                <View style={styles.metaRow}>
                  <Icon name="image" size={12} color={colors.muted} />
                  <Text style={styles.muted}>{d.photoCount}</Text>
                </View>
              ) : (
                <Text style={[styles.muted, { color: colors.warn }]}>No photo</Text>
              )}
            </View>
          </View>
        ))}

      {isManager && !editing && (
        <View style={styles.row}>
          <Button title="Edit" icon="edit-2" variant="ghost" onPress={() => setEditing(true)} style={{ flex: 1 }} />
          {m.deliveries.length === 0 && (
            <Button title="Remove" variant="ghost" onPress={remove} disabled={busy} style={{ flex: 1 }} />
          )}
        </View>
      )}
      {editing && (
        <View style={{ gap: 10 }}>
          <Field label="Name" value={name} onChangeText={setName} editable={!busy} />
          <View style={styles.row}>
            <View style={{ flex: 1 }}>
              <Field label="Unit" value={unit} onChangeText={setUnit} editable={!busy} />
            </View>
            <View style={{ flex: 1 }}>
              <Field
                label="Planned total"
                value={planned}
                onChangeText={(t) => setPlanned(t.replace(/[^0-9.,]/g, ""))}
                keyboardType="decimal-pad"
                placeholder="Not set"
                editable={!busy}
              />
            </View>
          </View>
          <View style={styles.row}>
            <Button title="Cancel" variant="secondary" onPress={() => setEditing(false)} disabled={busy} style={{ flex: 1 }} />
            <Button title="Save" onPress={save} disabled={busy || !name.trim() || !unit.trim()} style={{ flex: 1 }} />
          </View>
        </View>
      )}
    </Card>
  );
}

function AddMaterial({ change }: { change: (path: string, method: string, body?: unknown) => Promise<boolean> }) {
  const [name, setName] = useState("");
  const [unit, setUnit] = useState("");
  const [busy, setBusy] = useState(false);
  async function add() {
    setBusy(true);
    if (await change("", "POST", { name: name.trim(), unit: unit.trim() })) {
      setName("");
      setUnit("");
    }
    setBusy(false);
  }
  return (
    <Card style={{ gap: 10 }}>
      <Text style={styles.name}>Add a material</Text>
      <View style={styles.row}>
        <View style={{ flex: 2 }}>
          <Field label="Name" value={name} onChangeText={setName} placeholder="Roofing sheets" editable={!busy} />
        </View>
        <View style={{ flex: 1 }}>
          <Field label="Unit" value={unit} onChangeText={setUnit} placeholder="sheets" editable={!busy} />
        </View>
      </View>
      <Button title="Add" icon="plus" variant="secondary" onPress={add} disabled={busy || !name.trim() || !unit.trim()} />
    </Card>
  );
}

const styles = StyleSheet.create({
  page: { padding: 16, gap: 12, width: "100%", maxWidth: 720, alignSelf: "center" },
  intro: { fontSize: 15, color: colors.muted, lineHeight: 21 },
  head: { flexDirection: "row", justifyContent: "space-between", alignItems: "baseline", gap: 8 },
  name: { fontSize: 17, fontWeight: "700", color: colors.text, flexShrink: 1 },
  total: { fontSize: 15, fontWeight: "700", color: colors.text },
  muted: { fontSize: 13, color: colors.muted },
  delivery: { backgroundColor: colors.sunken, borderRadius: radius.md, padding: 10, gap: 4 },
  deliveryQty: { fontSize: 15, fontWeight: "700", color: colors.text },
  deliveryNote: { fontSize: 14, color: colors.text },
  metaRow: { flexDirection: "row", alignItems: "center", gap: 6, justifyContent: "space-between" },
  row: { flexDirection: "row", gap: 10 },
});
