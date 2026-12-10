"use client";
import { useState, useRef, useId, useEffect, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { checkMediaFile, uploadMediaFile, type MediaUploadResult } from "@/lib/api";
import { loginHref } from "@/lib/authRedirect";

/**
 * Photo/video picker and uploader. Several files can be chosen at
 * once; each is uploaded in turn and reported through onUploaded, so
 * callers that already append to a list need no changes. accept
 * includes video so mobile browsers also offer "record a video".
 */
export default function MediaUploader({
  folder,
  onUploaded,
  label,
  multiple = true,
  accept = "image/*,video/*",
  triggerClassName,
  allowCamera = false,
}: {
  folder: string;
  onUploaded: (result: MediaUploadResult) => void;
  label: ReactNode;
  multiple?: boolean;
  accept?: string;
  triggerClassName?: string;
  allowCamera?: boolean;
}) {
  const t = useTranslations("MediaUploader");
  const locale = useLocale();
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [status, setStatus] = useState<"idle" | "uploading" | "error">("idle");
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [percent, setPercent] = useState(0);
  const [currentName, setCurrentName] = useState("");
  const [errors, setErrors] = useState<string[]>([]);
  const abortRef = useRef<AbortController | null>(null);
  const cancelledRef = useRef(false);

  function cancelUpload() {
    cancelledRef.current = true;
    abortRef.current?.abort();
  }

  function stopCamera() {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    setCameraOpen(false);
  }

  useEffect(() => () => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
  }, []);

  async function openCamera() {
    const token = localStorage.getItem("access_token");
    if (!token) {
      const here = window.location.pathname.replace(/^\/(en|fr)(?=\/|$)/, "") || "/";
      window.location.href = `/${locale}${loginHref(`${here}${window.location.search}`)}`;
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      if (!window.isSecureContext) {
        setErrors(["Camera requires localhost or HTTPS."]);
        setStatus("error");
        return;
      }
      cameraInputRef.current?.click();
      return;
    }
    setErrors([]);
    setStatus("idle");
    try {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" } },
          audio: false,
        });
      } catch {
        // Some desktop/laptop webcams reject facingMode constraints; retry with generic video: true.
        stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      }
      streamRef.current = stream;
      setCameraOpen(true);
      window.requestAnimationFrame(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play().catch(() => undefined);
        }
      });
    } catch (err) {
      const name = err instanceof DOMException ? err.name : "";
      const msg = name === "NotAllowedError"
        ? "Camera permission was denied. Allow camera access in your browser and try again."
        : name === "NotFoundError"
          ? "No camera device was found on this device."
          : "Could not open camera on this device.";
      setErrors([msg]);
      setStatus("error");
    }
  }

  function captureFrame() {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) return;
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    stopCamera();
    canvas.toBlob((blob) => {
      if (!blob) return;
      const file = new File([blob], `camera-${Date.now()}.jpg`, { type: "image/jpeg" });
      void uploadFiles([file]);
    }, "image/jpeg", 0.9);
  }

  async function uploadFiles(picked: File[]) {
    if (picked.length === 0) return;

    const token = localStorage.getItem("access_token");
    if (!token) {
      // Keep the language and bring the person back to this page after signing in.
      const here = window.location.pathname.replace(/^\/(en|fr)(?=\/|$)/, "") || "/";
      window.location.href = `/${locale}${loginHref(`${here}${window.location.search}`)}`;
      return;
    }

    // Reject unsupported / oversized files up front instead of after a long upload.
    const problems: string[] = [];
    const files = picked.filter((file) => {
      const problem = checkMediaFile(file);
      if (!problem) return true;
      problems.push(
        problem.code === "unsupported"
          ? t("unsupportedType", { name: file.name })
          : t("tooLarge", { name: file.name, size: problem.sizeMb, limit: problem.limitMb })
      );
      return false;
    });
    if (files.length === 0) {
      setErrors(problems);
      setStatus("error");
      return;
    }

    cancelledRef.current = false;
    setStatus("uploading");
    setErrors([]);
    setProgress({ done: 0, total: files.length });
    for (const file of files) {
      if (cancelledRef.current) break;
      setCurrentName(file.name);
      setPercent(0);
      const controller = new AbortController();
      abortRef.current = controller;
      try {
        onUploaded(await uploadMediaFile(file, folder, token, { onProgress: setPercent, signal: controller.signal }));
      } catch (err) {
        if (!(err instanceof DOMException && err.name === "AbortError")) {
          const detail = err instanceof Error && err.message !== "Upload failed" ? err.message : t("uploadFailed");
          problems.push(`${file.name}: ${detail}`);
        }
      }
      setProgress((p) => ({ ...p, done: p.done + 1 }));
    }
    abortRef.current = null;
    if (cancelledRef.current) problems.push(t("cancelled"));
    setErrors(problems);
    setStatus(problems.length > 0 ? "error" : "idle");
  }

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const picked = Array.from(e.target.files ?? []);
    if (inputRef.current) inputRef.current.value = "";
    if (cameraInputRef.current) cameraInputRef.current.value = "";
    await uploadFiles(picked);
  }

  return (
    <div>
      <input
        ref={inputRef} type="file" accept={accept} multiple={multiple} onChange={handleFileChange}
        id={inputId} className="hidden"
      />
      {allowCamera && (
        <input
          ref={cameraInputRef} type="file" accept="image/*" capture="environment" onChange={handleFileChange}
          className="hidden"
        />
      )}
      {status === "uploading" ? (
        <div className="w-full min-w-[15rem] rounded-xl border border-slate-200 bg-white p-3 text-left">
          <div className="flex items-center justify-between gap-3 text-xs font-semibold text-slate-700">
            <span className="truncate">{currentName}</span>
            <span className="shrink-0">{percent < 100 ? `${percent}%` : t("finishing")}</span>
          </div>
          <div
            className="h-2 mt-2 rounded-full bg-slate-100 overflow-hidden"
            role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}
          >
            <div className="h-full rounded-full bg-[var(--gold)] transition-[width] duration-200" style={{ width: `${percent}%` }} />
          </div>
          <div className="flex items-center justify-between mt-2 text-[11px] text-slate-500">
            <span>{progress.total > 1 ? t("fileOf", { current: Math.min(progress.done + 1, progress.total), total: progress.total }) : ""}</span>
            <button type="button" onClick={cancelUpload} className="font-bold text-rose-600 hover:text-rose-700">
              {t("cancel")}
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <label
            htmlFor={inputId}
            className={triggerClassName ?? "inline-flex items-center gap-2 border border-[var(--navy)] text-[var(--navy)] font-semibold px-4 py-2 rounded-lg cursor-pointer hover:bg-gray-50 transition-colors text-sm"}
          >
            {label}
          </label>
          {allowCamera && (
            <button
              type="button"
              onClick={openCamera}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-400 bg-amber-50 px-3.5 py-2 text-sm font-semibold text-slate-900 transition-colors hover:bg-amber-100 cursor-pointer"
            >
              <span aria-hidden>📷</span>
              <span>Take photo</span>
            </button>
          )}
        </div>
      )}
      {cameraOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4" role="dialog" aria-modal="true" aria-label="Camera">
          <div className="w-full max-w-md overflow-hidden rounded-3xl bg-slate-950 text-white shadow-2xl">
            <video ref={videoRef} playsInline muted className="aspect-[4/3] w-full bg-black object-cover" />
            <div className="flex items-center justify-between gap-3 p-4">
              <button type="button" onClick={stopCamera} className="rounded-xl border border-white/20 px-4 py-2 text-sm font-semibold text-slate-200 hover:bg-white/10">
                {t("cancel")}
              </button>
              <button type="button" onClick={captureFrame} className="rounded-xl bg-amber-400 px-5 py-2 text-sm font-bold text-slate-950 hover:bg-amber-300">
                📷 Capture
              </button>
            </div>
          </div>
        </div>
      )}
      {status === "error" && (
        <ul className="text-red-600 text-xs mt-1 space-y-0.5" role="alert">
          {errors.map((message, i) => (
            <li key={i}>{message}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
