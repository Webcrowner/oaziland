"use client";
import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { addVenueSpacePhoto, deleteVenueSpace, removeVenueSpacePhoto, saveVenueSpace, type Venue, type VenueSpaceSummary } from "@/lib/api";
import MediaUploader from "@/components/MediaUploader";

const CATERING_POLICIES = ["APPROVED_EXTERNAL", "IN_HOUSE", "BYOC"] as const;
const field = "rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-amber-500 focus:outline-none";
const label = "flex flex-col gap-1 text-[11px] font-bold uppercase tracking-wider text-slate-500";

const EMPTY_FORM = {
  space_name: "", base_price_per_hour_xaf: "", capacity_theatre: "", capacity_banquet: "", capacity_cocktail: "", capacity_classroom: "",
  catering_policy: "APPROVED_EXTERNAL",
};
type Form = typeof EMPTY_FORM;

/** The owner's side of a venue's page: each space guests can book (hall, garden, meeting room), with its own
 * capacities and hourly price. Guests pick one when they request a booking. */
export default function VenueSpacesEditor({ venue, onChange }: { venue: Venue; onChange: (venue: Venue) => void }) {
  const t = useTranslations("VenueSpacesEditor");
  const locale = useLocale();
  const [form, setForm] = useState<Form>(EMPTY_FORM);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const money = (value: string) => new Intl.NumberFormat(locale).format(Number(value));

  async function run(action: (token: string) => Promise<Venue>, success: string, after?: () => void) {
    const token = localStorage.getItem("access_token");
    if (!token) return;
    setBusy(true);
    setMessage(null);
    try {
      onChange(await action(token));
      setMessage({ ok: true, text: success });
      after?.();
    } catch (err) {
      setMessage({ ok: false, text: err instanceof Error ? err.message : t("failed") });
    } finally {
      setBusy(false);
    }
  }

  function startEdit(space: VenueSpaceSummary) {
    setEditingId(space.id);
    setForm({
      space_name: space.space_name,
      base_price_per_hour_xaf: String(Math.round(Number(space.base_price_per_hour_xaf))),
      capacity_theatre: space.capacity_theatre ? String(space.capacity_theatre) : "",
      capacity_banquet: space.capacity_banquet ? String(space.capacity_banquet) : "",
      capacity_cocktail: space.capacity_cocktail ? String(space.capacity_cocktail) : "",
      capacity_classroom: space.capacity_classroom ? String(space.capacity_classroom) : "",
      catering_policy: space.catering_policy ?? "APPROVED_EXTERNAL",
    });
  }

  function resetForm() {
    setEditingId(null);
    setForm(EMPTY_FORM);
  }

  const capacities = (space: VenueSpaceSummary) => [
    space.capacity_theatre ? t("theatre", { count: space.capacity_theatre }) : null,
    space.capacity_banquet ? t("banquet", { count: space.capacity_banquet }) : null,
    space.capacity_cocktail ? t("cocktail", { count: space.capacity_cocktail }) : null,
    space.capacity_classroom ? t("classroom", { count: space.capacity_classroom }) : null,
  ].filter(Boolean).join(" · ");

  return (
    <section className="space-y-5 rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm" aria-labelledby="venue-spaces-heading">
      <div>
        <h3 id="venue-spaces-heading" className="text-sm font-bold text-slate-900">{t("title")}</h3>
        <p className="mt-1 max-w-3xl text-xs leading-relaxed text-slate-500">{t("intro")}</p>
      </div>

      {message && (
        <p role="status" className={`rounded-xl px-3 py-2 text-xs font-semibold ${message.ok ? "bg-emerald-50 text-emerald-800" : "bg-rose-50 text-rose-800"}`}>
          {message.text}
        </p>
      )}

      <ul className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {venue.spaces.map((space) => (
          <li key={space.id} className="rounded-xl border border-slate-200 p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="font-black text-slate-900">{space.space_name}</p>
                <p className="text-sm font-bold text-amber-700">{t("perHour", { price: money(space.base_price_per_hour_xaf) })}</p>
                {capacities(space) && <p className="text-xs text-slate-500">{capacities(space)}</p>}
                {space.catering_policy && <p className="text-xs text-slate-500">{t(`policy_${space.catering_policy}`)}</p>}
              </div>
              <div className="flex gap-3 text-[11px] font-bold">
                <button type="button" disabled={busy} onClick={() => startEdit(space)} className="text-slate-600 hover:text-slate-900">{t("edit")}</button>
                {venue.spaces.length > 1 && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      if (window.confirm(t("confirmDelete", { name: space.space_name }))) {
                        void run((token) => deleteVenueSpace(venue.id, space.id, token), t("deleted"), () => { if (editingId === space.id) resetForm(); });
                      }
                    }}
                    className="text-slate-400 hover:text-rose-600"
                  >
                    {t("delete")}
                  </button>
                )}
              </div>
            </div>
            <ul className="mt-3 flex flex-wrap gap-2">
              {(space.photos ?? []).map((photo, index) => (
                <li key={photo.id} className="relative h-16 w-20 overflow-hidden rounded-lg border border-slate-200">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={photo.url} alt={t("photoAlt", { name: space.space_name, number: index + 1 })} className="h-full w-full object-cover" />
                  <button
                    type="button"
                    disabled={busy}
                    aria-label={t("removePhoto", { number: index + 1 })}
                    onClick={() => run((token) => removeVenueSpacePhoto(venue.id, space.id, photo.id, token), t("photoRemoved"))}
                    className="absolute right-0.5 top-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-slate-900/70 text-xs text-white hover:bg-slate-900"
                  >
                    ×
                  </button>
                </li>
              ))}
            </ul>
            <div className="mt-2">
              <MediaUploader
                folder="venues"
                accept="image/*"
                label={t("addPhotos")}
                onUploaded={(media) => void run((token) => addVenueSpacePhoto(venue.id, space.id, media.url, token), t("photoAdded"))}
              />
            </div>
          </li>
        ))}
      </ul>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void run(
            (token) => saveVenueSpace(venue.id, {
              ...(editingId ? { space: editingId } : {}),
              space_name: form.space_name,
              base_price_per_hour_xaf: form.base_price_per_hour_xaf,
              capacity_theatre: form.capacity_theatre,
              capacity_banquet: form.capacity_banquet,
              capacity_cocktail: form.capacity_cocktail,
              capacity_classroom: form.capacity_classroom,
              catering_policy: form.catering_policy,
            }, token),
            editingId ? t("updated") : t("created"),
            resetForm,
          );
        }}
        className="space-y-3 border-t border-slate-100 pt-4"
        aria-label={editingId ? t("editTitle") : t("createTitle")}
      >
        <p className="text-xs font-bold uppercase tracking-wider text-slate-700">{editingId ? t("editTitle") : t("createTitle")}</p>
        <div className="flex flex-wrap items-end gap-2">
          <label className={`${label} min-w-[14rem] grow`}>
            {t("nameLabel")}
            <input value={form.space_name} maxLength={200} required onChange={(e) => setForm({ ...form, space_name: e.target.value })} placeholder={t("namePlaceholder")} className={field} />
          </label>
          <label className={label}>
            {t("priceLabel")}
            <input type="number" min={1} step={1} required value={form.base_price_per_hour_xaf} onChange={(e) => setForm({ ...form, base_price_per_hour_xaf: e.target.value })} className={`${field} w-40`} />
          </label>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          {([
            ["capacity_theatre", "theatreLabel"], ["capacity_banquet", "banquetLabel"],
            ["capacity_cocktail", "cocktailLabel"], ["capacity_classroom", "classroomLabel"],
          ] as const).map(([key, text]) => (
            <label key={key} className={label}>
              {t(text)}
              <input type="number" min={1} value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} className={`${field} w-32`} />
            </label>
          ))}
          <label className={label}>
            {t("policyLabel")}
            <select value={form.catering_policy} onChange={(e) => setForm({ ...form, catering_policy: e.target.value })} className={field}>
              {CATERING_POLICIES.map((value) => <option key={value} value={value}>{t(`policy_${value}`)}</option>)}
            </select>
          </label>
        </div>
        <div className="flex gap-2">
          <button type="submit" disabled={busy} className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-bold text-white disabled:opacity-50">
            {editingId ? t("saveChanges") : t("createButton")}
          </button>
          {editingId && (
            <button type="button" onClick={resetForm} className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-bold text-slate-600">{t("cancel")}</button>
          )}
        </div>
      </form>
    </section>
  );
}
