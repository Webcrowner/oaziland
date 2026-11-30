"use client";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { saveMyApplicantProfile, type ApplicantProfile } from "@/lib/api";
import { IconX } from "@/components/Icons";

const inputCls =
  "w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-amber-500 focus:outline-none focus:ring-4 focus:ring-amber-500/15";
const labelCls = "mb-1.5 block text-xs font-bold uppercase tracking-wide text-slate-600";

/** Create or edit the job seeker's reusable profile, so they can apply without a PDF CV. */
export default function ApplicantProfileDialog({
  initial,
  onClose,
  onSaved,
}: {
  initial: ApplicantProfile | null;
  onClose: () => void;
  onSaved: (profile: ApplicantProfile) => void;
}) {
  const t = useTranslations("CareersPage");
  const [form, setForm] = useState({
    headline: initial?.headline ?? "",
    summary: initial?.summary ?? "",
    skills: (initial?.skills ?? []).join(", "),
    years: initial?.years_experience != null ? String(initial.years_experience) : "",
    education: initial?.education ?? "",
    experience: initial?.experience ?? "",
    languages: initial?.languages ?? "",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setForm((prev) => ({ ...prev, [key]: e.target.value }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    e.stopPropagation();
    const token = localStorage.getItem("access_token");
    if (!token) return;
    setBusy(true);
    setError("");
    try {
      const saved = await saveMyApplicantProfile(
        {
          headline: form.headline.trim(),
          summary: form.summary.trim(),
          skills: form.skills.split(",").map((s) => s.trim()).filter(Boolean),
          years_experience: form.years ? Number(form.years) : null,
          education: form.education.trim(),
          experience: form.experience.trim(),
          languages: form.languages.trim(),
        },
        token,
      );
      onSaved(saved);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("actionFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="applicant-profile-title"
      className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <form onSubmit={submit} className="max-h-[92vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 text-slate-900 shadow-2xl flex flex-col gap-4">
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 pb-3.5">
          <h2 id="applicant-profile-title" className="text-lg font-black tracking-tight">
            {t("myProfileTitle")}
          </h2>
          <button type="button" aria-label={t("cancel")} onClick={onClose} className="rounded-full p-1.5 text-slate-400 hover:bg-slate-100 cursor-pointer">
            <IconX size={18} />
          </button>
        </div>
        <p className="text-xs text-slate-500">{t("myProfileHint")}</p>

        <div>
          <label className={labelCls} htmlFor="prof-headline">{t("profileHeadline")}</label>
          <input id="prof-headline" required maxLength={150} placeholder={t("profileHeadlinePlaceholder")} value={form.headline} onChange={set("headline")} className={inputCls} />
        </div>
        <div>
          <label className={labelCls} htmlFor="prof-summary">{t("profileSummary")}</label>
          <textarea id="prof-summary" rows={3} maxLength={2000} value={form.summary} onChange={set("summary")} className={inputCls} />
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className={labelCls} htmlFor="prof-years">{t("yearsExperienceLabel")}</label>
            <input id="prof-years" type="number" min={0} max={60} value={form.years} onChange={set("years")} className={inputCls} />
          </div>
          <div>
            <label className={labelCls} htmlFor="prof-languages">{t("profileLanguages")}</label>
            <input id="prof-languages" maxLength={150} value={form.languages} onChange={set("languages")} className={inputCls} />
          </div>
        </div>
        <div>
          <label className={labelCls} htmlFor="prof-skills">{t("skillsLabel")}</label>
          <input id="prof-skills" value={form.skills} onChange={set("skills")} className={inputCls} />
        </div>
        <div>
          <label className={labelCls} htmlFor="prof-experience">{t("profileExperience")}</label>
          <textarea id="prof-experience" rows={4} maxLength={3000} value={form.experience} onChange={set("experience")} className={inputCls} />
        </div>
        <div>
          <label className={labelCls} htmlFor="prof-education">{t("profileEducation")}</label>
          <textarea id="prof-education" rows={3} maxLength={1500} value={form.education} onChange={set("education")} className={inputCls} />
        </div>

        {error && (
          <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700">
            {error}
          </p>
        )}
        <div className="flex items-center justify-end gap-2 border-t border-slate-100 pt-3">
          <button type="button" onClick={onClose} className="rounded-full border border-slate-300 px-5 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer">
            {t("cancel")}
          </button>
          <button type="submit" disabled={busy} className="rounded-full bg-slate-900 px-6 py-2 text-sm font-bold text-amber-300 hover:bg-slate-800 disabled:opacity-50 cursor-pointer">
            {busy ? t("savingChanges") : t("saveChanges")}
          </button>
        </div>
      </form>
    </div>
  );
}
