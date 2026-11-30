import { useCallback, useRef, useState } from "react";
import { uploadMediaFile, UploadCancelledError, type MediaUploadResult } from "./api";
import { checkPickedMedia, mimeTypeOf, type MediaProblem, type PickedAsset } from "./mediaUpload";
import { useI18n, type Translate } from "../i18n";

export interface UploadProgressState {
  name: string;
  percent: number;
}

export function mediaProblemMessage(problem: MediaProblem, t: Translate): string {
  return problem.code === "unsupported" ? t("upload.unsupported") : t("upload.tooLarge", { size: problem.sizeMb, limit: problem.limitMb });
}

/** Uploads a picked photo or video with a progress bar and a cancel button. The file is checked first (type and size), so
 * a 600 MB video is refused at once instead of after a long upload. Problems go to `onError` (clearing it with "" when a
 * new upload starts), so each screen shows them where it already shows its other errors. */
export function useMediaUpload(onError?: (message: string) => void) {
  const { t } = useI18n();
  const [progress, setProgress] = useState<UploadProgressState | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const upload = useCallback(
    async (asset: PickedAsset, folder: string): Promise<MediaUploadResult | null> => {
      onError?.("");
      const problem = checkPickedMedia(asset);
      if (problem) {
        onError?.(mediaProblemMessage(problem, t));
        return null;
      }
      const controller = new AbortController();
      abortRef.current = controller;
      setProgress({ name: asset.fileName || asset.uri.split("/").pop() || "", percent: 0 });
      try {
        return await uploadMediaFile(asset.uri, mimeTypeOf(asset), folder, {
          signal: controller.signal,
          onProgress: (percent) => setProgress((current) => (current ? { ...current, percent } : current)),
        });
      } catch (err) {
        if (err instanceof UploadCancelledError) onError?.(t("upload.cancelled"));
        else onError?.(err instanceof Error && err.message && err.message !== "Upload failed" ? err.message : t("upload.failed"));
        return null;
      } finally {
        abortRef.current = null;
        setProgress(null);
      }
    },
    [onError, t],
  );

  const cancel = useCallback(() => abortRef.current?.abort(), []);

  return { upload, cancel, progress, uploading: progress !== null };
}
