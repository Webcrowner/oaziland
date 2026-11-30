"use client";
import { useCallback, useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useParams } from "next/navigation";
import { Link, useRouter } from "@/i18n/navigation";
import {
  getCreatorProfile, listReels, toggleFollow,
  type CreatorProfile, type ReelPost,
} from "@/lib/api";
import { loginHref } from "@/lib/authRedirect";
import Avatar from "@/components/Avatar";
import DirectChatButton from "@/components/DirectChatButton";

/** A creator's TikTok-style profile: header with counts and Follow, then a grid of their videos. */
export default function CreatorProfilePage() {
  const t = useTranslations("CreatorProfile");
  const locale = useLocale();
  const router = useRouter();
  const { id } = useParams<{ id: string }>();
  const compact = new Intl.NumberFormat(locale, { notation: "compact" });

  const [creator, setCreator] = useState<CreatorProfile | null>(null);
  const [videos, setVideos] = useState<ReelPost[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [phase, setPhase] = useState<"loading" | "ready" | "notFound" | "error">("loading");
  const [loadingMore, setLoadingMore] = useState(false);
  const [followBusy, setFollowBusy] = useState(false);

  useEffect(() => {
    const token = localStorage.getItem("access_token") || undefined;
    let stale = false;
    Promise.all([getCreatorProfile(id, token), listReels({ author: id }, token, 1)])
      .then(([profile, feed]) => {
        if (stale) return;
        setCreator(profile);
        setVideos(feed.results);
        setHasMore(Boolean(feed.next));
        setPhase("ready");
      })
      .catch((err: unknown) => {
        if (!stale) setPhase((err as { status?: number })?.status === 404 ? "notFound" : "error");
      });
    return () => { stale = true; };
  }, [id]);

  const loadMore = useCallback(async () => {
    setLoadingMore(true);
    try {
      const feed = await listReels({ author: id }, localStorage.getItem("access_token") || undefined, page + 1);
      setVideos((prev) => [...prev, ...feed.results.filter((v) => !prev.some((p) => p.id === v.id))]);
      setPage((p) => p + 1);
      setHasMore(Boolean(feed.next));
    } finally {
      setLoadingMore(false);
    }
  }, [id, page]);

  async function handleFollow() {
    const token = localStorage.getItem("access_token");
    if (!token) {
      router.push(loginHref(`/videos/creator/${id}`));
      return;
    }
    setFollowBusy(true);
    try {
      const status = await toggleFollow(id, token);
      setCreator((c) => (c ? { ...c, is_following: status.is_following, follower_count: status.follower_count } : c));
    } finally {
      setFollowBusy(false);
    }
  }

  if (phase === "loading") {
    return <div className="mx-auto max-w-3xl px-4 py-20 text-center text-sm text-slate-400">{t("loading")}</div>;
  }
  if (phase !== "ready" || !creator) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-20 text-center">
        <p className="text-sm font-semibold text-slate-600">{phase === "notFound" ? t("notFound") : t("loadFailed")}</p>
        <Link href="/videos" className="mt-4 inline-block text-sm font-bold underline">{t("backToVideos")}</Link>
      </div>
    );
  }

  const stats = [
    { label: t("following"), value: creator.following_count },
    { label: t("followers"), value: creator.follower_count },
    { label: t("likes"), value: creator.like_count },
  ];

  return (
    <div className="mx-auto max-w-3xl px-4 py-8">
      <Link href="/videos" className="text-xs font-bold text-slate-500 hover:text-slate-900">← {t("backToVideos")}</Link>

      <header className="mt-4 flex flex-col items-center gap-3 text-center">
        <Avatar
          src={creator.profile_image_url}
          name={creator.full_name}
          className="h-24 w-24 rounded-full bg-slate-200 text-3xl font-bold text-slate-600"
        />
        <div>
          <h1 className="text-xl font-extrabold text-slate-900">@{creator.username}</h1>
          <p className="text-sm text-slate-500">{creator.full_name}</p>
        </div>

        <dl className="flex items-center gap-6">
          {stats.map((s) => (
            <div key={s.label} className="text-center">
              <dd className="text-lg font-extrabold text-slate-900">{compact.format(s.value)}</dd>
              <dt className="text-xs text-slate-500">{s.label}</dt>
            </div>
          ))}
        </dl>

        <div className="flex flex-wrap items-center justify-center gap-2">
          {creator.is_me ? (
            <Link href="/videos/create" className="rounded-lg bg-slate-900 px-5 py-2 text-sm font-bold text-white hover:bg-slate-800">
              {t("uploadVideo")}
            </Link>
          ) : (
            <>
              <button
                type="button"
                onClick={handleFollow}
                disabled={followBusy}
                className={`rounded-lg px-6 py-2 text-sm font-bold transition-colors disabled:opacity-50 ${
                  creator.is_following ? "bg-slate-100 text-slate-700 hover:bg-slate-200" : "bg-rose-500 text-white hover:bg-rose-600"
                }`}
              >
                {creator.is_following ? t("followingButton") : t("follow")}
              </button>
              <DirectChatButton
                recipientId={creator.user_id}
                recipientName={creator.full_name}
                label={t("message")}
                className="rounded-lg bg-slate-100 px-5 py-2 text-sm font-bold text-slate-700 hover:bg-slate-200"
              />
            </>
          )}
          <Link href={`/user/${creator.user_id}`} className="rounded-lg border border-slate-200 px-5 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50">
            {t("fullProfile")}
          </Link>
        </div>
      </header>

      <h2 className="mt-8 border-b-2 border-slate-900 pb-2 text-center text-sm font-extrabold uppercase tracking-wider text-slate-900">
        {t("videos")} · {compact.format(creator.video_count)}
      </h2>

      {videos.length === 0 ? (
        <p className="py-16 text-center text-sm text-slate-400">{t("noVideos")}</p>
      ) : (
        <ul className="mt-3 grid grid-cols-3 gap-1">
          {videos.map((video) => {
            const src = video.media.find((m) => m.media_type === "VIDEO")?.file_url;
            return (
              <li key={video.id}>
                <Link
                  href={`/videos/${video.id}?author=${creator.user_id}`}
                  aria-label={video.caption || t("playVideo")}
                  className="group relative block aspect-[3/4] overflow-hidden bg-slate-900"
                >
                  {src && (
                    <video
                      src={`${src}#t=0.1`}
                      preload="metadata"
                      muted
                      playsInline
                      className="h-full w-full object-cover transition-transform group-hover:scale-105"
                    />
                  )}
                  <span className="absolute bottom-1.5 left-1.5 flex items-center gap-1 text-xs font-bold text-white drop-shadow">
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5.14v13.72a1 1 0 0 0 1.52.85l10.9-6.86a1 1 0 0 0 0-1.7L9.52 4.29A1 1 0 0 0 8 5.14Z" /></svg>
                    {compact.format(video.view_count)}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}

      {hasMore && (
        <div className="mt-4 text-center">
          <button
            type="button"
            onClick={loadMore}
            disabled={loadingMore}
            className="rounded-lg border border-slate-200 px-5 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            {loadingMore ? t("loading") : t("loadMore")}
          </button>
        </div>
      )}
    </div>
  );
}
