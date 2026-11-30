"use client";
import { useCallback, useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { listStories, markStorySeen, getStoryViewers, type StoryGroup, type StoryViewer } from "@/lib/api";

const STORY_SECONDS = 6;

/** The row of people with a live story (yours first, unwatched before watched) and a full-screen viewer for them. */
export default function StoriesBar() {
  const t = useTranslations("FeedPage");
  const locale = useLocale();
  const [groups, setGroups] = useState<StoryGroup[]>([]);
  const [signedIn, setSignedIn] = useState(false);
  const [open, setOpen] = useState<{ group: number; index: number } | null>(null);
  const [viewers, setViewers] = useState<{ count: number; viewers: StoryViewer[] } | null>(null);
  const [showViewers, setShowViewers] = useState(false);

  useEffect(() => {
    const token = localStorage.getItem("access_token");
    void Promise.resolve().then(() => {
      setSignedIn(Boolean(token));
      if (token) void listStories(token).then(setGroups).catch(() => undefined);
    });
  }, []);

  const step = useCallback((direction: 1 | -1) => {
    setShowViewers(false);
    setOpen((current) => {
      if (!current) return current;
      const next = current.index + direction;
      if (next < 0) return current;
      return next >= (groups[current.group]?.posts.length ?? 0) ? null : { ...current, index: next };
    });
  }, [groups]);

  const story = open ? groups[open.group]?.posts[open.index] : undefined;
  const isVideo = Boolean(story?.media.some((m) => m.media_type === "VIDEO"));

  // Watching a story marks it seen, here and on the server.
  useEffect(() => {
    if (!open || !story || story.seen) return;
    const token = localStorage.getItem("access_token");
    if (!token) return;
    void markStorySeen(story.id, token).catch(() => undefined);
    void Promise.resolve().then(() => setGroups((prev) => prev.map((g, gi) => {
      if (gi !== open.group) return g;
      const posts = g.posts.map((p) => (p.id === story.id ? { ...p, seen: true } : p));
      return { ...g, posts, all_seen: posts.every((p) => p.seen) };
    })));
  }, [open, story]);

  // Photo and text stories move on by themselves; videos move on when they end. Looking at the viewers pauses it.
  useEffect(() => {
    if (!open || isVideo || showViewers) return;
    const timer = window.setTimeout(() => step(1), STORY_SECONDS * 1000);
    return () => window.clearTimeout(timer);
  }, [open, isVideo, showViewers, step]);

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(null);
      if (e.key === "ArrowRight") step(1);
      if (e.key === "ArrowLeft") step(-1);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, step]);

  useEffect(() => {
    if (!showViewers || !story) return;
    const token = localStorage.getItem("access_token");
    if (!token) return;
    let alive = true;
    void getStoryViewers(story.id, token).then((data) => alive && setViewers(data)).catch(() => alive && setViewers({ count: 0, viewers: [] }));
    return () => { alive = false; };
  }, [showViewers, story]);

  if (!signedIn) return null;
  const hasOwn = groups.some((g) => g.is_mine);

  return (
    <>
      <div className="mb-5 flex gap-3 overflow-x-auto pb-1 [scrollbar-width:none]" aria-label={t("storiesLabel")}>
        {!hasOwn && (
          <Link href="/feed/create?story=1" className="flex w-16 shrink-0 flex-col items-center gap-1 text-center">
            <span className="flex h-14 w-14 items-center justify-center rounded-full border-2 border-dashed border-slate-300 text-2xl text-slate-400">+</span>
            <span className="w-full truncate text-[11px] font-semibold text-slate-600">{t("addStory")}</span>
          </Link>
        )}
        {groups.map((group, groupIndex) => (
          <button key={group.author} type="button" onClick={() => { setViewers(null); setOpen({ group: groupIndex, index: Math.max(0, group.posts.findIndex((p) => !p.seen)) }); }} className="flex w-16 shrink-0 cursor-pointer flex-col items-center gap-1 text-center">
            <span className={`flex h-14 w-14 items-center justify-center rounded-full p-0.5 ${group.all_seen ? "bg-slate-300" : "bg-gradient-to-br from-amber-400 to-fuchsia-500"}`}>
              <span className="flex h-full w-full items-center justify-center rounded-full bg-slate-900 text-lg font-black text-amber-300">
                {(group.author_name.charAt(0) || "?").toUpperCase()}
              </span>
            </span>
            <span className={`w-full truncate text-[11px] font-semibold ${group.all_seen ? "text-slate-400" : "text-slate-700"}`}>{group.is_mine ? t("yourStory") : group.author_name}</span>
          </button>
        ))}
      </div>

      {open && story && (
        <div role="dialog" aria-modal="true" aria-label={t("storiesLabel")} className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 p-4">
          <div className="relative flex max-h-full w-full max-w-md flex-col overflow-hidden rounded-3xl bg-slate-900 text-white">
            <div className="flex gap-1 px-3 pt-3">
              {groups[open.group].posts.map((p, i) => (
                <span key={p.id} className="h-1 flex-1 overflow-hidden rounded-full bg-white/30">
                  {i < open.index && <span className="block h-full w-full bg-white" />}
                  {i === open.index && (
                    <span
                      key={`${open.group}-${open.index}`}
                      className="block h-full bg-white"
                      style={isVideo || showViewers ? { width: "100%" } : { animation: `story-progress ${STORY_SECONDS}s linear forwards` }}
                    />
                  )}
                </span>
              ))}
            </div>
            <style>{"@keyframes story-progress{from{width:0}to{width:100%}}"}</style>
            <div className="flex items-center justify-between px-4 py-3">
              <div>
                <p className="text-sm font-black">{groups[open.group].author_name}</p>
                <time dateTime={story.published_at ?? story.created_at} className="text-xs text-white/60">
                  {new Date(story.published_at ?? story.created_at).toLocaleTimeString(locale, { timeStyle: "short" })}
                </time>
              </div>
              <button type="button" onClick={() => setOpen(null)} aria-label={t("storyClose")} className="text-2xl leading-none">×</button>
            </div>
            <div className="flex min-h-48 flex-1 flex-col items-center justify-center gap-3 overflow-y-auto px-4 pb-4">
              {story.media.map((item) =>
                item.media_type === "VIDEO" ? (
                  <video key={item.id} src={item.file_url} controls autoPlay playsInline onEnded={() => step(1)} className="max-h-[60vh] w-full rounded-2xl bg-black" />
                ) : item.media_type === "PHOTO" ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img key={item.id} src={item.file_url} alt={story.caption.slice(0, 80) || story.author_name} className="max-h-[60vh] w-full rounded-2xl object-contain" />
                ) : null,
              )}
              {story.caption && <p className="w-full whitespace-pre-line break-words text-center text-base">{story.caption}</p>}
            </div>
            {groups[open.group].is_mine && (
              <div className="border-t border-white/10 px-4 py-2 text-sm">
                <button type="button" onClick={() => setShowViewers((v) => !v)} aria-expanded={showViewers} className="font-bold">
                  👁 {t("storyViewedBy", { count: story.viewer_count ?? 0 })}
                </button>
                {showViewers && (
                  <ul className="mt-2 max-h-32 overflow-y-auto text-white/80">
                    {viewers === null ? <li>{t("loading")}</li> : viewers.viewers.length === 0 ? <li>{t("storyNoViewers")}</li> : viewers.viewers.map((v) => <li key={v.id}>{v.name}</li>)}
                  </ul>
                )}
              </div>
            )}
            <div className="flex justify-between border-t border-white/10 px-4 py-3 text-sm font-bold">
              <button type="button" onClick={() => step(-1)} disabled={open.index === 0} className="disabled:opacity-30">{t("storyPrev")}</button>
              <button type="button" onClick={() => step(1)}>{t("storyNext")}</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
