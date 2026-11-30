import { useEffect, useState } from "react";
import { View, Text, ScrollView, ActivityIndicator, StyleSheet } from "react-native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import type { RootStackParamList } from "../navigation/AppNavigator";
import { getPost, SocialPost } from "../lib/api";
import { useI18n } from "../i18n";
import PostCard from "../components/PostCard";

type Props = NativeStackScreenProps<RootStackParamList, "Post">;

/** One post on its own screen: the target of shared links and of comment, reply and reaction notifications. */
export default function PostScreen({ route, navigation }: Props) {
  const { t } = useI18n();
  const { postId } = route.params;
  const [post, setPost] = useState<SocialPost | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "missing" | "error">("loading");

  useEffect(() => {
    let alive = true;
    getPost(postId)
      .then((data) => { if (alive) { setPost(data); setState("ready"); } })
      .catch((err) => { if (alive) setState(err instanceof Error && err.message === "not_found" ? "missing" : "error"); });
    return () => { alive = false; };
  }, [postId]);

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      {state === "loading" && <ActivityIndicator color="#1B2A4A" size="large" style={{ marginTop: 30 }} />}
      {state === "missing" && <Text style={styles.empty}>{t("feed.postNotFound")}</Text>}
      {state === "error" && <Text style={styles.error}>{t("feed.loadFailed")}</Text>}
      {state === "ready" && post && (
        <PostCard
          post={post} startWithComments
          onDeleted={() => setState("missing")}
          onOpenListing={(listingId) => navigation.navigate("ListingDetail", { listingId })}
          onAuthorPress={(authorId) => navigation.navigate("UserProfile", { userId: authorId })}
        />
      )}
      <View />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#fff" },
  content: { padding: 16 },
  empty: { textAlign: "center", color: "#6B7280", marginTop: 30 },
  error: { textAlign: "center", color: "#B91C1C", marginTop: 30 },
});
