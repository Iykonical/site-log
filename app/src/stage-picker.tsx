import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import type { Stage } from "./sync/types";
import { colors } from "./ui";

// Chips for choosing an entry's building stage. Signed-off stages are left out, unless
// the entry already belongs to one.
export function StagePicker({
  stages,
  value,
  onChange,
  disabled,
}: {
  stages: Stage[];
  value: string | null;
  onChange: (id: string) => void;
  disabled?: boolean;
}) {
  const choices = stages.filter((s) => !s.completedAt || s.id === value);
  return (
    <View style={{ gap: 6 }}>
      <Text style={styles.label}>Stage</Text>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: 8 }}
      >
        {choices.map((s) => {
          const on = s.id === value;
          return (
            <Pressable
              key={s.id}
              onPress={() => onChange(s.id)}
              disabled={disabled}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              style={[styles.chip, on && styles.chipOn]}
            >
              <Text style={[styles.chipText, on && styles.chipTextOn]}>
                {s.name}
                {s.completedAt ? " (signed off)" : ""}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  label: { fontSize: 14, fontWeight: "600", color: colors.text },
  chip: {
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
  },
  chipOn: { borderColor: colors.accent, backgroundColor: colors.accentBg },
  chipText: { color: colors.text, fontSize: 13 },
  chipTextOn: { color: colors.accent, fontWeight: "700" },
});
