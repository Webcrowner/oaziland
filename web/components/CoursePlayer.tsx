"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslations, useLocale } from "next-intl";
import { Link } from "@/i18n/navigation";
import {
  getMyEnrollments, getCourseOutline, completeCourseLesson, submitCourseQuiz, submitCourseAssignment, openMySubmission,
  type CourseOutline, type CourseOutlineLesson, type QuizResult, type TrainingEnrollmentItem,
} from "@/lib/api";

import LessonVideo from "@/components/LessonVideo";
import LessonText from "@/components/LessonText";
import CourseDiscussions from "@/components/CourseDiscussions";
import PeerReviewPanel from "@/components/PeerReviewPanel";
import { loginHref } from "@/lib/authRedirect";
import { relativeTime } from "@/lib/relativeTime";

const KIND_STYLE: Record<CourseOutlineLesson["kind"], { badge: string; icon: string }> = {
  VIDEO: { badge: "bg-indigo-50 text-indigo-700 ring-indigo-200/70", icon: "▶" },
  TEXT: { badge: "bg-sky-50 text-sky-700 ring-sky-200/70", icon: "¶" },
  PDF: { badge: "bg-rose-50 text-rose-700 ring-rose-200/70", icon: "📄" },
  QUIZ: { badge: "bg-amber-50 text-amber-800 ring-amber-200/70", icon: "✦" },
  ASSIGNMENT: { badge: "bg-violet-50 text-violet-700 ring-violet-200/70", icon: "↑" },
};

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function CoursePlayer({ programId }: { programId: string }) {
  const t = useTranslations("CoursePlayer");
  const locale = useLocale();
  const [state, setState] = useState<"loading" | "signin" | "notenrolled" | "unpaid" | "error" | "ready">("loading");
  const [enrollment, setEnrollment] = useState<TrainingEnrollmentItem | null>(null);
  const [outline, setOutline] = useState<CourseOutline | null>(null);
  const [lessonId, setLessonId] = useState<string | null>(null);
  const [answers, setAnswers] = useState<Record<string, string[]>>({});
  const [result, setResult] = useState<QuizResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [pdf, setPdf] = useState<File | null>(null);
  const [pdfError, setPdfError] = useState("");
  const [quizError, setQuizError] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const [collapsedModules, setCollapsedModules] = useState<Record<string, boolean>>({});
  const articleRef = useRef<HTMLElement>(null);
  const completedRef = useRef<HTMLDivElement>(null);
  const lastStatus = useRef<string | null>(null);

  /** The server's own explanation (e.g. "This assignment has already been approved."); a plain message when the
   * connection failed or the server gave no reason. */
  const friendlyError = useCallback((err: unknown) => {
    if (err instanceof TypeError) return t("connectionFailed"); // fetch() couldn't reach the server
    const message = err instanceof Error ? err.message : "";
    return !message || /^(Request failed|Could not open the file) \(\d+\)$/.test(message) ? t("actionFailed") : message;
  }, [t]);

  const lessons = useMemo(() => outline?.modules.flatMap((m) => m.lessons) ?? [], [outline]);
  const lesson: CourseOutlineLesson | undefined = lessons.find((l) => l.id === lessonId) ?? lessons[0];

  // Finishing the last lesson completes the course: bring the congratulations (and certificate) into view, since the
  // learner is usually at the bottom of the lesson. Opening an already-finished course doesn't scroll.
  const status = outline?.status ?? null;
  useEffect(() => {
    const previous = lastStatus.current;
    lastStatus.current = status;
    if (previous && previous !== "COMPLETED" && status === "COMPLETED") {
      window.requestAnimationFrame(() => {
        completedRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
        completedRef.current?.focus({ preventScroll: true });
      });
    }
  }, [status]);

  const refresh = useCallback(async (enrollmentId: string, token: string, pickFirstOpen = false) => {
    const data = await getCourseOutline(enrollmentId, token);
    setOutline(data);
    if (pickFirstOpen) {
      const all = data.modules.flatMap((m) => m.lessons);
      setLessonId((all.find((l) => !l.completed) ?? all[0])?.id ?? null);
    }
    return data;
  }, []);

  useEffect(() => {
    const token = localStorage.getItem("access_token");
    if (!token) {
      void Promise.resolve().then(() => setState("signin"));
      return;
    }
    getMyEnrollments(token)
      .then(async (data) => {
        const mine = data.results.find((e) => e.program === programId && e.status !== "DROPPED");
        if (!mine) return setState("notenrolled");
        if (mine.status === "PAYMENT_PENDING") return setState("unpaid");
        setEnrollment(mine);
        await refresh(mine.id, token, true);
        setState("ready");
      })
      .catch(() => setState("error"));
  }, [programId, refresh]);

  function select(id: string, scroll = false) {
    setLessonId(id);
    setAnswers({});
    setResult(null);
    setError("");
    setPdf(null);
    setPdfError("");
    setQuizError("");
    setMenuOpen(false);
    // From the Previous/Next buttons at the bottom: bring the new lesson's title into view.
    if (scroll) window.requestAnimationFrame(() => articleRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  }

  async function submitAssignment() {
    const token = localStorage.getItem("access_token");
    if (!token || !enrollment || !lesson || !pdf) return;
    if (pdf.type !== "application/pdf") return setPdfError(t("pdfOnly"));
    setBusy(true);
    setPdfError("");
    try {
      await submitCourseAssignment(enrollment.id, lesson.id, pdf, token);
      setPdf(null);
      await refresh(enrollment.id, token);
    } catch (err) {
      setPdfError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  async function viewSubmission() {
    const token = localStorage.getItem("access_token");
    if (!token || !enrollment || !lesson) return;
    try {
      await openMySubmission(enrollment.id, lesson.id, token);
    } catch (err) {
      setError(friendlyError(err));
    }
  }

  async function markComplete(advance = true) {
    const token = localStorage.getItem("access_token");
    if (!token || !enrollment || !lesson) return;
    setBusy(true);
    setError("");
    try {
      await completeCourseLesson(enrollment.id, lesson.id, token);
      const data = await refresh(enrollment.id, token);
      const all = data.modules.flatMap((m) => m.lessons);
      const next = all[all.findIndex((l) => l.id === lesson.id) + 1];
      if (advance && next && data.status !== "COMPLETED") select(next.id, true);
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  // Fired when the learner has watched the whole video; stays on the lesson so they see it was recorded.
  function videoFinished() {
    if (lesson && !lesson.completed && !busy && !finished) void markComplete(false);
  }

  const lessonIndex = lesson ? lessons.findIndex((l) => l.id === lesson.id) : -1;
  const nextLesson = lessonIndex >= 0 ? lessons[lessonIndex + 1] : undefined;
  const previousLesson = lessonIndex > 0 ? lessons[lessonIndex - 1] : undefined;
  // Next is the main action once this lesson is done (or, for an assignment, handed in and waiting for review).
  const lessonDone = Boolean(lesson?.completed || (lesson?.kind === "ASSIGNMENT" && lesson.submission));

  async function submitQuiz() {
    const token = localStorage.getItem("access_token");
    if (!token || !enrollment || !lesson) return;
    setBusy(true);
    setError("");
    setQuizError("");
    try {
      setResult(await submitCourseQuiz(enrollment.id, lesson.id, answers, token));
    } catch (err) {
      // e.g. out of attempts: the server explains, and the refreshed outline shows when the quiz reopens.
      setQuizError(friendlyError(err));
    } finally {
      await refresh(enrollment.id, token).catch(() => undefined);
      setBusy(false);
    }
  }

  function toggle(questionId: string, choiceId: string, multiple: boolean) {
    setAnswers((prev) => {
      const current = prev[questionId] ?? [];
      if (!multiple) return { ...prev, [questionId]: [choiceId] };
      return { ...prev, [questionId]: current.includes(choiceId) ? current.filter((c) => c !== choiceId) : [...current, choiceId] };
    });
  }

  function typeAnswer(questionId: string, value: string) {
    setAnswers((prev) => ({ ...prev, [questionId]: [value] }));
  }

  if (state === "loading") {
    return (
      <div className="animate-pulse space-y-6" aria-busy="true" aria-label={t("loading")}>
        <div className="h-32 rounded-2xl bg-slate-200/80" />
        <div className="grid gap-6 md:grid-cols-[20rem_1fr]">
          <div className="space-y-3 rounded-2xl border border-slate-200/80 bg-white p-4">
            <div className="h-4 w-32 rounded bg-slate-200" />
            <div className="h-9 rounded-lg bg-slate-100" />
            <div className="h-9 rounded-lg bg-slate-100" />
            <div className="h-9 rounded-lg bg-slate-100" />
          </div>
          <div className="space-y-4 rounded-2xl border border-slate-200/80 bg-white p-8">
            <div className="h-4 w-20 rounded-full bg-amber-100" />
            <div className="h-7 w-2/3 rounded bg-slate-200" />
            <div className="h-64 rounded-xl bg-slate-100" />
          </div>
        </div>
      </div>
    );
  }
  if (state === "signin") {
    return (
      <div className="mx-auto mt-10 max-w-md rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--navy)]/10 text-xl text-[var(--navy)]" aria-hidden>🔒</div>
        <p className="mb-5 text-slate-700">{t("signIn")}</p>
        <Link href={loginHref(`/trainings/${programId}/learn`)} className="inline-block rounded-xl bg-[var(--navy)] px-6 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-[#25396a]">
          {t("signInButton")}
        </Link>
      </div>
    );
  }
  if (state === "error") {
    return (
      <div role="alert" className="mx-auto mt-10 max-w-md rounded-2xl border border-red-200 bg-red-50/70 p-8 text-center text-red-700">
        <p className="font-medium">{t("loadFailed")}</p>
      </div>
    );
  }
  if (state === "notenrolled" || state === "unpaid") {
    return (
      <div className="mx-auto mt-10 max-w-md rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-50 text-xl text-amber-600" aria-hidden>🎓</div>
        <p className="mb-5 text-slate-700">{state === "unpaid" ? t("notPaid") : t("notEnrolled")}</p>
        <Link href={`/trainings/${programId}`} className="inline-block rounded-xl bg-[var(--navy)] px-6 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-[#25396a]">{t("goToCoursePage")}</Link>
      </div>
    );
  }
  if (!outline) return null;

  const finished = outline.status === "COMPLETED";
  const quizReady = lesson?.questions?.length && lesson.questions.every((q) => (answers[q.id] ?? []).some((a) => a.trim() !== ""));
  // A passed quiz shows the learner's passing attempt with the answers; otherwise the latest graded attempt (if any).
  const review = lesson?.kind === "QUIZ" && !result ? lesson.review ?? null : null;
  const graded = result ?? review;
  const shownAnswers = review ? review.answers : answers;
  const attemptsLeft = lesson?.attempts_left ?? 0;
  const retryAt = lesson?.retry_at ? new Date(lesson.retry_at).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" }) : "";
  const videoLink = lesson?.kind === "VIDEO" ? lesson.video_file_url || lesson.video_url : "";

  return (
    <div className="space-y-6">
      <section className="hero-gradient relative overflow-hidden rounded-2xl px-6 py-5 text-white shadow-md md:px-8 md:py-6">
        {enrollment?.program_detail?.cover_image_url && (
          <>
            {/* eslint-disable-next-line @next/next/no-img-element -- uploads from arbitrary storage hosts */}
            <img src={enrollment.program_detail.cover_image_url} alt="" className="absolute inset-0 h-full w-full object-cover" />
            <span className="absolute inset-0 bg-gradient-to-r from-slate-950/95 via-slate-950/80 to-slate-950/50" aria-hidden />
          </>
        )}
        <div className="relative flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <Link href="/my-learning" className="inline-flex items-center gap-1 font-semibold text-amber-300 transition hover:text-amber-200 hover:underline">
                {t("back")}
              </Link>
              {lessons.length > 0 && lessonIndex >= 0 && (
                <span className="rounded-full bg-white/10 px-2.5 py-0.5 font-medium text-slate-200 backdrop-blur-sm">
                  {t("lessonPosition", { current: lessonIndex + 1, total: lessons.length })}
                </span>
              )}
            </div>
            <h1 className="mt-2 font-[family-name:var(--font-display)] text-xl font-bold tracking-tight md:text-2xl">
              {outline.program.title}
            </h1>
          </div>

          {outline.progress.total > 0 && (
            <div className="flex shrink-0 items-center gap-4 rounded-xl bg-white/10 px-4 py-3 backdrop-blur-sm md:min-w-[15rem]">
              <div className="relative flex h-11 w-11 shrink-0 items-center justify-center">
                <svg className="h-11 w-11 -rotate-90" viewBox="0 0 36 36" aria-hidden>
                  <circle cx="18" cy="18" r="15.5" fill="none" stroke="rgba(255,255,255,0.18)" strokeWidth="3" />
                  <circle
                    cx="18"
                    cy="18"
                    r="15.5"
                    fill="none"
                    stroke="#34d399"
                    strokeWidth="3"
                    strokeLinecap="round"
                    strokeDasharray={`${outline.progress.percent}, 100`}
                  />
                </svg>
                <span className="absolute text-[11px] font-bold text-white">{outline.progress.percent}%</span>
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-medium text-slate-200">
                  {t("progress", { done: outline.progress.done, total: outline.progress.total })}
                </p>
                <div
                  className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-white/20"
                  role="progressbar"
                  aria-label={t("progressBarLabel", { title: outline.program.title })}
                  aria-valuetext={t("progress", { done: outline.progress.done, total: outline.progress.total })}
                  aria-valuenow={outline.progress.percent}
                  aria-valuemin={0}
                  aria-valuemax={100}
                >
                  <div className="h-full rounded-full bg-gradient-to-r from-emerald-400 to-emerald-500 transition-all duration-500" style={{ width: `${outline.progress.percent}%` }} />
                </div>
              </div>
            </div>
          )}
        </div>
      </section>

      {finished && (
        <div ref={completedRef} tabIndex={-1} role="status" className="mb-6 scroll-mt-24 rounded-2xl border border-emerald-200 bg-emerald-50 p-5 text-emerald-900 outline-none focus-visible:ring-2 focus-visible:ring-emerald-400">
          <p className="font-bold">{t("courseCompleted")}</p>
          {outline.certificate_code ? (
            <Link href={`/certificates/${outline.certificate_code}`} className="mt-2 inline-block rounded-xl bg-amber-500 px-4 py-2 text-sm font-bold text-white hover:bg-amber-600">
              🏅 {t("viewCertificate")}
            </Link>
          ) : (
            outline.certificate_issued_at && <p className="mt-1 text-sm">🏅 {t("certificateIssued")}</p>
          )}
          <Link href={`/trainings/${programId}#reviews`} className="ml-3 mt-2 inline-block text-sm font-semibold text-emerald-900 underline">★ {t("rateCourse")}</Link>
        </div>
      )}

      {!finished && outline.overdue_modules > 0 && (
        <p role="status" className="mb-6 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">⏰ {t("behindBanner", { count: outline.overdue_modules })}</p>
      )}

      {lessons.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          {enrollment?.program_detail?.description && (
            <p className="whitespace-pre-line text-slate-700">{enrollment.program_detail.description}</p>
          )}
          <ul className="mt-4 space-y-1.5 text-sm text-slate-600">
            {enrollment?.program_detail?.provider_name && <li>👤 {t("trainer", { name: enrollment.program_detail.provider_name })}</li>}
            {enrollment?.program_detail?.starts_at && (
              <li>📅 {new Date(enrollment.program_detail.starts_at).toLocaleString(locale, { dateStyle: "full", timeStyle: "short" })}</li>
            )}
            {enrollment?.program_detail?.location && <li>📍 {enrollment.program_detail.location}</li>}
          </ul>
          {!finished && (
            <p className="mt-5 rounded-xl bg-sky-50 p-4 text-sm text-sky-900">
              {t("trainerConfirms")}
              {enrollment?.program_detail?.issues_certification && ` ${t("certificateAfterConfirmation")}`}
            </p>
          )}
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[20rem_1fr]">
          <div className="lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] lg:self-start">
          {/* Phones: the lesson list folds into one bar above the lesson, so it doesn't push the lesson off screen. */}
          <button
            type="button"
            onClick={() => setMenuOpen((open) => !open)}
            aria-expanded={menuOpen}
            aria-controls="course-contents"
            className="flex w-full items-center gap-3 rounded-2xl border border-slate-200/90 bg-white px-4 py-3 text-left text-sm shadow-sm transition hover:border-slate-300 lg:hidden"
          >
            <span className="flex-1">
              <span className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500">{t("courseContents")}</span>
              <span className="block font-semibold text-slate-900">{t("lessonPosition", { current: lessonIndex + 1, total: lessons.length })}</span>
            </span>
            <span className={`text-slate-400 transition-transform ${menuOpen ? "rotate-180" : ""}`} aria-hidden>▾</span>
          </button>
          <nav
            id="course-contents"
            aria-label={t("courseContents")}
            className={`${menuOpen ? "mt-2 block" : "hidden"} max-h-[70vh] space-y-3 overflow-y-auto rounded-2xl border border-slate-200/90 bg-white p-3 text-sm shadow-sm lg:mt-0 lg:block lg:max-h-[calc(100vh-2rem)]`}
          >
            {outline.modules.map((m, mi) => {
              const modDone = m.lessons.filter((l) => l.completed).length;
              const modPct = m.lessons.length > 0 ? Math.round((modDone / m.lessons.length) * 100) : 0;
              const isCollapsed = Boolean(collapsedModules[m.id]);
              return (
                <div key={m.id} className="rounded-2xl border border-slate-200/80 bg-slate-50/55 p-2.5">
                  <button
                    type="button"
                    onClick={() => setCollapsedModules((prev) => ({ ...prev, [m.id]: !prev[m.id] }))}
                    aria-expanded={!isCollapsed}
                    className="flex w-full items-center gap-2.5 rounded-xl px-1.5 py-1.5 text-left transition hover:bg-white/80"
                  >
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-[var(--navy)] text-[11px] font-bold text-white shadow-2xs">
                      {mi + 1}
                    </span>
                    <div className="min-w-0 flex-1">
                      <span className="block truncate text-xs font-extrabold tracking-wide text-slate-800">{m.title}</span>
                      <div className="mt-1 flex items-center gap-2">
                        <div className="h-1 flex-1 overflow-hidden rounded-full bg-slate-200">
                          <div className="h-full rounded-full bg-emerald-500 transition-all duration-300" style={{ width: `${modPct}%` }} />
                        </div>
                        <span className="text-[10px] font-bold text-slate-500">{modDone}/{m.lessons.length}</span>
                      </div>
                    </div>
                    <span className={`text-xs text-slate-400 transition-transform ${isCollapsed ? "-rotate-90" : ""}`} aria-hidden>▾</span>
                  </button>
                  {m.due_at && modDone < m.lessons.length && (
                    <p className={`mt-1 mb-1 px-2 text-[11px] ${m.overdue ? "font-semibold text-amber-700" : "text-slate-500"}`}>
                      {m.overdue
                        ? t("behindPace", { date: new Date(m.due_at).toLocaleDateString(locale, { dateStyle: "medium" }) })
                        : t("suggestedBy", { date: new Date(m.due_at).toLocaleDateString(locale, { dateStyle: "medium" }) })}
                    </p>
                  )}
                  {!isCollapsed && (
                    <ul className="mt-2 space-y-1">
                      {m.lessons.map((l) => {
                        const active = l.id === lesson?.id;
                        const kindStyle = KIND_STYLE[l.kind];
                        return (
                          <li key={l.id}>
                            <button
                              onClick={() => select(l.id, menuOpen)}
                              aria-current={active}
                              className={`flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition ${
                                active
                                  ? "bg-[var(--navy)] font-semibold text-white shadow-sm"
                                  : "text-slate-700 hover:bg-white"
                              }`}
                            >
                              <span
                                className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] transition ${
                                  l.completed
                                    ? "bg-emerald-500 text-white"
                                    : active
                                      ? "border-2 border-amber-300 text-transparent"
                                      : "border border-slate-300 bg-white text-transparent"
                                }`}
                                aria-hidden
                              >
                                ✓
                              </span>
                              <span className="min-w-0 flex-1 text-[13px] leading-snug">{l.title}</span>
                              <span
                                title={t(`kind${l.kind}`)}
                                className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-[11px] ${
                                  active ? "bg-white/15 text-amber-200" : `${kindStyle.badge} ring-1`
                                }`}
                                aria-hidden
                              >
                                {kindStyle.icon}
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              );
            })}
          </nav>
          </div>

          {lesson && (
            <article ref={articleRef} className="scroll-mt-24 rounded-2xl border border-slate-200/90 bg-white p-6 shadow-sm md:p-8">
              <div className="mb-5 border-b border-slate-100 pb-4">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider ring-1 ${KIND_STYLE[lesson.kind].badge}`}>
                    <span aria-hidden>{KIND_STYLE[lesson.kind].icon}</span>
                    {t(`kind${lesson.kind}`)}
                  </span>
                  {lessonIndex >= 0 && (
                    <span className="text-xs font-medium text-slate-400">
                      {t("lessonPosition", { current: lessonIndex + 1, total: lessons.length })}
                    </span>
                  )}
                  {lesson.kind === "TEXT" && lesson.content_text && (
                    <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-500">
                      ~{Math.max(1, Math.round(lesson.content_text.trim().split(/\s+/).length / 180))} min
                    </span>
                  )}
                </div>
                <h2 className="mt-2 font-[family-name:var(--font-display)] text-2xl font-bold tracking-tight text-slate-900 md:text-[1.7rem]">{lesson.title}</h2>
              </div>

              {lesson.kind === "TEXT" && (
                <div className="max-w-prose">
                  <LessonText text={lesson.content_text} />
                </div>
              )}

              {lesson.kind === "VIDEO" && (
                <>
                  <div className="overflow-hidden rounded-2xl bg-slate-950 p-1 shadow-xl ring-1 ring-slate-900/10">
                    <LessonVideo title={lesson.title} fileUrl={lesson.video_file_url} url={lesson.video_url} completed={lesson.completed} onEnded={videoFinished} />
                  </div>
                  {videoLink && (
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-slate-50 px-3.5 py-2 text-xs text-slate-600">
                      <span className="font-medium text-slate-500">{t("videoSource")}</span>
                      <a href={videoLink} target="_blank" rel="noopener noreferrer" className="max-w-full truncate font-semibold text-[var(--navy)] hover:underline">
                        {videoLink} ↗
                      </a>
                    </div>
                  )}
                  {lesson.content_text && (
                    <div className="mt-6 max-w-prose">
                      <LessonText text={lesson.content_text} />
                    </div>
                  )}
                </>
              )}

              {lesson.kind === "PDF" && (
                <>
                  {lesson.content_text && (
                    <div className="mb-5 max-w-prose">
                      <LessonText text={lesson.content_text} />
                    </div>
                  )}
                  {/* Phone browsers don't reliably show a PDF inside the page: they get a button to their PDF viewer. */}
                  <a
                    href={lesson.pdf_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center gap-4 rounded-xl border border-slate-200 bg-slate-50 p-4 transition hover:bg-slate-100 md:hidden"
                  >
                    <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-rose-50 text-2xl" aria-hidden>📄</span>
                    <span className="flex-1">
                      <span className="block font-bold text-[var(--navy)]">{t("openPdfMobile")}</span>
                      <span className="block text-xs text-slate-500">{t("openPdfMobileHint")}</span>
                    </span>
                  </a>
                  <div className="hidden overflow-hidden rounded-2xl border border-slate-200 shadow-sm md:block">
                    <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-4 py-2.5 text-xs">
                      <span className="font-semibold text-slate-700">📄 {lesson.title}</span>
                      <a href={lesson.pdf_url} target="_blank" rel="noopener noreferrer" className="font-semibold text-[var(--navy)] hover:underline">
                        {t("openPdf")} ↗
                      </a>
                    </div>
                    <iframe src={lesson.pdf_url} title={lesson.title} className="h-[36rem] w-full bg-slate-100" />
                  </div>
                </>
              )}

              {lesson.kind === "QUIZ" && !lesson.questions?.length && (
                <p role="status" className="rounded-xl border border-sky-200 bg-sky-50 p-4 text-sm text-sky-900">⏳ {t("quizBeingPrepared")}</p>
              )}

              {lesson.kind === "QUIZ" && !!lesson.questions?.length && (
                <div>
                  <p className="mb-5 inline-block rounded-full bg-slate-100 px-3 py-1 text-sm text-slate-600">
                    {t("passMark", { mark: lesson.pass_mark_percent ?? 0 })}
                    {lesson.best_score_percent != null && ` · ${t("bestScore", { score: lesson.best_score_percent })}`}
                    {!lesson.review && ` · ${t("attemptsRule", { count: lesson.attempts_per_window ?? 3 })}`}
                  </p>
                  {review && (
                    <div role="status" className="mb-5 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
                      <p className="text-lg font-bold">{t("score", { score: review.score_percent })}</p>
                      <p>{t("quizReview")}</p>
                    </div>
                  )}
                  {result && (
                    <div role="status" className={`mb-5 rounded-xl border p-4 text-sm ${result.passed ? "border-emerald-200 bg-emerald-50 text-emerald-900" : "border-amber-200 bg-amber-50 text-amber-900"}`}>
                      <p className="text-lg font-bold">{t("score", { score: result.score_percent })}</p>
                      <p>{result.passed ? t("passed") : t("failedHidden")}</p>
                      {!result.passed && (
                        <p className="mt-1 font-semibold">
                          {result.attempts_left > 0
                            ? t("attemptsLeft", { count: result.attempts_left })
                            : t("noAttemptsLeft", { date: retryAt })}
                        </p>
                      )}
                    </div>
                  )}
                  {!result && !review && attemptsLeft === 0 && retryAt && (
                    <p role="status" className="mb-5 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm font-semibold text-amber-900">
                      ⏳ {t("noAttemptsLeft", { date: retryAt })}
                    </p>
                  )}
                  <ol className="space-y-6">
                    {(lesson.questions ?? []).map((q, index) => {
                      const gradedQuestion = graded?.results.find((r) => r.question === q.id);
                      return (
                        <li key={q.id} className="rounded-xl border border-slate-200 p-4">
                          <fieldset disabled={!!graded || attemptsLeft === 0}>
                            <legend className="mb-1 font-semibold text-slate-900">{index + 1}. {q.text}</legend>
                            <p className="mb-3 text-xs text-slate-500">{q.kind === "NUMBER" ? t("typeNumber") : q.kind === "SHORT_TEXT" ? t("typeAnswer") : q.multiple ? t("chooseAll") : t("chooseOne")}</p>
                            {q.kind !== "CHOICE" && (
                              <input
                                type="text" inputMode={q.kind === "NUMBER" ? "decimal" : "text"} maxLength={200} autoComplete="off"
                                value={shownAnswers[q.id]?.[0] ?? ""} onChange={(e) => typeAnswer(q.id, e.target.value)}
                                aria-label={t("yourAnswer")} placeholder={t("yourAnswer")}
                                className={`w-full max-w-sm rounded-lg border px-3 py-2.5 text-sm ${gradedQuestion?.correct_answers ? (gradedQuestion.correct ? "border-emerald-300 bg-emerald-50" : "border-red-300 bg-red-50") : "border-slate-300"}`}
                              />
                            )}
                            {q.kind !== "CHOICE" && gradedQuestion?.correct_answers && !gradedQuestion.correct && (
                              <p className="mt-2 text-sm text-slate-700">
                                {t("acceptedAnswers")}: <span className="font-semibold">{gradedQuestion.correct_answers.join(" · ")}</span>
                                {gradedQuestion.tolerance && Number(gradedQuestion.tolerance) > 0 ? ` (± ${gradedQuestion.tolerance})` : ""}
                              </p>
                            )}
                            {q.choices.map((c) => {
                              const checked = (shownAnswers[q.id] ?? []).includes(c.id);
                              const isRight = gradedQuestion?.correct_choices?.includes(c.id);
                              const revealed = Boolean(gradedQuestion?.correct_choices);
                              return (
                                <label key={c.id} className={`mb-2 flex cursor-pointer items-center gap-3 rounded-lg border px-3 py-2.5 text-sm transition ${revealed ? (isRight ? "border-emerald-300 bg-emerald-50" : checked ? "border-red-300 bg-red-50" : "border-slate-200") : checked ? "border-[var(--navy)] bg-[var(--navy)]/[0.05]" : "border-slate-200 hover:bg-slate-50"}`}>
                                  <input type={q.multiple ? "checkbox" : "radio"} name={q.id} checked={checked} onChange={() => toggle(q.id, c.id, q.multiple)} className="h-4 w-4 accent-[var(--navy)]" />
                                  {c.text}
                                </label>
                              );
                            })}
                          </fieldset>
                          {gradedQuestion && (
                            <p className={`mt-2 text-sm ${gradedQuestion.correct ? "text-emerald-700" : "text-red-600"}`}>
                              {gradedQuestion.correct ? `✓ ${t("correct")}` : `✗ ${t("incorrect")}`}
                              {gradedQuestion.explanation && <span className="text-slate-700"> — {gradedQuestion.explanation}</span>}
                            </p>
                          )}
                        </li>
                      );
                    })}
                  </ol>
                  <div className="mt-6 flex flex-wrap items-center gap-3">
                    {result ? (
                      !result.passed && result.attempts_left > 0 && (
                        <button onClick={() => { setResult(null); setAnswers({}); }} className="rounded-xl bg-[var(--navy)] px-5 py-2.5 text-sm font-bold text-white hover:bg-[#25396a]">
                          {t("tryAgain")}
                        </button>
                      )
                    ) : (
                      !review && attemptsLeft > 0 && (
                        <button onClick={submitQuiz} disabled={busy || !quizReady} className="rounded-xl bg-[var(--navy)] px-5 py-2.5 text-sm font-bold text-white transition hover:bg-[#25396a] disabled:opacity-50">
                          {t("submitQuiz")}
                        </button>
                      )
                    )}
                    {!graded && attemptsLeft > 0 && !quizReady && <span className="text-xs text-slate-500">{t("answerAll")}</span>}
                  </div>
                  {quizError && <p role="alert" className="mt-3 text-sm text-red-600">{quizError}</p>}
                </div>
              )}

              {lesson.kind === "ASSIGNMENT" && (
                <div>
                  {lesson.content_text && <LessonText text={lesson.content_text} className="mb-4" />}
                  <p className="mb-4 text-sm text-slate-600">{t("assignmentHint")}</p>
                  {lesson.submission && (
                    <div
                      role="status"
                      className={`mb-4 rounded-xl border p-4 text-sm ${lesson.submission.status === "APPROVED" ? "border-emerald-200 bg-emerald-50 text-emerald-900" : lesson.submission.status === "CHANGES_REQUESTED" ? "border-amber-200 bg-amber-50 text-amber-900" : "border-sky-200 bg-sky-50 text-sky-900"}`}
                    >
                      <p className="font-semibold">{t(`submission${lesson.submission.status}`)}</p>
                      {lesson.submission.status === "SUBMITTED" && (
                        <p className="mt-1">
                          {t("submittedWhen", { when: relativeTime(lesson.submission.submitted_at, locale) })}{" "}
                          {outline.typical_review_hours
                            ? t("typicalReview", {
                                duration: outline.typical_review_hours <= 36
                                  ? t("hoursCount", { count: outline.typical_review_hours })
                                  : t("daysCount", { count: Math.round(outline.typical_review_hours / 24) }),
                              })
                            : t("reviewByHand")}
                        </p>
                      )}
                      {lesson.submission.status === "SUBMITTED" && lesson.peer_review && (
                        <p className="mt-1">{t("peerProgress", { done: lesson.submission.peer_reviews_received ?? 0, required: lesson.peer?.required ?? 2 })}</p>
                      )}
                      {lesson.submission.feedback && (
                        <p className="mt-1 whitespace-pre-line"><span className="font-medium">{lesson.peer_review ? t("classmateFeedback") : t("reviewerFeedback")}:</span> {lesson.submission.feedback}</p>
                      )}
                      <button onClick={viewSubmission} className="mt-2 font-medium underline">{t("viewMySubmission")}</button>
                    </div>
                  )}
                  {lesson.submission?.status !== "APPROVED" && !finished && (
                    <div className="rounded-2xl border-2 border-dashed border-slate-300 bg-slate-50/70 p-5 transition hover:border-slate-400">
                      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                        <label className="flex cursor-pointer items-center gap-3">
                          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white text-lg shadow-xs ring-1 ring-slate-200" aria-hidden>
                            📎
                          </span>
                          <span className="min-w-0">
                            <span className="block text-sm font-semibold text-slate-800">
                              {pdf ? pdf.name : t("choosePdf")}
                            </span>
                            <span className="block text-xs text-slate-500">
                              {pdf ? formatFileSize(pdf.size) : "PDF"}
                            </span>
                          </span>
                          <input
                            type="file"
                            accept="application/pdf"
                            aria-label={t("choosePdf")}
                            onChange={(e) => { setPdf(e.target.files?.[0] ?? null); setPdfError(""); }}
                            className="sr-only"
                          />
                        </label>
                        <div className="flex items-center gap-2">
                          {pdf && (
                            <button
                              type="button"
                              onClick={() => { setPdf(null); setPdfError(""); }}
                              className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 transition hover:bg-slate-100"
                            >
                              ✕
                            </button>
                          )}
                          <button
                            onClick={submitAssignment}
                            disabled={busy || !pdf}
                            className="rounded-xl bg-[var(--navy)] px-5 py-2.5 text-sm font-bold text-white shadow-xs transition hover:bg-[#25396a] disabled:opacity-50"
                          >
                            {busy ? t("submitting") : lesson.submission ? t("resubmitPdf") : t("submitPdf")}
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                  {pdfError && <p role="alert" className="mt-2 text-sm text-red-600">{pdfError}</p>}
                  {lesson.peer_review && enrollment && !finished && (
                    <PeerReviewPanel
                      key={`${lesson.id}:${lesson.submission?.submitted_at ?? "none"}`}
                      enrollmentId={enrollment.id} lessonId={lesson.id} handedIn={Boolean(lesson.submission)}
                      required={lesson.peer?.required ?? 2} given={lesson.peer?.given ?? 0}
                      onReviewed={() => { const token = localStorage.getItem("access_token"); if (token) void refresh(enrollment.id, token).catch(() => undefined); }}
                    />
                  )}
                </div>
              )}

              {lesson.kind !== "QUIZ" && lesson.kind !== "ASSIGNMENT" && (
                <div className="mt-8 flex flex-wrap items-center gap-4 border-t border-slate-100 pt-6">
                  {lesson.completed ? (
                    <p className="inline-flex items-center gap-2 rounded-full bg-emerald-50 px-3 py-1.5 text-sm font-semibold text-emerald-700">✓ {t("lessonDone")}</p>
                  ) : (
                    !finished && (
                      <button onClick={() => markComplete()} disabled={busy} className="rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-bold text-white transition hover:bg-emerald-700 disabled:opacity-50">
                        {t("markCompleteNext")}
                      </button>
                    )
                  )}
                </div>
              )}
              {error && <p role="alert" className="mt-3 text-sm text-red-600">{error}</p>}

              {(previousLesson || nextLesson) && (
                <nav aria-label={t("lessonNavigation")} className="mt-8 flex flex-wrap items-stretch justify-between gap-3 border-t border-slate-100 pt-6">
                  {previousLesson ? (
                    <button onClick={() => select(previousLesson.id, true)} className="flex max-w-[48%] flex-col items-start rounded-xl border border-slate-300 px-4 py-2.5 text-left text-sm transition hover:bg-slate-50">
                      <span className="font-bold text-slate-700">{t("previousLesson")}</span>
                      <span className="line-clamp-1 text-xs text-slate-500">{previousLesson.title}</span>
                    </button>
                  ) : <span />}
                  {nextLesson && (
                    <button
                      onClick={() => select(nextLesson.id, true)}
                      className={`ml-auto flex max-w-[48%] flex-col items-end rounded-xl px-4 py-2.5 text-right text-sm transition ${lessonDone ? "bg-[var(--navy)] text-white hover:bg-[#25396a]" : "border border-slate-300 text-slate-700 hover:bg-slate-50"}`}
                    >
                      <span className="font-bold">{t("nextLesson")}</span>
                      <span className={`line-clamp-1 text-xs ${lessonDone ? "text-slate-200" : "text-slate-500"}`}>{nextLesson.title}</span>
                    </button>
                  )}
                </nav>
              )}
            </article>
          )}
        </div>
      )}

      <div className="pt-2">
        <CourseDiscussions programId={programId} lessons={lessons} currentLesson={lesson} />
      </div>
    </div>
  );
}
