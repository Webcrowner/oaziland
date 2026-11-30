"use client";
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "@/i18n/navigation";
import { useTranslations } from "next-intl";
import {
  getPostCommentsPage, addPostComment, editPostComment, deletePostComment, type PostComment,
} from "@/lib/api";
import ReportContentButton from "@/components/ReportContentButton";

const MAX_COMMENT_LENGTH = 1000;

/** A post's comment thread: top-level comments 20 at a time, one level of replies, and edit/delete of your own. */
export default function PostComments({
  postId,
  onCountChange,
}: {
  postId: string;
  onCountChange: (delta: number) => void;
}) {
  const t = useTranslations("FeedPage");
  const router = useRouter();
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
  const [error, setError] = useState("");

  const token = () => localStorage.getItem("access_token");
  function requireToken(): string | null {
    const value = token();
    if (!value) router.push("/login");
    return value;
  }

  const loadFirstPage = useCallback(async () => {
    try {
      const data = await getPostCommentsPage(postId, 1, localStorage.getItem("access_token") || undefined);
      setComments(data.results);
      setPage(1);
      setHasMore(Boolean(data.next));
      setError("");
    } catch {
      setError(t("actionFailed"));
    } finally {
      setLoading(false);
    }
  }, [postId, t]);

  useEffect(() => {
    void Promise.resolve().then(loadFirstPage);
  }, [loadFirstPage]);

  async function loadMore() {
    setLoadingMore(true);
    setError("");
    try {
      const data = await getPostCommentsPage(postId, page + 1, token() || undefined);
      setComments((prev) => [...prev, ...data.results.filter((c) => !prev.some((p) => p.id === c.id))]);
      setPage((p) => p + 1);
      setHasMore(Boolean(data.next));
    } catch {
      setError(t("actionFailed"));
    } finally {
      setLoadingMore(false);
    }
  }

  async function submit(text: string, parentId?: string) {
    const accessToken = requireToken();
    const body = text.trim();
    if (!accessToken || !body || busy) return false;
    setBusy(true);
    setError("");
    try {
      const created = await addPostComment(postId, body, accessToken, parentId);
      setComments((prev) => (parentId
        ? prev.map((c) => (c.id === parentId ? { ...c, replies: [...(c.replies ?? []), { ...created, replies: [] }] } : c))
        : [...prev, { ...created, replies: [] }]));
      onCountChange(1);
      return true;
    } catch {
      setError(t("actionFailed"));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function saveEdit(comment: PostComment) {
    const accessToken = requireToken();
    const body = editDraft.trim();
    if (!accessToken || !body || busy) return;
    setBusy(true);
    setError("");
    try {
      const saved = await editPostComment(comment.id, body, accessToken);
      const patch = (c: PostComment) => (c.id === comment.id ? { ...c, text: saved.text, edited_at: saved.edited_at } : c);
      setComments((prev) => prev.map((c) => ({ ...patch(c), replies: c.replies?.map(patch) })));
      setEditId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("actionFailed"));
    } finally {
      setBusy(false);
    }
  }

  async function remove(comment: PostComment) {
    const accessToken = requireToken();
    if (!accessToken) return;
    setError("");
    try {
      await deletePostComment(comment.id, accessToken);
      const removed = 1 + (comment.replies?.length ?? 0);
      setComments((prev) => prev
        .filter((c) => c.id !== comment.id)
        .map((c) => ({ ...c, replies: c.replies?.filter((r) => r.id !== comment.id) })));
      onCountChange(-removed);
    } catch {
      setError(t("actionFailed"));
    }
  }

  function renderComment(comment: PostComment, topLevelId: string, isReply: boolean) {
    const editing = editId === comment.id;
    return (
      <div key={comment.id} className={`flex items-start gap-2.5 text-sm ${isReply ? "ml-9" : ""}`}>
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-slate-200 text-xs font-black text-slate-700" aria-hidden="true">
          {(comment.author_name.charAt(0) || "?").toUpperCase()}
        </span>
        <div className="min-w-0 flex-1">
          {editing ? (
            <form onSubmit={(e) => { e.preventDefault(); void saveEdit(comment); }} className="flex gap-2">
              <input
                type="text" autoFocus value={editDraft} onChange={(e) => setEditDraft(e.target.value)} maxLength={MAX_COMMENT_LENGTH}
                aria-label={t("editComment")}
                className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-sm outline-none focus:border-amber-400 focus:ring-4 focus:ring-amber-400/15"
              />
              <button type="submit" disabled={busy || !editDraft.trim()} className="rounded-xl bg-slate-900 px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50">{t("saveEdit")}</button>
              <button type="button" onClick={() => setEditId(null)} className="text-xs font-semibold text-slate-500">{t("cancel")}</button>
            </form>
          ) : (
            <p className="break-words rounded-2xl rounded-tl-md bg-white px-3 py-2 shadow-sm">
              <span className="font-bold text-slate-900">{comment.author_name}</span>{" "}
              <span className="text-slate-700">{comment.text}</span>
              {comment.edited_at && <span className="ml-1.5 text-xs text-slate-400">({t("edited")})</span>}
            </p>
          )}
          {!editing && (
            <div className="mt-1 flex gap-3 pl-1 text-xs font-semibold text-slate-500">
              <button type="button" onClick={() => { setReplyTo(replyTo === topLevelId ? null : topLevelId); setReplyDraft(""); }} className="hover:text-slate-900">{t("reply")}</button>
              {comment.is_mine ? (
                <>
                  <button type="button" onClick={() => { setEditId(comment.id); setEditDraft(comment.text); }} className="hover:text-slate-900">{t("editComment")}</button>
                  <button type="button" onClick={() => remove(comment)} className="text-red-600 hover:underline">{t("deleteComment")}</button>
                </>
              ) : (
                <ReportContentButton kind="comment" id={String(comment.id)} variant="inline" />
              )}
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="border-t border-slate-100 bg-slate-50/70 p-4">
      {loading ? (
        <p className="mb-3 text-sm text-slate-500">{t("loading")}</p>
      ) : comments.length === 0 ? (
        <p className="mb-3 text-sm text-slate-500">{t("noComments")}</p>
      ) : (
        <div className="mb-3 flex flex-col gap-3">
          {comments.map((comment) => (
            <div key={comment.id} className="flex flex-col gap-2">
              {renderComment(comment, comment.id, false)}
              {comment.replies?.map((reply) => renderComment(reply, comment.id, true))}
              {replyTo === comment.id && (
                <form
                  onSubmit={async (e) => { e.preventDefault(); if (await submit(replyDraft, comment.id)) { setReplyTo(null); setReplyDraft(""); } }}
                  className="ml-9 flex gap-2"
                >
                  <input
                    type="text" autoFocus value={replyDraft} onChange={(e) => setReplyDraft(e.target.value)} maxLength={MAX_COMMENT_LENGTH}
                    placeholder={t("replyPlaceholder", { name: comment.author_name })} aria-label={t("replyPlaceholder", { name: comment.author_name })}
                    className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-sm outline-none focus:border-amber-400 focus:ring-4 focus:ring-amber-400/15"
                  />
                  <button type="submit" disabled={busy || !replyDraft.trim()} aria-label={t("sendComment")} className="rounded-xl bg-slate-900 px-3 py-1.5 text-sm font-bold text-white disabled:opacity-50">→</button>
                </form>
              )}
            </div>
          ))}
          {hasMore && (
            <button type="button" onClick={loadMore} disabled={loadingMore} className="self-start text-xs font-bold text-slate-700 underline disabled:opacity-50">
              {loadingMore ? t("loading") : t("loadMoreComments")}
            </button>
          )}
        </div>
      )}
      {error && <p role="alert" className="mb-2 text-xs text-red-600">{error}</p>}
      <form onSubmit={async (e) => { e.preventDefault(); if (await submit(draft)) setDraft(""); }} className="flex gap-2">
        <input
          type="text" value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={MAX_COMMENT_LENGTH}
          placeholder={t("commentPlaceholder")} aria-label={t("commentPlaceholder")}
          className="flex-1 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm outline-none focus:border-amber-400 focus:ring-4 focus:ring-amber-400/15"
        />
        <button type="submit" disabled={busy || !draft.trim()} aria-label={t("sendComment")} className="rounded-xl bg-slate-900 px-4 py-2 text-sm font-bold text-white transition-colors hover:bg-slate-800 disabled:opacity-50">→</button>
      </form>
    </div>
  );
}
