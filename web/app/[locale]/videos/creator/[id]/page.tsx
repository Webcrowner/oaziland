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
    return (
      <div className="min-h-screen bg-slate-50/70">
        <div className="mx-auto max-w-5xl animate-pulse space-y-6 px-4 py-8">
          <div className="h-52 rounded-3xl bg-slate-200/80" />
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 sm:gap-4">
            {Array.from({ length: 8 }, (_, i) => (
              <div key={i} className="aspect-[9/14] rounded-2xl bg-slate-200/70" />
            ))}
          </div>
        </div>
      </div>
    );
  }
  if (phase !== "ready" || !creator) {
    return (
      <div className="mx-auto max-w-xl px-4 py-20 text-center">
        <div className="rounded-3xl border border-slate-200 bg-white p-10 shadow-sm">
          <p className="text-base font-bold text-slate-800">{phase === "notFound" ? t("notFound") : t("loadFailed")}</p>
          <Link href="/videos" className="mt-5 inline-block rounded-xl bg-[var(--navy)] px-5 py-2.5 text-sm font-bold text-white hover:bg-[#25396a]">
            {t("backToVideos")}
          </Link>
        </div>
      </div>
    );
  }

  const stats = [
    { label: t("videos"), value: creator.video_count },
    { label: t("followers"), value: creator.follower_count },
    { label: t("following"), value: creator.following_count },
    { label: t("likes"), value: creator.like_count },
  ];

  return (
    <div className="min-h-screen bg-slate-50/70">
      <div className="mx-auto max-w-5xl px-4 py-6 sm:px-6 lg:px-8">
        <Link href="/videos" className="inline-flex items-center gap-1.5 py-2 text-xs font-bold text-slate-500 transition hover:text-[var(--navy)]">
          ← {t("backToVideos")}
        </Link>

        <header className="mt-2 overflow-hidden rounded-3xl border border-slate-200/80 bg-white shadow-sm">
          <div className="hero-gradient relative h-28 sm:h-36">
            <div className="absolute inset-0 bg-[radial-gradient(circle_at_top_right,rgba(251,191,36,0.22),transparent_55%)]" aria-hidden />
          </div>

          <div className="px-5 pb-6 sm:px-8">
            <div className="-mt-12 flex flex-col gap-4 sm:-mt-14 sm:flex-row sm:items-end sm:justify-between">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:gap-5">
                <div className="relative w-fit rounded-full bg-white p-1.5 shadow-md">
                  <Avatar
                    src={creator.profile_image_url}
                    name={creator.full_name}
                    className="h-24 w-24 rounded-full bg-slate-100 text-3xl font-bold text-[var(--navy)] sm:h-28 sm:w-28"
                  />
                </div>
                <div className="pb-1">
                  <h1 className="font-[family-name:var(--font-display)] text-2xl font-extrabold tracking-tight text-slate-900">
                    {creator.full_name || `@${creator.username}`}
                  </h1>
                  <p className="text-sm font-semibold text-slate-500">@{creator.username}</p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 sm:pb-1">
                {creator.is_me ? (
                  <Link href="/videos/create" className="rounded-xl bg-[var(--navy)] px-5 py-2.5 text-sm font-bold text-white shadow-xs transition hover:bg-[#25396a]">
                    + {t("uploadVideo")}
                  </Link>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={handleFollow}
                      disabled={followBusy}
                      className={`rounded-xl px-6 py-2.5 text-sm font-bold shadow-xs transition disabled:opacity-50 ${
                        creator.is_following
                          ? "border border-slate-200 bg-slate-100 text-slate-700 hover:bg-slate-200"
                          : "gold-gradient text-[var(--navy)] hover:shadow-md"
                      }`}
                    >
                      {creator.is_following ? t("followingButton") : t("follow")}
                    </button>
                    <DirectChatButton
                      recipientId={creator.user_id}
                      recipientName={creator.full_name}
                      label={t("message")}
                      className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 transition hover:bg-slate-50"
                    />
                  </>
                )}
                <Link href={`/user/${creator.user_id}`} className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 transition hover:bg-slate-50">
                  {t("fullProfile")}
                </Link>
              </div>
            </div>

            <dl className="mt-6 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              {stats.map((s) => (
                <div key={s.label} className="rounded-2xl border border-slate-100 bg-slate-50/80 px-4 py-3 text-center">
                  <dd className="font-[family-name:var(--font-display)] text-xl font-extrabold text-[var(--navy)]">
                    {compact.format(s.value)}
                  </dd>
                  <dt className="text-xs font-medium text-slate-500">{s.label}</dt>
                </div>
              ))}
            </dl>
          </div>
        </header>

        <section className="mt-8">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-[family-name:var(--font-display)] text-lg font-extrabold tracking-tight text-slate-900">
              {t("videos")}
              <span className="ml-2 rounded-full bg-slate-200/80 px-2.5 py-0.5 text-xs font-bold text-slate-700">
                {compact.format(creator.video_count)}
              </span>
            </h2>
          </div>

          {videos.length === 0 ? (
            <div className="rounded-3xl border border-dashed border-slate-300 bg-white py-16 text-center">
              <p className="text-3xl" aria-hidden>🎬</p>
              <p className="mt-2 text-sm font-semibold text-slate-500">{t("noVideos")}</p>
            </div>
          ) : (
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 md:grid-cols-4">
              {videos.map((video) => {
                const src = video.media.find((m) => m.media_type === "VIDEO")?.file_url;
                return (
                  <li key={video.id}>
                    <Link
                      href={`/videos/${video.id}?author=${creator.user_id}`}
                      aria-label={video.caption || t("playVideo")}
                      className="group relative block aspect-[9/14] overflow-hidden rounded-2xl bg-slate-900 shadow-sm ring-1 ring-slate-900/5 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-xl"
                    >
                      {src && (
                        <video
                          src={`${src}#t=0.1`}
                          preload="metadata"
                          muted
                          playsInline
                          className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                        />
                      )}
                      <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/15 to-transparent" aria-hidden />
                      <span
                        className="absolute left-1/2 top-1/2 flex h-11 w-11 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-white/20 text-white opacity-0 backdrop-blur-md transition-all duration-200 group-hover:scale-110 group-hover:opacity-100"
                        aria-hidden
                      >
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.14v13.72a1 1 0 0 0 1.52.85l10.9-6.86a1 1 0 0 0 0-1.7L9.52 4.29A1 1 0 0 0 8 5.14Z" /></svg>
                      </span>
                      <div className="absolute inset-x-0 bottom-0 p-3 text-white">
                        {video.caption && (
                          <p className="mb-1.5 line-clamp-2 text-xs font-medium leading-snug text-slate-100 drop-shadow">
                            {video.caption}
                          </p>
                        )}
                        <span className="inline-flex items-center gap-1 rounded-full bg-black/45 px-2 py-0.5 text-[11px] font-bold backdrop-blur-xs">
                          <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5.14v13.72a1 1 0 0 0 1.52.85l10.9-6.86a1 1 0 0 0 0-1.7L9.52 4.29A1 1 0 0 0 8 5.14Z" /></svg>
                          {compact.format(video.view_count)}
                        </span>
                      </div>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}

          {hasMore && (
            <div className="mt-6 text-center">
              <button
                type="button"
                onClick={loadMore}
                disabled={loadingMore}
                className="rounded-xl border border-slate-200 bg-white px-6 py-2.5 text-sm font-bold text-slate-700 shadow-xs transition hover:bg-slate-50 disabled:opacity-50"
              >
                {loadingMore ? t("loading") : t("loadMore")}
              </button>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
