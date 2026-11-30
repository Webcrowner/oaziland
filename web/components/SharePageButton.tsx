"use client";
import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import ShareAndQrModal from "@/components/ShareAndQrModal";
import { IconShare, IconQrCode } from "@/components/Icons";

/**
 * "Share & QR" for any public page: a button that opens a dialog with the page's link, a QR code to download and the
 * phone's share sheet. `path` is the page's path on this site (e.g. `/marketplace/shop/<id>`); the language prefix
 * of the page being viewed is kept, so a French visitor shares the French page.
 */
export default function SharePageButton({
  path,
  title,
  subtitle,
  className = "",
}: {
  path: string;
  title: string;
  subtitle?: string;
  className?: string;
}) {
  const t = useTranslations("ShareQr");
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState("");

  useEffect(() => {
    void Promise.resolve().then(() => {
      const locale = window.location.pathname.split("/")[1];
      const prefix = locale === "fr" || locale === "en" ? `/${locale}` : "";
      setUrl(`${window.location.origin}${prefix}${path}`);
    });
  }, [path]);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-bold text-amber-300 shadow-xs transition-all hover:bg-slate-800 cursor-pointer ${className}`}
      >
        <IconQrCode size={15} />
        <IconShare size={14} />
        <span>{t("button")}</span>
      </button>
      <ShareAndQrModal isOpen={open} onClose={() => setOpen(false)} url={url} title={title} subtitle={subtitle ?? t("pageSubtitle")} />
    </>
  );
}
