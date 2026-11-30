"use client";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/i18n/navigation";
import { addMyRole, type UserProfile } from "@/lib/api";
import { ROLE_DASHBOARDS, type AppRole } from "@/lib/roles";

const SELF_SERVICE: { role: "landlord" | "agent" | "student" }[] = [
  { role: "landlord" },
  { role: "agent" },
  { role: "student" },
];

// Driver and technician sign-up is vetted, so it happens on their own dashboards.
const OWN_ONBOARDING: { role: "driver" | "technician" }[] = [
  { role: "driver" },
  { role: "technician" },
];

interface AddRolePanelProps {
  held: AppRole[];
  onAdded: (profile: UserProfile) => void;
}

/** Lets a signed-in user take on another role without creating a second account. */
export default function AddRolePanel({ held, onAdded }: AddRolePanelProps) {
  const t = useTranslations("AddRolePanel");
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [askingSchool, setAskingSchool] = useState(false);
  const [school, setSchool] = useState("");
  const [error, setError] = useState("");

  const addable = SELF_SERVICE.filter((r) => !held.includes(r.role));
  const vetted = OWN_ONBOARDING.filter((r) => !held.includes(r.role));
  if (addable.length === 0 && vetted.length === 0) return null;

  async function add(role: "landlord" | "agent" | "student") {
    const token = localStorage.getItem("access_token");
    if (!token) return;
    if (role === "student" && !askingSchool) {
      setAskingSchool(true);
      return;
    }
    setBusy(role);
    setError("");
    try {
      const profile = await addMyRole(role, role === "student" ? { institution_name: school.trim() } : {}, token);
      onAdded(profile);
      setAskingSchool(false);
      router.push(ROLE_DASHBOARDS.find((r) => r.role === role)!.href);
    } catch (err) {
      const code = (err as { code?: string })?.code;
      setError(code && t.has(`error_${code}`) ? t(`error_${code}`) : t("addFailed"));
    } finally {
      setBusy(null);
    }
  }

  const chip = "text-xs font-bold px-2 py-1.5 rounded-lg border border-dashed border-slate-700 text-slate-400 hover:text-white hover:bg-slate-900 disabled:opacity-50 truncate";

  return (
    <div className="px-1 pt-1 space-y-1.5">
      <p className="px-2 text-[10px] font-extrabold uppercase tracking-widest text-slate-500">{t("title")}</p>
      <div className="grid grid-cols-2 gap-1">
        {addable.map((r) => (
          <button key={r.role} type="button" disabled={busy !== null} onClick={() => add(r.role)} className={chip}>
            + {t(r.role)}
          </button>
        ))}
        {vetted.map((r) => (
          <button
            key={r.role}
            type="button"
            onClick={() => router.push(ROLE_DASHBOARDS.find((d) => d.role === r.role)!.href)}
            className={chip}
          >
            + {t(r.role)}
          </button>
        ))}
      </div>
      {askingSchool && !held.includes("student") && (
        <div className="space-y-1.5 px-1">
          <input
            value={school}
            onChange={(e) => setSchool(e.target.value)}
            placeholder={t("schoolPlaceholder")}
            aria-label={t("schoolPlaceholder")}
            className="w-full rounded-lg bg-slate-900 border border-slate-700 px-2 py-1.5 text-xs text-white placeholder:text-slate-500"
          />
          <button
            type="button"
            disabled={busy !== null || !school.trim()}
            onClick={() => add("student")}
            className="w-full rounded-lg bg-amber-400 px-2 py-1.5 text-xs font-bold text-slate-950 disabled:opacity-50"
          >
            {t("confirmStudent")}
          </button>
        </div>
      )}
      {error && <p role="alert" className="px-2 text-[11px] text-rose-300">{error}</p>}
    </div>
  );
}
