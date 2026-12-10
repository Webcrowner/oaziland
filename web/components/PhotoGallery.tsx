"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";

export interface GalleryMedia {
  id: number | string;
  url: string;
  media_type: "PHOTO" | "VIDEO";
}

type Filter = "all" | "PHOTO" | "VIDEO";

const arrowClass =
  "absolute top-1/2 -translate-y-1/2 z-10 w-12 h-12 md:w-16 md:h-16 rounded-full bg-white text-slate-900 border-2 border-slate-900/10 shadow-xl shadow-black/40 flex items-center justify-center transition-transform hover:scale-110 hover:bg-[var(--gold)] focus:outline-none focus-visible:ring-4 focus-visible:ring-[var(--gold)]";

function Chevron({ d }: { d: string }) {
  return (
    <svg className="w-6 h-6 md:w-8 md:h-8" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

/** Calls `go(+1)` / `go(-1)` when the finger moves far enough sideways. */
function useSwipe(go: (step: number) => void, enabled: boolean) {
  const startX = useRef<number | null>(null);
  return {
    onTouchStart: (e: React.TouchEvent) => { startX.current = e.touches[0].clientX; },
    onTouchEnd: (e: React.TouchEvent) => {
      if (startX.current === null || !enabled) return;
      const delta = e.changedTouches[0].clientX - startX.current;
      startX.current = null;
      if (Math.abs(delta) > 50) go(delta < 0 ? 1 : -1);
    },
  };
}

function Viewer({ item, fit, onOpen, label }: { item: GalleryMedia; fit: "cover" | "contain"; onOpen?: () => void; label?: string }) {
  if (item.media_type === "VIDEO") {
    // Keyed by id so moving to another item stops the clip that was playing.
    return (
      <>
        <video key={item.id} src={item.url} controls playsInline preload="metadata" className="w-full h-full object-contain" />
        {onOpen && (
          <button
            type="button" onClick={onOpen} aria-label={label}
            className="absolute top-3 right-3 z-10 w-10 h-10 rounded-full bg-white/95 text-slate-900 text-lg shadow-lg hover:bg-[var(--gold)] focus:outline-none focus-visible:ring-4 focus-visible:ring-[var(--gold)]"
          >
            ⛶
          </button>
        )}
      </>
    );
  }
  const image = (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={item.url} alt="" className={`w-full h-full ${fit === "cover" ? "object-cover" : "object-contain"}`} />
  );
  return onOpen ? (
    <button type="button" onClick={onOpen} aria-label={label} className="w-full h-full cursor-zoom-in focus:outline-none focus-visible:ring-4 focus-visible:ring-[var(--gold)]">
      {image}
    </button>
  ) : image;
}

function Lightbox({ items, index, onGo, onClose }: { items: GalleryMedia[]; index: number; onGo: (step: number) => void; onClose: () => void }) {
  const t = useTranslations("MediaGallery");
  const swipe = useSwipe(onGo, items.length > 1);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowRight") onGo(1);
      if (e.key === "ArrowLeft") onGo(-1);
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", onKey);
    };
  }, [onClose, onGo]);

  const item = items[index];
  return (
    <div role="dialog" aria-modal="true" aria-label={t("viewerLabel")} className="fixed inset-0 z-[90] bg-black/95 flex items-center justify-center" {...swipe}>
      <button type="button" aria-label={t("close")} onClick={onClose} ref={closeRef}
        className="absolute top-4 right-4 z-10 w-11 h-11 rounded-full bg-white text-slate-900 text-xl font-bold shadow-lg hover:bg-[var(--gold)] focus:outline-none focus-visible:ring-4 focus-visible:ring-[var(--gold)]">
        ✕
      </button>
      <div className="w-full h-full p-4 md:p-10">
        <Viewer item={item} fit="contain" />
      </div>
      {items.length > 1 && (
        <>
          <button type="button" aria-label={t("previous")} onClick={() => onGo(-1)} className={`${arrowClass} left-3 md:left-6`}><Chevron d="M15 18l-6-6 6-6" /></button>
          <button type="button" aria-label={t("next")} onClick={() => onGo(1)} className={`${arrowClass} right-3 md:right-6`}><Chevron d="M9 18l6-6-6-6" /></button>
        </>
      )}
      <span className="absolute bottom-4 left-1/2 -translate-x-1/2 px-3 py-1.5 rounded-full bg-white text-slate-900 text-sm font-bold shadow-lg pointer-events-none">
        {index + 1} / {items.length}
      </span>
    </div>
  );
}

// Only this many video thumbnails load a preview of their clip; the rest show a plain play tile, so a place with many
// videos doesn't open dozens of video connections at once.
const MAX_VIDEO_PREVIEWS = 6;

/**
 * Media gallery for listings, hotels, hostels, guest houses and venues: a large viewer (photo or playable video) with
 * arrows, counter, keyboard and swipe, a thumbnail strip, a full-screen viewer for photos, and — when a place has both
 * kinds — an Images / Videos switch so visitors can browse just the pictures or just the videos.
 */
export default function PhotoGallery({ photos }: { photos: GalleryMedia[] }) {
  const t = useTranslations("MediaGallery");
  const [filter, setFilter] = useState<Filter>("all");
  const [activeIndex, setActiveIndex] = useState(0);
  const [open, setOpen] = useState(false);
  const thumbRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const photoCount = photos.filter((p) => p.media_type === "PHOTO").length;
  const videoCount = photos.length - photoCount;
  const hasBoth = photoCount > 0 && videoCount > 0;
  const items = !hasBoth || filter === "all" ? photos : photos.filter((p) => p.media_type === filter);
  const total = items.length;
  const index = Math.min(activeIndex, Math.max(0, total - 1));

  const go = useCallback((step: number) => {
    setActiveIndex((current) => (total === 0 ? 0 : (((Math.min(current, total - 1) + step) % total) + total) % total));
  }, [total]);
  const closeViewer = useCallback(() => setOpen(false), []);
  const swipe = useSwipe(go, total > 1);

  useEffect(() => {
    thumbRefs.current[index]?.scrollIntoView?.({ block: "nearest", inline: "center", behavior: "smooth" });
  }, [index, filter]);

  if (photos.length === 0) {
    return (
      <div className="h-64 md:h-[28rem] bg-gray-100 rounded-2xl flex items-center justify-center text-gray-400 mb-6">
        {t("noPhotoYet")}
      </div>
    );
  }

  const active = items[index];
  /** How many videos come before position i, so only the first few thumbnails load a preview. */
  const videoRank = (i: number) => items.slice(0, i).filter((m) => m.media_type === "VIDEO").length;
  const tabs: { key: Filter; label: string }[] = [
    { key: "all", label: t("all", { count: photos.length }) },
    { key: "PHOTO", label: t("images", { count: photoCount }) },
    { key: "VIDEO", label: t("videos", { count: videoCount }) },
  ];

  return (
    <div
      className="mb-6 focus:outline-none"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "ArrowRight") go(1);
        if (e.key === "ArrowLeft") go(-1);
      }}
    >
      {hasBoth && (
        <div role="tablist" aria-label={t("switchLabel")} className="mb-3 inline-flex rounded-full bg-slate-100 p-1 text-sm font-bold">
          {tabs.map((tab) => (
            <button
              key={tab.key} type="button" role="tab" aria-selected={filter === tab.key}
              onClick={() => { setFilter(tab.key); setActiveIndex(0); }}
              className={`rounded-full px-4 py-1.5 transition-colors cursor-pointer ${filter === tab.key ? "bg-slate-900 text-white shadow" : "text-slate-600 hover:text-slate-900"}`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      )}

      <div className="relative h-72 md:h-[28rem] rounded-2xl overflow-hidden bg-black" {...swipe}>
        <Viewer item={active} fit="cover" onOpen={() => setOpen(true)} label={t("openFullScreen")} />
        {total > 1 && (
          <>
            <button type="button" aria-label={t("previous")} onClick={() => go(-1)} className={`${arrowClass} left-3 md:left-5`}><Chevron d="M15 18l-6-6 6-6" /></button>
            <button type="button" aria-label={t("next")} onClick={() => go(1)} className={`${arrowClass} right-3 md:right-5`}><Chevron d="M9 18l6-6-6-6" /></button>
          </>
        )}
        <span className="absolute bottom-3 right-3 md:bottom-4 md:right-5 px-3 py-1.5 rounded-full bg-white text-slate-900 text-sm font-bold shadow-lg pointer-events-none">
          {active.media_type === "VIDEO" ? "▶ " : ""}{index + 1} / {total}
        </span>
      </div>

      {total > 1 && (
        <div className="flex gap-2 mt-2 overflow-x-auto pb-1">
          {items.map((item, i) => (
            <button
              key={item.id}
              type="button"
              ref={(el) => { thumbRefs.current[i] = el; }}
              onClick={() => setActiveIndex(i)}
              aria-label={t(item.media_type === "VIDEO" ? "showVideo" : "showImage", { number: i + 1 })}
              aria-current={i === index}
              className={`relative shrink-0 w-24 h-20 rounded-md overflow-hidden border-2 transition-colors ${i === index ? "border-[var(--gold)]" : "border-transparent opacity-70 hover:opacity-100"}`}
            >
              {item.media_type === "VIDEO" ? (
                <>
                  {videoRank(i) < MAX_VIDEO_PREVIEWS && (
                    <video src={`${item.url}#t=0.1`} preload="metadata" muted playsInline tabIndex={-1} className="w-full h-full object-cover bg-slate-800" />
                  )}
                  <span aria-hidden="true" className={`absolute inset-0 flex items-center justify-center text-white text-lg ${videoRank(i) < MAX_VIDEO_PREVIEWS ? "bg-black/30" : "bg-slate-800"}`}>▶</span>
                </>
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={item.url} alt="" loading="lazy" className="w-full h-full object-cover" />
              )}
            </button>
          ))}
        </div>
      )}

      {open && <Lightbox items={items} index={index} onGo={go} onClose={closeViewer} />}
    </div>
  );
}
