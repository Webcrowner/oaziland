import { useState } from "react";
import { View, Text, TextInput, TouchableOpacity, StyleSheet, Alert, Image, Linking, Share } from "react-native";
import * as SecureStore from "expo-secure-store";
import { useI18n } from "../i18n";
import PostVideo from "./PostVideo";
import PostComments from "./PostComments";
import {
  reactToPost, removePostReaction, deletePost, reportPost, editPost, recordReelShare,
  toggleFollow, toggleSaveReel, SocialPost, PostReportReason,
} from "../lib/api";

const EMOJIS: Record<string, string> = { LIKE: "👍", LOVE: "❤️", LAUGH: "😂", WOW: "😮", SAD: "😢" };
const REPORT_REASONS: PostReportReason[] = ["INAPPROPRIATE_CONTENT", "SCAM_SUSPECTED", "HARASSMENT", "OTHER"];
const MAX_CAPTION_LENGTH = 2200;

interface Props {
  post: SocialPost;
  onOpenListing?: (listingId: string) => void;
  onTagPress?: (tag: string) => void;
  onDeleted?: (postId: string) => void;
  onUnsaved?: (postId: string) => void;
  onFollowChanged?: (authorId: string, following: boolean) => void;
  onAuthorPress?: (authorId: string, authorName: string) => void;
  startWithComments?: boolean;
}

/**
 * The mobile equivalent of the web app's real PostCard — same real
 * actions (react / un-react, comment, delete own post or comment,
 * report), same badges (premium checkmark, sponsored, real-estate
 * link) and real media. Photos and videos play inline; audio opens in
 * the device's own player.
 */
export default function PostCard({ post, onOpenListing, onTagPress, onDeleted, onUnsaved, onFollowChanged, onAuthorPress, startWithComments = false }: Props) {
  const { t, locale } = useI18n();
  const [reactionCounts, setReactionCounts] = useState(post.reaction_counts);
  const [myReaction, setMyReaction] = useState(post.my_reaction);
  const [showComments, setShowComments] = useState(startWithComments);
  const [caption, setCaption] = useState(post.caption);
  const [tagNames, setTagNames] = useState(post.tag_names);
  const [editedAt, setEditedAt] = useState(post.edited_at);
  const [editing, setEditing] = useState(false);
  const [captionDraft, setCaptionDraft] = useState("");
  const [tagsDraft, setTagsDraft] = useState("");
  const [commentCount, setCommentCount] = useState(post.comment_count);
  const [busy, setBusy] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [reported, setReported] = useState(false);
  const [saved, setSaved] = useState(post.is_saved);

  async function requireToken(message: string): Promise<boolean> {
    const token = await SecureStore.getItemAsync("access_token");
    if (!token) Alert.alert(t("post.signInTitle"), message);
    return !!token;
  }

  function actionFailed() {
    Alert.alert(t("post.failedTitle"), t("post.failedBody"));
  }

  async function handleReact(emoji: string) {
    if (busy || !(await requireToken(t("post.signInReact")))) return;
    setBusy(true);
    try {
      // Tapping your current reaction again takes it back, like every other social feed.
      const result = myReaction === emoji ? await removePostReaction(post.id) : await reactToPost(post.id, emoji);
      setReactionCounts(result.reaction_counts);
      setMyReaction(result.my_reaction);
    } catch {
      actionFailed();
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleSave() {
    if (busy || !(await requireToken(t("post.signInSave")))) return;
    setBusy(true);
    try {
      const result = await toggleSaveReel(post.id);
      setSaved(result.saved);
      if (!result.saved) onUnsaved?.(post.id);
    } catch {
      actionFailed();
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleFollow() {
    if (busy || !(await requireToken(t("post.signInFollow")))) return;
    setBusy(true);
    try {
      const result = await toggleFollow(post.author);
      onFollowChanged?.(post.author, result.is_following);
    } catch {
      actionFailed();
    } finally {
      setBusy(false);
    }
  }

  function startEditing() {
    setCaptionDraft(caption);
    setTagsDraft(tagNames.map((tag) => `#${tag}`).join(", "));
    setEditing(true);
  }

  async function handleSaveEdit() {
    if (busy) return;
    const tags = [...new Set(tagsDraft.split(",").map((tag) => tag.trim().replace(/^#+/, "").trim()).filter(Boolean))].slice(0, 20);
    setBusy(true);
    try {
      const result = await editPost(post.id, { caption: captionDraft.trim(), tags });
      setCaption(result.caption);
      setTagNames(result.tag_names);
      setEditedAt(result.edited_at);
      setEditing(false);
    } catch (err) {
      Alert.alert(t("post.failedTitle"), err instanceof Error ? err.message : t("post.failedBody"));
    } finally {
      setBusy(false);
    }
  }

  async function handleShare() {
    const link = `https://oaziland.com/${locale.toLowerCase().startsWith("fr") ? "fr" : "en"}/feed/${post.id}`;
    try {
      const result = await Share.share({ message: t("post.shareMessage", { link }) });
      if (result.action === Share.sharedAction && (await SecureStore.getItemAsync("access_token"))) {
        void recordReelShare(post.id).catch(() => undefined);
      }
    } catch {
      actionFailed();
    }
  }

  function confirmDeletePost() {
    Alert.alert(t("post.deleteTitle"), t("post.deleteBody"), [
      { text: t("post.cancel"), style: "cancel" },
      {
        text: t("post.delete"), style: "destructive",
        onPress: async () => {
          try {
            await deletePost(post.id);
            onDeleted?.(post.id);
          } catch {
            actionFailed();
          }
        },
      },
    ]);
  }

  async function handleReport(reason: PostReportReason) {
    if (busy || !(await requireToken(t("post.signInReport")))) return;
    setBusy(true);
    try {
      await reportPost(post.id, reason);
      setReported(true);
      setReporting(false);
    } catch {
      actionFailed();
    } finally {
      setBusy(false);
    }
  }

  const postedAt = new Date(post.published_at || post.created_at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });

  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => onAuthorPress?.(post.author, post.author_name)} disabled={!onAuthorPress}>
          <Text style={styles.authorName}>{post.author_name}</Text>
        </TouchableOpacity>
        {post.is_verified_creator && <Text style={styles.verifiedBadge}>{t("post.premium")}</Text>}
        {post.is_sponsored && <Text style={styles.sponsoredBadge}>{t("post.sponsored")}</Text>}
        {post.linked_listing_id && (
          <TouchableOpacity onPress={() => onOpenListing?.(post.linked_listing_id!)}>
            <Text style={styles.realEstateBadge}>{t("post.property")}</Text>
          </TouchableOpacity>
        )}
        {(post.post_type === "STORY" || post.post_type === "STATUS") && <Text style={styles.storyBadge}>{t("post.story")}</Text>}
        {post.status !== "PUBLISHED" && <Text style={styles.unpublishedBadge}>{t("post.notPublished")}</Text>}
        {!post.is_mine && (
          <TouchableOpacity
            style={[styles.followButton, post.is_following_author && styles.followButtonOn]} onPress={handleToggleFollow} disabled={busy}
            accessibilityRole="button" accessibilityState={{ selected: post.is_following_author }}
          >
            <Text style={[styles.followText, post.is_following_author && styles.followTextOn]}>
              {post.is_following_author ? t("post.following") : t("post.follow")}
            </Text>
          </TouchableOpacity>
        )}
      </View>
      <Text style={styles.timestamp}>{postedAt}</Text>

      {editing ? (
        <View style={styles.editBox}>
          <TextInput style={[styles.editInput, styles.editArea]} value={captionDraft} onChangeText={setCaptionDraft} multiline maxLength={MAX_CAPTION_LENGTH} />
          <TextInput style={styles.editInput} value={tagsDraft} onChangeText={setTagsDraft} placeholder={t("post.tagsPlaceholder")} />
          <View style={styles.editActions}>
            <TouchableOpacity onPress={handleSaveEdit} disabled={busy}><Text style={styles.saveLinkOn}>{t("post.saveEdit")}</Text></TouchableOpacity>
            <TouchableOpacity onPress={() => setEditing(false)}><Text style={styles.mutedLink}>{t("post.cancel")}</Text></TouchableOpacity>
          </View>
        </View>
      ) : (
        <>
          {!!caption && <Text style={styles.caption}>{caption}{editedAt ? <Text style={styles.mutedLink}> {t("post.edited")}</Text> : null}</Text>}
          {tagNames.length > 0 && (
            <View style={styles.tagsRow}>
              {tagNames.map((tag) => (
                <TouchableOpacity key={tag} onPress={() => onTagPress?.(tag)}>
                  <Text style={styles.tags}>#{tag}</Text>
                </TouchableOpacity>
              ))}
            </View>
          )}
        </>
      )}

      {post.media.map((item) =>
        item.media_type === "PHOTO" ? (
          <Image key={item.id} source={{ uri: item.file_url }} style={styles.mediaImage} resizeMode="cover" />
        ) : item.media_type === "VIDEO" ? (
          <PostVideo key={item.id} uri={item.file_url} />
        ) : (
          <TouchableOpacity key={item.id} style={styles.mediaPlay} onPress={() => Linking.openURL(item.file_url).catch(actionFailed)}>
            <Text style={styles.mediaPlayText}>{t("post.playAudio")}</Text>
          </TouchableOpacity>
        ),
      )}

      <View style={styles.actionsRow}>
        <View style={styles.reactionsRow}>
          {Object.entries(EMOJIS).map(([key, emoji]) => (
            <TouchableOpacity
              key={key} onPress={() => handleReact(key)} disabled={busy}
              style={[styles.reactionButton, myReaction === key && styles.reactionSelected]}
              accessibilityRole="button" accessibilityState={{ selected: myReaction === key }} accessibilityLabel={key.toLowerCase()}
            >
              <Text style={styles.reactionEmoji}>{emoji}</Text>
              {reactionCounts[key] > 0 && <Text style={styles.reactionCount}>{reactionCounts[key]}</Text>}
            </TouchableOpacity>
          ))}
        </View>
        <TouchableOpacity onPress={() => setShowComments((v) => !v)}>
          <Text style={styles.commentsLink}>{t("post.comments", { count: commentCount })}</Text>
        </TouchableOpacity>
      </View>

      <View style={styles.footerRow}>
        <TouchableOpacity onPress={handleToggleSave} disabled={busy} accessibilityRole="button" accessibilityState={{ selected: saved }}>
          <Text style={[styles.saveLink, saved && styles.saveLinkOn]}>{saved ? t("post.saved") : t("post.save")}</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={handleShare}>
          <Text style={styles.saveLink}>{t("post.share")}</Text>
        </TouchableOpacity>
        {post.is_mine ? (
          <>
            {!editing && (
              <TouchableOpacity onPress={startEditing}>
                <Text style={styles.saveLink}>{t("post.edit")}</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity onPress={confirmDeletePost}>
              <Text style={styles.dangerLink}>{t("post.delete")}</Text>
            </TouchableOpacity>
          </>
        ) : reported ? (
          <Text style={styles.mutedLink}>{t("post.reported")}</Text>
        ) : (
          <TouchableOpacity onPress={() => setReporting((v) => !v)}>
            <Text style={styles.mutedLink}>{t("post.report")}</Text>
          </TouchableOpacity>
        )}
      </View>

      {reporting && (
        <View style={styles.reportRow}>
          {REPORT_REASONS.map((r) => (
            <TouchableOpacity key={r} style={styles.reportChip} disabled={busy} onPress={() => handleReport(r)}>
              <Text style={styles.reportChipText}>{t(`post.reason.${r}`)}</Text>
            </TouchableOpacity>
          ))}
        </View>
      )}

      {showComments && <PostComments postId={post.id} onCountChange={(delta) => setCommentCount((c) => Math.max(0, c + delta))} />}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: "#fff", borderRadius: 10, borderWidth: 1, borderColor: "#E5E7EB", marginBottom: 16, padding: 14 },
  header: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 6, marginBottom: 2 },
  authorName: { fontWeight: "700", color: "#1B2A4A", fontSize: 14 },
  verifiedBadge: { fontSize: 11, backgroundColor: "#1B2A4A", color: "#fff", paddingHorizontal: 6, paddingVertical: 2, borderRadius: 10 },
  sponsoredBadge: { fontSize: 11, backgroundColor: "#F3F4F6", color: "#6B7280", paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4 },
  realEstateBadge: { fontSize: 11, fontWeight: "700", backgroundColor: "#FBF3DC", color: "#8A6D14", paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4 },
  unpublishedBadge: { fontSize: 11, backgroundColor: "#FEF3C7", color: "#92400E", paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4 },
  timestamp: { fontSize: 11, color: "#9CA3AF", marginBottom: 8 },
  caption: { fontSize: 14, color: "#1F2937", marginBottom: 6 },
  tagsRow: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 8 },
  tags: { fontSize: 12, color: "#1B2A4A" },
  mediaImage: { height: 220, width: "100%", borderRadius: 8, marginBottom: 10, backgroundColor: "#F3F4F6" },
  mediaPlay: { height: 56, backgroundColor: "#1B2A4A", justifyContent: "center", alignItems: "center", borderRadius: 8, marginBottom: 10 },
  mediaPlayText: { color: "#fff", fontWeight: "700" },
  actionsRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingTop: 8, borderTopWidth: 1, borderTopColor: "#F3F4F6" },
  reactionsRow: { flexDirection: "row", gap: 6 },
  reactionButton: { flexDirection: "row", alignItems: "center", gap: 2, paddingHorizontal: 5, paddingVertical: 2, borderRadius: 12 },
  reactionSelected: { backgroundColor: "#FBF3DC", borderWidth: 1, borderColor: "#C9A227" },
  reactionEmoji: { fontSize: 16 },
  reactionCount: { fontSize: 11, color: "#6B7280" },
  commentsLink: { fontSize: 12, color: "#6B7280" },
  footerRow: { flexDirection: "row", justifyContent: "flex-end", alignItems: "center", gap: 16, marginTop: 6 },
  saveLink: { fontSize: 12, color: "#6B7280", fontWeight: "600" },
  saveLinkOn: { color: "#8A6D14" },
  followButton: { marginLeft: "auto", borderWidth: 1, borderColor: "#1B2A4A", backgroundColor: "#1B2A4A", borderRadius: 14, paddingHorizontal: 12, paddingVertical: 4 },
  followButtonOn: { backgroundColor: "#fff", borderColor: "#D1D5DB" },
  followText: { color: "#fff", fontSize: 12, fontWeight: "700" },
  followTextOn: { color: "#6B7280" },
  storyBadge: { fontSize: 11, backgroundColor: "#FAE8FF", color: "#86198F", paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4 },
  editBox: { gap: 8, marginBottom: 8 },
  editInput: { borderWidth: 1, borderColor: "#D1D5DB", borderRadius: 8, padding: 10, fontSize: 14 },
  editArea: { minHeight: 80, textAlignVertical: "top" },
  editActions: { flexDirection: "row", gap: 16, alignItems: "center" },
  video: { height: 260, width: "100%", borderRadius: 8, marginBottom: 10, backgroundColor: "#000" },
  dangerLink: { fontSize: 12, color: "#DC2626" },
  mutedLink: { fontSize: 12, color: "#9CA3AF" },
  reportRow: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 8 },
  reportChip: { borderWidth: 1, borderColor: "#DC2626", borderRadius: 12, paddingHorizontal: 10, paddingVertical: 4 },
  reportChipText: { color: "#DC2626", fontSize: 12 },
  commentsSection: { marginTop: 10, paddingTop: 10, borderTopWidth: 1, borderTopColor: "#F3F4F6" },
  commentRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", gap: 8, marginBottom: 6 },
  commentBody: { flex: 1 },
  commentMuted: { fontSize: 13, color: "#6B7280", marginBottom: 6 },
  commentText: { fontSize: 13, color: "#374151" },
  commentAuthor: { fontWeight: "700", color: "#1B2A4A" },
  commentInputRow: { flexDirection: "row", gap: 8, marginTop: 4 },
  commentInput: { flex: 1, borderWidth: 1, borderColor: "#D1D5DB", borderRadius: 16, paddingHorizontal: 12, paddingVertical: 6, fontSize: 13 },
  commentSend: { color: "#1B2A4A", fontWeight: "700", fontSize: 16, paddingHorizontal: 6, paddingTop: 4 },
  disabled: { opacity: 0.4 },
});
