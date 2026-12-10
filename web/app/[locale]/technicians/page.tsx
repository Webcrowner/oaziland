"use client";
import { useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { listTechnicianDirectory, type TechnicianDirectoryItem } from "@/lib/api";
import EmptyState from "@/components/ui/EmptyState";
import Avatar from "@/components/Avatar";
import { IconChevronRight, IconMapPin, IconWrench } from "@/components/Icons";
import { useTasklnLabels, TASKLN_CATEGORY_CODES } from "@/lib/useTasklnLabels";

/** Public directory of admin-verified technicians, filterable by specialty and keyword. */
export default function TechniciansDirectoryPage() {
  const t = useTranslations("TechniciansDirectoryPage");
  const labels = useTasklnLabels();
  const [specialty, setSpecialty] = useState("");
  const [search, setSearch] = useState("");
  const [technicians, setTechnicians] = useState<TechnicianDirectoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    // Ignore answers to an earlier filter that arrive after the user picked another one.
    let current = true;
    void Promise.resolve().then(() => {
      if (!current) return;
      setLoading(true);
      setFailed(false);
    });
    listTechnicianDirectory(specialty || undefined)
      .then((rows) => {
        if (current) setTechnicians(rows);
      })
      .catch(() => {
        if (!current) return;
        setTechnicians([]);
        setFailed(true);
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [specialty, attempt]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return technicians;
    return technicians.filter((tech) =>
      tech.name.toLowerCase().includes(q)
      || (tech.quarter_name ?? "").toLowerCase().includes(q)
      || tech.specialties.some((s) => labels.category(s).toLowerCase().includes(q)),
    );
  }, [technicians, search, labels]);

  return (
    <div className="min-h-screen bg-slate-50/70">
      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6 lg:px-8">
        <section className="relative mb-6 overflow-hidden rounded-3xl bg-gradient-to-br from-slate-900 via-slate-900 to-slate-800 text-white shadow-xl shadow-slate-900/10">
          <div className="pointer-events-none absolute -right-16 -top-24 h-72 w-72 rounded-full bg-amber-400/20 blur-3xl" aria-hidden />
          <div className="relative flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:p-7">
            <div className="flex min-w-0 flex-1 items-center gap-4">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-amber-400 to-amber-500 text-slate-950 shadow-lg shadow-amber-500/25 sm:h-14 sm:w-14">
                <IconWrench size={26} />
              </div>
              <div className="min-w-0">
                <h1 className="font-[family-name:var(--font-display)] text-2xl font-black tracking-tight sm:text-3xl">{t("title")}</h1>
                <p className="mt-0.5 text-sm text-slate-300">{t("subtitle")}</p>
              </div>
            </div>
            <Link
              href="/taskln-service"
              className="inline-flex shrink-0 items-center gap-1.5 self-start rounded-xl bg-amber-400 px-4 py-2.5 text-sm font-bold text-slate-950 shadow-sm transition hover:bg-amber-300 sm:self-auto"
            >
              {t("requestJob")} <IconChevronRight size={14} />
            </Link>
          </div>
        </section>

        <section className="mb-6 rounded-3xl border border-slate-200/90 bg-white p-4 shadow-sm sm:p-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={`${t("title")}...`}
              aria-label={t("title")}
              className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-amber-400 focus:bg-white focus:outline-none focus:ring-4 focus:ring-amber-400/15 sm:max-w-xs"
            />
            {!loading && !failed && (
              <p className="text-xs font-semibold text-slate-500">{visible.length}</p>
            )}
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setSpecialty("")}
              className={`cursor-pointer rounded-full border px-3.5 py-1.5 text-xs font-bold transition ${
                specialty === "" ? "border-slate-900 bg-slate-900 text-amber-300" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
              }`}
            >
              {t("all")}
            </button>
            {TASKLN_CATEGORY_CODES.map((value) => (
              <button
                key={value}
                type="button"
                onClick={() => setSpecialty(value)}
                className={`cursor-pointer rounded-full border px-3.5 py-1.5 text-xs font-bold transition ${
                  specialty === value ? "border-slate-900 bg-slate-900 text-amber-300" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                }`}
              >
                {labels.category(value)}
              </button>
            ))}
          </div>
        </section>

        {loading ? (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3" aria-busy="true">
            {Array.from({ length: 6 }, (_, i) => (
              <div key={i} className="h-56 animate-pulse rounded-3xl border border-slate-200/80 bg-white p-5">
                <div className="flex items-center gap-3">
                  <div className="h-14 w-14 rounded-2xl bg-slate-200" />
                  <div className="flex-1 space-y-2">
                    <div className="h-4 w-32 rounded bg-slate-200" />
                    <div className="h-3 w-24 rounded bg-slate-100" />
                  </div>
                </div>
                <div className="mt-4 h-6 w-40 rounded-lg bg-slate-100" />
                <div className="mt-6 h-10 rounded-xl bg-slate-100" />
              </div>
            ))}
          </div>
        ) : failed ? (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-red-100 bg-red-50 px-4 py-3.5 text-sm text-red-700">
            <span>{t("loadFailed")}</span>
            <button type="button" onClick={() => setAttempt((n) => n + 1)} className="rounded-xl border border-red-200 bg-white px-3.5 py-1.5 text-xs font-bold">{t("retry")}</button>
          </div>
        ) : visible.length === 0 ? (
          <EmptyState icon={<IconWrench size={28} />} title={t("empty")} />
        ) : (
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
            {visible.map((tech) => {
              const coverUrl = tech.portfolio_urls[0] || tech.profile_image_url || "";
              const extraPhotos = tech.portfolio_urls.length > 1 ? tech.portfolio_urls.slice(1, 4) : [];
              return (
                <article
                  key={tech.user_id}
                  className="group flex flex-col overflow-hidden rounded-3xl border border-slate-200/90 bg-white shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:border-slate-300 hover:shadow-lg"
                >
                  <Link href={`/user/${tech.user_id}`} className="relative block aspect-[16/10] w-full overflow-hidden bg-gradient-to-br from-slate-900 via-slate-800 to-slate-900">
                    {coverUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={coverUrl}
                        alt={tech.name}
                        loading="lazy"
                        className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-amber-400/50" aria-hidden>
                        <IconWrench size={40} />
                      </div>
                    )}
                    <div className="absolute inset-0 bg-gradient-to-t from-black/65 via-black/10 to-transparent" aria-hidden />
                    <div className="absolute left-3 top-3 flex flex-wrap gap-1.5">
                      <span className="inline-flex items-center gap-1 rounded-full bg-black/60 px-2.5 py-0.5 text-[11px] font-bold text-amber-300 backdrop-blur-sm">
                        {tech.avg_rating > 0 ? `${tech.avg_rating.toFixed(1)} ★` : t("noRatings")}
                      </span>
                      <span className="rounded-full bg-white/90 px-2.5 py-0.5 text-[11px] font-bold text-slate-800 backdrop-blur-sm">
                        {t("jobsCount", { count: tech.completed_jobs })}
                      </span>
                    </div>
                  </Link>

                  <div className="flex flex-1 flex-col px-5 pb-5">
                    <div className="-mt-8 relative z-10 flex items-end gap-3">
                      <Link href={`/user/${tech.user_id}`} className="shrink-0 rounded-2xl bg-white p-1 shadow-md">
                        <Avatar
                          src={tech.profile_image_url}
                          name={tech.name}
                          className="h-14 w-14 rounded-xl bg-slate-900 text-lg font-black text-amber-400"
                        />
                      </Link>
                      <div className="min-w-0 flex-1 pb-0.5">
                        <Link href={`/user/${tech.user_id}`} className="block truncate text-base font-extrabold text-slate-900 hover:text-[var(--navy)] hover:underline">
                          {tech.name}
                        </Link>
                        {tech.quarter_name && (
                          <p className="flex items-center gap-1 truncate text-xs font-medium text-slate-500">
                            <IconMapPin size={12} className="shrink-0 text-amber-500" />
                            <span className="truncate">{tech.quarter_name}</span>
                          </p>
                        )}
                      </div>
                    </div>

                    {tech.specialties.length > 0 && (
                      <div className="mt-3.5 flex flex-wrap gap-1.5">
                        {tech.specialties.slice(0, 3).map((s) => (
                          <span key={s} className="rounded-lg bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-700">
                            {labels.category(s)}
                          </span>
                        ))}
                        {tech.specialties.length > 3 && (
                          <span className="rounded-lg bg-slate-100 px-2 py-1 text-[11px] font-semibold text-slate-500">
                            +{tech.specialties.length - 3}
                          </span>
                        )}
                      </div>
                    )}

                    {extraPhotos.length > 0 && (
                      <div className="mt-3.5 grid grid-cols-3 gap-2">
                        {extraPhotos.map((url) => (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img key={url} src={url} alt="" loading="lazy" className="h-14 w-full rounded-xl border border-slate-200 object-cover" />
                        ))}
                      </div>
                    )}

                    <div className="mt-auto flex items-center gap-2 pt-4">
                      <Link
                        href={`/user/${tech.user_id}`}
                        className="rounded-xl border border-slate-200 px-3.5 py-2.5 text-xs font-bold text-slate-700 transition hover:bg-slate-50"
                      >
                        Profile
                      </Link>
                      <Link
                        href={`/taskln-service?technician=${tech.user_id}`}
                        className="inline-flex flex-1 items-center justify-center rounded-xl bg-amber-400 px-3.5 py-2.5 text-xs font-bold text-slate-950 transition hover:bg-amber-300"
                      >
                        {t("requestThisTechnician")}
                      </Link>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
}
