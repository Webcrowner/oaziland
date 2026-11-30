"use client";
import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import {
  createJobAlert,
  deleteJobAlert,
  listJobAlerts,
  listRecommendedJobs,
  type JobAlert,
  type JobAlertInput,
  type JobPosting,
} from "@/lib/api";
import { IconBriefcase } from "@/components/Icons";

/**
 * Signed-in job seekers: save the current search as an alert (new matching jobs notify them), manage alerts,
 * and see "jobs for you" based on what they applied to or set alerts for.
 */
export default function JobAlertsPanel({ current, labels }: { current: JobAlertInput; labels: Record<string, string> }) {
  const t = useTranslations("CareersPage");
  const [token, setToken] = useState<string | null>(null);
  const [alerts, setAlerts] = useState<JobAlert[]>([]);
  const [recommended, setRecommended] = useState<JobPosting[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let live = true;
    void Promise.resolve().then(() => {
      const stored = localStorage.getItem("access_token");
      if (!stored || !live) return;
      setToken(stored);
      void Promise.all([listJobAlerts(stored).catch(() => []), listRecommendedJobs(stored).catch(() => [])]).then(([a, r]) => {
        if (!live) return;
        setAlerts(a);
        setRecommended(r);
      });
    });
    return () => {
      live = false;
    };
  }, []);

  if (!token) return null;

  const hasFilter = Boolean(current.q || current.role_category || current.employment_type || current.workplace_type || current.quarter);

  async function save() {
    if (!token) return;
    setBusy(true);
    setError("");
    try {
      const created = await createJobAlert(current, token);
      setAlerts((prev) => [created, ...prev]);
      setOpen(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("actionFailed"));
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    if (!token) return;
    setError("");
    try {
      await deleteJobAlert(id, token);
      setAlerts((prev) => prev.filter((a) => a.id !== id));
    } catch (err) {
      setError(err instanceof Error ? err.message : t("actionFailed"));
    }
  }

  const describe = (alert: JobAlert) =>
    [alert.q && `“${alert.q}”`, alert.role_category && labels[`role_${alert.role_category}`], alert.employment_type && labels[`empType_${alert.employment_type}`], alert.workplace_type && labels[`workplace_${alert.workplace_type}`], alert.quarter_name]
      .filter(Boolean)
      .join(" · ");

  return (
    <section aria-label={t("alertsTitle")} className="mb-4 flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => void save()}
          disabled={busy || !hasFilter}
          title={hasFilter ? undefined : t("alertNeedsFilter")}
          className="rounded-full bg-slate-900 px-4 py-1.5 text-xs font-bold text-amber-300 hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
        >
          🔔 {t("createAlert")}
        </button>
        {alerts.length > 0 && (
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
            className="text-xs font-bold text-slate-700 underline cursor-pointer"
          >
            {t("myAlerts", { count: alerts.length })}
          </button>
        )}
        {error && (
          <p role="alert" className="text-xs text-red-600">
            {error}
          </p>
        )}
      </div>

      {open && alerts.length > 0 && (
        <ul className="flex flex-col gap-1.5">
          {alerts.map((alert) => (
            <li key={alert.id} className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-1.5 text-xs text-slate-700">
              <span className="truncate">{describe(alert)}</span>
              <button type="button" onClick={() => void remove(alert.id)} className="shrink-0 font-bold text-red-600 hover:underline cursor-pointer">
                {t("deleteAlert")}
              </button>
            </li>
          ))}
        </ul>
      )}

      {recommended.length > 0 && (
        <div>
          <h2 className="mb-2 inline-flex items-center gap-1.5 text-xs font-black uppercase tracking-wide text-slate-600">
            <IconBriefcase size={13} />
            {t("recommendedTitle")}
          </h2>
          <ul className="flex gap-2 overflow-x-auto pb-1 [scrollbar-width:thin]">
            {recommended.slice(0, 8).map((job) => (
              <li key={job.id} className="w-56 shrink-0">
                <Link
                  href={`/careers?job=${job.id}`}
                  className="block h-full rounded-lg border border-slate-200 px-3 py-2 hover:border-slate-400 hover:bg-slate-50"
                >
                  <p className="truncate text-sm font-bold text-sky-950">{job.title}</p>
                  <p className="truncate text-xs text-slate-500">{job.company_name?.trim() || job.posted_by_name}</p>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
