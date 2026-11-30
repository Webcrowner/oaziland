import { useEffect, useState } from "react";
import { View, Text, TouchableOpacity, StyleSheet, ActivityIndicator, Image, Modal, ScrollView } from "react-native";
import * as SecureStore from "expo-secure-store";
import { listStories, markStorySeen, getStoryViewers, StoryGroup, StoryViewer } from "../lib/api";
import { useI18n } from "../i18n";
import PostVideo from "./PostVideo";

const STORY_SECONDS = 6;

/** The row of people with a live 24-hour story (yours first, unwatched before watched) and a full-screen viewer. */
export default function StoriesBar({ onAddStory }: { onAddStory: () => void }) {
  const { t } = useI18n();
  const [groups, setGroups] = useState<StoryGroup[]>([]);
  const [open, setOpen] = useState<{ group: number; index: number } | null>(null);
  const [viewers, setViewers] = useState<{ count: number; viewers: StoryViewer[] } | null>(null);
  const [showViewers, setShowViewers] = useState(false);

  useEffect(() => {
    let alive = true;
    SecureStore.getItemAsync("access_token")
      .then((token) => (token ? listStories() : []))
      .then((data) => alive && setGroups(data))
      .catch(() => undefined);
    return () => { alive = false; };
  }, []);

  const story = open ? groups[open.group]?.posts[open.index] : undefined;
  const isVideo = Boolean(story?.media.some((m) => m.media_type === "VIDEO"));

  function step(direction: 1 | -1) {
    setShowViewers(false);
    setOpen((current) => {
      if (!current) return current;
      const next = current.index + direction;
      if (next < 0) return current;
      return next >= (groups[current.group]?.posts.length ?? 0) ? null : { ...current, index: next };
    });
  }

  // Watching a story marks it seen, here and on the server.
  useEffect(() => {
    if (!open || !story || story.seen) return;
    void markStorySeen(story.id).catch(() => undefined);
    setGroups((prev) => prev.map((g, gi) => {
      if (gi !== open.group) return g;
      const posts = g.posts.map((p) => (p.id === story.id ? { ...p, seen: true } : p));
      return { ...g, posts, all_seen: posts.every((p) => p.seen) };
    }));
  }, [open, story]);

  // Photo and text stories move on by themselves (a video has its own controls); the viewers list pauses it.
  useEffect(() => {
    if (!open || isVideo || showViewers) return;
    const timer = setTimeout(() => step(1), STORY_SECONDS * 1000);
    return () => clearTimeout(timer);
    // step reads the latest groups through state updates only
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, isVideo, showViewers]);

  useEffect(() => {
    if (!showViewers || !story) return;
    let alive = true;
    getStoryViewers(story.id).then((data) => alive && setViewers(data)).catch(() => alive && setViewers({ count: 0, viewers: [] }));
    return () => { alive = false; };
  }, [showViewers, story]);

  const hasOwn = groups.some((g) => g.is_mine);
  if (groups.length === 0 && hasOwn) return null;

  return (
    <>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.bar} contentContainerStyle={styles.barContent}>
        {!hasOwn && (
          <TouchableOpacity style={styles.item} onPress={onAddStory} accessibilityLabel={t("feed.addStory")}>
            <View style={[styles.circle, styles.add]}><Text style={styles.plus}>+</Text></View>
            <Text style={styles.name} numberOfLines={1}>{t("feed.addStory")}</Text>
          </TouchableOpacity>
        )}
        {groups.map((group, groupIndex) => (
          <TouchableOpacity
            key={group.author} style={styles.item}
            onPress={() => { setViewers(null); setOpen({ group: groupIndex, index: Math.max(0, group.posts.findIndex((p) => !p.seen)) }); }}
          >
            <View style={[styles.circle, group.all_seen ? styles.ringSeen : styles.ring]}>
              <Text style={styles.initial}>{(group.author_name.charAt(0) || "?").toUpperCase()}</Text>
            </View>
            <Text style={[styles.name, group.all_seen && styles.nameSeen]} numberOfLines={1}>{group.is_mine ? t("feed.yourStory") : group.author_name}</Text>
          </TouchableOpacity>
        ))}
      </ScrollView>

      <Modal visible={!!story} transparent animationType="fade" onRequestClose={() => setOpen(null)}>
        {open && story && (
          <View style={styles.backdrop}>
            <View style={styles.sheet}>
              <View style={styles.progress}>
                {groups[open.group].posts.map((p, i) => <View key={p.id} style={[styles.segment, i <= open.index && styles.segmentOn]} />)}
              </View>
              <View style={styles.head}>
                <Text style={styles.headName}>{groups[open.group].author_name}</Text>
                <TouchableOpacity onPress={() => setOpen(null)} accessibilityLabel={t("feed.storyClose")}><Text style={styles.close}>×</Text></TouchableOpacity>
              </View>
              <ScrollView contentContainerStyle={styles.body}>
                {story.media.map((item) =>
                  item.media_type === "VIDEO" ? <PostVideo key={item.id} uri={item.file_url} />
                  : item.media_type === "PHOTO" ? <Image key={item.id} source={{ uri: item.file_url }} style={styles.photo} resizeMode="contain" />
                  : null,
                )}
                {!!story.caption && <Text style={styles.caption}>{story.caption}</Text>}
              </ScrollView>
              {groups[open.group].is_mine && (
                <View style={styles.viewers}>
                  <TouchableOpacity onPress={() => setShowViewers((v) => !v)}>
                    <Text style={styles.viewersLink}>👁 {t("feed.storyViewedBy", { count: story.viewer_count ?? 0 })}</Text>
                  </TouchableOpacity>
                  {showViewers && (viewers === null ? <ActivityIndicator color="#fff" /> : viewers.viewers.length === 0
                    ? <Text style={styles.viewerName}>{t("feed.storyNoViewers")}</Text>
                    : viewers.viewers.map((v) => <Text key={v.id} style={styles.viewerName}>{v.name}</Text>))}
                </View>
              )}
              <View style={styles.nav}>
                <TouchableOpacity onPress={() => step(-1)} disabled={open.index === 0}><Text style={[styles.navText, open.index === 0 && styles.disabled]}>{t("feed.storyPrev")}</Text></TouchableOpacity>
                <TouchableOpacity onPress={() => step(1)}><Text style={styles.navText}>{t("feed.storyNext")}</Text></TouchableOpacity>
              </View>
            </View>
          </View>
        )}
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  bar: { flexGrow: 0, marginBottom: 12 },
  barContent: { paddingHorizontal: 16, gap: 12 },
  item: { width: 64, alignItems: "center", gap: 4 },
  circle: { width: 56, height: 56, borderRadius: 28, alignItems: "center", justifyContent: "center" },
  add: { borderWidth: 2, borderStyle: "dashed", borderColor: "#D1D5DB" },
  plus: { fontSize: 24, color: "#9CA3AF" },
  ring: { backgroundColor: "#1B2A4A", borderWidth: 3, borderColor: "#C9A227" },
  ringSeen: { backgroundColor: "#1B2A4A", borderWidth: 3, borderColor: "#D1D5DB" },
  initial: { color: "#C9A227", fontSize: 18, fontWeight: "800" },
  name: { fontSize: 11, color: "#374151", fontWeight: "600", maxWidth: 64 },
  nameSeen: { color: "#9CA3AF" },
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.92)", justifyContent: "center", padding: 16 },
  sheet: { backgroundColor: "#111827", borderRadius: 20, maxHeight: "92%", overflow: "hidden" },
  progress: { flexDirection: "row", gap: 4, padding: 12, paddingBottom: 0 },
  segment: { flex: 1, height: 3, borderRadius: 2, backgroundColor: "rgba(255,255,255,0.3)" },
  segmentOn: { backgroundColor: "#fff" },
  head: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", padding: 14 },
  headName: { color: "#fff", fontWeight: "800", fontSize: 14 },
  close: { color: "#fff", fontSize: 26, lineHeight: 26 },
  body: { padding: 14, gap: 10, alignItems: "center" },
  photo: { width: "100%", height: 360 },
  caption: { color: "#fff", fontSize: 15, textAlign: "center" },
  viewers: { paddingHorizontal: 14, paddingVertical: 8, gap: 4, borderTopWidth: 1, borderTopColor: "rgba(255,255,255,0.1)" },
  viewersLink: { color: "#fff", fontWeight: "700", fontSize: 13 },
  viewerName: { color: "rgba(255,255,255,0.8)", fontSize: 13 },
  nav: { flexDirection: "row", justifyContent: "space-between", padding: 14, borderTopWidth: 1, borderTopColor: "rgba(255,255,255,0.1)" },
  navText: { color: "#fff", fontWeight: "700" },
  disabled: { opacity: 0.3 },
});
