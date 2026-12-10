"use client";
import { useCallback, useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import {
  getAdminSuggestionBox, listAdminSuggestions, setAdminSuggestionResolved, updateAdminSuggestionBox,
  type AdminSuggestion, type AdminSuggestionBox,
} from "@/lib/api";

type TextField = "title" | "message" | "thank_you";
const FIELDS: { key: TextField; rows: number; max: number }[] = [
  { key: "title", rows: 1, max: 200 },
  { key: "message", rows: 4, max: 1500 },
  { key: "thank_you", rows: 2, max: 300 },
];
const inputCls = "w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-amber-500 focus:outline-none focus:ring-2 focus:ring-amber-500/30";

/** Admin control of the suggestion box: switch it on or off, rewrite its wording, and read what users sent. */
export default function AdminSuggestionBox({ token, onOpenCountChange }: { token: string; onOpenCountChange?: (count: number) => void }) {
  const t = useTranslations("AdminSuggestionBox");
  const locale = useLocale();
  const [box, setBox] = useState<AdminSuggestionBox | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [items, setItems] = useState<AdminSuggestion[]>([]);
  const [showResolved, setShowResolved] = useState(false);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  const apply = useCallback((next: AdminSuggestionBox) => {
    setBox(next);
    setDraft({
      title_en: next.title_en, title_fr: next.title_fr, message_en: next.message_en, message_fr: next.message_fr,
      thank_you_en: next.thank_you_en, thank_you_fr: next.thank_you_fr,
    });
    onOpenCountChange?.(next.open_count);
  }, [onOpenCountChange]);

  const loadItems = useCallback(async () => {
    try {
      setItems((await listAdminSuggestions(showResolved, token)).results);
    } catch {
      setFailed(true);
    }
  }, [showResolved, token]);

  useEffect(() => {
    void Promise.resolve().then(async () => {
      try {
        apply(await getAdminSuggestionBox(token));
      } catch {
        setFailed(true);
      }
    });
  }, [token, apply]);

  useEffect(() => {
    void Promise.resolve().then(loadItems);
  }, [loadItems]);

  async function save(changes: Parameters<typeof updateAdminSuggestionBox>[0], okText: string) {
    setBusy(true);
    setNotice(null);
    try {
      apply(await updateAdminSuggestionBox(changes, token));
      setNotice({ kind: "ok", text: okText });
    } catch (error) {
      setNotice({ kind: "error", text: error instanceof Error ? error.message : t("saveFailed") });
    } finally {
      setBusy(false);
    }
  }

  async function toggleResolved(item: AdminSuggestion) {
    const res = await setAdminSuggestionResolved(item.id, !item.resolved, token);
    if (!res.ok) {
      setNotice({ kind: "error", text: t("saveFailed") });
      return;
    }
    setItems((prev) => prev.filter((x) => x.id !== item.id));
    try {
      apply(await getAdminSuggestionBox(token));
    } catch {
      /* the list already changed; the count refreshes next time */
    }
  }

  if (failed) return <p role="alert" className="rounded-xl bg-red-50 p-4 text-sm text-red-700">{t("loadFailed")}</p>;
  if (!box) return <p className="p-4 text-sm text-slate-500">…</p>;

  const dirty = Object.entries(draft).some(([key, value]) => value !== (box as unknown as Record<string, string>)[key]);

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-slate-900">💡 {t("title")}</h2>
        <p className="mt-1 max-w-3xl text-sm text-slate-600">{t("intro")}</p>
      </div>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-start gap-4">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 id="suggestion-switch" className="font-bold text-slate-900">{t("switchTitle")}</h3>
              <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold uppercase ${box.enabled ? "bg-emerald-100 text-emerald-800" : "bg-slate-200 text-slate-700"}`}>
                {box.enabled ? t("on") : t("off")}
              </span>
            </div>
            <p className="mt-1 max-w-2xl text-sm text-slate-600">{box.enabled ? t("whenOn") : t("whenOff")}</p>
          </div>
          <button
            type="button" role="switch" aria-checked={box.enabled} aria-labelledby="suggestion-switch" disabled={busy}
            onClick={() => save({ enabled: !box.enabled }, t(box.enabled ? "savedOff" : "savedOn"))}
            className={`relative h-8 w-14 shrink-0 rounded-full transition-colors disabled:opacity-60 ${box.enabled ? "bg-emerald-500" : "bg-slate-300"}`}
          >
            <span className={`absolute top-1 h-6 w-6 rounded-full bg-white shadow transition-all ${box.enabled ? "left-7" : "left-1"}`} />
          </button>
        </div>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h3 className="font-bold text-slate-900">{t("wordingTitle")}</h3>
        <p className="mt-1 text-sm text-slate-600">{t("wordingHelp")}</p>
        <div className="mt-4 space-y-5">
          {FIELDS.map(({ key, rows, max }) => (
            <div key={key} className="grid gap-3 md:grid-cols-2">
              {(["en", "fr"] as const).map((lang) => {
                const name = `${key}_${lang}`;
                const id = `suggestion-${name}`;
                return (
                  <div key={name}>
                    <label htmlFor={id} className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-slate-600">
                      {t(`field_${key}`)} · {lang === "en" ? "English" : "Français"}
                    </label>
                    <textarea
                      id={id} rows={rows} maxLength={max} className={`${inputCls} resize-y`}
                      value={draft[name] ?? ""} placeholder={box.defaults[key][lang]}
                      onChange={(e) => setDraft((prev) => ({ ...prev, [name]: e.target.value }))}
                    />
                  </div>
                );
              })}
            </div>
          ))}
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button
            type="button" disabled={busy || !dirty} onClick={() => save(draft, t("savedWording"))}
            className="rounded-xl bg-slate-900 px-5 py-2 text-sm font-bold text-white hover:bg-slate-800 disabled:opacity-50"
          >
            {t("saveWording")}
          </button>
          <button
            type="button" disabled={busy}
            onClick={() => save({ title_en: "", title_fr: "", message_en: "", message_fr: "", thank_you_en: "", thank_you_fr: "" }, t("savedDefaults"))}
            className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            {t("useDefaults")}
          </button>
          {notice && <p role={notice.kind === "error" ? "alert" : "status"} className={`text-sm font-semibold ${notice.kind === "error" ? "text-red-600" : "text-emerald-700"}`}>{notice.text}</p>}
        </div>
        <p className="mt-3 text-xs text-slate-400">{t("lastChanged", { date: new Date(box.updated_at).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" }) })}</p>
      </section>

      <section>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="font-bold text-slate-900">{t("inboxTitle")}{!showResolved && ` (${box.open_count})`}</h3>
          <div role="tablist" className="flex rounded-xl border border-slate-200 bg-white p-1 text-xs font-bold">
            {([false, true] as const).map((value) => (
              <button
                key={String(value)} type="button" role="tab" aria-selected={showResolved === value} onClick={() => setShowResolved(value)}
                className={`rounded-lg px-3 py-1.5 ${showResolved === value ? "bg-slate-900 text-white" : "text-slate-600"}`}
              >
                {value ? t("resolvedTab") : t("openTab")}
              </button>
            ))}
          </div>
        </div>
        {items.length === 0 ? (
          <p className="mt-4 rounded-2xl border border-dashed border-slate-200 bg-white p-8 text-center text-sm text-slate-500">{t("empty")}</p>
        ) : (
          <ul className="mt-4 space-y-3">
            {items.map((item) => (
              <li key={item.id} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="rounded-full bg-amber-100 px-2 py-0.5 font-bold text-amber-900">{t(`category_${item.category}`)}</span>
                  <span className="font-bold text-slate-900">{item.user_name}</span>
                  <span className="text-slate-500">{item.user_phone}</span>
                  <span className="text-slate-400">{new Date(item.created_at).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" })}</span>
                </div>
                <p className="mt-2 whitespace-pre-wrap break-words text-sm text-slate-800">{item.text}</p>
                <div className="mt-3 flex gap-2">
                  <button
                    type="button" onClick={() => toggleResolved(item)}
                    className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-500"
                  >
                    {item.resolved ? t("reopen") : t("markResolved")}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
