import { useCallback, useEffect, useState } from "react";
import { View, Text, TextInput, TouchableOpacity, StyleSheet, Alert } from "react-native";
import * as SecureStore from "expo-secure-store";
import {
  getPostCommentsPage, addPostComment, editPostComment, deletePostComment, PostComment,
} from "../lib/api";
import { useI18n } from "../i18n";

const MAX_COMMENT_LENGTH = 1000;

/** A post's comment thread: top-level comments 20 at a time, one level of replies, edit and delete of your own. */
export default function PostComments({ postId, onCountChange }: { postId: string; onCountChange: (delta: number) => void }) {
  const { t } = useI18n();
  const [comments, setComments] = useState<PostComment[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [draft, setDraft] = useState("");
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const [replyDraft, setReplyDraft] = useState("");
  const [editId, setEditId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [busy, setBusy] = useState(false);

  const failed = useCallback(() => Alert.alert(t("post.failedTitle"), t("post.failedBody")), [t]);

  async function requireToken() {
    const token = await SecureStore.getItemAsync("access_token");
    if (!token) Alert.alert(t("post.signInTitle"), t("post.signInComment"));
    return !!token;
  }

  useEffect(() => {
    let alive = true;
    getPostCommentsPage(postId, 1)
      .then((data) => {
        if (!alive) return;
        setComments(data.results);
        setHasMore(Boolean(data.next));
      })
      .catch(() => alive && failed())
      .finally(() => alive && setLoading(false));
    return () => { alive = false; };
  }, [postId, failed]);

  async function loadMore() {
    setLoadingMore(true);
    try {
      const data = await getPostCommentsPage(postId, page + 1);
      setComments((prev) => [...prev, ...data.results.filter((c) => !prev.some((p) => p.id === c.id))]);
      setPage((p) => p + 1);
      setHasMore(Boolean(data.next));
    } catch {
      failed();
    } finally {
      setLoadingMore(false);
    }
  }

  async function submit(text: string, parentId?: string): Promise<boolean> {
    const body = text.trim();
    if (!body || busy || !(await requireToken())) return false;
    setBusy(true);
    try {
      const created = await addPostComment(postId, body, parentId);
      setComments((prev) => (parentId
        ? prev.map((c) => (c.id === parentId ? { ...c, replies: [...(c.replies ?? []), { ...created, replies: [] }] } : c))
        : [...prev, { ...created, replies: [] }]));
      onCountChange(1);
      return true;
    } catch {
      failed();
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function saveEdit(comment: PostComment) {
    const body = editDraft.trim();
    if (!body || busy) return;
    setBusy(true);
    try {
      const saved = await editPostComment(comment.id, body);
      const patch = (c: PostComment) => (c.id === comment.id ? { ...c, text: saved.text, edited_at: saved.edited_at } : c);
      setComments((prev) => prev.map((c) => ({ ...patch(c), replies: c.replies?.map(patch) })));
      setEditId(null);
    } catch (err) {
      Alert.alert(t("post.failedTitle"), err instanceof Error ? err.message : t("post.failedBody"));
    } finally {
      setBusy(false);
    }
  }

  async function remove(comment: PostComment) {
    try {
      await deletePostComment(comment.id);
      const removed = 1 + (comment.replies?.length ?? 0);
      setComments((prev) => prev
        .filter((c) => c.id !== comment.id)
        .map((c) => ({ ...c, replies: c.replies?.filter((r) => r.id !== comment.id) })));
      onCountChange(-removed);
    } catch {
      failed();
    }
  }

  function renderComment(comment: PostComment, topLevelId: string, isReply: boolean) {
    const editing = editId === comment.id;
    return (
      <View key={comment.id} style={[styles.row, isReply && styles.reply]}>
        {editing ? (
          <View style={styles.editRow}>
            <TextInput style={styles.input} value={editDraft} onChangeText={setEditDraft} maxLength={MAX_COMMENT_LENGTH} autoFocus />
            <TouchableOpacity onPress={() => saveEdit(comment)} disabled={busy || !editDraft.trim()}>
              <Text style={styles.action}>{t("post.saveEdit")}</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => setEditId(null)}>
              <Text style={styles.muted}>{t("post.cancel")}</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <>
            <Text style={styles.text}>
              <Text style={styles.author}>{comment.author_name} </Text>
              {comment.text}
              {comment.edited_at ? <Text style={styles.muted}> {t("post.edited")}</Text> : null}
            </Text>
            <View style={styles.actions}>
              <TouchableOpacity onPress={() => { setReplyTo(replyTo === topLevelId ? null : topLevelId); setReplyDraft(""); }}>
                <Text style={styles.muted}>{t("post.reply")}</Text>
              </TouchableOpacity>
              {comment.is_mine && (
                <>
                  <TouchableOpacity onPress={() => { setEditId(comment.id); setEditDraft(comment.text); }}>
                    <Text style={styles.muted}>{t("post.editComment")}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity onPress={() => remove(comment)}>
                    <Text style={styles.danger}>{t("post.delete")}</Text>
                  </TouchableOpacity>
                </>
              )}
            </View>
          </>
        )}
      </View>
    );
  }

  return (
    <View style={styles.section}>
      {loading ? (
        <Text style={styles.muted}>{t("post.loading")}</Text>
      ) : comments.length === 0 ? (
        <Text style={styles.muted}>{t("post.noComments")}</Text>
      ) : (
        comments.map((comment) => (
          <View key={comment.id}>
            {renderComment(comment, comment.id, false)}
            {comment.replies?.map((reply) => renderComment(reply, comment.id, true))}
            {replyTo === comment.id && (
              <View style={[styles.inputRow, styles.reply]}>
                <TextInput
                  style={styles.input} value={replyDraft} onChangeText={setReplyDraft} maxLength={MAX_COMMENT_LENGTH} autoFocus
                  placeholder={t("post.replyTo", { name: comment.author_name })}
                />
                <TouchableOpacity
                  disabled={busy || !replyDraft.trim()}
                  onPress={async () => { if (await submit(replyDraft, comment.id)) { setReplyTo(null); setReplyDraft(""); } }}
                >
                  <Text style={[styles.send, (busy || !replyDraft.trim()) && styles.disabled]}>→</Text>
                </TouchableOpacity>
              </View>
            )}
          </View>
        ))
      )}
      {hasMore && (
        <TouchableOpacity onPress={loadMore} disabled={loadingMore}>
          <Text style={styles.action}>{loadingMore ? t("post.loading") : t("post.moreComments")}</Text>
        </TouchableOpacity>
      )}
      <View style={styles.inputRow}>
        <TextInput style={styles.input} value={draft} onChangeText={setDraft} placeholder={t("post.addComment")} maxLength={MAX_COMMENT_LENGTH} />
        <TouchableOpacity onPress={async () => { if (await submit(draft)) setDraft(""); }} disabled={busy || !draft.trim()}>
          <Text style={[styles.send, (busy || !draft.trim()) && styles.disabled]}>→</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { marginTop: 10, paddingTop: 10, borderTopWidth: 1, borderTopColor: "#F3F4F6", gap: 6 },
  row: { marginBottom: 6 },
  reply: { marginLeft: 22 },
  text: { fontSize: 13, color: "#374151" },
  author: { fontWeight: "700", color: "#1B2A4A" },
  actions: { flexDirection: "row", gap: 14, marginTop: 2 },
  editRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  inputRow: { flexDirection: "row", gap: 8, marginTop: 4, alignItems: "center" },
  input: { flex: 1, borderWidth: 1, borderColor: "#D1D5DB", borderRadius: 16, paddingHorizontal: 12, paddingVertical: 6, fontSize: 13 },
  send: { color: "#1B2A4A", fontWeight: "700", fontSize: 16, paddingHorizontal: 6 },
  action: { color: "#1B2A4A", fontWeight: "700", fontSize: 12 },
  muted: { fontSize: 12, color: "#6B7280" },
  danger: { fontSize: 12, color: "#DC2626" },
  disabled: { opacity: 0.4 },
});
