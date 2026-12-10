import type { StayPhoto } from "./api";

export type MediaFilter = "all" | "PHOTO" | "VIDEO";

/** What a browse card needs from a place's media: its cover photo (the first photo), the counts of each kind. */
export function mediaSummary(media: StayPhoto[] | null | undefined) {
  const items = media ?? [];
  const photos = items.filter((m) => m.media_type === "PHOTO");
  const videoCount = items.length - photos.length;
  return { coverUrl: photos[0]?.url ?? null, photoCount: photos.length, videoCount };
}

/** A place offers the Images / Videos switch only when it has both kinds. */
export function hasBothKinds(media: StayPhoto[]): boolean {
  const summary = mediaSummary(media);
  return summary.photoCount > 0 && summary.videoCount > 0;
}

/** The items to browse for the chosen tab; without both kinds the tab is ignored. */
export function filterMedia(media: StayPhoto[], filter: MediaFilter): StayPhoto[] {
  if (filter === "all" || !hasBothKinds(media)) return media;
  return media.filter((m) => m.media_type === filter);
}

/** Wraps around at both ends so the arrows never dead-end. */
export function stepIndex(current: number, step: number, total: number): number {
  if (total <= 0) return 0;
  return (((Math.min(current, total - 1) + step) % total) + total) % total;
}

/** Position of an item in a list (what the full-screen viewer pages through), or 0 when not found. */
export function indexOfMedia(items: StayPhoto[], id: number): number {
  return Math.max(0, items.findIndex((m) => m.id === id));
}
