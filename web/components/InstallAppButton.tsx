"use client";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { promptInstall, useInstallState } from "@/lib/pwaInstall";
import { InstallSteps } from "@/components/InstallPrompt";
import { IconDownload } from "@/components/Icons";

/** Optional store link for a published Android app (set NEXT_PUBLIC_ANDROID_APP_URL); the web app install always works. */
const ANDROID_APP_URL = process.env.NEXT_PUBLIC_ANDROID_APP_URL ?? "";

/** The footer's "Download the app" block: installs the web app in one tap where the browser allows it, else shows the steps. */
export default function InstallAppButton() {
  const t = useTranslations("InstallApp");
  const { canPrompt, installed, ios } = useInstallState();
  const [showSteps, setShowSteps] = useState(false);

  if (installed) return <p className="text-xs font-semibold text-emerald-400">✓ {t("installed")}</p>;

  async function install() {
    if (canPrompt && (await promptInstall()) !== "unavailable") return;
    setShowSteps((open) => !open);
  }

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-3 text-xs">
      <p className="mb-0.5 font-semibold text-slate-200">{t("footerTitle")}</p>
      <p className="mb-2.5 text-slate-400">{t("footerBody")}</p>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => void install()}
          aria-expanded={showSteps}
          className="inline-flex items-center gap-1.5 rounded-lg bg-amber-400 px-3.5 py-2 font-bold text-slate-950 transition-colors hover:bg-amber-300 cursor-pointer"
        >
          <IconDownload size={14} />
          {t("install")}
        </button>
        {ANDROID_APP_URL && (
          <a
            href={ANDROID_APP_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center rounded-lg border border-slate-700 px-3.5 py-2 font-bold text-slate-200 transition-colors hover:bg-slate-800"
          >
            {t("androidApp")}
          </a>
        )}
      </div>
      {showSteps && (
        <div className="mt-3 rounded-lg bg-white p-3">
          <InstallSteps ios={ios} />
        </div>
      )}
    </div>
  );
}
