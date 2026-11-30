"use client";
import { useTranslations } from "next-intl";
import { EMERGENCY_NUMBERS } from "@/lib/emergencyNumbers";

/** One-tap calls to the emergency services; on a phone each opens the dialler. */
export default function EmergencyCallButtons({ className = "" }: { className?: string }) {
  const t = useTranslations("OaziGoPage");
  return (
    <div className={`flex flex-wrap items-center gap-2 ${className}`}>
      {EMERGENCY_NUMBERS.map(({ key, number }) => (
        <a
          key={key}
          href={`tel:${number}`}
          aria-label={t("callEmergency", { service: t(`emergency_${key}`), number })}
          className="inline-flex items-center gap-1.5 rounded-xl border border-red-200 bg-white px-3 py-2 text-xs font-bold text-red-800 hover:bg-red-50 transition-colors"
        >
          📞 {t(`emergency_${key}`)} · {number}
        </a>
      ))}
    </div>
  );
}
