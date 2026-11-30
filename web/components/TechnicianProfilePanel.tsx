"use client";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { registerAsTechnician, type TechnicianProfileItem } from "@/lib/api";
import { useTasklnLabels, TASKLN_CATEGORY_CODES } from "@/lib/useTasklnLabels";
import Panel from "@/components/ui/Panel";
import Button from "@/components/ui/Button";
import TechnicianDocuments from "@/components/TechnicianDocuments";
import { IconCheckCircle, IconAlertCircle } from "@/components/Icons";

/** Technician registration, verification status and credential documents; lives on the technician dashboard. */
export default function TechnicianProfilePanel({
  profile,
  onChange,
}: {
  profile: TechnicianProfileItem | null;
  onChange: (profile: TechnicianProfileItem) => void;
}) {
  const t = useTranslations("TasklnServicePage");
  const labels = useTasklnLabels();
  const [specialties, setSpecialties] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  function toggle(value: string) {
    setSpecialties((prev) => (prev.includes(value) ? prev.filter((s) => s !== value) : [...prev, value]));
  }

  async function handleRegister(e: React.FormEvent) {
    e.preventDefault();
    const token = localStorage.getItem("access_token");
    if (!token || specialties.length === 0) return;
    setSubmitting(true);
    setError("");
    try {
      onChange(await registerAsTechnician(specialties, undefined, token));
    } catch (err) {
      setError(err instanceof Error ? err.message : t("actionFailed"));
    } finally {
      setSubmitting(false);
    }
  }

  if (!profile) {
    return (
      <Panel title={t("becomeTechnicianTitle")} description={t("becomeTechnicianHint")}>
        <form onSubmit={handleRegister} className="flex flex-col gap-3">
          <p className="text-xs font-bold uppercase tracking-wide text-slate-500">{t("selectSpecialties")}</p>
          {error && <p role="alert" className="rounded-xl border border-red-100 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">{error}</p>}
          <div className="flex flex-wrap gap-2">
            {TASKLN_CATEGORY_CODES.map((value) => (
              <button
                type="button"
                key={value}
                onClick={() => toggle(value)}
                aria-pressed={specialties.includes(value)}
                className={`text-xs font-bold px-3.5 py-2 rounded-full border transition-colors cursor-pointer ${specialties.includes(value) ? "bg-slate-900 text-amber-300 border-slate-900" : "bg-white border-slate-200 text-slate-600 hover:bg-slate-50"}`}
              >
                {labels.category(value)}
              </button>
            ))}
          </div>
          <div>
            <Button disabled={submitting || specialties.length === 0}>{submitting ? t("requesting") : t("submitRegistration")}</Button>
          </div>
        </form>
      </Panel>
    );
  }

  return (
    <Panel title={t("technicianProfileTitle")}>
      {profile.is_verified ? (
        <p className="flex items-center gap-2 text-sm font-semibold text-emerald-700"><IconCheckCircle size={18} className="shrink-0" /> {t("registeredTechnician")}: {profile.specialties.map((s) => labels.category(s)).join(", ")}</p>
      ) : profile.rejection_reason ? (
        <p className="flex items-start gap-2 rounded-xl border border-red-100 bg-red-50 px-3.5 py-2.5 text-sm text-red-700"><IconAlertCircle size={18} className="mt-0.5 shrink-0" /> {t("technicianRejectedLabel")}: {profile.rejection_reason}</p>
      ) : (
        <p className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-sm text-amber-800"><IconAlertCircle size={18} className="shrink-0" /> {t("technicianPendingVerification")}</p>
      )}
      <TechnicianDocuments profile={profile} onSaved={onChange} />
    </Panel>
  );
}
