/** Rules for what the phone may upload, mirroring the server's (uploads/services.py) so a wrong or oversized file is
 * caught before a long upload instead of after it. */
export const MAX_VIDEO_BYTES = 500 * 1024 * 1024;
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
const VIDEO_TYPES = ["video/mp4", "video/quicktime"];

/** What the image picker reports about a chosen file. */
export interface PickedAsset {
  uri: string;
  mimeType?: string | null;
  type?: string | null;
  fileSize?: number | null;
  fileName?: string | null;
}

export type MediaProblem = { code: "unsupported" } | { code: "tooLarge"; sizeMb: number; limitMb: number };

/** The content type to send: the picker's own, or a guess from whether it is a video. */
export function mimeTypeOf(asset: PickedAsset): string {
  return asset.mimeType || (asset.type === "video" ? "video/mp4" : "image/jpeg");
}

/** Null when the file can be uploaded. The size is checked only when the picker reports it; the server checks it too. */
export function checkPickedMedia(asset: PickedAsset): MediaProblem | null {
  const mime = mimeTypeOf(asset);
  const isImage = IMAGE_TYPES.includes(mime);
  const isVideo = VIDEO_TYPES.includes(mime);
  if (!isImage && !isVideo) return { code: "unsupported" };
  const limit = isImage ? MAX_IMAGE_BYTES : MAX_VIDEO_BYTES;
  if (typeof asset.fileSize === "number" && asset.fileSize > limit) {
    return { code: "tooLarge", sizeMb: Math.ceil(asset.fileSize / 1024 / 1024), limitMb: limit / 1024 / 1024 };
  }
  return null;
}

/** Thrown when the person cancels an upload in progress. */
export class UploadCancelledError extends Error {
  constructor() {
    super("Upload cancelled");
    this.name = "UploadCancelledError";
  }
}

export interface SendFileOptions {
  onProgress?: (percent: number) => void;
  signal?: AbortSignal;
}

/** Sends one file as multipart form data with XMLHttpRequest (fetch can't report upload progress), reporting 0-100 as
 * it goes. Resolves with the parsed JSON reply, or rejects with the server's message. */
export function sendFile<T>(
  url: string,
  headers: Record<string, string>,
  file: { uri: string; name: string; type: string },
  folder: string,
  options: SendFileOptions = {},
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (options.signal?.aborted) {
      reject(new UploadCancelledError());
      return;
    }
    // React Native's FormData takes this {uri, name, type} shape for a file field, not a Blob.
    const formData = new FormData();
    formData.append("file", file as unknown as Blob);
    formData.append("folder", folder);

    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    // Content-Type is deliberately not set: the multipart boundary is added automatically with FormData.
    for (const [name, value] of Object.entries(headers)) xhr.setRequestHeader(name, value);
    xhr.upload.onprogress = (event: { lengthComputable?: boolean; loaded: number; total: number }) => {
      if (event.lengthComputable && event.total > 0) options.onProgress?.(Math.min(100, Math.round((event.loaded / event.total) * 100)));
    };
    xhr.onload = () => {
      let data: { detail?: string } = {};
      try {
        data = JSON.parse(xhr.responseText);
      } catch {
        // a non-JSON error page from a proxy: fall through to the generic message
      }
      if (xhr.status >= 200 && xhr.status < 300) resolve(data as T);
      else reject(new Error(data.detail || "Upload failed"));
    };
    xhr.onerror = () => reject(new Error("Upload failed"));
    xhr.onabort = () => reject(new UploadCancelledError());
    options.signal?.addEventListener("abort", () => xhr.abort(), { once: true });
    xhr.send(formData);
  });
}
