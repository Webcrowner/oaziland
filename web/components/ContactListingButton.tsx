"use client";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/i18n/navigation";
import { NavChatIcon } from "@/components/navIcons";
import { getOrCreateConversation } from "@/lib/api";

/** Contact button for a listing: an in-app private chat with the lister (connects to /messages). */
export default function ContactListingButton({ listerId }: { listerId?: string }) {
  const t = useTranslations("ListingDetailPage");
  const router = useRouter();
  const [chatLoading, setChatLoading] = useState(false);
  const [error, setError] = useState("");

  async function handleDirectChat() {
    const token = typeof window !== "undefined" ? localStorage.getItem("access_token") : null;
    if (!token) {
      router.push("/login");
      return;
    }
    if (!listerId) {
      router.push("/messages");
      return;
    }
    setChatLoading(true);
    setError("");
    try {
      const conv = await getOrCreateConversation(listerId, token);
      router.push(`/messages?conversation=${conv.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not open private chat");
    } finally {
      setChatLoading(false);
    }
  }

  if (!listerId) return null;

  return (
    <div className="flex flex-col gap-2">
      <button
        onClick={handleDirectChat}
        disabled={chatLoading}
        className="w-full bg-[var(--navy)] text-white font-semibold px-6 py-3 rounded-xl hover:bg-slate-800 disabled:opacity-50 text-center flex items-center justify-center gap-2 transition-colors text-sm"
      >
        <NavChatIcon size={18} />
        <span>{chatLoading ? t("openingChat") : t("chatDirectly")}</span>
      </button>

      {error && <p className="text-red-600 text-sm mt-1">{error}</p>}
    </div>
  );
}
