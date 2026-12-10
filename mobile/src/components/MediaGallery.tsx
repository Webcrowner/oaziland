import { useState } from "react";
import { FlatList, Image, Modal, StyleSheet, Text, TouchableOpacity, View, useWindowDimensions } from "react-native";
import type { StayPhoto } from "../lib/api";
import { filterMedia, hasBothKinds, indexOfMedia, mediaSummary, stepIndex, type MediaFilter } from "../lib/stayMedia";
import PostVideo from "./PostVideo";
import { useI18n } from "../i18n";

/**
 * Media gallery for hotels, guest houses, hostels and venues: a large viewer (photo or playable video) with arrows,
 * a counter and a thumbnail strip, a full-screen photo viewer you can swipe, and — when a place has both kinds — an
 * Images / Videos switch so people can browse just the pictures or just the videos.
 */
export default function MediaGallery({ media }: { media: StayPhoto[] }) {
  const { t } = useI18n();
  const { width, height } = useWindowDimensions();
  const [filter, setFilter] = useState<MediaFilter>("all");
  const [activeIndex, setActiveIndex] = useState(0);
  const [fullScreen, setFullScreen] = useState<number | null>(null);

  const summary = mediaSummary(media);
  const both = hasBothKinds(media);
  const items = filterMedia(media, filter);
  const index = Math.min(activeIndex, Math.max(0, items.length - 1));
  const active = items[index];

  if (media.length === 0) return null;

  const tabs: { key: MediaFilter; label: string }[] = [
    { key: "all", label: t("gallery.all", { count: media.length }) },
    { key: "PHOTO", label: t("gallery.images", { count: summary.photoCount }) },
    { key: "VIDEO", label: t("gallery.videos", { count: summary.videoCount }) },
  ];

  return (
    <View style={styles.wrap}>
      {both ? (
        <View style={styles.switch} accessibilityRole="tablist">
          {tabs.map((tab) => (
            <TouchableOpacity
              key={tab.key} style={[styles.tab, filter === tab.key && styles.tabOn]} accessibilityRole="tab"
              accessibilityState={{ selected: filter === tab.key }} onPress={() => { setFilter(tab.key); setActiveIndex(0); }}
            >
              <Text style={[styles.tabText, filter === tab.key && styles.tabTextOn]}>{tab.label}</Text>
            </TouchableOpacity>
          ))}
        </View>
      ) : null}

      <View style={styles.viewer}>
        {active?.media_type === "VIDEO" ? (
          // Keyed so moving to another item stops the clip that was playing.
          <>
            <PostVideo key={active.id} uri={active.url} style={styles.video} />
            <TouchableOpacity style={styles.expand} onPress={() => setFullScreen(indexOfMedia(items, active.id))} accessibilityLabel={t("gallery.openFullScreen")}>
              <Text style={styles.expandText}>⛶</Text>
            </TouchableOpacity>
          </>
        ) : active ? (
          <TouchableOpacity activeOpacity={0.9} onPress={() => setFullScreen(indexOfMedia(items, active.id))} accessibilityLabel={t("gallery.openFullScreen")}>
            <Image source={{ uri: active.url }} style={styles.photo} resizeMode="cover" />
          </TouchableOpacity>
        ) : null}
        {items.length > 1 ? (
          <>
            <TouchableOpacity style={[styles.arrow, styles.arrowLeft]} onPress={() => setActiveIndex(stepIndex(index, -1, items.length))} accessibilityLabel={t("gallery.previous")}>
              <Text style={styles.arrowText}>‹</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.arrow, styles.arrowRight]} onPress={() => setActiveIndex(stepIndex(index, 1, items.length))} accessibilityLabel={t("gallery.next")}>
              <Text style={styles.arrowText}>›</Text>
            </TouchableOpacity>
          </>
        ) : null}
        <Text style={styles.counter}>{active?.media_type === "VIDEO" ? "▶ " : ""}{index + 1} / {items.length}</Text>
      </View>

      {items.length > 1 ? (
        <FlatList
          horizontal data={items} keyExtractor={(m) => String(m.id)} showsHorizontalScrollIndicator={false} style={styles.strip}
          renderItem={({ item, index: i }) => (
            <TouchableOpacity
              style={[styles.thumb, i === index && styles.thumbOn]} onPress={() => setActiveIndex(i)}
              accessibilityLabel={t(item.media_type === "VIDEO" ? "gallery.showVideo" : "gallery.showImage", { number: i + 1 })}
            >
              {item.media_type === "VIDEO" ? (
                <View style={styles.videoThumb}><Text style={styles.videoThumbText}>▶</Text></View>
              ) : (
                <Image source={{ uri: item.url }} style={styles.thumbImage} />
              )}
            </TouchableOpacity>
          )}
        />
      ) : null}

      <Modal visible={fullScreen !== null} transparent animationType="fade" onRequestClose={() => setFullScreen(null)}>
        <View style={styles.fullBackdrop}>
          {fullScreen !== null ? (
            <FlatList
              horizontal pagingEnabled data={items} keyExtractor={(m) => String(m.id)} showsHorizontalScrollIndicator={false}
              initialScrollIndex={fullScreen} getItemLayout={(_, i) => ({ length: width, offset: width * i, index: i })}
              onMomentumScrollEnd={(e) => setFullScreen(Math.round(e.nativeEvent.contentOffset.x / width))}
              renderItem={({ item, index: i }) => (
                <View style={{ width, height, justifyContent: "center" }}>
                  {item.media_type === "VIDEO" ? (
                    // Only the page on screen mounts a player, so a clip you swiped past stops instead of playing on.
                    i === fullScreen ? (
                      <PostVideo key={item.id} uri={item.url} style={{ height: height * 0.8, borderRadius: 0, marginBottom: 0 }} />
                    ) : (
                      <View style={{ height: height * 0.8, backgroundColor: "#0F172A" }} />
                    )
                  ) : (
                    <Image source={{ uri: item.url }} style={{ width, height: height * 0.8 }} resizeMode="contain" />
                  )}
                </View>
              )}
            />
          ) : null}
          <TouchableOpacity style={styles.fullClose} onPress={() => setFullScreen(null)} accessibilityLabel={t("gallery.close")}>
            <Text style={styles.fullCloseText}>✕</Text>
          </TouchableOpacity>
          {fullScreen !== null ? <Text style={styles.fullCounter}>{fullScreen + 1} / {items.length}</Text> : null}
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { marginBottom: 16 },
  switch: { flexDirection: "row", alignSelf: "flex-start", backgroundColor: "#F1F5F9", borderRadius: 20, padding: 3, marginBottom: 10 },
  tab: { paddingHorizontal: 14, paddingVertical: 7, borderRadius: 17 },
  tabOn: { backgroundColor: "#1B2A4A" },
  tabText: { color: "#475569", fontWeight: "700", fontSize: 12 },
  tabTextOn: { color: "#fff" },
  viewer: { height: 240, borderRadius: 12, overflow: "hidden", backgroundColor: "#000" },
  photo: { width: "100%", height: 240 },
  video: { height: 240, marginBottom: 0, borderRadius: 0 },
  arrow: { position: "absolute", top: 100, width: 40, height: 40, borderRadius: 20, backgroundColor: "rgba(255,255,255,0.92)", alignItems: "center", justifyContent: "center" },
  arrowLeft: { left: 8 },
  arrowRight: { right: 8 },
  arrowText: { fontSize: 26, color: "#0F172A", lineHeight: 30, fontWeight: "700" },
  expand: { position: "absolute", top: 8, right: 8, width: 36, height: 36, borderRadius: 18, backgroundColor: "rgba(255,255,255,0.92)", alignItems: "center", justifyContent: "center" },
  expandText: { fontSize: 18, color: "#0F172A" },
  counter: { position: "absolute", bottom: 8, right: 8, backgroundColor: "rgba(255,255,255,0.92)", color: "#0F172A", fontWeight: "700", fontSize: 12, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 12, overflow: "hidden" },
  strip: { marginTop: 8 },
  thumb: { width: 76, height: 60, borderRadius: 8, overflow: "hidden", marginRight: 8, borderWidth: 2, borderColor: "transparent", opacity: 0.75 },
  thumbOn: { borderColor: "#C9A227", opacity: 1 },
  thumbImage: { width: "100%", height: "100%" },
  videoThumb: { flex: 1, backgroundColor: "#1E293B", alignItems: "center", justifyContent: "center" },
  videoThumbText: { color: "#fff", fontSize: 18 },
  fullBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.96)", justifyContent: "center" },
  fullClose: { position: "absolute", top: 44, right: 16, width: 40, height: 40, borderRadius: 20, backgroundColor: "#fff", alignItems: "center", justifyContent: "center" },
  fullCloseText: { fontSize: 18, fontWeight: "800", color: "#0F172A" },
  fullCounter: { position: "absolute", bottom: 40, alignSelf: "center", backgroundColor: "#fff", color: "#0F172A", fontWeight: "700", paddingHorizontal: 12, paddingVertical: 5, borderRadius: 14, overflow: "hidden" },
});
