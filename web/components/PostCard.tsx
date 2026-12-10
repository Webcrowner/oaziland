"use client";
import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Link, useRouter } from "@/i18n/navigation";
import {
  reactToPost, removePostReaction, deletePost, reportPost, editPost, recordReelShare,
  toggleFollow, toggleSaveReel,
  type SocialPost, type PostReportReason,
} from "@/lib/api";
import PostComments from "@/components/PostComments";
import { IconCheckCircle, IconHome, IconMessageCircle } from "@/components/Icons";

const EMOJIS: Record<string, string> = { LIKE: "👍", LOVE: "❤️", LAUGH: "😂", WOW: "😮", SAD: "😢" };
const REPORT_REASONS: PostReportReason[] = ["INAPPROPRIATE_CONTENT", "SCAM_SUSPECTED", "HARASSMENT", "OTHER"];
const MAX_CAPTION_LENGTH = 2200;

interface PostCardProps {
  post: SocialPost;
  onDeleted?: (postId: string) => void;
  onTagClick?: (tag: string) => void;
  onUnsaved?: (postId: string) => void;
  onFollowChanged?: (authorId: string, following: boolean) => void;
  startWithComments?: boolean;
}

export default function PostCard({ post, onDeleted, onTagClick, onUnsaved, onFollowChanged, startWithComments = false }: PostCardProps) {
  const t = useTranslations("FeedPage");
  const locale = useLocale();
  const router = useRouter();
  const [reactionCounts, setReactionCounts] = useState(post.reaction_counts);
  const [myReaction, setMyReaction] = useState(post.my_reaction);
  const [showComments, setShowComments] = useState(startWithComments);
  const [caption, setCaption] = useState(post.caption);
  const [tagNames, setTagNames] = useState(post.tag_names);
  const [editedAt, setEditedAt] = useState(post.edited_at);
  const [editing, setEditing] = useState(false);
  const [captionDraft, setCaptionDraft] = useState("");
  const [tagsDraft, setTagsDraft] = useState("");
  const [notice, setNotice] = useState("");
  const [commentCount, setCommentCount] = useState(post.comment_count);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [reportReason, setReportReason] = useState<PostReportReason>("INAPPROPRIATE_CONTENT");
  const [reported, setReported] = useState(false);
  const [saved, setSaved] = useState(post.is_saved);

  function requireToken(): string | null {
    const token = localStorage.getItem("access_token");
    if (!token) router.push("/login");
    return token;
  }

  async function handleReact(emoji: string) {
    const token = requireToken();
    if (!token || busy) return;
    setError("");
    setBusy(true);
    try {
      // Tapping your current reaction again takes it back, like every other social feed.
      const result = myReaction === emoji ? await removePostReaction(post.id, token) : await reactToPost(post.id, emoji, token);
      setReactionCounts(result.reaction_counts);
      setMyReaction(result.my_reaction);
    } catch {
      setError(t("actionFailed"));
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleSave() {
    const token = requireToken();
    if (!token || busy) return;
    setError("");
    setBusy(true);
    try {
      const result = await toggleSaveReel(post.id, token);
      setSaved(result.saved);
      if (!result.saved) onUnsaved?.(post.id);
    } catch {
      setError(t("actionFailed"));
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleFollow() {
    const token = requireToken();
    if (!token || busy) return;
    setError("");
    setBusy(true);
    try {
      const result = await toggleFollow(post.author, token);
      onFollowChanged?.(post.author, result.is_following);
    } catch {
      setError(t("actionFailed"));
    } finally {
      setBusy(false);
    }
  }

  function startEditing() {
    setCaptionDraft(caption);
    setTagsDraft(tagNames.map((tag) => `#${tag}`).join(", "));
    setError("");
    setEditing(true);
  }

  async function handleSaveEdit(e: React.FormEvent) {
    e.preventDefault();
    const token = requireToken();
    if (!token || busy) return;
    const tags = [...new Set(tagsDraft.split(",").map((tag) => tag.trim().replace(/^#+/, "").trim()).filter(Boolean))].slice(0, 20);
    setError("");
    setBusy(true);
    try {
      const saved = await editPost(post.id, { caption: captionDraft.trim(), tags }, token);
      setCaption(saved.caption);
      setTagNames(saved.tag_names);
      setEditedAt(saved.edited_at);
      setEditing(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("actionFailed"));
    } finally {
      setBusy(false);
    }
  }

  async function handleShare() {
    setError("");
    setNotice("");
    const url = `${window.location.origin}/${locale}/feed/${post.id}`;
    const title = post.author_name;
    try {
      if (navigator.share) await navigator.share({ title, text: caption.slice(0, 120), url });
      else {
        await navigator.clipboard.writeText(url);
        setNotice(t("linkCopied"));
      }
    } catch (err) {
      // Closing the share sheet is not an error.
      if (err instanceof DOMException && err.name === "AbortError") return;
      setError(t("actionFailed"));
      return;
    }
    const token = localStorage.getItem("access_token");
    if (token) void recordReelShare(post.id, "IN_APP", token).catch(() => undefined);
  }

  async function handleDeletePost() {
    const token = requireToken();
    if (!token || !window.confirm(t("confirmDelete"))) return;
    setError("");
    try {
      await deletePost(post.id, token);
      onDeleted?.(post.id);
    } catch {
      setError(t("actionFailed"));
    }
  }

  async function handleReport(e: React.FormEvent) {
    e.preventDefault();
    const token = requireToken();
    if (!token || busy) return;
    setError("");
    setBusy(true);
    try {
      await reportPost(post.id, reportReason, token);
      setReported(true);
      setReporting(false);
    } catch {
      setError(t("actionFailed"));
    } finally {
      setBusy(false);
    }
  }

  const postedAt = post.published_at || post.created_at;

  return (
    <article className="overflow-hidden rounded-3xl border border-slate-200/90 bg-white shadow-sm transition-shadow hover:shadow-md">
      <div className="p-5">
        <div className="mb-3 flex items-center gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-slate-900 text-base font-black text-amber-300" aria-hidden="true">
            {(post.author_name.charAt(0) || "?").toUpperCase()}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <Link href={`/user/${post.author}`} className="inline-block truncate py-1.5 text-sm font-black text-slate-900 hover:underline sm:py-0">{post.author_name}</Link>
              {post.is_verified_creator && (
                <span className="inline-flex items-center gap-1 rounded-full bg-slate-900 px-2 py-0.5 text-[11px] font-bold text-white">
                  <IconCheckCircle size={11} /> {t("verifiedBadge")}
                </span>
              )}
              {post.is_sponsored && (
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-600">{t("sponsoredBadge")}</span>
              )}
              {(post.post_type === "STORY" || post.post_type === "STATUS") && (
                <span className="rounded-full bg-fuchsia-100 px-2 py-0.5 text-[11px] font-bold text-fuchsia-800">{t("storyBadge")}</span>
              )}
              {post.status !== "PUBLISHED" && (
                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-800">{t("notPublishedBadge")}</span>
              )}
            </div>
            <time dateTime={postedAt} className="text-xs font-medium text-slate-400">
              {new Date(postedAt).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" })}
            </time>
          </div>
          {!post.is_mine && (
            <button
              type="button" onClick={handleToggleFollow} disabled={busy} aria-pressed={post.is_following_author}
              className={`shrink-0 rounded-full border px-3.5 py-2.5 text-xs font-bold transition-colors sm:py-1.5 disabled:opacity-60 ${post.is_following_author ? "border-slate-200 bg-white text-slate-600 hover:bg-slate-50" : "border-slate-900 bg-slate-900 text-white hover:bg-slate-800"}`}
            >
              {post.is_following_author ? t("followingAuthor") : t("followAuthor")}
            </button>
          )}
        </div>
        {post.linked_listing_id && (
          <Link
            href={`/listing/${post.linked_listing_id}`}
            className="mb-3 inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-900 transition-colors hover:bg-amber-100 sm:min-h-0"
          >
            <IconHome size={14} /> {t("realEstateBadge")}
          </Link>
        )}
        {editing ? (
          <form onSubmit={handleSaveEdit} className="flex flex-col gap-2">
            <textarea
              rows={4} maxLength={MAX_CAPTION_LENGTH} value={captionDraft} onChange={(e) => setCaptionDraft(e.target.value)} aria-label={t("editPost")}
              className="w-full resize-y rounded-2xl border border-slate-200 px-3 py-2 text-[15px] outline-none focus:border-amber-400 focus:ring-4 focus:ring-amber-400/15"
            />
            <input
              type="text" value={tagsDraft} onChange={(e) => setTagsDraft(e.target.value)} aria-label={t("tagsLabel")} placeholder={t("tagsLabel")}
              className="rounded-2xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-amber-400 focus:ring-4 focus:ring-amber-400/15"
            />
            <div className="flex items-center gap-3">
              <button type="submit" disabled={busy} className="rounded-xl bg-slate-900 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">{t("saveEdit")}</button>
              <button type="button" onClick={() => setEditing(false)} className="text-sm font-semibold text-slate-500">{t("cancel")}</button>
            </div>
          </form>
        ) : (
          caption && <p className="whitespace-pre-line break-words text-[15px] leading-relaxed text-slate-800">{caption}{editedAt && <span className="ml-1.5 text-xs text-slate-400">({t("edited")})</span>}</p>
        )}
        {!editing && tagNames.length > 0 && (
          <p className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-sm font-semibold text-amber-700">
            {tagNames.map((tag) => (
              <button key={tag} type="button" onClick={() => onTagClick?.(tag)} className="cursor-pointer py-1.5 hover:underline">
                #{tag}
              </button>
            ))}
          </p>
        )}
      </div>

      {post.media.length > 0 && (
        <div className="flex flex-col gap-1 bg-slate-100">
          {post.media.map((item) =>
            item.media_type === "VIDEO" ? (
              <video key={item.id} src={`${item.file_url}#t=0.1`} controls preload="metadata" playsInline className="w-full max-h-[32rem] bg-black" />
            ) : item.media_type === "AUDIO" ? (
              <audio key={item.id} src={item.file_url} controls preload="none" className="w-full" />
            ) : (
              // eslint-disable-next-line @next/next/no-img-element
              <img key={item.id} src={item.file_url} alt={post.caption.slice(0, 80) || post.author_name} loading="lazy" className="w-full max-h-[32rem] object-cover" />
            ),
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 px-4 py-3">
        <div className="flex gap-1">
          {Object.entries(EMOJIS).map(([key, emoji]) => (
            <button
              key={key} type="button" onClick={() => handleReact(key)} disabled={busy}
              aria-pressed={myReaction === key} aria-label={t(`reaction.${key}`)} title={t(`reaction.${key}`)}
              className={`flex items-center rounded-full px-2 py-1 text-lg transition-all hover:scale-110 disabled:opacity-60 ${myReaction === key ? "bg-amber-100 ring-1 ring-amber-400" : "hover:bg-slate-100"}`}
            >
              {emoji}
              {reactionCounts[key] > 0 && <span className="ml-1 text-xs font-bold text-slate-500">{reactionCounts[key]}</span>}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-3">
          <button
            type="button" onClick={() => setShowComments((v) => !v)} aria-expanded={showComments}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 text-sm font-semibold text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 sm:min-h-0 sm:py-1.5"
          >
            <IconMessageCircle size={16} /> {t("comments", { count: commentCount })}
          </button>
          <button
            type="button" onClick={handleToggleSave} disabled={busy} aria-pressed={saved}
            className={`min-h-11 rounded-full px-3 text-sm font-semibold transition-colors hover:bg-slate-100 disabled:opacity-60 sm:min-h-0 sm:py-1.5 ${saved ? "text-amber-700" : "text-slate-600"}`}
          >
            {saved ? t("savedPost") : t("savePost")}
          </button>
          <button type="button" onClick={handleShare} className="min-h-11 rounded-full px-3 text-sm font-semibold text-slate-600 transition-colors hover:bg-slate-100 sm:min-h-0 sm:py-1.5">{t("share")}</button>
          {post.is_mine ? (
            <>
              {!editing && <button type="button" onClick={startEditing}               className="min-h-11 text-xs font-semibold text-slate-600 hover:underline sm:min-h-0">{t("editPost")}</button>}
                            <button type="button" onClick={handleDeletePost} className="min-h-11 text-xs font-semibold text-red-600 hover:underline sm:min-h-0">{t("deletePost")}</button>
            </>
          ) : reported ? (
            <span className="text-xs text-slate-400">{t("reportSent")}</span>
          ) : (
            <button type="button" onClick={() => setReporting((v) => !v)} className="min-h-11 text-xs font-semibold text-slate-400 hover:text-red-600 sm:min-h-0">{t("report")}</button>
          )}
        </div>
      </div>

      {reporting && (
        <form onSubmit={handleReport} className="flex flex-wrap items-center gap-2 px-4 pb-4">
          <label htmlFor={`report-${post.id}`} className="sr-only">{t("reportReasonLabel")}</label>
          <select
            id={`report-${post.id}`} value={reportReason} onChange={(e) => setReportReason(e.target.value as PostReportReason)}
            className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm"
          >
            {REPORT_REASONS.map((reason) => (
              <option key={reason} value={reason}>{t(`reportReason.${reason}`)}</option>
            ))}
          </select>
          <button type="submit" disabled={busy} className="rounded-xl bg-red-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">{t("reportSubmit")}</button>
          <button type="button" onClick={() => setReporting(false)} className="text-sm font-semibold text-slate-500">{t("cancel")}</button>
        </form>
      )}

      {error && <p role="alert" className="px-4 pb-3 text-xs text-red-600">{error}</p>}
      {notice && <p role="status" className="px-4 pb-3 text-xs font-semibold text-emerald-700">{notice}</p>}

      {showComments && <PostComments postId={post.id} onCountChange={(delta) => setCommentCount((c) => Math.max(0, c + delta))} />}
    </article>
  );
}
