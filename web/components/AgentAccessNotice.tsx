"use client";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { removePlaceAgent } from "@/lib/api";

interface AgentAccessPlace {
  my_access?: "owner" | "agent" | null;
  listed_by?: string | null;
  listed_by_name?: string | null;
  owner_name?: string | null;
  verified?: boolean;
}

/** Tells an agent they manage this place for its owner, or lets the owner remove the agent. Also says when it awaits review. */
export default function AgentAccessNotice<T extends AgentAccessPlace>({
  place, endpoint, placeId, onChange,
}: { place: T; endpoint: "hotels" | "venues"; placeId: string; onChange: (updated: T) => void }) {
  const t = useTranslations("AgentListing");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function remove() {
    const token = localStorage.getItem("access_token");
    if (!token) return;
    setBusy(true);
    setMessage("");
    try {
      onChange({ ...place, ...(await removePlaceAgent(endpoint, placeId, token)) });
      setMessage(t("agentRemoved"));
    } catch (err) {
      setMessage(err instanceof Error ? err.message : t("failed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2">
      {place.verified === false && (
        <p role="status" className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-semibold text-amber-900">{t("awaitingReview")}</p>
      )}
      {place.my_access === "agent" && (
        <p className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-700">{t("listedForOwner", { owner: place.owner_name || "" })}</p>
      )}
      {place.my_access === "owner" && place.listed_by && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-700">
          <span>{t("managedByAgent", { agent: place.listed_by_name || "" })}</span>
          <button type="button" onClick={remove} disabled={busy} className="rounded-lg border border-rose-200 px-3 py-1.5 font-bold text-rose-700 hover:bg-rose-50 disabled:opacity-50">
            {t("removeAgent")}
          </button>
        </div>
      )}
      {message && <p role="status" className="text-xs font-semibold text-emerald-700">{message}</p>}
    </div>
  );
}
