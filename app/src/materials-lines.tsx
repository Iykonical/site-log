import { useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import type { Material, MaterialLine } from "./sync/types";
import { Button, colors, Icon, radius } from "./ui";

// Materials delivered, on an entry: pick a material from the project's list, type how
// much arrived. The entry's photos (the load, the delivery note) are the proof.

// What's typed, before it's a number: "2.5", "", "12".
export type LineDraft = { materialId: string; quantity: string };

export const toDrafts = (lines: MaterialLine[]): LineDraft[] =>
  lines.map((l) => ({ materialId: l.materialId, quantity: String(l.quantity) }));

// Lines ready to save, or the reason they aren't.
export function readLines(drafts: LineDraft[], materials: Material[]): MaterialLine[] | string {
  const out: MaterialLine[] = [];
  for (const d of drafts) {
    const name = materials.find((m) => m.id === d.materialId)?.name ?? "a material";
    const quantity = Number(d.quantity.replace(",", "."));
    if (!d.quantity.trim() || !Number.isFinite(quantity) || quantity <= 0) return `Enter how much ${name} arrived.`;
    out.push({ materialId: d.materialId, quantity });
  }
  return out;
}

const num = (n: number) => (Number.isInteger(n) ? String(n) : String(Math.round(n * 1000) / 1000));

// "120 bags of Cement, 2.5 tonnes of Sand", for entry cards.
// In the project's list order.
export function describeLines(lines: MaterialLine[], materials: Material[]): string {
  const at = (l: MaterialLine) => materials.find((m) => m.id === l.materialId)?.position ?? Infinity;
  return [...lines]
    .sort((a, b) => at(a) - at(b))
    .map((l) => {
      const m = materials.find((x) => x.id === l.materialId);
      return m ? `${num(l.quantity)} ${m.unit} of ${m.name}` : `${num(l.quantity)} of a removed material`;
    })
    .join(", ");
}

export function MaterialsEditor({
  materials,
  value,
  onChange,
  disabled,
}: {
  materials: Material[];
  value: LineDraft[];
  onChange: (v: LineDraft[]) => void;
  disabled?: boolean;
}) {
  const [picking, setPicking] = useState(false);
  const unused = materials.filter((m) => !value.some((l) => l.materialId === m.id));
  const set = (i: number, quantity: string) => onChange(value.map((l, j) => (j === i ? { ...l, quantity } : l)));

  if (materials.length === 0) return null;
  return (
    <View style={{ gap: 8 }}>
      <Text style={styles.label}>Materials delivered</Text>
      {value.map((line, i) => {
        const m = materials.find((x) => x.id === line.materialId);
        return (
          <View key={line.materialId} style={styles.line}>
            <Text style={styles.name} numberOfLines={1}>
              {m?.name ?? "Removed material"}
            </Text>
            <TextInput
              value={line.quantity}
              onChangeText={(t) => set(i, t.replace(/[^0-9.,]/g, ""))}
              keyboardType="decimal-pad"
              placeholder="0"
              placeholderTextColor={colors.faint}
              style={styles.qty}
              editable={!disabled}
              accessibilityLabel={`Quantity of ${m?.name ?? "material"}`}
            />
            <Text style={styles.unit}>{m?.unit ?? ""}</Text>
            {!disabled && (
              <Pressable
                onPress={() => onChange(value.filter((_, j) => j !== i))}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel={`Remove ${m?.name ?? "material"}`}
              >
                <Icon name="x" size={18} color={colors.muted} />
              </Pressable>
            )}
          </View>
        );
      })}
      {picking ? (
        <View style={styles.chips}>
          {unused.map((m) => (
            <Pressable
              key={m.id}
              onPress={() => {
                onChange([...value, { materialId: m.id, quantity: "" }]);
                setPicking(false);
              }}
              style={styles.chip}
              accessibilityRole="button"
            >
              <Text style={styles.chipText}>{m.name}</Text>
            </Pressable>
          ))}
          <Pressable onPress={() => setPicking(false)} style={[styles.chip, styles.chipCancel]} accessibilityRole="button">
            <Text style={styles.chipText}>Cancel</Text>
          </Pressable>
        </View>
      ) : (
        unused.length > 0 && (
          <Button title="Record a delivery" icon="truck" variant="secondary" onPress={() => setPicking(true)} disabled={disabled} />
        )
      )}
      {value.length > 0 && (
        <Text style={styles.hint}>Photograph the load and the delivery note, so the client can check it.</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  label: { fontSize: 14, fontWeight: "600", color: colors.text },
  line: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: colors.card,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  name: { flex: 1, fontSize: 15, fontWeight: "600", color: colors.text },
  qty: {
    width: 84,
    textAlign: "right",
    fontSize: 16,
    color: colors.text,
    paddingVertical: 6,
    paddingHorizontal: 8,
    borderRadius: radius.sm,
    backgroundColor: colors.sunken,
  },
  unit: { width: 56, fontSize: 14, color: colors.muted },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: radius.pill, backgroundColor: colors.sunken },
  chipCancel: { backgroundColor: "transparent", borderWidth: 1, borderColor: colors.border },
  chipText: { fontSize: 14, color: colors.text, fontWeight: "600" },
  hint: { fontSize: 13, color: colors.muted },
});
