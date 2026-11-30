"use client";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { setListingState, type ListingState, type ListingStateEndpoint } from "@/lib/api";

/** Take your place off the public listings, or put it back. Nothing is deleted and bookings already made are honoured;
 * a place Oaziland support took down after a report can't be put back from here. */
export default function ListingStateControl({
  endpoint, placeId, state, onChange,
}: { endpoint: ListingStateEndpoint; placeId: string; state: ListingState | undefined; onChange: (state: ListingState) => void }) {
  const t = useTranslations("ListingStateControl");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const current = state ?? "live";

  async function change(action: "unlist" | "relist") {
    const token = localStorage.getItem("access_token");
    if (!token) return;
    if (action === "unlist" && !window.confirm(t("confirmUnlist"))) return;
    setBusy(true);
    setError("");
    try {
      onChange(await setListingState(endpoint, placeId, action, token));
    } catch (err) {
      setError(err instanceof Error ? err.message : t("failed"));
    } finally {
      setBusy(false);
    }
  }

  const tone = current === "live" ? "border-emerald-200 bg-emerald-50" : current === "unlisted" ? "border-amber-200 bg-amber-50" : "border-rose-200 bg-rose-50";

  return (
    <section className={`rounded-2xl border p-4 ${tone}`} aria-label={t("title")}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-sm font-bold text-slate-900">{t(`status_${current}`)}</p>
          <p className="mt-0.5 max-w-xl text-xs text-slate-600">{t(`hint_${current}`)}</p>
        </div>
        {current === "live" && (
          <button type="button" disabled={busy} onClick={() => change("unlist")} className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
            {t("unlist")}
          </button>
        )}
        {current === "unlisted" && (
          <button type="button" disabled={busy} onClick={() => change("relist")} className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-bold text-white disabled:opacity-50">
            {t("relist")}
          </button>
        )}
      </div>
      {error && <p role="alert" className="mt-2 text-xs font-semibold text-rose-700">{error}</p>}
    </section>
  );
}
