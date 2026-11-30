import type { JobPosting } from "@/lib/api";

const GOOGLE_EMPLOYMENT_TYPES: Record<string, string> = {
  FULL_TIME: "FULL_TIME",
  PART_TIME: "PART_TIME",
  CONTRACT: "CONTRACTOR",
  INTERNSHIP: "INTERN",
};

/**
 * schema.org JobPosting for one job, in the shape Google for Jobs reads. Salary is left out on purpose: the pay
 * period isn't recorded, and a wrong one is worse than none.
 */
export function jobPostingJsonLd(job: JobPosting, url?: string) {
  const employer = job.company_name?.trim() || job.posted_by_name?.trim() || "Oaziland Partner";
  const description = [job.description, job.requirements && `Requirements:\n${job.requirements}`, job.benefits && `Benefits:\n${job.benefits}`]
    .filter(Boolean)
    .join("\n\n");
  const remote = job.workplace_type === "REMOTE";
  return {
    "@type": "JobPosting",
    title: job.title,
    description,
    datePosted: job.posted_at,
    ...(job.closes_at ? { validThrough: job.closes_at } : {}),
    ...(job.employment_type && GOOGLE_EMPLOYMENT_TYPES[job.employment_type]
      ? { employmentType: GOOGLE_EMPLOYMENT_TYPES[job.employment_type] }
      : {}),
    ...(job.skills?.length ? { skills: job.skills.join(", ") } : {}),
    ...(job.min_experience_years != null
      ? { experienceRequirements: { "@type": "OccupationalExperienceRequirements", monthsOfExperience: job.min_experience_years * 12 } }
      : {}),
    ...(job.cover_image_url ? { image: job.cover_image_url } : {}),
    ...(url ? { url, directApply: true } : {}),
    ...(remote ? { jobLocationType: "TELECOMMUTE", applicantLocationRequirements: { "@type": "Country", name: "CM" } } : {}),
    hiringOrganization: {
      "@type": "Organization",
      name: employer,
      ...(job.employer_website ? { sameAs: job.employer_website } : {}),
      ...(job.employer_logo_url ? { logo: job.employer_logo_url } : {}),
    },
    jobLocation: {
      "@type": "Place",
      address: {
        "@type": "PostalAddress",
        addressLocality: job.city_name || job.quarter_name || "Cameroon",
        addressCountry: "CM",
      },
    },
  };
}
