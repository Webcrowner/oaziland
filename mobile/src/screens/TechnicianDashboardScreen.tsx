import { useState, useEffect, useCallback } from "react";
import { View, Text, StyleSheet, ActivityIndicator, TouchableOpacity } from "react-native";
import * as SecureStore from "expo-secure-store";
import { getMyTechnicianDashboard, getMyTechnicianProfile, type TechnicianDashboardData, type TechnicianProfileItem } from "../lib/api";

/** Technician Dashboard — mobile parity with the web app's /technician-dashboard page. */
export default function TechnicianDashboardScreen() {
  const [data, setData] = useState<TechnicianDashboardData | null>(null);
  const [profile, setProfile] = useState<TechnicianProfileItem | null>(null);
  const [state, setState] = useState<"loading" | "signedOut" | "error" | "ready">("loading");

  const load = useCallback(async () => {
    setState("loading");
    if (!(await SecureStore.getItemAsync("access_token"))) return setState("signedOut");
    try {
      const [dashboard, technician] = await Promise.all([getMyTechnicianDashboard(), getMyTechnicianProfile()]);
      setData(dashboard);
      setProfile(technician);
      setState("ready");
    } catch {
      setState("error");
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  if (state === "loading") {
    return <View style={styles.centered}><ActivityIndicator color="#1B2A4A" size="large" /></View>;
  }
  if (state === "signedOut") {
    return <View style={styles.centered}><Text style={styles.empty}>Sign in to view your dashboard.</Text></View>;
  }
  if (state === "error" || !data) {
    return (
      <View style={styles.centered}>
        <Text style={styles.errorText}>We couldn't load your dashboard. Check your connection and try again.</Text>
        <TouchableOpacity style={styles.retry} onPress={() => void load()}><Text style={styles.retryText}>Try again</Text></TouchableOpacity>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      {!profile ? (
        <Text style={styles.noticeWarn}>You are not registered as a technician yet. Register and upload your documents on the Oaziland website to start taking jobs.</Text>
      ) : profile.is_verified ? (
        <Text style={styles.noticeOk}>✓ Verified technician</Text>
      ) : profile.rejection_reason ? (
        <Text style={styles.noticeBad}>Your application needs changes: {profile.rejection_reason}. Update your documents on the Oaziland website to be reviewed again.</Text>
      ) : (
        <Text style={styles.noticeWarn}>Your application is waiting for verification. You can take jobs once an admin approves it.</Text>
      )}
      <View style={styles.statsRow}>
        <View style={styles.statBox}>
          <Text style={styles.statValue}>{data.active_job_count}</Text>
          <Text style={styles.statLabel}>Active Jobs</Text>
        </View>
        <View style={styles.statBox}>
          <Text style={styles.statValue}>{data.completed_job_count}</Text>
          <Text style={styles.statLabel}>Completed</Text>
        </View>
      </View>

      <View style={styles.walletCard}>
        <Text style={styles.walletLabel}>Wallet Balance</Text>
        <Text style={styles.walletValue}>{Number(data.wallet_balance_xaf).toLocaleString()} XAF</Text>
      </View>

      <View style={styles.trendCard}>
        <Text style={styles.trendLabel}>Jobs This Period</Text>
        <Text style={styles.trendValue}>
          {data.jobs_trend.percent_change === null ? "New — no history yet" : `${data.jobs_trend.percent_change > 0 ? "+" : ""}${data.jobs_trend.percent_change}% vs. last period`}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  centered: { flex: 1, justifyContent: "center", alignItems: "center", padding: 24 },
  empty: { color: "#6B7280" },
  errorText: { color: "#B91C1C", textAlign: "center", marginBottom: 12 },
  retry: { backgroundColor: "#1B2A4A", borderRadius: 8, paddingVertical: 10, paddingHorizontal: 20 },
  retryText: { color: "#fff", fontWeight: "700" },
  noticeOk: { color: "#047857", fontWeight: "700", marginBottom: 12 },
  noticeWarn: { color: "#92400E", backgroundColor: "#FEF3C7", borderRadius: 8, padding: 12, marginBottom: 12, fontSize: 13 },
  noticeBad: { color: "#B91C1C", backgroundColor: "#FEE2E2", borderRadius: 8, padding: 12, marginBottom: 12, fontSize: 13 },
  container: { padding: 16 },
  statsRow: { flexDirection: "row", gap: 12, marginBottom: 12 },
  statBox: { flex: 1, backgroundColor: "#fff", borderRadius: 10, borderWidth: 1, borderColor: "#E5E7EB", padding: 16, alignItems: "center" },
  statValue: { fontSize: 24, fontWeight: "700", color: "#1B2A4A" },
  statLabel: { fontSize: 11, color: "#6B7280", marginTop: 2 },
  walletCard: { backgroundColor: "#fff", borderRadius: 10, borderWidth: 1, borderColor: "#E5E7EB", padding: 16, marginBottom: 12 },
  walletLabel: { fontSize: 11, color: "#6B7280", marginBottom: 4 },
  walletValue: { fontSize: 22, fontWeight: "700", color: "#1B2A4A" },
  trendCard: { backgroundColor: "#fff", borderRadius: 10, borderWidth: 1, borderColor: "#E5E7EB", padding: 16 },
  trendLabel: { fontSize: 11, color: "#6B7280", marginBottom: 4 },
  trendValue: { fontSize: 14, color: "#374151" },
});
