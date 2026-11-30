import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { Link } from "@/i18n/navigation";
import { getPublicEmployer } from "@/lib/api";
import { IconBriefcase, IconBuilding, IconMapPin } from "@/components/Icons";
import SharePageButton from "@/components/SharePageButton";
import type { Metadata } from "next";

export async function generateMetadata({ params }: { params: Promise<{ id: string; locale: string }> }): Promise<Metadata> {
  const { id, locale } = await params;
  const company = await getPublicEmployer(id).catch(() => null);
  if (!company) return {};
  const title = locale === "fr" ? `${company.name} — Offres d'emploi | Oaziland` : `${company.name} — Jobs | Oaziland`;
  const description = (company.about || "").replace(/\s+/g, " ").trim().slice(0, 160) ||
    (locale === "fr" ? `Offres d'emploi chez ${company.name} sur Oaziland.` : `Job openings at ${company.name} on Oaziland.`);
  const images = company.logo_url ? [{ url: company.logo_url }] : [];
  return {
    title,
    description,
    openGraph: { title, description, type: "website", ...(images.length ? { images } : {}) },
    twitter: { card: "summary", title, description },
  };
}

/** A company's public page: who they are and every job they currently have open. */
export default async function CompanyPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const t = await getTranslations("CareersPage");
  const company = await getPublicEmployer(id).catch(() => null);
  if (!company) notFound();

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Organization",
    name: company.name,
    ...(company.about ? { description: company.about } : {}),
    ...(company.website ? { url: company.website } : {}),
    ...(company.logo_url ? { logo: company.logo_url } : {}),
  };

  return (
    <main className="mx-auto max-w-3xl px-4 py-10">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }} />
      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-2xs">
        <div className="flex items-center gap-4">
          <span className="flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-slate-900 text-amber-300">
            {company.logo_url ? (
              // eslint-disable-next-line @next/next/no-img-element -- uploads from arbitrary storage hosts
              <img src={company.logo_url} alt={company.name} className="h-full w-full object-cover" />
            ) : (
              <IconBuilding size={30} />
            )}
          </span>
          <div className="min-w-0">
            <h1 className="text-2xl font-black tracking-tight text-slate-950">{company.name}</h1>
            <p className="mt-1 text-sm text-slate-500">
              {[company.industry, company.size && t("companySizeValue", { size: company.size })].filter(Boolean).join(" · ")}
            </p>
            {company.website && (
              <a href={company.website} target="_blank" rel="noopener noreferrer nofollow" className="mt-1 inline-block text-sm font-bold text-sky-800 hover:underline">
                {t("employerWebsite")}
              </a>
            )}
            <div className="mt-3">
              <SharePageButton path={`/companies/${company.id}`} title={company.name} />
            </div>
          </div>
        </div>
        {company.about && <p className="mt-5 whitespace-pre-line text-sm leading-relaxed text-slate-700">{company.about}</p>}
      </section>

      <section className="mt-6">
        <h2 className="mb-3 inline-flex items-center gap-2 text-lg font-black text-slate-900">
          <IconBriefcase size={18} />
          {t("companyOpenJobs", { count: company.jobs.length })}
        </h2>
        {company.jobs.length === 0 ? (
          <p className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-500">{t("companyNoJobs")}</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {company.jobs.map((job) => (
              <li key={job.id}>
                <Link
                  href={`/careers?job=${job.id}`}
                  className="block rounded-xl border border-slate-200 bg-white p-4 transition-colors hover:border-slate-400 hover:bg-slate-50"
                >
                  <p className="text-base font-bold text-sky-950">{job.title}</p>
                  <p className="mt-1 inline-flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                    <span className="inline-flex items-center gap-1">
                      <IconMapPin size={12} />
                      {job.quarter_name ? (job.city_name ? `${job.quarter_name}, ${job.city_name}` : job.quarter_name) : t("locationCameroon")}
                    </span>
                    <span>{t(`role_${job.role_category}`)}</span>
                    {job.employment_type && <span>{t(`empType_${job.employment_type}`)}</span>}
                  </p>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
