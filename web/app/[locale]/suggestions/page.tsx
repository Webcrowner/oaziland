"use client";
import { useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Link, usePathname } from "@/i18n/navigation";
import { getSuggestionBox, sendSuggestion, type SuggestionBoxInfo, type SuggestionCategory } from "@/lib/api";
import { loginHref } from "@/lib/authRedirect";
import Button from "@/components/ui/Button";
import { IconAlertCircle, IconCheckCircle, IconMessageCircle } from "@/components/Icons";

const CATEGORIES: SuggestionCategory[] = ["IDEA", "PROBLEM", "OTHER"];
const MAX_LENGTH = 2000;
const inputClass =
  "w-full px-4 py-3 text-sm rounded-xl border border-slate-300 bg-slate-50 text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:ring-2 focus:ring-amber-500/40 focus:border-amber-500 transition-all";

/**
 * The suggestion box. Its wording and whether it is open come from the admin console; while it is switched off this
 * page says so instead of showing the form.
 */
export default function SuggestionsPage() {
  const t = useTranslations("SuggestionBoxPage");
  const locale = useLocale();
  const pathname = usePathname();
  const [box, setBox] = useState<SuggestionBoxInfo | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [category, setCategory] = useState<SuggestionCategory>("IDEA");
  const [text, setText] = useState("");
  const [state, setState] = useState<{ kind: "idle" | "sending" | "sent" | "error"; message?: string }>({ kind: "idle" });

  useEffect(() => {
    void Promise.resolve().then(() => setSignedIn(Boolean(localStorage.getItem("access_token"))));
    getSuggestionBox(locale).then(setBox).catch(() => setLoadFailed(true));
  }, [locale]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const token = localStorage.getItem("access_token");
    if (!token || state.kind === "sending") return;
    setState({ kind: "sending" });
    try {
      const thanks = await sendSuggestion(text.trim(), category, locale, token);
      setState({ kind: "sent", message: thanks });
      setText("");
    } catch (error) {
      // The admin may have just closed the box: show that, and refresh what the page offers.
      if ((error as { status?: number }).status === 403) getSuggestionBox(locale).then(setBox).catch(() => undefined);
      setState({ kind: "error", message: error instanceof Error ? error.message : t("error") });
    }
  }

  return (
    <main className="bg-slate-200 min-h-[75vh]">
      <section className="px-4 pt-14 pb-10 sm:pt-16">
        <div className="max-w-3xl mx-auto">
          <span className="w-12 h-12 rounded-2xl bg-amber-400 text-slate-950 flex items-center justify-center mb-4">
            <IconMessageCircle size={24} />
          </span>
          <h1 className="font-[family-name:var(--font-display)] text-3xl sm:text-4xl font-bold mb-2">{box?.title ?? t("title")}</h1>
          {box?.enabled && <p className="text-slate-600 max-w-2xl whitespace-pre-line">{box.message}</p>}
        </div>
      </section>

      <section className="px-4 pb-16">
        <div className="max-w-3xl mx-auto">
          {loadFailed ? (
            <p role="alert" className="rounded-2xl bg-white border border-rose-200 p-6 text-sm text-rose-700">{t("loadFailed")}</p>
          ) : !box || signedIn === null ? (
            <p className="p-6 text-sm text-slate-500">{t("loading")}</p>
          ) : !box.enabled ? (
            <p role="status" className="rounded-3xl bg-white border border-slate-300 p-8 text-center text-sm text-slate-700 shadow-xl shadow-slate-400/30">{t("closed")}</p>
          ) : !signedIn ? (
            <div className="rounded-3xl bg-white border border-slate-300 p-8 text-center shadow-xl shadow-slate-400/30">
              <p className="text-sm text-slate-700 mb-4">{t("signInNeeded")}</p>
              <Button href={loginHref(pathname)}>{t("signIn")}</Button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="bg-white border border-slate-300 rounded-3xl p-6 sm:p-8 shadow-xl shadow-slate-400/30 flex flex-col gap-5">
              <fieldset>
                <legend className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-2">{t("categoryLabel")}</legend>
                <div className="flex flex-wrap gap-2">
                  {CATEGORIES.map((key) => (
                    <button
                      key={key} type="button" aria-pressed={category === key} onClick={() => setCategory(key)}
                      className={`rounded-full px-4 py-2 text-xs font-bold transition-colors cursor-pointer ${category === key ? "bg-slate-900 text-white" : "bg-slate-100 text-slate-700 hover:bg-slate-200"}`}
                    >
                      {t(`category_${key}`)}
                    </button>
                  ))}
                </div>
              </fieldset>

              <div>
                <label htmlFor="suggestion-text" className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1.5">{t("textLabel")}</label>
                <textarea
                  id="suggestion-text" required rows={7} maxLength={MAX_LENGTH} className={`${inputClass} resize-y`}
                  value={text} onChange={(e) => setText(e.target.value)} placeholder={t("placeholder")}
                />
                <p className="mt-1 text-right text-[11px] text-slate-400">{text.length}/{MAX_LENGTH}</p>
              </div>

              {state.kind === "sent" && (
                <p role="status" className="flex items-center gap-2 text-sm text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-3">
                  <IconCheckCircle size={18} className="shrink-0 text-emerald-600" /> {state.message}
                </p>
              )}
              {state.kind === "error" && (
                <p role="alert" className="flex items-center gap-2 text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-4 py-3">
                  <IconAlertCircle size={18} className="shrink-0" /> {state.message}
                </p>
              )}

              <Button size="lg" className="w-full sm:w-auto sm:self-start" disabled={state.kind === "sending" || text.trim().length < 5}>
                {state.kind === "sending" ? t("sending") : t("send")}
              </Button>
            </form>
          )}
          <p className="mt-6 text-center text-xs text-slate-500">
            {t("needHelp")} <Link href="/contact" className="font-bold underline">{t("contactUs")}</Link>
          </p>
        </div>
      </section>
    </main>
  );
}
