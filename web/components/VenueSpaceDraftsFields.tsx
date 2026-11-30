"use client";
import { useTranslations } from "next-intl";

const MAX_SPACES = 10;

export type VenueSpaceDraft = { space_name: string; capacity_theatre: string; capacity_banquet: string; base_price_per_hour_xaf: string };

export const newVenueSpaceDraft = (): VenueSpaceDraft => ({ space_name: "", capacity_theatre: "", capacity_banquet: "", base_price_per_hour_xaf: "" });

export function venueSpaceDraftsPayload(drafts: VenueSpaceDraft[]) {
  return drafts.map((d) => ({
    space_name: d.space_name.trim(),
    capacity_theatre: d.capacity_theatre ? Number(d.capacity_theatre) : undefined,
    capacity_banquet: d.capacity_banquet ? Number(d.capacity_banquet) : undefined,
    base_price_per_hour_xaf: d.base_price_per_hour_xaf,
  }));
}

const input = "w-full border border-slate-200 rounded-xl px-3.5 py-2.5 text-sm font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500";
const label = "block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1.5";

/** Bookable spaces (hall, garden, meeting room…) a venue offers, entered while posting it. Starts as one space;
 * "Add another space" is there for venues with several, each with its own capacity and hourly price. */
export default function VenueSpaceDraftsFields({
  drafts, onChange, className = "",
}: { drafts: VenueSpaceDraft[]; onChange: (drafts: VenueSpaceDraft[]) => void; className?: string }) {
  const t = useTranslations("VenueSpaceDrafts");
  const several = drafts.length > 1;

  function update(index: number, patch: Partial<VenueSpaceDraft>) {
    onChange(drafts.map((d, i) => (i === index ? { ...d, ...patch } : d)));
  }

  return (
    <div className={`space-y-4 ${className}`}>
      {drafts.map((draft, index) => {
        const id = `venue-space-${index}`;
        return (
          <div key={index} role="group" aria-label={several ? t("spaceTitle", { number: index + 1 }) : undefined} className={`grid grid-cols-1 sm:grid-cols-2 gap-4 ${several ? "rounded-2xl border border-slate-200 bg-slate-50/60 p-4" : ""}`}>
            {several && (
              <div className="sm:col-span-2 flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-amber-700">{t("spaceTitle", { number: index + 1 })}</span>
                <button type="button" onClick={() => onChange(drafts.filter((_, i) => i !== index))} className="text-xs font-bold text-slate-500 hover:text-rose-600">
                  {t("remove")}
                </button>
              </div>
            )}
            <div className="sm:col-span-2">
              <label htmlFor={`${id}-name`} className={label}>{t("nameLabel")} <span className="text-red-500">*</span></label>
              <input id={`${id}-name`} required maxLength={120} value={draft.space_name} onChange={(e) => update(index, { space_name: e.target.value })} placeholder={t("namePlaceholder")} className={input} />
            </div>
            <div>
              <label htmlFor={`${id}-theatre`} className={label}>{t("theatreLabel")}</label>
              <input id={`${id}-theatre`} type="number" min={1} value={draft.capacity_theatre} onChange={(e) => update(index, { capacity_theatre: e.target.value })} placeholder="300" className={input} />
            </div>
            <div>
              <label htmlFor={`${id}-banquet`} className={label}>{t("banquetLabel")}</label>
              <input id={`${id}-banquet`} type="number" min={1} value={draft.capacity_banquet} onChange={(e) => update(index, { capacity_banquet: e.target.value })} placeholder="200" className={input} />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor={`${id}-price`} className={label}>{t("priceLabel")} <span className="text-red-500">*</span></label>
              <input id={`${id}-price`} required type="number" min={1} value={draft.base_price_per_hour_xaf} onChange={(e) => update(index, { base_price_per_hour_xaf: e.target.value })} className={input} />
            </div>
          </div>
        );
      })}

      {drafts.length < MAX_SPACES && (
        <div className="rounded-xl border border-dashed border-slate-300 p-3">
          <button type="button" onClick={() => onChange([...drafts, newVenueSpaceDraft()])} className="text-sm font-bold text-amber-700 hover:text-amber-800">
            + {t("addAnother")}
          </button>
          <p className="mt-0.5 text-xs text-slate-500">{several ? t("severalHint") : t("singleHint")}</p>
        </div>
      )}
    </div>
  );
}
