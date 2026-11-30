"use client";
import { useTranslations } from "next-intl";

export const ROOM_CATEGORIES = ["STANDARD", "DELUXE", "SUITE", "EXECUTIVE", "FAMILY", "ACCESSIBLE"] as const;
const MAX_ROOM_TYPES = 10;

export type RoomTypeDraft = { name: string; category: string; capacity: string; base_rate_xaf: string; room_count: string };

export const newRoomTypeDraft = (): RoomTypeDraft => ({ name: "", category: "STANDARD", capacity: "2", base_rate_xaf: "", room_count: "1" });

/** The `room_types` payload for a create call. When `optional`, a single untouched draft means "no room types yet". */
export function roomTypeDraftsPayload(drafts: RoomTypeDraft[], { optional = false, defaultName = "" } = {}) {
  return drafts
    .filter((d) => !optional || drafts.length > 1 || d.base_rate_xaf)
    .map((d) => ({
      name: d.name.trim() || defaultName || undefined,
      category: d.category,
      capacity: Number(d.capacity),
      base_rate_xaf: d.base_rate_xaf,
      room_count: Number(d.room_count),
    }));
}

const input = "w-full border border-slate-200 rounded-xl px-3.5 py-2.5 text-sm font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500";
const label = "block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1.5";

/** Room types a lister offers, entered while posting a hotel or guest house. It starts as one simple room type;
 * "Add another room type" appears for places that rent several kinds (standard, deluxe, suite), each with its
 * own price and room count. Guests see one card per type on the place's page. */
export default function RoomTypeDraftsFields({
  drafts, onChange, idPrefix, showCategory = false, optional = false, className = "",
}: {
  drafts: RoomTypeDraft[]; onChange: (drafts: RoomTypeDraft[]) => void; idPrefix: string;
  showCategory?: boolean; optional?: boolean; className?: string;
}) {
  const t = useTranslations("RoomTypeDrafts");
  const several = drafts.length > 1;

  function update(index: number, patch: Partial<RoomTypeDraft>) {
    onChange(drafts.map((d, i) => (i === index ? { ...d, ...patch } : d)));
  }

  return (
    <div className={`space-y-4 ${className}`}>
      {drafts.map((draft, index) => {
        const id = `${idPrefix}-${index}`;
        const filled = !optional || several || Boolean(draft.base_rate_xaf);
        return (
          <div key={index} role="group" aria-label={several ? t("typeTitle", { number: index + 1 }) : undefined} className={`grid grid-cols-1 sm:grid-cols-2 gap-4 ${several ? "rounded-2xl border border-slate-200 bg-slate-50/60 p-4" : ""}`}>
            {several && (
              <div className="sm:col-span-2 flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-amber-700">{t("typeTitle", { number: index + 1 })}</span>
                <button
                  type="button"
                  onClick={() => onChange(drafts.filter((_, i) => i !== index))}
                  className="text-xs font-bold text-slate-500 hover:text-rose-600"
                >
                  {t("remove")}
                </button>
              </div>
            )}
            <div className={showCategory ? "" : "sm:col-span-2"}>
              <label htmlFor={`${id}-name`} className={label}>{t("nameLabel")}{several && <span className="text-red-500"> *</span>}</label>
              <input
                id={`${id}-name`}
                maxLength={120}
                required={several}
                value={draft.name}
                onChange={(e) => update(index, { name: e.target.value })}
                placeholder={t("namePlaceholder")}
                className={input}
              />
            </div>
            {showCategory && (
              <div>
                <label htmlFor={`${id}-category`} className={label}>{t("categoryLabel")}</label>
                <select id={`${id}-category`} value={draft.category} onChange={(e) => update(index, { category: e.target.value })} className={input}>
                  {ROOM_CATEGORIES.map((c) => <option key={c} value={c}>{t(`category_${c}`)}</option>)}
                </select>
              </div>
            )}
            <div>
              <label htmlFor={`${id}-rate`} className={label}>{t("rateLabel")}{!optional || several ? <span className="text-red-500"> *</span> : null}</label>
              <input
                id={`${id}-rate`}
                type="number"
                min={1}
                step={1}
                required={!optional || several}
                value={draft.base_rate_xaf}
                onChange={(e) => update(index, { base_rate_xaf: e.target.value })}
                className={input}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor={`${id}-count`} className={label}>{t("countLabel")}</label>
                <input
                  id={`${id}-count`}
                  type="number"
                  min={1}
                  max={500}
                  required={filled}
                  value={draft.room_count}
                  onChange={(e) => update(index, { room_count: e.target.value })}
                  className={input}
                />
              </div>
              <div>
                <label htmlFor={`${id}-capacity`} className={label}>{t("capacityLabel")}</label>
                <input
                  id={`${id}-capacity`}
                  type="number"
                  min={1}
                  max={20}
                  required={filled}
                  value={draft.capacity}
                  onChange={(e) => update(index, { capacity: e.target.value })}
                  className={input}
                />
              </div>
            </div>
            {index === 0 && !several && <p className="sm:col-span-2 -mt-2 text-[11px] text-slate-500">{t("countHint")}</p>}
          </div>
        );
      })}

      {drafts.length < MAX_ROOM_TYPES && (
        <div className="rounded-xl border border-dashed border-slate-300 p-3">
          <button
            type="button"
            onClick={() => onChange([...drafts, newRoomTypeDraft()])}
            className="text-sm font-bold text-amber-700 hover:text-amber-800"
          >
            + {t("addAnother")}
          </button>
          <p className="mt-0.5 text-xs text-slate-500">{several ? t("severalHint") : t("singleHint")}</p>
        </div>
      )}
    </div>
  );
}
