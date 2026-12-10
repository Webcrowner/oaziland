"use client";
import { useCallback, useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import {
  getCreatorInsights, listAudience, type AudienceMember, type CreatorInsights,
} from "@/lib/api";
import { loginHref } from "@/lib/authRedirect";
import { DailyBars, PersonRow, StatTile } from "@/components/videos/InsightParts";

type Group = "followers" | "following";

/** The creator's studio: video analytics, plus who follows you and who you follow. */
export default function VideoStudioPage() {
  const t = useTranslations("VideoInsights");
  const locale = useLocale();
  const compact = new Intl.NumberFormat(locale, { notation: "compact" });

  const [token, setToken] = useState<string | null | undefined>(undefined);
  const [insights, setInsights] = useState<CreatorInsights | null>(null);
  const [failed, setFailed] = useState(false);
  const [group, setGroup] = useState<Group>("followers");
  const [people, setPeople] = useState<AudienceMember[] | null>(null);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);

  useEffect(() => {
    const stored = localStorage.getItem("access_token");
    void Promise.resolve().then(() => setToken(stored));
    if (!stored) return;
    getCreatorInsights(stored).then(setInsights).catch(() => setFailed(true));
  }, []);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    void Promise.resolve()
      .then(async () => {
        setPeople(null);
        const first = await listAudience(group, token);
        if (cancelled) return;
        setPeople(first.results);
        setPage(1);
        setHasMore(Boolean(first.next));
      })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [group, token]);

  const loadMore = useCallback(async () => {
    if (!token) return;
    setLoadingMore(true);
    try {
      const more = await listAudience(group, token, page + 1);
      setPeople((prev) => [...(prev ?? []), ...more.results]);
      setPage((p) => p + 1);
      setHasMore(Boolean(more.next));
    } catch {
      setFailed(true);
    } finally {
      setLoadingMore(false);
    }
  }, [group, token, page]);

  if (token === undefined) return <div className="mx-auto max-w-3xl px-4 py-20 text-center text-sm text-slate-400">{t("loading")}</div>;
  if (token === null) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-20 text-center">
        <p className="text-sm font-semibold text-slate-600">{t("signInRequired")}</p>
        <Link href={loginHref("/videos/studio")} className="mt-4 inline-block text-sm font-bold underline">{t("signIn")}</Link>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl px-4 py-8">
      <Link href="/videos" className="inline-block py-3 text-xs font-bold text-slate-500 hover:text-slate-900">← {t("backToVideos")}</Link>
      <h1 className="mt-3 text-2xl font-extrabold text-slate-900">{t("studioTitle")}</h1>
      <p className="text-sm text-slate-500">{t("studioSubtitle")}</p>

      {failed && <p role="alert" className="mt-4 text-sm text-rose-600">{t("loadFailed")}</p>}

      {insights && (
        <>
          <div className="mt-6 grid grid-cols-3 gap-2 sm:grid-cols-4">
            <StatTile label={t("views")} value={compact.format(insights.views)} />
            <StatTile label={t("likes")} value={compact.format(insights.likes)} />
            <StatTile label={t("comments")} value={compact.format(insights.comments)} />
            <StatTile label={t("shares")} value={compact.format(insights.shares)} />
            <StatTile label={t("saves")} value={compact.format(insights.saves)} />
            <StatTile label={t("videos")} value={compact.format(insights.video_count)} />
            <StatTile label={t("followers")} value={compact.format(insights.follower_count)} hint={t("newFollowers", { count: insights.new_followers_30d })} />
            <StatTile label={t("followingCount")} value={compact.format(insights.following_count)} />
          </div>

          <div className="mt-6 grid gap-6 sm:grid-cols-2">
            <section className="rounded-2xl border border-slate-200 p-4">
              <h2 className="mb-3 text-xs font-extrabold uppercase tracking-wide text-slate-500">{t("likesLast14")}</h2>
              <DailyBars data={insights.likes_by_day} label={t("likesLast14")} />
            </section>
            <section className="rounded-2xl border border-slate-200 p-4">
              <h2 className="mb-3 text-xs font-extrabold uppercase tracking-wide text-slate-500">{t("followersLast14")}</h2>
              <DailyBars data={insights.followers_by_day} label={t("followersLast14")} tone="bg-emerald-500" />
            </section>
          </div>

          <section className="mt-8">
            <h2 className="mb-3 text-sm font-extrabold text-slate-900">{t("topVideos")}</h2>
            {insights.top_videos.length === 0 ? (
              <p className="text-sm text-slate-500">{t("noVideos")}</p>
            ) : (
              <ol className="divide-y divide-slate-100 rounded-2xl border border-slate-200">
                {insights.top_videos.map((video) => (
                  <li key={video.id}>
                    <Link href={`/videos/${video.id}`} className="flex items-center gap-3 p-3 hover:bg-slate-50">
                      {video.video_url ? (
                        <video src={`${video.video_url}#t=0.1`} preload="metadata" muted playsInline className="h-16 w-12 shrink-0 rounded-lg bg-slate-900 object-cover" />
                      ) : (
                        <span className="h-16 w-12 shrink-0 rounded-lg bg-slate-200" />
                      )}
                      <span className="min-w-0 flex-1">
                        <span className="line-clamp-2 text-sm font-semibold text-slate-900">{video.caption || t("untitled")}</span>
                        <span className="mt-0.5 block text-xs text-slate-500">
                          {t("views")} {compact.format(video.view_count)} · {t("likes")} {compact.format(video.like_count)} · {t("comments")} {compact.format(video.comment_count)}
                        </span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ol>
            )}
          </section>
        </>
      )}

      <section className="mt-8">
        <div role="tablist" className="flex border-b border-slate-200 text-sm font-bold">
          {(["followers", "following"] as const).map((key) => (
            <button
              key={key} type="button" role="tab" aria-selected={group === key} onClick={() => setGroup(key)}
              className={`flex-1 py-2.5 ${group === key ? "border-b-2 border-slate-900 text-slate-900" : "text-slate-400 hover:text-slate-700"}`}
            >
              {key === "followers" ? t("followers") : t("followingTab")}
            </button>
          ))}
        </div>
        {people === null && !failed && <p className="py-6 text-center text-sm text-slate-500">{t("loading")}</p>}
        {people?.length === 0 && <p className="py-8 text-center text-sm text-slate-500">{group === "followers" ? t("noFollowers") : t("noFollowing")}</p>}
        <ul className="divide-y divide-slate-100">
          {people?.map((person) => (
            <PersonRow key={`${group}-${person.id}`} person={person} followsMe={group === "following" ? person.follows_me : undefined} token={token} />
          ))}
        </ul>
        {hasMore && (
          <button type="button" onClick={loadMore} disabled={loadingMore} className="mx-auto mt-3 block rounded-lg border border-slate-200 px-5 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
            {loadingMore ? t("loading") : t("loadMore")}
          </button>
        )}
      </section>
    </div>
  );
}
