import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, FlatList, StyleSheet, Switch, Text, TextInput, TouchableOpacity, View } from "react-native";
import * as SecureStore from "expo-secure-store";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import type { RootStackParamList } from "../navigation/AppNavigator";
import PhoneInput from "../components/PhoneInput";
import {
  enrollInTraining, getMyEnrollments, isAwaitingPayment, listTrainings,
  type TrainingEnrollmentItem, type TrainingProgram,
} from "../lib/api";
import { useI18n } from "../i18n";

type Props = NativeStackScreenProps<RootStackParamList, "Trainings">;
type Tab = "all" | "mine";

const PAYMENT_POLL_MS = 5000;

/**
 * Training & courses: the catalogue (search, free only) and "My learning". Free courses enroll at once; a paid one
 * asks for the Mobile Money number and waits, checking every few seconds, until the payment is approved on the phone.
 */
export default function TrainingsScreen({ navigation }: Props) {
  const { t } = useI18n();
  const [tab, setTab] = useState<Tab>("all");
  const [query, setQuery] = useState("");
  const [applied, setApplied] = useState("");
  const [freeOnly, setFreeOnly] = useState(false);
  const [programs, setPrograms] = useState<TrainingProgram[]>([]);
  const [enrollments, setEnrollments] = useState<TrainingEnrollmentItem[]>([]);
  const [signedIn, setSignedIn] = useState(false);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  const loadEnrollments = useCallback(async () => {
    const token = await SecureStore.getItemAsync("access_token");
    setSignedIn(Boolean(token));
    if (!token) return setEnrollments([]);
    try {
      setEnrollments((await getMyEnrollments()).results);
    } catch {
      // Keep the last known state; the next action retries.
    }
  }, []);

  const loadPrograms = useCallback(async () => {
    setFailed(false);
    try {
      setPrograms((await listTrainings({ q: applied, free: freeOnly })).results);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, [applied, freeOnly]);

  useEffect(() => { void loadPrograms(); }, [loadPrograms]);
  useEffect(() => { void loadEnrollments(); }, [loadEnrollments]);
  useEffect(() => navigation.addListener("focus", () => void loadEnrollments()), [navigation, loadEnrollments]);

  const awaiting = enrollments.some(isAwaitingPayment);
  useEffect(() => {
    if (!awaiting) return;
    const timer = setInterval(() => void loadEnrollments(), PAYMENT_POLL_MS);
    return () => clearInterval(timer);
  }, [awaiting, loadEnrollments]);

  const byProgram = useMemo(() => new Map(enrollments.map((e) => [e.program, e])), [enrollments]);
  const mine = useMemo(() => enrollments.filter((e) => e.status !== "DROPPED" && e.program_detail), [enrollments]);
  const rows: { program: TrainingProgram; enrollment?: TrainingEnrollmentItem }[] = tab === "all"
    ? programs.map((program) => ({ program, enrollment: byProgram.get(program.id) }))
    : mine.map((enrollment) => ({ program: enrollment.program_detail as TrainingProgram, enrollment }));

  const header = (
    <View>
      <View style={styles.tabs}>
        {(["all", "mine"] as Tab[]).map((key) => (
          <TouchableOpacity key={key} style={[styles.tab, tab === key && styles.tabOn]} onPress={() => setTab(key)} accessibilityRole="tab" accessibilityState={{ selected: tab === key }}>
            <Text style={[styles.tabText, tab === key && styles.tabTextOn]}>{t(key === "all" ? "learn.tab.all" : "learn.tab.mine")}</Text>
          </TouchableOpacity>
        ))}
      </View>
      {tab === "all" && (
        <View style={styles.filters}>
          <TextInput
            style={styles.search} value={query} onChangeText={setQuery} placeholder={t("learn.search")} accessibilityLabel={t("learn.search")}
            returnKeyType="search" onSubmitEditing={() => setApplied(query)} autoCapitalize="none"
          />
          <View style={styles.freeRow}>
            <Text style={styles.freeText}>{t("learn.freeOnly")}</Text>
            <Switch value={freeOnly} onValueChange={setFreeOnly} />
          </View>
        </View>
      )}
    </View>
  );

  if (loading) return <View style={styles.centered}><ActivityIndicator color="#1B2A4A" size="large" /></View>;

  return (
    <FlatList
      data={rows}
      keyExtractor={(row) => row.program.id}
      contentContainerStyle={styles.list}
      ListHeaderComponent={header}
      ListEmptyComponent={
        failed && tab === "all" ? (
          <View>
            <Text style={styles.empty}>{t("learn.loadFailed")}</Text>
            <TouchableOpacity style={styles.retry} onPress={() => void loadPrograms()}><Text style={styles.retryText}>{t("learn.retry")}</Text></TouchableOpacity>
          </View>
        ) : (
          <Text style={styles.empty}>{t(tab === "all" ? "learn.empty" : "learn.emptyMine")}</Text>
        )
      }
      renderItem={({ item }) => (
        <CourseCard
          program={item.program} enrollment={item.enrollment} signedIn={signedIn}
          onChanged={loadEnrollments}
          onSignIn={() => navigation.navigate("Login")}
          onOpen={(enrollment) => navigation.navigate("Course", { enrollmentId: enrollment.id, title: item.program.title })}
        />
      )}
    />
  );
}

function CourseCard({ program, enrollment, signedIn, onChanged, onSignIn, onOpen }: {
  program: TrainingProgram;
  enrollment?: TrainingEnrollmentItem;
  signedIn: boolean;
  onChanged: () => Promise<void>;
  onSignIn: () => void;
  onOpen: (enrollment: TrainingEnrollmentItem) => void;
}) {
  const { t, language } = useI18n();
  const price = Number(program.price_xaf ?? 0);
  const priceText = price > 0 ? t("learn.priceXaf", { price: price.toLocaleString(language) }) : t("learn.free");
  const [asking, setAsking] = useState(false);
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function enroll() {
    if (price > 0 && !asking) return setAsking(true);
    if (price > 0 && !phone.trim()) return;
    setBusy(true);
    setMessage("");
    try {
      const created = await enrollInTraining(program.id, price > 0 ? phone.trim() : undefined);
      setAsking(false);
      await onChanged();
      if (created.status === "ENROLLED" || created.status === "IN_PROGRESS") onOpen(created);
    } catch (error) {
      setMessage((error as Error).message || t("learn.error"));
    } finally {
      setBusy(false);
    }
  }

  const status = enrollment?.status;
  const open = status === "ENROLLED" || status === "IN_PROGRESS" || status === "COMPLETED";

  return (
    <View style={styles.card}>
      <Text style={styles.title}>{program.title}</Text>
      <Text style={styles.provider}>{t("learn.by", { name: program.provider_name })}</Text>
      <Text style={styles.description} numberOfLines={3}>{program.description}</Text>
      <View style={styles.metaRow}>
        {!!program.lesson_count && <Text style={styles.meta}>{t("learn.lessons", { count: program.lesson_count })}</Text>}
        {!!program.duration_hours && <Text style={styles.meta}>{t("learn.hours", { count: program.duration_hours })}</Text>}
        {!!program.rating_count && program.rating_average != null && (
          <Text style={styles.meta}>{t("learn.rating", { rating: Number(program.rating_average).toFixed(1), count: program.rating_count })}</Text>
        )}
      </View>
      <View style={styles.footerRow}>
        <Text style={styles.price}>{priceText}</Text>
        {program.issues_certification && <Text style={styles.cert}>{t("learn.certificate")}</Text>}
      </View>

      {open && enrollment ? (
        <>
          {status === "COMPLETED" ? <Text style={styles.done}>{t("learn.completed")}</Text> : enrollment.progress && enrollment.progress.total > 0 && (
            <View>
              <View style={styles.bar}><View style={[styles.barFill, { width: `${enrollment.progress.percent}%` }]} /></View>
              <Text style={styles.meta}>{t("learn.progress", { done: enrollment.progress.done, total: enrollment.progress.total })}</Text>
            </View>
          )}
          <TouchableOpacity style={styles.primary} onPress={() => onOpen(enrollment)}>
            <Text style={styles.primaryText}>{t(status === "IN_PROGRESS" ? "learn.continue" : "learn.open")}</Text>
          </TouchableOpacity>
        </>
      ) : status === "PAYMENT_PENDING" && enrollment && isAwaitingPayment(enrollment) ? (
        <View style={styles.waiting}>
          <ActivityIndicator color="#92400E" />
          <Text style={styles.waitingText}>{t("learn.approveOnPhone", { price: Number(enrollment.payment?.amount_xaf ?? price).toLocaleString(language) })}</Text>
        </View>
      ) : !signedIn ? (
        <TouchableOpacity style={styles.primary} onPress={onSignIn}><Text style={styles.primaryText}>{t("learn.signIn")}</Text></TouchableOpacity>
      ) : (
        <>
          {status === "PAYMENT_PENDING" && <Text style={styles.error}>{t("learn.paymentFailed")}</Text>}
          {status === "DROPPED" && <Text style={styles.meta}>{t("learn.dropped")}</Text>}
          {asking && (
            <View style={styles.askRow}>
              <Text style={styles.label}>{t("learn.phone")}</Text>
              <PhoneInput style={styles.input} accessibilityLabel={t("learn.phone")} value={phone} onChangeText={setPhone} />
            </View>
          )}
          {!!message && <Text style={styles.error}>{message}</Text>}
          <TouchableOpacity style={[styles.primary, (busy || (asking && !phone.trim())) && styles.disabled]} disabled={busy || (asking && !phone.trim())} onPress={enroll}>
            {busy ? <ActivityIndicator color="#1B2A4A" /> : (
              <Text style={styles.primaryText}>
                {asking ? t("learn.payNow", { price: price.toLocaleString(language) }) : status === "DROPPED" ? t("learn.reEnroll") : price > 0 ? t("learn.enrollPaid", { price: price.toLocaleString(language) }) : t("learn.enroll")}
              </Text>
            )}
          </TouchableOpacity>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  centered: { flex: 1, justifyContent: "center", alignItems: "center" },
  list: { padding: 16 },
  empty: { textAlign: "center", color: "#6B7280", marginTop: 40 },
  tabs: { flexDirection: "row", backgroundColor: "#E5E7EB", borderRadius: 10, padding: 3, marginBottom: 12 },
  tab: { flex: 1, paddingVertical: 10, borderRadius: 8, alignItems: "center" },
  tabOn: { backgroundColor: "#fff" },
  tabText: { fontSize: 13, fontWeight: "600", color: "#6B7280" },
  tabTextOn: { color: "#1B2A4A", fontWeight: "800" },
  filters: { marginBottom: 12 },
  search: { backgroundColor: "#fff", borderWidth: 1, borderColor: "#E5E7EB", borderRadius: 8, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14 },
  freeRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginTop: 8 },
  freeText: { fontSize: 13, color: "#374151" },
  retry: { alignSelf: "center", marginTop: 12, paddingVertical: 10, paddingHorizontal: 20, borderRadius: 8, backgroundColor: "#1B2A4A" },
  retryText: { color: "#fff", fontWeight: "700" },
  card: { backgroundColor: "#fff", borderRadius: 10, borderWidth: 1, borderColor: "#E5E7EB", padding: 16, marginBottom: 14 },
  title: { fontSize: 15, fontWeight: "700", color: "#1B2A4A" },
  provider: { fontSize: 12, color: "#6B7280", marginBottom: 6 },
  description: { fontSize: 13, color: "#374151", marginBottom: 8 },
  metaRow: { flexDirection: "row", flexWrap: "wrap", gap: 12, marginBottom: 6 },
  meta: { fontSize: 12, color: "#6B7280" },
  footerRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 10 },
  price: { fontSize: 14, fontWeight: "700", color: "#1B2A4A" },
  cert: { fontSize: 12, color: "#C9A227" },
  bar: { height: 6, borderRadius: 3, backgroundColor: "#E5E7EB", marginBottom: 4, overflow: "hidden" },
  barFill: { height: 6, backgroundColor: "#16A34A" },
  done: { color: "#16A34A", fontWeight: "700", fontSize: 13, marginBottom: 6 },
  primary: { backgroundColor: "#C9A227", borderRadius: 6, paddingVertical: 12, alignItems: "center", marginTop: 6 },
  primaryText: { color: "#1B2A4A", fontWeight: "700", fontSize: 13 },
  disabled: { opacity: 0.5 },
  waiting: { flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: "#FEF3C7", borderRadius: 8, padding: 12 },
  waitingText: { flex: 1, fontSize: 12, color: "#92400E" },
  askRow: { marginBottom: 6 },
  label: { fontSize: 12, fontWeight: "600", color: "#374151", marginBottom: 4 },
  input: { borderWidth: 1, borderColor: "#D1D5DB", borderRadius: 8, paddingHorizontal: 12, paddingVertical: 10 },
  error: { color: "#B91C1C", fontSize: 12, marginTop: 4 },
});
