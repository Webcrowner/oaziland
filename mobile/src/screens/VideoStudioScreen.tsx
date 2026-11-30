import { useEffect, useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import * as SecureStore from "expo-secure-store";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import type { RootStackParamList } from "../navigation/AppNavigator";
import { getCreatorInsights, listAudience, type AudienceMember, type CreatorInsights } from "../lib/api";
import { compactCount } from "../lib/videos";
import { DailyBars, PersonRow, StatTile } from "../components/videos/InsightParts";
import { useI18n } from "../i18n";

type Group = "followers" | "following";
type Props = NativeStackScreenProps<RootStackParamList, "VideoStudio">;

/** The creator's studio: video analytics, plus who follows you and who you follow. */
export default function VideoStudioScreen({ navigation }: Props) {
  const { t } = useI18n();
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [insights, setInsights] = useState<CreatorInsights | null>(null);
  const [failed, setFailed] = useState(false);
  const [group, setGroup] = useState<Group>("followers");
  const [people, setPeople] = useState<AudienceMember[] | null>(null);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);

  useEffect(() => {
    let cancelled = false;
    SecureStore.getItemAsync("access_token").then((token) => {
      if (cancelled) return;
      setSignedIn(Boolean(token));
      if (token) getCreatorInsights().then((data) => { if (!cancelled) setInsights(data); }).catch(() => { if (!cancelled) setFailed(true); });
    });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!signedIn) return;
    let cancelled = false;
    setPeople(null);
    listAudience(group, 1)
      .then((first) => {
        if (cancelled) return;
        setPeople(first.results);
        setPage(1);
        setHasMore(Boolean(first.next));
      })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [group, signedIn]);

  async function loadMore() {
    if (loadingMore) return;
    setLoadingMore(true);
    try {
      const more = await listAudience(group, page + 1);
      setPeople((prev) => [...(prev ?? []), ...more.results]);
      setPage((p) => p + 1);
      setHasMore(Boolean(more.next));
    } catch {
      setFailed(true);
    } finally {
      setLoadingMore(false);
    }
  }

  if (signedIn === null) return <ActivityIndicator style={{ marginTop: 60 }} color="#1B2A4A" />;
  if (!signedIn) return <Text style={styles.signIn}>{t("videos.insights.signIn")}</Text>;

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title}>{t("videos.studio")}</Text>
      <Text style={styles.subtitle}>{t("videos.insights.studioSubtitle")}</Text>
      {failed && <Text style={styles.error}>{t("videos.insights.loadFailed")}</Text>}

      {insights && (
        <>
          <View style={styles.grid}>
            <StatTile label={t("videos.insights.views")} value={insights.views} />
            <StatTile label={t("videos.insights.likes")} value={insights.likes} />
            <StatTile label={t("videos.insights.comments")} value={insights.comments} />
            <StatTile label={t("videos.insights.shares")} value={insights.shares} />
            <StatTile label={t("videos.insights.saves")} value={insights.saves} />
            <StatTile label={t("videos.insights.videos")} value={insights.video_count} />
            <StatTile label={t("videos.insights.followers")} value={insights.follower_count} hint={t("videos.insights.newFollowers", { count: insights.new_followers_30d })} />
            <StatTile label={t("videos.insights.followingTab")} value={insights.following_count} />
          </View>

          <View style={styles.card}>
            <Text style={styles.section}>{t("videos.insights.likesLast14")}</Text>
            <DailyBars data={insights.likes_by_day} />
          </View>
          <View style={styles.card}>
            <Text style={styles.section}>{t("videos.insights.followersLast14")}</Text>
            <DailyBars data={insights.followers_by_day} color="#10B981" />
          </View>

          <Text style={styles.heading}>{t("videos.insights.topVideos")}</Text>
          {insights.top_videos.length === 0 ? (
            <Text style={styles.empty}>{t("videos.insights.noVideos")}</Text>
          ) : (
            insights.top_videos.map((video, i) => (
              <View key={video.id} style={styles.topRow}>
                <Text style={styles.rank}>{i + 1}</Text>
                <View style={{ flex: 1 }}>
                  <Text style={styles.caption} numberOfLines={2}>{video.caption || t("videos.insights.untitled")}</Text>
                  <Text style={styles.meta}>
                    {t("videos.insights.views")} {compactCount(video.view_count)} · {t("videos.insights.likes")} {compactCount(video.like_count)} · {t("videos.insights.comments")} {compactCount(video.comment_count)}
                  </Text>
                </View>
              </View>
            ))
          )}
        </>
      )}

      <View style={styles.tabs}>
        {(["followers", "following"] as const).map((key) => (
          <TouchableOpacity key={key} style={[styles.tab, group === key && styles.tabOn]} onPress={() => setGroup(key)} accessibilityRole="tab">
            <Text style={[styles.tabText, group === key && styles.tabTextOn]}>
              {key === "followers" ? t("videos.insights.followers") : t("videos.insights.followingTab")}
            </Text>
          </TouchableOpacity>
        ))}
      </View>
      {people === null && !failed && <ActivityIndicator style={{ margin: 20 }} color="#1B2A4A" />}
      {people?.length === 0 && <Text style={styles.empty}>{group === "followers" ? t("videos.insights.noFollowers") : t("videos.insights.noFollowing")}</Text>}
      {people?.map((person) => (
        <PersonRow
          key={`${group}-${person.id}`} person={person} followsMe={group === "following" ? person.follows_me : undefined}
          onOpenProfile={(userId) => navigation.navigate("UserProfile", { userId })}
        />
      ))}
      {hasMore && (
        <TouchableOpacity style={styles.more} onPress={loadMore} disabled={loadingMore}>
          <Text style={styles.moreText}>{t("videos.insights.loadMore")}</Text>
        </TouchableOpacity>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, paddingBottom: 40, gap: 12 },
  title: { fontSize: 22, fontWeight: "800", color: "#0F172A" },
  subtitle: { color: "#64748B", marginBottom: 4 },
  error: { color: "#E11D48", fontSize: 12 },
  signIn: { textAlign: "center", color: "#1B2A4A", fontWeight: "700", padding: 40 },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  card: { borderWidth: 1, borderColor: "#E2E8F0", borderRadius: 16, padding: 14 },
  section: { fontSize: 11, fontWeight: "800", color: "#64748B", textTransform: "uppercase", marginBottom: 8 },
  heading: { fontSize: 15, fontWeight: "800", color: "#0F172A", marginTop: 8 },
  empty: { textAlign: "center", color: "#6B7280", paddingVertical: 20 },
  topRow: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: "#F1F5F9" },
  rank: { width: 22, fontWeight: "800", color: "#94A3B8", fontSize: 16, textAlign: "center" },
  caption: { fontWeight: "600", color: "#0F172A", fontSize: 14 },
  meta: { color: "#64748B", fontSize: 12, marginTop: 2 },
  tabs: { flexDirection: "row", borderBottomWidth: 1, borderBottomColor: "#E2E8F0", marginTop: 12 },
  tab: { flex: 1, paddingVertical: 10, alignItems: "center" },
  tabOn: { borderBottomWidth: 2, borderBottomColor: "#1B2A4A" },
  tabText: { fontWeight: "700", color: "#94A3B8" },
  tabTextOn: { color: "#1B2A4A" },
  more: { alignSelf: "center", borderWidth: 1, borderColor: "#E2E8F0", borderRadius: 10, paddingHorizontal: 18, paddingVertical: 8 },
  moreText: { fontWeight: "700", color: "#334155" },
});
