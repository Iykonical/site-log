import { useCallback, useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from "react-native";
import { api, errorMessage, isOffline } from "../lib/api";
import { PLAN_RANK, planFeatures, priceLabel, type PlanId, type PlanInfo, type PlanLimits } from "../lib/plan";
import { useRemote } from "../lib/use-remote";
import { Banner, Button, Card, colors, Field, Icon, Pill, ProgressBar, SectionTitle } from "../ui";

// Go Premium: the current plan, what of it is used, and the plans on offer. Nothing is
// bought in the app: a request reaches Site Log, which emails an invoice and changes the
// plan once it's paid.
export default function PlanScreen() {
  const fetcher = useCallback(() => api<PlanInfo>("/plan"), []);
  const { data, error, reload } = useRemote(fetcher, "You're offline. Plans need a connection.");
  const [openedAt] = useState(() => Date.now());

  if (!data) {
    return (
      <View style={styles.page}>
        {error ? <Banner kind="info">{error}</Banner> : <ActivityIndicator color={colors.accent} />}
      </View>
    );
  }
  const whose = data.owner.kind === "firm" ? data.owner.name : "Your account";
  const recent = data.lastRequest && openedAt - Date.parse(data.lastRequest.createdAt) < 7 * 86_400_000 ? data.lastRequest : null;

  return (
    <ScrollView contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
      <Current info={data} whose={whose} />
      {recent && (
        <Banner kind="success">
          {`You asked for the ${data.plans.find((p) => p.id === recent.plan)?.name} plan on ${day(recent.createdAt)}. We'll email you an invoice within one working day.`}
        </Banner>
      )}
      {!data.canChange && <Banner kind="info">{`Only ${whose}'s owner and admins can change its plan.`}</Banner>}

      <SectionTitle>Plans</SectionTitle>
      {data.plans.map((p) => (
        <PlanCard key={p.id} plan={p} current={p.id === data.plan} canAsk={data.canChange && p.id !== "FREE" && p.id !== data.plan} onSent={reload} />
      ))}
      <Text style={styles.small}>
        {"Nothing is charged in the app. We email you an invoice; your plan changes as soon as it's paid. Prices exclude VAT. Pay a year ahead and get 2 months free."}
      </Text>
      <Text style={styles.small}>
        {`A site is active if it was created, or had an entry, in the last ${data.activeDays} days. If a paid plan ends, you go back to Free: nothing is deleted, every entry still syncs, and clients still see everything.`}
      </Text>
    </ScrollView>
  );
}

const day = (iso: string) => new Date(iso).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" });

function Current({ info, whose }: { info: PlanInfo; whose: string }) {
  const { limits, usage } = info;
  const full = limits.sites !== null && usage.activeSites >= limits.sites;
  return (
    <Card style={{ gap: 10 }}>
      <Text style={styles.muted}>{whose}</Text>
      <View style={styles.titleRow}>
        <Text style={styles.planName}>{`${limits.name} plan`}</Text>
        {info.paidUntil && <Pill label={`Paid until ${day(info.paidUntil)}`} tone="success" />}
      </View>
      {info.lapsed && (
        <Banner kind="warn">{"Your paid plan has ended, so you're on Free until it's renewed. Nothing has been deleted."}</Banner>
      )}
      <Text style={styles.body}>
        {limits.sites === null
          ? `${usage.activeSites} active ${usage.activeSites === 1 ? "site" : "sites"}`
          : `${usage.activeSites} of ${limits.sites} active ${limits.sites === 1 ? "site" : "sites"}`}
      </Text>
      {limits.sites !== null && <ProgressBar value={Math.min(1, usage.activeSites / limits.sites)} />}
      {usage.staff !== null && (
        <Text style={styles.muted}>{limits.staff === null ? `${usage.staff} staff` : `${usage.staff} of ${limits.staff} staff`}</Text>
      )}
      {full && <Text style={styles.muted}>{"You can't start another site on this plan until one stops being active."}</Text>}
    </Card>
  );
}

function PlanCard({ plan, current, canAsk, onSent }: { plan: PlanLimits & { id: PlanId }; current: boolean; canAsk: boolean; onSent: () => Promise<void> }) {
  const [asking, setAsking] = useState(false);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send() {
    setBusy(true);
    setError(null);
    try {
      await api("/plan/requests", { method: "POST", body: { plan: plan.id, message } });
      setAsking(false);
      await onSent();
    } catch (err) {
      setError(isOffline(err) ? "Sending a request needs a connection." : errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card style={[{ gap: 8 }, current && styles.currentCard]}>
      <View style={styles.titleRow}>
        <Text style={styles.cardName}>{plan.name}</Text>
        {current && <Pill label="Your plan" tone="accent" />}
      </View>
      <Text style={styles.price}>{priceLabel(plan)}</Text>
      {planFeatures(plan).map((f) => (
        <View key={f} style={styles.feature}>
          <Icon name="check" size={16} color={colors.success} />
          <Text style={styles.body}>{f}</Text>
        </View>
      ))}
      {error && <Banner>{error}</Banner>}
      {canAsk && !asking && (
        <Button title={`Ask for ${plan.name}`} variant={PLAN_RANK[plan.id] === 2 ? "primary" : "secondary"} onPress={() => setAsking(true)} />
      )}
      {asking && (
        <View style={{ gap: 8 }}>
          <Field
            label="Anything we should know? (optional)"
            value={message}
            onChangeText={setMessage}
            placeholder={plan.id === "ENTERPRISE" ? "How many sites you run at once" : "e.g. we run 3 sites"}
            multiline
          />
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Button title="Cancel" variant="secondary" onPress={() => setAsking(false)} style={{ flex: 1 }} />
            <Button title="Send request" onPress={send} loading={busy} style={{ flex: 1 }} />
          </View>
        </View>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  page: { padding: 16, gap: 12, paddingBottom: 40, width: "100%", maxWidth: 720, alignSelf: "center" },
  titleRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" },
  planName: { fontSize: 22, fontWeight: "800", color: colors.text },
  cardName: { fontSize: 18, fontWeight: "800", color: colors.text },
  price: { fontSize: 16, fontWeight: "700", color: colors.accent },
  feature: { flexDirection: "row", gap: 8, alignItems: "flex-start" },
  currentCard: { borderWidth: 2, borderColor: colors.accentFill },
  body: { fontSize: 15, color: colors.text, lineHeight: 21, flexShrink: 1 },
  muted: { fontSize: 14, color: colors.muted },
  small: { fontSize: 13, color: colors.muted, lineHeight: 19 },
});
