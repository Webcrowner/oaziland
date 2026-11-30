import { useState } from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { toggleFollow, type DailyCount, type VideoPerson } from "../../lib/api";
import { barHeights, compactCount } from "../../lib/videos";
import { useI18n } from "../../i18n";

export const EMOJI: Record<string, string> = { LIKE: "👍", LOVE: "❤️", LAUGH: "😂", WOW: "😮", SAD: "😢" };

export function StatTile({ label, value, hint }: { label: string; value: number | string; hint?: string }) {
  return (
    <View style={styles.tile}>
      <Text style={styles.tileValue}>{typeof value === "number" ? compactCount(value) : value}</Text>
      <Text style={styles.tileLabel}>{label}</Text>
      {hint ? <Text style={styles.tileHint}>{hint}</Text> : null}
    </View>
  );
}

/** One bar per day, oldest first; empty days stay as a thin baseline so the chart never skips a day. */
export function DailyBars({ data, color = "#F43F5E" }: { data: DailyCount[]; color?: string }) {
  const heights = barHeights(data.map((d) => d.count));
  return (
    <View>
      <View style={styles.bars} accessibilityRole="image">
        {data.map((d, i) => (
          <View key={d.date} style={styles.barSlot}>
            <View style={[styles.bar, { height: heights[i] ? `${heights[i]}%` : 3, backgroundColor: heights[i] ? color : "#E2E8F0" }]} />
          </View>
        ))}
      </View>
      <View style={styles.barLabels}>
        <Text style={styles.barLabel}>{data[0]?.date.slice(5) ?? ""}</Text>
        <Text style={styles.barLabel}>{data[data.length - 1]?.date.slice(5) ?? ""}</Text>
      </View>
    </View>
  );
}

/** One person in a likers / followers list, with a Follow button that updates straight away. Tapping the person opens their profile. */
export function PersonRow({ person, extra, followsMe, onOpenProfile }: { person: VideoPerson; extra?: string; followsMe?: boolean; onOpenProfile?: (userId: string) => void }) {
  const { t, locale } = useI18n();
  const [following, setFollowing] = useState(person.is_following);
  const [busy, setBusy] = useState(false);

  async function handleFollow() {
    if (busy) return;
    setBusy(true);
    const before = following;
    setFollowing(!before);
    try {
      setFollowing((await toggleFollow(person.id)).is_following);
    } catch {
      setFollowing(before);
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={styles.row}>
      <TouchableOpacity
        style={styles.person} onPress={() => onOpenProfile?.(person.id)} disabled={!onOpenProfile}
        accessibilityRole="button" accessibilityLabel={person.name}
      >
        <Text style={styles.avatar}>{(person.name.charAt(0) || "?").toUpperCase()}</Text>
        <View style={{ flex: 1 }}>
          <Text style={styles.name} numberOfLines={1}>{person.name}</Text>
          <Text style={styles.meta} numberOfLines={1}>
            @{person.username} · {new Date(person.at).toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric" })}
            {followsMe ? ` · ${t("videos.insights.followsYou")}` : ""}
          </Text>
        </View>
      </TouchableOpacity>
      {extra ? <Text style={styles.extra}>{extra}</Text> : null}
      <TouchableOpacity
        style={[styles.followBtn, following && styles.followBtnOn]} onPress={handleFollow} disabled={busy}
        accessibilityRole="button" accessibilityState={{ selected: following }}
      >
        <Text style={[styles.followText, following && styles.followTextOn]}>
          {following ? t("videos.following") : followsMe ? t("videos.insights.followBack") : t("videos.follow")}
        </Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  tile: { flexBasis: "31%", flexGrow: 1, backgroundColor: "#F8FAFC", borderRadius: 14, paddingVertical: 12, alignItems: "center" },
  tileValue: { fontSize: 18, fontWeight: "800", color: "#0F172A" },
  tileLabel: { fontSize: 11, fontWeight: "600", color: "#64748B" },
  tileHint: { fontSize: 10, color: "#059669", marginTop: 2 },
  bars: { flexDirection: "row", alignItems: "flex-end", height: 90, gap: 3 },
  barSlot: { flex: 1, height: "100%", justifyContent: "flex-end" },
  bar: { width: "100%", borderTopLeftRadius: 3, borderTopRightRadius: 3 },
  barLabels: { flexDirection: "row", justifyContent: "space-between", marginTop: 4 },
  barLabel: { fontSize: 10, color: "#94A3B8" },
  row: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 8 },
  person: { flex: 1, flexDirection: "row", alignItems: "center", gap: 10 },
  avatar: { width: 40, height: 40, borderRadius: 20, backgroundColor: "#1B2A4A", color: "#FBBF24", textAlign: "center", textAlignVertical: "center", lineHeight: 38, fontWeight: "700", fontSize: 16, overflow: "hidden" },
  name: { fontWeight: "700", color: "#0F172A", fontSize: 14 },
  meta: { color: "#64748B", fontSize: 12 },
  extra: { fontSize: 18 },
  followBtn: { backgroundColor: "#F43F5E", borderRadius: 10, paddingHorizontal: 12, paddingVertical: 7 },
  followBtnOn: { backgroundColor: "#F1F5F9" },
  followText: { color: "#fff", fontWeight: "700", fontSize: 12 },
  followTextOn: { color: "#334155" },
});
