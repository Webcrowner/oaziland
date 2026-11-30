import { useEffect, useState } from "react";
import { ActivityIndicator, Modal, ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { getVideoAnalytics, listVideoLikers, type ReelPost, type VideoAnalytics, type VideoLiker } from "../../lib/api";
import { compactCount, reactionTotal } from "../../lib/videos";
import { DailyBars, EMOJI, PersonRow, StatTile } from "./InsightParts";
import { useI18n } from "../../i18n";

type Tab = "overview" | "likes";

/** The creator's view of one of their own videos: performance numbers and who liked it. */
export default function ReelInsights({ post, initialTab, onClose, onOpenProfile }: {
  post: ReelPost;
  initialTab: Tab;
  onClose: () => void;
  onOpenProfile: (userId: string) => void;
}) {
  const { t } = useI18n();
  const [tab, setTab] = useState<Tab>(initialTab);
  const [stats, setStats] = useState<VideoAnalytics | null>(null);
  const [likers, setLikers] = useState<VideoLiker[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [failed, setFailed] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);

  useEffect(() => {
    let cancelled = false;
    Promise.all([getVideoAnalytics(post.id), listVideoLikers(post.id, 1)])
      .then(([analytics, first]) => {
        if (cancelled) return;
        setStats(analytics);
        setLikers(first.results);
        setHasMore(Boolean(first.next));
      })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [post.id]);

  async function loadMore() {
    if (loadingMore) return;
    setLoadingMore(true);
    try {
      const more = await listVideoLikers(post.id, page + 1);
      setLikers((prev) => [...prev, ...more.results]);
      setPage((p) => p + 1);
      setHasMore(Boolean(more.next));
    } catch {
      setFailed(true);
    } finally {
      setLoadingMore(false);
    }
  }

  const likeTotal = stats?.likes ?? reactionTotal(post.reaction_counts);

  return (
    <Modal transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <TouchableOpacity style={styles.dismiss} onPress={onClose} accessibilityLabel={t("videos.close")} />
        <View style={styles.sheet}>
          <View style={styles.header}>
            <Text style={styles.title}>{t("videos.insights.title")}</Text>
            <TouchableOpacity onPress={onClose} accessibilityLabel={t("videos.close")}><Text style={styles.close}>✕</Text></TouchableOpacity>
          </View>
          <View style={styles.tabs}>
            {(["overview", "likes"] as const).map((key) => (
              <TouchableOpacity key={key} style={[styles.tab, tab === key && styles.tabOn]} onPress={() => setTab(key)} accessibilityRole="tab">
                <Text style={[styles.tabText, tab === key && styles.tabTextOn]}>
                  {key === "likes" ? t("videos.insights.likesTab", { count: compactCount(likeTotal) }) : t("videos.insights.overview")}
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          <ScrollView contentContainerStyle={styles.body}>
            {failed && <Text style={styles.error}>{t("videos.insights.loadFailed")}</Text>}
            {!stats && !failed && <ActivityIndicator color="#1B2A4A" style={{ margin: 24 }} />}

            {stats && tab === "overview" && (
              <View style={{ gap: 18 }}>
                <View style={styles.grid}>
                  <StatTile label={t("videos.insights.views")} value={stats.views} />
                  <StatTile label={t("videos.insights.likes")} value={stats.likes} />
                  <StatTile label={t("videos.insights.comments")} value={stats.comments} />
                  <StatTile label={t("videos.insights.shares")} value={stats.shares} />
                  <StatTile label={t("videos.insights.saves")} value={stats.saves} />
                  <StatTile label={t("videos.insights.engagement")} value={`${stats.engagement_rate}%`} />
                </View>
                <View>
                  <Text style={styles.section}>{t("videos.insights.likesLast14")}</Text>
                  <DailyBars data={stats.likes_by_day} />
                </View>
                {Object.keys(stats.reaction_counts).length > 0 && (
                  <View>
                    <Text style={styles.section}>{t("videos.insights.reactions")}</Text>
                    <View style={styles.chips}>
                      {Object.entries(stats.reaction_counts).map(([emoji, n]) => (
                        <Text key={emoji} style={styles.chip}>{EMOJI[emoji] ?? emoji} {n}</Text>
                      ))}
                    </View>
                  </View>
                )}
                {Object.keys(stats.shares_by_channel).length > 0 && (
                  <View>
                    <Text style={styles.section}>{t("videos.insights.sharedVia")}</Text>
                    {Object.entries(stats.shares_by_channel).map(([channel, n]) => (
                      <View key={channel} style={styles.channelRow}>
                        <Text style={styles.channel}>{channel.replace("_", " ").toLowerCase()}</Text>
                        <Text style={styles.channelCount}>{n}</Text>
                      </View>
                    ))}
                  </View>
                )}
              </View>
            )}

            {stats && tab === "likes" && (
              <View>
                {likers.length === 0 && <Text style={styles.empty}>{t("videos.insights.noLikes")}</Text>}
                {likers.map((liker) => <PersonRow key={liker.id} person={liker} extra={EMOJI[liker.emoji]} onOpenProfile={onOpenProfile} />)}
                {hasMore && (
                  <TouchableOpacity style={styles.more} onPress={loadMore} disabled={loadingMore}>
                    <Text style={styles.moreText}>{t("videos.insights.loadMore")}</Text>
                  </TouchableOpacity>
                )}
              </View>
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(0,0,0,0.5)" },
  dismiss: { flex: 1 },
  sheet: { maxHeight: "82%", minHeight: 320, backgroundColor: "#fff", borderTopLeftRadius: 20, borderTopRightRadius: 20 },
  header: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", padding: 16, borderBottomWidth: 1, borderBottomColor: "#F1F5F9" },
  title: { fontWeight: "800", color: "#1B2A4A", fontSize: 15 },
  close: { fontSize: 18, color: "#6B7280" },
  tabs: { flexDirection: "row", borderBottomWidth: 1, borderBottomColor: "#F1F5F9" },
  tab: { flex: 1, paddingVertical: 10, alignItems: "center" },
  tabOn: { borderBottomWidth: 2, borderBottomColor: "#1B2A4A" },
  tabText: { fontWeight: "700", color: "#94A3B8", fontSize: 13 },
  tabTextOn: { color: "#1B2A4A" },
  body: { padding: 16 },
  error: { color: "#E11D48", fontSize: 12, marginBottom: 8 },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  section: { fontSize: 11, fontWeight: "800", color: "#64748B", textTransform: "uppercase", marginBottom: 8 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { backgroundColor: "#F1F5F9", borderRadius: 14, paddingHorizontal: 12, paddingVertical: 5, fontWeight: "700", overflow: "hidden" },
  channelRow: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 3 },
  channel: { color: "#334155", textTransform: "capitalize" },
  channelCount: { fontWeight: "700", color: "#0F172A" },
  empty: { textAlign: "center", color: "#6B7280", paddingVertical: 28 },
  more: { alignSelf: "center", marginTop: 12, borderWidth: 1, borderColor: "#E2E8F0", borderRadius: 10, paddingHorizontal: 18, paddingVertical: 8 },
  moreText: { fontWeight: "700", color: "#334155" },
});
