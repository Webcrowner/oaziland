"use client";
import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { getPublicFeatures } from "@/lib/api";

/** The footer's link to the suggestion box. It appears only while an admin has the box switched on. */
export default function SuggestionBoxLink() {
  const t = useTranslations("Footer");
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getPublicFeatures().then((features) => { if (!cancelled) setOpen(features.suggestion_box); });
    return () => { cancelled = true; };
  }, []);

  if (!open) return null;
  return <li><Link href="/suggestions" className="hover:text-white transition-colors">{t("suggestionBox")}</Link></li>;
}
