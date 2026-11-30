"use client";
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import Image from "next/image";
import { installPopupSnoozed, promptInstall, snoozeInstallPopup, useInstallState } from "@/lib/pwaInstall";
import { IconX } from "@/components/Icons";

const SHOW_AFTER_MS = 6000;

/** Steps for browsers that can't show an install dialog (iPhone Safari, Firefox, a dismissed Chrome prompt). */
export function InstallSteps({ ios }: { ios: boolean }) {
  const t = useTranslations("InstallApp");
  return (
    <ol className="list-decimal space-y-1 pl-5 text-xs text-slate-600">
      {(ios ? ["iosStep1", "iosStep2", "iosStep3"] : ["otherStep1", "otherStep2"]).map((key) => (
        <li key={key}>{t(key)}</li>
      ))}
    </ol>
  );
}

/**
 * The install pop-up: a small card offering to add Oaziland to the phone's home screen. It appears a few seconds after
 * the page loads, only when installing is possible, never inside the installed app, and stays away for two weeks after
 * it is closed.
 */
export default function InstallPrompt() {
  const t = useTranslations("InstallApp");
  const pathname = usePathname();
  const { canPrompt, installed, ios } = useInstallState();
  const [ready, setReady] = useState(false);
  const [closed, setClosed] = useState(false);
  const [showSteps, setShowSteps] = useState(false);

  useEffect(() => {
    if (installPopupSnoozed()) return;
    const timer = setTimeout(() => setReady(true), SHOW_AFTER_MS);
    return () => clearTimeout(timer);
  }, []);

  const offerable = canPrompt || (ios && !installed);
  if (!ready || closed || installed || !offerable || pathname.includes("/admin")) return null;

  function close() {
    snoozeInstallPopup();
    setClosed(true);
  }

  async function install() {
    if (!canPrompt) {
      setShowSteps(true);
      return;
    }
    const outcome = await promptInstall();
    if (outcome === "dismissed") close();
  }

  return (
    <div
      role="dialog"
      aria-label={t("popupTitle")}
      className="fixed inset-x-3 bottom-20 z-[60] rounded-2xl border border-slate-200 bg-white p-4 shadow-2xl sm:inset-x-auto sm:bottom-4 sm:left-4 sm:w-96"
    >
      <button type="button" onClick={close} aria-label={t("notNow")} className="absolute right-2.5 top-2.5 rounded-full p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer">
        <IconX size={16} />
      </button>
      <div className="flex items-center gap-3 pr-6">
        <Image src="/icons/icon-192.png" alt="" width={48} height={48} className="h-12 w-12 shrink-0 rounded-xl" />
        <div className="min-w-0">
          <p className="text-sm font-black text-slate-900">{t("popupTitle")}</p>
          <p className="text-xs text-slate-600">{t("popupBody")}</p>
        </div>
      </div>
      {showSteps && (
        <div className="mt-3 rounded-lg bg-slate-50 p-3">
          <InstallSteps ios={ios} />
        </div>
      )}
      <div className="mt-3 flex items-center gap-2">
        <button type="button" onClick={() => void install()} className="rounded-full bg-slate-900 px-5 py-2 text-xs font-bold text-amber-300 hover:bg-slate-800 cursor-pointer">
          {t("install")}
        </button>
        <button type="button" onClick={close} className="rounded-full px-4 py-2 text-xs font-semibold text-slate-500 hover:bg-slate-100 cursor-pointer">
          {t("notNow")}
        </button>
      </div>
    </div>
  );
}
