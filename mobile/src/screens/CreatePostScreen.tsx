import { useState, useEffect } from "react";
import { View, Text, TextInput, TouchableOpacity, StyleSheet, ActivityIndicator, Image, ScrollView, Alert, Switch } from "react-native";
import * as ImagePicker from "expo-image-picker";
import * as SecureStore from "expo-secure-store";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import type { RootStackParamList } from "../navigation/AppNavigator";
import { createPost, CreatePostError, type MediaUploadResult } from "../lib/api";
import { useMediaUpload } from "../lib/useMediaUpload";
import UploadProgress from "../components/UploadProgress";
import { useI18n } from "../i18n";

type Props = NativeStackScreenProps<RootStackParamList, "CreatePost">;
type Status = "idle" | "posting" | "posted" | "blocked" | "invalid" | "failed" | "uploadFailed";

const MAX_CAPTION_LENGTH = 2200;
const MAX_TAGS = 20;
const MAX_MEDIA = 10;

interface PendingMedia extends MediaUploadResult {
  localUri: string;
}

/**
 * Real post creation — photos and videos are uploaded via
 * /api/media/upload/ before the post itself is created, and the
 * server's own message is shown when a post is rejected (moderation
 * vs. validation vs. no connection are different problems).
 */
export default function CreatePostScreen({ route, navigation }: Props) {
  const { t } = useI18n();
  const linkedListingId = route.params?.linkedListingId;
  const [asStory, setAsStory] = useState(Boolean(route.params?.story));
  const [caption, setCaption] = useState("");
  const [tagsInput, setTagsInput] = useState("");
  const [media, setMedia] = useState<PendingMedia[]>([]);
  const [uploadError, setUploadError] = useState("");
  const { upload, cancel, progress } = useMediaUpload(setUploadError);
  const uploadingMedia = progress !== null;
  const [status, setStatus] = useState<Status>("idle");
  const [serverMessage, setServerMessage] = useState("");

  // The author's own posts are not in the main feed, so land on "My posts" to show the new post.
  useEffect(() => {
    if (status !== "posted") return;
    const timer = setTimeout(() => navigation.navigate("Feed", asStory ? {} : { tab: "mine" }), 1000);
    return () => clearTimeout(timer);
  }, [status, navigation, asStory]);

  async function uploadAndTrack(asset: ImagePicker.ImagePickerAsset) {
    setStatus("idle");
    const result = await upload(asset, "posts");
    if (result) setMedia((prev) => (prev.length >= MAX_MEDIA ? prev : [...prev, { ...result, localUri: asset.uri }]));
  }

  async function handleAddMedia() {
    const { status: permissionStatus } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (permissionStatus !== "granted") {
      Alert.alert(t("create.permissionTitle"), t("create.permissionBody"));
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images", "videos"], quality: 0.7 });
    if (!result.canceled && result.assets?.[0]) {
      await uploadAndTrack(result.assets[0]);
    }
  }

  async function handleSubmit() {
    if (status === "posting" || status === "posted") return;
    const token = await SecureStore.getItemAsync("access_token");
    if (!token) {
      Alert.alert(t("post.signInTitle"), t("create.signInBody"));
      return;
    }
    const tags = [...new Set(tagsInput.split(",").map((tag) => tag.trim().replace(/^#+/, "").trim()).filter(Boolean))].slice(0, MAX_TAGS);
    setStatus("posting");
    setServerMessage("");
    try {
      await createPost({
        caption: caption.trim(),
        post_type: asStory ? "STORY" : undefined,
        tags,
        linked_listing_id: linkedListingId,
        media_urls: media.map((m) => m.url),
      });
      setStatus("posted");
    } catch (err) {
      if (err instanceof CreatePostError && err.kind === "moderation") {
        setStatus("blocked");
      } else if (err instanceof CreatePostError && err.kind === "validation") {
        setServerMessage(err.message);
        setStatus("invalid");
      } else {
        setStatus("failed");
      }
    }
  }

  const busy = status === "posting" || status === "posted";
  const canSubmit = !busy && !uploadingMedia && (caption.trim().length > 0 || media.length > 0);

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Text style={styles.title}>{t("create.title")}</Text>

      {linkedListingId && <Text style={styles.linkedNotice}>{t("create.linked")}</Text>}

      <TextInput
        style={[styles.input, styles.textArea]} multiline numberOfLines={4} maxLength={MAX_CAPTION_LENGTH}
        placeholder={t("create.caption")} value={caption} onChangeText={setCaption}
      />
      <Text style={styles.counter}>{caption.length}/{MAX_CAPTION_LENGTH}</Text>
      <TextInput
        style={styles.input} placeholder={t("create.tags")}
        value={tagsInput} onChangeText={setTagsInput}
      />

      {media.length > 0 && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.mediaRow}>
          {media.map((m, i) => (
            <View key={m.url} style={styles.mediaItem}>
              {m.media_type === "VIDEO" ? (
                <View style={styles.videoBadge}>
                  <Text style={styles.videoBadgeText}>{t("create.video")}</Text>
                </View>
              ) : (
                <Image source={{ uri: m.localUri }} style={styles.mediaThumb} />
              )}
              <TouchableOpacity style={styles.removeMedia} onPress={() => setMedia((prev) => prev.filter((_, idx) => idx !== i))} accessibilityLabel={t("create.removeFile")}>
                <Text style={styles.removeMediaText}>×</Text>
              </TouchableOpacity>
            </View>
          ))}
        </ScrollView>
      )}

      <View style={styles.storyRow}>
        <View style={styles.storyText}>
          <Text style={styles.storyTitle}>{t("create.asStory")}</Text>
          <Text style={styles.storyHint}>{t("create.storyHint")}</Text>
        </View>
        <Switch value={asStory} onValueChange={setAsStory} />
      </View>

      {progress ? <UploadProgress progress={progress} onCancel={cancel} /> : null}
      {media.length < MAX_MEDIA && !progress && (
        <TouchableOpacity style={styles.mediaButton} onPress={handleAddMedia}>
          <Text style={styles.mediaButtonText}>{t("create.addMedia")}</Text>
        </TouchableOpacity>
      )}

      {status === "blocked" && <Text style={styles.errorText}>{t("create.blocked")}</Text>}
      {status === "invalid" && <Text style={styles.errorText}>{serverMessage || t("create.invalid")}</Text>}
      {status === "failed" && <Text style={styles.errorText}>{t("create.failed")}</Text>}
      {uploadError ? <Text style={styles.errorText}>{uploadError}</Text> : null}
      {status === "posted" && <Text style={styles.successText}>{t("create.posted")}</Text>}

      <TouchableOpacity style={[styles.submitButton, !canSubmit && styles.disabled]} onPress={handleSubmit} disabled={!canSubmit}>
        {status === "posting" ? <ActivityIndicator color="#1B2A4A" /> : <Text style={styles.submitButtonText}>{t("create.post")}</Text>}
      </TouchableOpacity>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#fff" },
  content: { padding: 20 },
  title: { fontSize: 20, fontWeight: "bold", color: "#1B2A4A", marginBottom: 16 },
  linkedNotice: { fontSize: 12, backgroundColor: "#FBF3DC", color: "#8A6D14", padding: 10, borderRadius: 8, marginBottom: 12 },
  input: { borderWidth: 1, borderColor: "#D1D5DB", borderRadius: 8, padding: 12, marginBottom: 14, fontSize: 14 },
  textArea: { height: 100, textAlignVertical: "top", marginBottom: 2 },
  counter: { fontSize: 11, color: "#9CA3AF", textAlign: "right", marginBottom: 12 },
  mediaRow: { marginBottom: 10 },
  mediaItem: { marginRight: 8 },
  mediaThumb: { width: 90, height: 90, borderRadius: 8 },
  videoBadge: { width: 90, height: 90, borderRadius: 8, backgroundColor: "#1B2A4A", justifyContent: "center", alignItems: "center" },
  videoBadgeText: { color: "#fff", fontWeight: "700", fontSize: 12 },
  removeMedia: { position: "absolute", top: 0, right: 0, backgroundColor: "rgba(0,0,0,0.6)", borderTopRightRadius: 8, borderBottomLeftRadius: 8, paddingHorizontal: 8 },
  removeMediaText: { color: "#fff", fontSize: 16 },
  mediaButton: { borderWidth: 1, borderColor: "#1B2A4A", borderRadius: 8, paddingVertical: 12, alignItems: "center", marginBottom: 14 },
  mediaButtonText: { color: "#1B2A4A", fontWeight: "700", fontSize: 13 },
  errorText: { color: "#DC2626", fontSize: 13, marginBottom: 12 },
  successText: { color: "#15803D", fontSize: 13, marginBottom: 12 },
  submitButton: { backgroundColor: "#C9A227", borderRadius: 8, paddingVertical: 14, alignItems: "center" },
  submitButtonText: { color: "#1B2A4A", fontWeight: "bold", fontSize: 16 },
  storyRow: { flexDirection: "row", alignItems: "center", gap: 12, marginBottom: 14, padding: 12, borderRadius: 8, backgroundColor: "#F9FAFB" },
  storyText: { flex: 1 },
  storyTitle: { fontSize: 14, fontWeight: "700", color: "#1B2A4A" },
  storyHint: { fontSize: 12, color: "#6B7280", marginTop: 2 },
  disabled: { opacity: 0.5 },
});
