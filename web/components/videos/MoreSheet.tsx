"use client";
import { useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { deletePost, type ReelPost } from "@/lib/api";
import ReportContentButton from "@/components/ReportContentButton";
import { IconCopy, IconX } from "@/components/Icons";
import { videoShareUrl } from "@/components/videos/ShareSheet";

/** TikTok-style options sheet for a video: creator link, copy link, delete (own), or report (others). */
export default function MoreSheet({
  post, loggedIn, onClose, onDeleted,
}: {
  post: ReelPost;
  loggedIn: boolean;
  onClose: () => void;
  onDeleted: (postId: string) => void;
}) {
  const t = useTranslations("VideosPage");
  const locale = useLocale();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function copyLink() {
    const url = videoShareUrl(locale, post.id);
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      const area = document.createElement("textarea");
      area.value = url;
      document.body.appendChild(area);
      area.select();
      document.execCommand("copy");
      area.remove();
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  }

  async function handleDelete() {
    const token = localStorage.getItem("access_token");
    if (!token || busy || !window.confirm(t("deleteVideoConfirm"))) return;
    setBusy(true);
    setFailed(false);
    try {
      await deletePost(post.id, token);
      onDeleted(post.id);
    } catch {
      setFailed(true);
      setBusy(false);
    }
  }

  return (
    <div className="absolute inset-0 z-40 flex items-end md:items-center md:justify-center">
      <button type="button" aria-label={t("close")} onClick={onClose} className="absolute inset-0 bg-black/60" />
      <div
        role="dialog" aria-modal="true" aria-label={t("moreTitle")}
        className="relative flex w-full flex-col rounded-t-3xl bg-white p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] text-slate-900 shadow-2xl animate-rise-in md:w-[24rem] md:rounded-3xl"
      >
        <div className="mb-3 flex items-center justify-between border-b border-slate-100 pb-2.5">
          <h2 className="text-sm font-extrabold">{t("moreTitle")}</h2>
          <button type="button" onClick={onClose} aria-label={t("close")} className="flex h-8 w-8 items-center justify-center rounded-full bg-slate-100 text-slate-600 hover:bg-slate-200">
            <IconX size={16} />
          </button>
        </div>

        {reporting ? (
          <div className="space-y-3">
            <button
              type="button"
              onClick={() => setReporting(false)}
              className="text-xs font-bold text-slate-500 hover:text-slate-900"
            >
              ← Back to options
            </button>
            <ReportContentButton kind="post" id={post.id} startOpen />
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            <button
              type="button"
              onClick={copyLink}
              className="flex items-center gap-3 rounded-2xl bg-slate-50 px-4 py-3 text-left text-sm font-semibold text-slate-800 transition hover:bg-slate-100"
            >
              <IconCopy size={18} className="shrink-0 text-slate-600" />
              <span>{copied ? t("linkCopied") : t("copyLink")}</span>
            </button>

            <Link
              href={`/videos/creator/${post.author}`}
              onClick={onClose}
              className="flex items-center gap-3 rounded-2xl bg-slate-50 px-4 py-3 text-sm font-semibold text-slate-800 transition hover:bg-slate-100"
            >
              <span className="flex h-5 w-5 items-center justify-center text-base" aria-hidden>👤</span>
              <span>View creator (@{post.author_username})</span>
            </Link>

            <Link
              href={`/videos/${post.id}`}
              onClick={onClose}
              className="flex items-center gap-3 rounded-2xl bg-slate-50 px-4 py-3 text-sm font-semibold text-slate-800 transition hover:bg-slate-100"
            >
              <span className="flex h-5 w-5 items-center justify-center text-base" aria-hidden>🔗</span>
              <span>Open video page</span>
            </Link>

            {post.is_mine ? (
              <>
                <button
                  type="button" onClick={handleDelete} disabled={busy}
                  className="mt-1 flex items-center gap-3 rounded-2xl bg-rose-50 px-4 py-3 text-left text-sm font-bold text-rose-700 transition hover:bg-rose-100 disabled:opacity-50"
                >
                  <span className="flex h-5 w-5 items-center justify-center text-base" aria-hidden>🗑️</span>
                  <span>{t("deleteVideo")}</span>
                </button>
                {failed && <p role="alert" className="mt-1 text-xs text-rose-600">{t("deleteFailed")}</p>}
              </>
            ) : loggedIn ? (
              <button
                type="button"
                onClick={() => setReporting(true)}
                className="mt-1 flex items-center gap-3 rounded-2xl bg-rose-50/70 px-4 py-3 text-left text-sm font-bold text-rose-700 transition hover:bg-rose-100"
              >
                <span className="flex h-5 w-5 items-center justify-center text-base" aria-hidden>🚩</span>
                <span>Report video</span>
              </button>
            ) : (
              <Link href="/login" className="mt-1 rounded-2xl bg-slate-100 px-4 py-3 text-center text-sm font-bold text-slate-800 hover:bg-slate-200">
                {t("signInToReport")}
              </Link>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
