"use client";
import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Link, useRouter } from "@/i18n/navigation";
import {
  createJobPosting,
  JOB_EMPLOYMENT_TYPES,
  JOB_ROLE_CATEGORIES,
  JOB_WORKPLACE_TYPES,
  listQuarters,
  updateJobPosting,
  type JobPosting,
  type JobScreeningQuestion,
  type Quarter,
} from "@/lib/api";
import { IconBriefcase, IconShieldCheck, IconX } from "@/components/Icons";

const inputCls =
  "w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-amber-500 focus:outline-none focus:ring-4 focus:ring-amber-500/15";
const labelCls = "mb-1.5 block text-xs font-bold uppercase tracking-wide text-slate-600";

let quartersPromise: Promise<Quarter[]> | null = null;

const COVER_TYPES = ["image/jpeg", "image/png", "image/webp"];
const MAX_COVER_BYTES = 10 * 1024 * 1024;

function initialForm(job?: JobPosting) {
  return {
    companyName: job?.company_name ?? "",
    title: job?.title ?? "",
    role: job?.role_category ?? "PROPERTY_MANAGER",
    employmentType: job?.employment_type ?? "FULL_TIME",
    workplaceType: job?.workplace_type ?? "ON_SITE",
    quarter: job?.quarter ?? "",
    description: job?.description ?? "",
    salaryMin: job?.salary_min_xaf ? String(Math.round(Number(job.salary_min_xaf))) : "",
    salaryMax: job?.salary_max_xaf ? String(Math.round(Number(job.salary_max_xaf))) : "",
    closesOn: job?.closes_at ? job.closes_at.slice(0, 10) : "",
    seniority: job?.seniority_level ?? "",
    minExperience: job?.min_experience_years != null ? String(job.min_experience_years) : "",
    requirements: job?.requirements ?? "",
    benefits: job?.benefits ?? "",
    skills: (job?.skills ?? []).join(", "),
  };
}

const SENIORITY_LEVELS = ["ENTRY", "MID", "SENIOR", "MANAGER"] as const;
const MAX_QUESTIONS = 8;

function initialQuestions(job?: JobPosting): JobScreeningQuestion[] {
  return (job?.screening_questions ?? []).map((q) => ({ ...q, ideal_answer: q.ideal_answer ?? "" }));
}

/**
 * Publishes or edits a KYC-verified job opening from an accessible modal dialog with full professional
 * metadata: company/organization name, employment type, workplace mode, and Cameroon neighborhood.
 */
export default function JobPostForm({
  fullWidth = false,
  existingJob,
  onSaved,
}: {
  fullWidth?: boolean;
  existingJob?: JobPosting;
  onSaved?: (job: JobPosting) => void;
}) {
  const t = useTranslations("CareersPage");
  const router = useRouter();
  const isEdit = Boolean(existingJob);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");
  const [kycBlocked, setKycBlocked] = useState(false);
  const [quarters, setQuarters] = useState<Quarter[]>([]);
  const [form, setForm] = useState(() => initialForm(existingJob));
  const [questions, setQuestions] = useState<JobScreeningQuestion[]>(() => initialQuestions(existingJob));

  const updateQuestion = (index: number, patch: Partial<JobScreeningQuestion>) =>
    setQuestions((prev) => prev.map((q, i) => (i === index ? { ...q, ...patch } : q)));
  const [cover, setCover] = useState<{ file: File; url: string } | null>(null);
  const [removeCover, setRemoveCover] = useState(false);
  const [coverError, setCoverError] = useState("");
  const shownCover = cover?.url ?? (removeCover ? "" : existingJob?.cover_image_url ?? "");

  useEffect(() => {
    return () => {
      if (cover) URL.revokeObjectURL(cover.url);
    };
  }, [cover]);

  function pickCover(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!COVER_TYPES.includes(file.type)) return setCoverError(t("coverTypeError"));
    if (file.size > MAX_COVER_BYTES) return setCoverError(t("coverSizeError"));
    setCoverError("");
    setRemoveCover(false);
    setCover({ file, url: URL.createObjectURL(file) });
  }

  function clearCover() {
    setCover(null);
    setRemoveCover(true);
    setCoverError("");
  }

  const set =
    (key: keyof typeof form) =>
    (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
      setForm((prev) => ({ ...prev, [key]: e.target.value }));

  useEffect(() => {
    if (!open) return;
    let live = true;
    quartersPromise ??= listQuarters().catch(() => {
      quartersPromise = null;
      return [];
    });
    void quartersPromise.then((rows) => {
      if (live) setQuarters(rows);
    });
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      live = false;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  function openForm() {
    if (!localStorage.getItem("access_token")) {
      router.push("/login");
      return;
    }
    setForm(initialForm(existingJob));
    setQuestions(initialQuestions(existingJob));
    setRemoveCover(false);
    setCoverError("");
    setDone(false);
    setError("");
    setKycBlocked(false);
    setOpen(true);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const token = localStorage.getItem("access_token");
    if (!token) {
      router.push("/login");
      return;
    }
    setBusy(true);
    setError("");
    setKycBlocked(false);
    const payload = {
      company_name: form.companyName.trim(),
      title: form.title.trim(),
      role_category: form.role,
      employment_type: form.employmentType,
      workplace_type: form.workplaceType,
      quarter: form.quarter || null,
      description: form.description.trim(),
      salary_min_xaf: form.salaryMin || null,
      salary_max_xaf: form.salaryMax || null,
      closes_at: form.closesOn ? new Date(`${form.closesOn}T23:59:59`).toISOString() : null,
      seniority_level: form.seniority,
      min_experience_years: form.minExperience ? Number(form.minExperience) : null,
      requirements: form.requirements.trim(),
      benefits: form.benefits.trim(),
      skills: form.skills.split(",").map((s) => s.trim()).filter(Boolean),
      screening_questions: questions
        .filter((q) => q.text.trim())
        .map((q) => ({ text: q.text.trim(), kind: q.kind, required: q.required, ideal_answer: q.kind === "YES_NO" ? q.ideal_answer ?? "" : "" })),
      ...(existingJob && removeCover && !cover ? { remove_cover_image: true } : {}),
    };
    try {
      const saved = existingJob
        ? await updateJobPosting(existingJob.id, payload, token, cover?.file)
        : await createJobPosting(payload, token, cover?.file);
      if (!existingJob) {
        setForm(initialForm());
        setQuestions([]);
      }
      setOpen(false);
      setDone(true);
      onSaved?.(saved);
      router.refresh();
    } catch (err) {
      const status = (err as { status?: number } | null)?.status;
      const msg = err instanceof Error ? err.message : t("postFailed");
      setError(msg);
      setKycBlocked(!existingJob && (status === 403 || /kyc/i.test(msg)));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className={fullWidth ? "w-full" : "inline-flex items-center gap-2.5"}>
        {isEdit ? (
          <button
            type="button"
            onClick={openForm}
            className="text-xs font-bold border border-slate-300 bg-white text-slate-700 px-3 py-1 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer"
          >
            {t("editJob")}
          </button>
        ) : (
          <button
            type="button"
            onClick={openForm}
            className={`${
              fullWidth ? "w-full justify-center" : ""
            } inline-flex items-center gap-2 rounded-full border-2 border-slate-900 bg-slate-900 px-4 py-2 text-xs sm:text-sm font-bold text-amber-300 shadow-xs hover:bg-slate-800 hover:border-slate-800 transition-colors cursor-pointer`}
          >
            <IconBriefcase size={15} />
            <span>{t("postJob")}</span>
          </button>
        )}
        {done && (
          <p role="status" className="text-xs font-semibold text-emerald-700">
            ✓ {t(isEdit ? "updatedOk" : "postedOk")}
          </p>
        )}
      </div>

      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="post-job-dialog-title"
          className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
          onClick={(e) => {
            if (e.target === e.currentTarget) setOpen(false);
          }}
        >
          <form
            onSubmit={submit}
            className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 text-slate-900 shadow-2xl flex flex-col gap-4"
          >
            <div className="flex items-center justify-between gap-3 border-b border-slate-200 pb-3.5">
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-900 text-amber-300">
                  <IconBriefcase size={17} />
                </span>
                <div>
                  <h2 id="post-job-dialog-title" className="text-lg font-black tracking-tight text-slate-900">
                    {t(isEdit ? "editJobTitle" : "postJobTitle")}
                  </h2>
                  {!isEdit && (
                    <p className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500">
                      <IconShieldCheck size={12} className="text-emerald-600" />
                      {t("kycRequiredNote")}
                    </p>
                  )}
                </div>
              </div>
              <button
                type="button"
                aria-label={t("cancel")}
                onClick={() => setOpen(false)}
                className="rounded-full p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-800 cursor-pointer"
              >
                <IconX size={18} />
              </button>
            </div>

            <div>
              <span className={labelCls}>{t("coverImageLabel")}</span>
              <div className="aspect-[16/6] w-full overflow-hidden rounded-xl border border-dashed border-slate-300 bg-slate-50">
                {shownCover ? (
                  // eslint-disable-next-line @next/next/no-img-element -- local blob preview or upload from arbitrary storage host
                  <img src={shownCover} alt={t("coverImageLabel")} className="h-full w-full object-cover" />
                ) : (
                  <div className="flex h-full items-center justify-center px-4 text-center text-xs text-slate-400">{t("coverImageHint")}</div>
                )}
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <label className="cursor-pointer rounded-full border border-slate-300 bg-white px-4 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50 focus-within:ring-4 focus-within:ring-amber-500/15">
                  {shownCover ? t("changeCover") : t("uploadCover")}
                  <input type="file" accept={COVER_TYPES.join(",")} onChange={pickCover} className="sr-only" />
                </label>
                {shownCover && (
                  <button
                    type="button"
                    onClick={clearCover}
                    className="rounded-full border border-red-200 px-4 py-1.5 text-xs font-bold text-red-600 hover:bg-red-50 cursor-pointer"
                  >
                    {t("removeCover")}
                  </button>
                )}
              </div>
              {coverError && (
                <p role="alert" className="mt-1.5 text-xs text-red-600">
                  {coverError}
                </p>
              )}
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className={labelCls} htmlFor="job-title">
                  {t("jobTitleLabel")}
                </label>
                <input id="job-title" required maxLength={200} value={form.title} onChange={set("title")} className={inputCls} />
              </div>
              <div>
                <label className={labelCls} htmlFor="job-company">
                  {t("companyNameLabel")}
                </label>
                <input
                  id="job-company"
                  maxLength={150}
                  placeholder={t("companyNamePlaceholder")}
                  value={form.companyName}
                  onChange={set("companyName")}
                  className={inputCls}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <label className={labelCls} htmlFor="job-role">
                  {t("roleLabel")}
                </label>
                <select id="job-role" value={form.role} onChange={set("role")} className={inputCls}>
                  {JOB_ROLE_CATEGORIES.map((role) => (
                    <option key={role} value={role}>
                      {t(`role_${role}`)}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelCls} htmlFor="job-emp-type">
                  {t("employmentTypeLabel")}
                </label>
                <select id="job-emp-type" value={form.employmentType} onChange={set("employmentType")} className={inputCls}>
                  {JOB_EMPLOYMENT_TYPES.map((et) => (
                    <option key={et} value={et}>
                      {t(`empType_${et}`)}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelCls} htmlFor="job-workplace">
                  {t("workplaceTypeLabel")}
                </label>
                <select id="job-workplace" value={form.workplaceType} onChange={set("workplaceType")} className={inputCls}>
                  {JOB_WORKPLACE_TYPES.map((wt) => (
                    <option key={wt} value={wt}>
                      {t(`workplace_${wt}`)}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className={labelCls} htmlFor="job-quarter">
                {t("neighborhoodLabel")}
              </label>
              <select id="job-quarter" value={form.quarter} onChange={set("quarter")} className={inputCls}>
                <option value="">{t("anyNeighborhood")}</option>
                {quarters.map((q) => (
                  <option key={q.id} value={q.id}>
                    {q.village_name ? `${q.village_name} — ${q.name}` : q.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className={labelCls} htmlFor="job-description">
                {t("descriptionLabel")}
              </label>
              <textarea id="job-description" required rows={5} value={form.description} onChange={set("description")} className={inputCls} />
              <p className="mt-1 text-[11px] text-slate-500">{t("formattingHint")}</p>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className={labelCls} htmlFor="job-requirements">
                  {t("requirementsLabel")}
                </label>
                <textarea id="job-requirements" rows={4} value={form.requirements} onChange={set("requirements")} className={inputCls} />
              </div>
              <div>
                <label className={labelCls} htmlFor="job-benefits">
                  {t("benefitsLabel")}
                </label>
                <textarea id="job-benefits" rows={4} value={form.benefits} onChange={set("benefits")} className={inputCls} />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <label className={labelCls} htmlFor="job-seniority">
                  {t("seniorityLabel")}
                </label>
                <select id="job-seniority" value={form.seniority} onChange={set("seniority")} className={inputCls}>
                  <option value="">{t("anySeniority")}</option>
                  {SENIORITY_LEVELS.map((level) => (
                    <option key={level} value={level}>
                      {t(`seniority_${level}`)}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelCls} htmlFor="job-min-exp">
                  {t("minExperienceLabel")}
                </label>
                <input id="job-min-exp" type="number" min={0} max={60} value={form.minExperience} onChange={set("minExperience")} className={inputCls} />
              </div>
              <div>
                <label className={labelCls} htmlFor="job-skills">
                  {t("skillsLabel")}
                </label>
                <input id="job-skills" placeholder={t("skillsPlaceholder")} value={form.skills} onChange={set("skills")} className={inputCls} />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <label className={labelCls} htmlFor="job-salary-min">
                  {t("salaryMinLabel")}
                </label>
                <input id="job-salary-min" type="number" min={0} step={1000} value={form.salaryMin} onChange={set("salaryMin")} className={inputCls} />
              </div>
              <div>
                <label className={labelCls} htmlFor="job-salary-max">
                  {t("salaryMaxLabel")}
                </label>
                <input id="job-salary-max" type="number" min={0} step={1000} value={form.salaryMax} onChange={set("salaryMax")} className={inputCls} />
              </div>
              <div>
                <label className={labelCls} htmlFor="job-closes">
                  {t("closesOnLabel")}
                </label>
                <input
                  id="job-closes"
                  type="date"
                  value={form.closesOn}
                  min={new Date().toISOString().slice(0, 10)}
                  onChange={set("closesOn")}
                  className={inputCls}
                />
              </div>
            </div>

            <fieldset className="rounded-xl border border-slate-200 p-3.5">
              <legend className="px-1.5 text-xs font-bold uppercase tracking-wide text-slate-600">{t("screeningTitle")}</legend>
              <p className="mb-3 text-[11px] text-slate-500">{t("screeningHint")}</p>
              <div className="flex flex-col gap-3">
                {questions.map((q, i) => (
                  <div key={i} className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                    <input
                      aria-label={t("questionLabel", { number: i + 1 })}
                      placeholder={t("questionPlaceholder")}
                      maxLength={300}
                      value={q.text}
                      onChange={(e) => updateQuestion(i, { text: e.target.value })}
                      className={inputCls}
                    />
                    <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-slate-700">
                      <select
                        aria-label={t("questionKindLabel")}
                        value={q.kind}
                        onChange={(e) => updateQuestion(i, { kind: e.target.value as JobScreeningQuestion["kind"], ideal_answer: "" })}
                        className="rounded-lg border border-slate-300 bg-white px-2 py-1"
                      >
                        <option value="YES_NO">{t("kindYesNo")}</option>
                        <option value="TEXT">{t("kindText")}</option>
                      </select>
                      {q.kind === "YES_NO" && (
                        <select
                          aria-label={t("idealAnswerLabel")}
                          value={q.ideal_answer ?? ""}
                          onChange={(e) => updateQuestion(i, { ideal_answer: e.target.value as "yes" | "no" | "" })}
                          className="rounded-lg border border-slate-300 bg-white px-2 py-1"
                        >
                          <option value="">{t("idealAny")}</option>
                          <option value="yes">{t("idealYes")}</option>
                          <option value="no">{t("idealNo")}</option>
                        </select>
                      )}
                      <label className="inline-flex items-center gap-1.5">
                        <input type="checkbox" checked={q.required} onChange={(e) => updateQuestion(i, { required: e.target.checked })} />
                        {t("requiredQuestion")}
                      </label>
                      <button
                        type="button"
                        onClick={() => setQuestions((prev) => prev.filter((_, j) => j !== i))}
                        className="ml-auto font-bold text-red-600 hover:underline cursor-pointer"
                      >
                        {t("removeQuestion")}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
              {questions.length < MAX_QUESTIONS && (
                <button
                  type="button"
                  onClick={() => setQuestions((prev) => [...prev, { text: "", kind: "YES_NO", required: true, ideal_answer: "" }])}
                  className="mt-3 rounded-full border border-slate-300 bg-white px-4 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  + {t("addQuestion")}
                </button>
              )}
            </fieldset>

            {error && (
              <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700">
                <p>{error}</p>
                {kycBlocked && (
                  <Link
                    href="/kyc"
                    className="mt-2 inline-flex items-center gap-1 rounded-full bg-slate-900 px-3.5 py-1 text-xs font-bold text-amber-300 hover:bg-slate-800"
                  >
                    {t("completeKycCta")}
                  </Link>
                )}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 border-t border-slate-100 pt-3">
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded-full border border-slate-300 px-5 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                {t("cancel")}
              </button>
              <button
                type="submit"
                disabled={busy}
                className="rounded-full bg-slate-900 px-6 py-2 text-sm font-bold text-amber-300 hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
              >
                {busy ? t(isEdit ? "savingChanges" : "publishing") : t(isEdit ? "saveChanges" : "publish")}
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
