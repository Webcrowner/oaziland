"use client";
import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { getMyEmployerProfile, saveMyEmployerProfile, type EmployerProfile } from "@/lib/api";
import { IconBuilding, IconX } from "@/components/Icons";

const LOGO_TYPES = ["image/jpeg", "image/png", "image/webp"];
const MAX_LOGO_BYTES = 10 * 1024 * 1024;
const SIZES = ["1-10", "11-50", "51-200", "201-500", "500+"];

const inputCls =
  "w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-amber-500 focus:outline-none focus:ring-4 focus:ring-amber-500/15";
const labelCls = "mb-1.5 block text-xs font-bold uppercase tracking-wide text-slate-600";

/**
 * The poster's company page: name, logo, about, website. It appears on every job they post, so an employer builds
 * one recognisable brand instead of repeating a name on each posting.
 */
export default function CompanyProfileButton() {
  const t = useTranslations("CareersPage");
  const [signedIn, setSignedIn] = useState(false);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [profile, setProfile] = useState<EmployerProfile | null>(null);
  const [form, setForm] = useState({ name: "", about: "", website: "", industry: "", size: "" });
  const [logo, setLogo] = useState<{ file: File; url: string } | null>(null);
  const [removeLogo, setRemoveLogo] = useState(false);

  useEffect(() => {
    void Promise.resolve().then(() => setSignedIn(Boolean(localStorage.getItem("access_token"))));
  }, []);

  useEffect(() => {
    return () => {
      if (logo) URL.revokeObjectURL(logo.url);
    };
  }, [logo]);

  if (!signedIn) return null;

  async function openDialog() {
    const token = localStorage.getItem("access_token");
    if (!token) return;
    setError("");
    setSaved(false);
    setLogo(null);
    setRemoveLogo(false);
    setOpen(true);
    const existing = await getMyEmployerProfile(token).catch(() => null);
    setProfile(existing);
    setForm({
      name: existing?.name ?? "",
      about: existing?.about ?? "",
      website: existing?.website ?? "",
      industry: existing?.industry ?? "",
      size: existing?.size ?? "",
    });
  }

  function pickLogo(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!LOGO_TYPES.includes(file.type)) return setError(t("coverTypeError"));
    if (file.size > MAX_LOGO_BYTES) return setError(t("coverSizeError"));
    setError("");
    setRemoveLogo(false);
    setLogo({ file, url: URL.createObjectURL(file) });
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const token = localStorage.getItem("access_token");
    if (!token) return;
    setBusy(true);
    setError("");
    try {
      const next = await saveMyEmployerProfile(form, logo?.file, removeLogo && !logo, token);
      setProfile(next);
      setSaved(true);
      setOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("actionFailed"));
    } finally {
      setBusy(false);
    }
  }

  const shownLogo = logo?.url ?? (removeLogo ? "" : profile?.logo_url ?? "");
  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
    setForm((prev) => ({ ...prev, [key]: e.target.value }));

  return (
    <>
      <button
        type="button"
        onClick={() => void openDialog()}
        className="inline-flex items-center gap-2 rounded-full border-2 border-slate-300 bg-white px-4 py-2 text-xs sm:text-sm font-bold text-slate-800 hover:bg-slate-50 cursor-pointer"
      >
        <IconBuilding size={15} />
        <span>{t("companyProfile")}</span>
      </button>
      {saved && (
        <p role="status" className="text-xs font-semibold text-emerald-700">
          ✓ {t("companySaved")}
        </p>
      )}

      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="company-dialog-title"
          className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
          onClick={(e) => {
            if (e.target === e.currentTarget) setOpen(false);
          }}
        >
          <form
            onSubmit={submit}
            className="max-h-[92vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 text-slate-900 shadow-2xl flex flex-col gap-4"
          >
            <div className="flex items-center justify-between gap-3 border-b border-slate-200 pb-3.5">
              <h2 id="company-dialog-title" className="text-lg font-black tracking-tight">
                {t("companyProfile")}
              </h2>
              <button type="button" aria-label={t("cancel")} onClick={() => setOpen(false)} className="rounded-full p-1.5 text-slate-400 hover:bg-slate-100 cursor-pointer">
                <IconX size={18} />
              </button>
            </div>
            <p className="text-xs text-slate-500">{t("companyProfileHint")}</p>

            <div className="flex items-center gap-4">
              <span className="flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-slate-200 bg-slate-50 text-slate-300">
                {shownLogo ? (
                  // eslint-disable-next-line @next/next/no-img-element -- local blob preview or upload from arbitrary storage host
                  <img src={shownLogo} alt={t("logoLabel")} className="h-full w-full object-cover" />
                ) : (
                  <IconBuilding size={28} />
                )}
              </span>
              <div className="flex flex-wrap gap-2">
                <label className="cursor-pointer rounded-full border border-slate-300 bg-white px-4 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50 focus-within:ring-4 focus-within:ring-amber-500/15">
                  {shownLogo ? t("changeLogo") : t("uploadLogo")}
                  <input type="file" accept={LOGO_TYPES.join(",")} onChange={pickLogo} className="sr-only" />
                </label>
                {shownLogo && (
                  <button
                    type="button"
                    onClick={() => {
                      setLogo(null);
                      setRemoveLogo(true);
                    }}
                    className="rounded-full border border-red-200 px-4 py-1.5 text-xs font-bold text-red-600 hover:bg-red-50 cursor-pointer"
                  >
                    {t("removeLogo")}
                  </button>
                )}
              </div>
            </div>

            <div>
              <label className={labelCls} htmlFor="company-name">
                {t("companyNameLabel")}
              </label>
              <input id="company-name" required maxLength={150} value={form.name} onChange={set("name")} className={inputCls} />
            </div>
            <div>
              <label className={labelCls} htmlFor="company-about">
                {t("aboutCompanyLabel")}
              </label>
              <textarea id="company-about" rows={4} maxLength={2000} value={form.about} onChange={set("about")} className={inputCls} />
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div className="sm:col-span-1">
                <label className={labelCls} htmlFor="company-website">
                  {t("websiteLabel")}
                </label>
                <input id="company-website" type="url" placeholder="https://" value={form.website} onChange={set("website")} className={inputCls} />
              </div>
              <div>
                <label className={labelCls} htmlFor="company-industry">
                  {t("industryLabel")}
                </label>
                <input id="company-industry" maxLength={100} value={form.industry} onChange={set("industry")} className={inputCls} />
              </div>
              <div>
                <label className={labelCls} htmlFor="company-size">
                  {t("companySizeLabel")}
                </label>
                <select id="company-size" value={form.size} onChange={set("size")} className={inputCls}>
                  <option value=""></option>
                  {SIZES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {error && (
              <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700">
                {error}
              </p>
            )}

            <div className="flex items-center justify-end gap-2 border-t border-slate-100 pt-3">
              <button type="button" onClick={() => setOpen(false)} className="rounded-full border border-slate-300 px-5 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer">
                {t("cancel")}
              </button>
              <button type="submit" disabled={busy} className="rounded-full bg-slate-900 px-6 py-2 text-sm font-bold text-amber-300 hover:bg-slate-800 disabled:opacity-50 cursor-pointer">
                {busy ? t("savingChanges") : t("saveChanges")}
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
