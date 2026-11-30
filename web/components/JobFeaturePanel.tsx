"use client";
import PhoneInput from "@/components/PhoneInput";
import { useEffect, useState } from "react";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { featureJobPosting, getJobFeatureOptions, type JobFeatureOption } from "@/lib/api";
import { MomoBadges } from "@/components/PaymentIcons";

/** Buy a Featured boost for a job: shown first with a Featured badge for the days chosen, paid from the wallet or by Mobile Money. */
export default function JobFeaturePanel({
  jobId,
  onFeatured,
  onClose,
}: {
  jobId: string;
  onFeatured: (featuredUntil: string) => void;
  onClose: () => void;
}) {
  const t = useTranslations("CareersPage");
  const tb = useTranslations("MarketplaceBoost");
  const format = useFormatter();
  const locale = useLocale();
  const [options, setOptions] = useState<JobFeatureOption[] | null>(null);
  const [unit, setUnit] = useState<"DAILY" | "MONTHLY">("DAILY");
  const [quantity, setQuantity] = useState(7);
  const [payWith, setPayWith] = useState<"WALLET" | "MOMO">("WALLET");
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [until, setUntil] = useState<string | null>(null);

  useEffect(() => {
    getJobFeatureOptions()
      .then((rows) => {
        setOptions(rows);
        if (rows.length > 0) setUnit(rows[0].duration_unit);
      })
      .catch(() => setOptions([]));
  }, []);

  const option = options?.find((o) => o.duration_unit === unit);
  const maxQuantity = option?.max_quantity ?? 1;
  const safeQuantity = Math.min(maxQuantity, Math.max(1, quantity));
  const total = option ? Number(option.unit_price_xaf) * safeQuantity : 0;
  const money = (value: number) => `${new Intl.NumberFormat(locale).format(value)} XAF`;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const token = localStorage.getItem("access_token");
    if (!token || !option) return;
    setBusy(true);
    setError("");
    try {
      const result = await featureJobPosting(
        jobId,
        { duration_unit: unit, quantity: safeQuantity, pay_with: payWith, phone_number: payWith === "MOMO" ? phone.trim() : "" },
        token,
      );
      setUntil(result.featured_until);
      onFeatured(result.featured_until);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("featureFailed"));
    } finally {
      setBusy(false);
    }
  }

  if (until) {
    return (
      <div className="rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-800">
        <p className="font-semibold">{t("featureDone", { date: format.dateTime(new Date(until), { dateStyle: "medium", timeStyle: "short" }) })}</p>
        <button type="button" onClick={onClose} className="mt-1 text-xs font-semibold underline cursor-pointer">{tb("close")}</button>
      </div>
    );
  }
  if (options === null) return <p className="text-sm text-slate-400">...</p>;
  if (options.length === 0) {
    return (
      <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-600">
        {t("featureUnavailable")}
        <button type="button" onClick={onClose} className="ml-2 text-xs font-semibold underline cursor-pointer">{tb("close")}</button>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3">
      <p className="text-sm font-semibold text-slate-900">{t("featureTitle")}</p>
      <p className="text-xs text-slate-600">{t("featureExplainer")}</p>
      <div className="flex flex-wrap items-center gap-2">
        <select value={unit} onChange={(e) => setUnit(e.target.value as "DAILY" | "MONTHLY")} aria-label={tb("length")} className="rounded-lg border px-3 py-1.5 text-sm">
          {options.map((o) => (
            <option key={o.duration_unit} value={o.duration_unit}>
              {tb(`unit_${o.duration_unit}`, { price: money(Number(o.unit_price_xaf)) })}
            </option>
          ))}
        </select>
        <input
          type="number" min={1} max={maxQuantity} step={1} required value={quantity}
          onChange={(e) => setQuantity(Math.floor(Number(e.target.value) || 1))}
          aria-label={tb("quantity")} className="w-20 rounded-lg border px-2 py-1.5 text-right text-sm"
        />
        <span className="text-xs text-slate-500">{tb("max", { count: maxQuantity })}</span>
      </div>
      <fieldset className="flex flex-wrap gap-4 text-sm text-slate-700">
        <label className="flex items-center gap-1.5"><input type="radio" name={`feature-pay-${jobId}`} checked={payWith === "WALLET"} onChange={() => setPayWith("WALLET")} /> {tb("payWallet")}</label>
        <label className="flex items-center gap-1.5"><input type="radio" name={`feature-pay-${jobId}`} checked={payWith === "MOMO"} onChange={() => setPayWith("MOMO")} /> <span>{tb("payMomo")}</span> <MomoBadges size={14} /></label>
      </fieldset>
      {payWith === "MOMO" && (
        <PhoneInput required value={phone} onChange={setPhone} aria-label={tb("phonePlaceholder")} className="rounded-lg border px-3 py-2 text-sm" />
      )}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <div className="flex items-center gap-3">
        <button type="submit" disabled={busy || !option || (payWith === "MOMO" && !phone.trim())} className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-amber-300 disabled:opacity-50 cursor-pointer">
          {busy ? tb("paying") : t("featureBuy", { amount: money(total) })}
        </button>
        <button type="button" onClick={onClose} className="text-sm font-semibold text-slate-500 cursor-pointer">{tb("cancel")}</button>
      </div>
    </form>
  );
}
