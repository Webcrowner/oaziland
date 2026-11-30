"use client";

import { useTranslations } from "next-intl";
import SharePageButton from "@/components/SharePageButton";

interface AgentShareButtonProps {
  userId?: string;
  customUrl?: string;
  name: string;
}

/** Share & QR for a person's or agency's public portfolio page. */
export default function AgentShareButton({ userId, customUrl, name }: AgentShareButtonProps) {
  const t = useTranslations("ShareQr");
  const path = customUrl ?? `/user/${userId}`;
  return <SharePageButton path={path} title={t("portfolioTitle", { name })} subtitle={t("portfolioSubtitle")} />;
}
