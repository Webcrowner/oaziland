interface MediaLike { url: string; media_type: "PHOTO" | "VIDEO" }

/** What a browse card needs from a place's media: its cover photo (the first photo), its first video, and the counts. */
export function mediaSummary(media: MediaLike[] | null | undefined) {
  const items = media ?? [];
  const photos = items.filter((m) => m.media_type === "PHOTO");
  const videos = items.filter((m) => m.media_type === "VIDEO");
  return {
    photoUrl: photos[0]?.url ?? null,
    videoUrl: videos[0]?.url ?? null,
    photoCount: photos.length,
    videoCount: videos.length,
  };
}
