"use client";
import { useCallback, useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import {
  getVideoAnalytics, listVideoLikers, type ReelPost, type VideoAnalytics, type VideoLiker,
} from "@/lib/api";
import { IconX } from "@/components/Icons";
import { DailyBars, PersonRow, StatTile } from "@/components/videos/InsightParts";

export const EMOJI: Record<string, string> = { LIKE: "👍", LOVE: "❤️", LAUGH: "😂", WOW: "😮", SAD: "😢" };

type Tab = "overview" | "likes";

/** The creator's view of one of their own videos: performance numbers and who liked it. */
export default function VideoInsightsSheet({
  post, initialTab = "overview", onClose,
}: {
  post: ReelPost;
  initialTab?: Tab;
  onClose: () => void;
}) {
  const t = useTranslations("VideoInsights");
  const locale = useLocale();
  const compact = new Intl.NumberFormat(locale, { notation: "compact" });
  const [tab, setTab] = useState<Tab>(initialTab);
  const [stats, setStats] = useState<VideoAnalytics | null>(null);
  const [likers, setLikers] = useState<VideoLiker[] | null>(null);
  const [next, setNext] = useState(false);
  const [page, setPage] = useState(1);
  const [failed, setFailed] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const token = typeof window === "undefined" ? null : localStorage.getItem("access_token");

  useEffect(() => {
    let cancelled = false;
    const access = localStorage.getItem("access_token");
    if (!access) return;
    Promise.all([getVideoAnalytics(post.id, access), listVideoLikers(post.id, access, 1)])
      .then(([analytics, firstPage]) => {
        if (cancelled) return;
        setStats(analytics);
        setLikers(firstPage.results);
        setNext(Boolean(firstPage.next));
      })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [post.id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const loadMore = useCallback(async () => {
    if (!token || loadingMore) return;
    setLoadingMore(true);
    try {
      const more = await listVideoLikers(post.id, token, page + 1);
      setLikers((prev) => [...(prev ?? []), ...more.results]);
      setPage((p) => p + 1);
      setNext(Boolean(more.next));
    } catch {
      setFailed(true);
    } finally {
      setLoadingMore(false);
    }
  }, [token, loadingMore, post.id, page]);

  const likeTotal = stats?.likes ?? Object.values(post.reaction_counts).reduce((sum, n) => sum + n, 0);
  const channels = Object.entries(stats?.shares_by_channel ?? {});
  const reactions = Object.entries(stats?.reaction_counts ?? {});

  return (
    <div className="absolute inset-0 z-40 flex items-end md:items-stretch md:justify-end">
      <button type="button" aria-label={t("close")} onClick={onClose} className="absolute inset-0 bg-black/50" />
      <div
        role="dialog" aria-modal="true" aria-label={t("title")}
        className="relative flex max-h-[80%] w-full flex-col rounded-t-3xl bg-white text-slate-900 shadow-2xl animate-rise-in md:max-h-none md:w-[420px] md:rounded-none md:rounded-l-3xl"
      >
        <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
          <h2 className="text-sm font-extrabold">{t("title")}</h2>
          <button type="button" onClick={onClose} aria-label={t("close")} className="flex h-8 w-8 items-center justify-center rounded-full bg-slate-100 text-slate-600 hover:bg-slate-200">
            <IconX size={16} />
          </button>
        </div>

        <div role="tablist" className="flex border-b border-slate-100 text-sm font-bold">
          {(["overview", "likes"] as const).map((key) => (
            <button
              key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)}
              className={`flex-1 py-2.5 ${tab === key ? "border-b-2 border-slate-900 text-slate-900" : "text-slate-400 hover:text-slate-700"}`}
            >
              {key === "likes" ? t("likesTab", { count: compact.format(likeTotal) }) : t("overviewTab")}
            </button>
          ))}
        </div>

        <div className="min-h-48 flex-1 overflow-y-auto px-4 py-4">
          {failed && <p role="alert" className="mb-3 text-xs text-rose-600">{t("loadFailed")}</p>}
          {!stats && !failed && <p className="text-sm text-slate-500">{t("loading")}</p>}

          {stats && tab === "overview" && (
            <div className="space-y-5">
              <div className="grid grid-cols-3 gap-2">
                <StatTile label={t("views")} value={compact.format(stats.views)} />
                <StatTile label={t("likes")} value={compact.format(stats.likes)} />
                <StatTile label={t("comments")} value={compact.format(stats.comments)} />
                <StatTile label={t("shares")} value={compact.format(stats.shares)} />
                <StatTile label={t("saves")} value={compact.format(stats.saves)} />
                <StatTile label={t("engagement")} value={`${stats.engagement_rate}%`} />
              </div>
              <section>
                <h3 className="mb-2 text-xs font-extrabold uppercase tracking-wide text-slate-500">{t("likesLast14")}</h3>
                <DailyBars data={stats.likes_by_day} label={t("likesLast14")} />
              </section>
              {reactions.length > 0 && (
                <section>
                  <h3 className="mb-2 text-xs font-extrabold uppercase tracking-wide text-slate-500">{t("reactions")}</h3>
                  <ul className="flex flex-wrap gap-2">
                    {reactions.map(([emoji, n]) => (
                      <li key={emoji} className="rounded-full bg-slate-100 px-3 py-1 text-sm font-bold">{EMOJI[emoji] ?? emoji} {n}</li>
                    ))}
                  </ul>
                </section>
              )}
              {channels.length > 0 && (
                <section>
                  <h3 className="mb-2 text-xs font-extrabold uppercase tracking-wide text-slate-500">{t("sharedVia")}</h3>
                  <ul className="space-y-1 text-sm">
                    {channels.map(([channel, n]) => (
                      <li key={channel} className="flex justify-between"><span>{channel.replace("_", " ").toLowerCase()}</span><span className="font-bold tabular-nums">{n}</span></li>
                    ))}
                  </ul>
                </section>
              )}
            </div>
          )}

          {stats && tab === "likes" && token && (
            <>
              {likers?.length === 0 && <p className="py-8 text-center text-sm text-slate-500">{t("noLikes")}</p>}
              <ul className="divide-y divide-slate-100">
                {likers?.map((liker) => (
                  <PersonRow key={liker.id} person={liker} extra={EMOJI[liker.emoji]} token={token} />
                ))}
              </ul>
              {next && (
                <button type="button" onClick={loadMore} disabled={loadingMore} className="mx-auto mt-3 block rounded-lg border border-slate-200 px-5 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
                  {loadingMore ? t("loading") : t("loadMore")}
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
