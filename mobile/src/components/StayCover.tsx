import { Image, StyleSheet, Text, View } from "react-native";
import type { StayPhoto } from "../lib/api";
import { mediaSummary } from "../lib/stayMedia";
import { useI18n } from "../i18n";

/** The cover of a browse card: the first photo, or a dark play tile when a place has only videos, with a badge that
 * counts its photos and videos so people can tell there is more to watch. */
export default function StayCover({ media, height = 140 }: { media?: StayPhoto[]; height?: number }) {
  const { t } = useI18n();
  const { coverUrl, photoCount, videoCount } = mediaSummary(media);

  return (
    <View style={{ height, backgroundColor: "#E5E7EB" }}>
      {coverUrl ? (
        <Image source={{ uri: coverUrl }} style={{ height, width: "100%" }} />
      ) : videoCount > 0 ? (
        <View style={[styles.center, { backgroundColor: "#1E293B" }]}><Text style={styles.play}>▶</Text></View>
      ) : (
        <View style={styles.center}><Text style={styles.none}>{t("gallery.noPhoto")}</Text></View>
      )}
      {videoCount > 0 ? (
        <Text style={styles.badge}>
          {photoCount > 0 ? `📷 ${photoCount} · ` : ""}▶ {t(videoCount === 1 ? "gallery.videoOne" : "gallery.videoMany", { count: videoCount })}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  play: { color: "#fff", fontSize: 40 },
  none: { color: "#4B5563" },
  badge: { position: "absolute", bottom: 8, right: 8, backgroundColor: "rgba(15,23,42,0.82)", color: "#fff", fontSize: 11, fontWeight: "700", paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6, overflow: "hidden" },
});
