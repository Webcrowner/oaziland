"use client";
import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { getMyProfile } from "@/lib/api";

/** For agents only: list a place for a landlord, who stays its owner. Renders nothing for everyone else. */
export default function AgentLandlordField({ value, onChange, id }: { value: string; onChange: (value: string) => void; id: string }) {
  const t = useTranslations("AgentListing");
  const [isAgent, setIsAgent] = useState(false);

  useEffect(() => {
    const token = localStorage.getItem("access_token");
    if (token) getMyProfile(token).then((p) => setIsAgent(p.is_agent)).catch(() => {});
  }, []);

  if (!isAgent) return null;
  return (
    <div className="md:col-span-2">
      <label htmlFor={id} className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1.5">{t("landlordLabel")}</label>
      <input
        id={id} maxLength={150} value={value} onChange={(e) => onChange(e.target.value)} placeholder={t("landlordPlaceholder")}
        className="w-full border border-slate-200 rounded-xl px-3.5 py-2.5 text-sm font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
      />
      <p className="mt-1.5 text-[11px] text-slate-500">{t("landlordHint")}</p>
    </div>
  );
}
