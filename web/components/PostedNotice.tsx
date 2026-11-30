"use client";
import { Link } from "@/i18n/navigation";

/** Shown right after a lister posts something, so the next step (photos, rooms, bookings) is one tap away. */
export default function PostedNotice({
  title, body, ctaLabel, href, onDismiss, dismissLabel,
}: { title: string; body: string; ctaLabel: string; href: string; onDismiss: () => void; dismissLabel: string }) {
  return (
    <div role="status" className="mb-8 rounded-2xl border border-emerald-200 bg-emerald-50 p-5">
      <p className="text-sm font-black text-emerald-900">✓ {title}</p>
      <p className="mt-1 text-sm text-emerald-900/80">{body}</p>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Link href={href} className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-bold text-white hover:bg-slate-800">{ctaLabel} →</Link>
        <button type="button" onClick={onDismiss} className="text-xs font-bold text-emerald-800 hover:underline">{dismissLabel}</button>
      </div>
    </div>
  );
}
