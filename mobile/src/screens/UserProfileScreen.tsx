import { useCallback, useState } from "react";
import { View, Text, TouchableOpacity, StyleSheet, ActivityIndicator, ScrollView, Alert } from "react-native";
import { useFocusEffect } from "@react-navigation/native";
import * as SecureStore from "expo-secure-store";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import type { RootStackParamList } from "../navigation/AppNavigator";
import { getUserPublicIndex, getFollowStatus, toggleFollow, type PublicUserIndex, type FollowStatus } from "../lib/api";
import { useI18n } from "../i18n";

type Props = NativeStackScreenProps<RootStackParamList, "UserProfile">;

/** Anyone's public profile: who they are, their follower counts, a Follow button and a link to their posts. */
export default function UserProfileScreen({ route, navigation }: Props) {
  const { t } = useI18n();
  const { userId } = route.params;
  const [profile, setProfile] = useState<PublicUserIndex | null>(null);
  const [follow, setFollow] = useState<FollowStatus | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "missing">("loading");
  const [busy, setBusy] = useState(false);

  useFocusEffect(
    useCallback(() => {
      let alive = true;
      getUserPublicIndex(userId)
        .then((data) => { if (alive) { setProfile(data); setState("ready"); } })
        .catch(() => alive && setState("missing"));
      getFollowStatus(userId).then((data) => alive && setFollow(data)).catch(() => undefined);
      return () => { alive = false; };
    }, [userId]),
  );

  async function handleFollow() {
    if (busy) return;
    if (!(await SecureStore.getItemAsync("access_token"))) {
      Alert.alert(t("post.signInTitle"), t("post.signInFollow"));
      return;
    }
    setBusy(true);
    try {
      setFollow(await toggleFollow(userId));
    } catch {
      Alert.alert(t("post.failedTitle"), t("post.failedBody"));
    } finally {
      setBusy(false);
    }
  }

  if (state === "loading") return <View style={styles.centered}><ActivityIndicator color="#1B2A4A" size="large" /></View>;
  if (state === "missing" || !profile) return <View style={styles.centered}><Text style={styles.empty}>{t("profile.notFound")}</Text></View>;

  const name = profile.full_name || profile.username;
  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <View style={styles.avatar}><Text style={styles.avatarText}>{(name.charAt(0) || "?").toUpperCase()}</Text></View>
      <Text style={styles.name}>{name}</Text>
      {profile.agency_name ? <Text style={styles.sub}>{profile.agency_name}</Text> : null}
      {profile.is_kyc_verified && <Text style={styles.verified}>{t("profile.verified")}</Text>}
      {profile.average_rating ? <Text style={styles.sub}>{t("profile.rating", { score: String(profile.average_rating), count: String(profile.rating_count) })}</Text> : null}

      {follow && (
        <View style={styles.counts}>
          <Text style={styles.count}>{t("profile.followers", { count: String(follow.follower_count) })}</Text>
          <Text style={styles.count}>{t("profile.following", { count: String(follow.following_count) })}</Text>
        </View>
      )}

      <TouchableOpacity style={[styles.followButton, follow?.is_following && styles.followButtonOn]} onPress={handleFollow} disabled={busy}>
        <Text style={[styles.followText, follow?.is_following && styles.followTextOn]}>{follow?.is_following ? t("post.following") : t("post.follow")}</Text>
      </TouchableOpacity>
      <TouchableOpacity style={styles.postsButton} onPress={() => navigation.navigate("Feed", { authorId: userId, authorName: name })}>
        <Text style={styles.postsText}>{t("profile.viewPosts")}</Text>
      </TouchableOpacity>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#fff" },
  content: { padding: 24, alignItems: "center", gap: 8 },
  centered: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: "#fff" },
  empty: { color: "#6B7280" },
  avatar: { width: 84, height: 84, borderRadius: 42, backgroundColor: "#1B2A4A", alignItems: "center", justifyContent: "center", marginBottom: 6 },
  avatarText: { color: "#C9A227", fontSize: 34, fontWeight: "800" },
  name: { fontSize: 20, fontWeight: "800", color: "#1B2A4A" },
  sub: { fontSize: 13, color: "#6B7280" },
  verified: { fontSize: 12, fontWeight: "700", color: "#15803D" },
  counts: { flexDirection: "row", gap: 24, marginVertical: 8 },
  count: { fontSize: 13, fontWeight: "700", color: "#374151" },
  followButton: { alignSelf: "stretch", backgroundColor: "#1B2A4A", borderRadius: 10, paddingVertical: 12, alignItems: "center", marginTop: 8 },
  followButtonOn: { backgroundColor: "#fff", borderWidth: 1, borderColor: "#D1D5DB" },
  followText: { color: "#fff", fontWeight: "700" },
  followTextOn: { color: "#6B7280" },
  postsButton: { alignSelf: "stretch", borderWidth: 1, borderColor: "#1B2A4A", borderRadius: 10, paddingVertical: 12, alignItems: "center" },
  postsText: { color: "#1B2A4A", fontWeight: "700" },
});
