"use client";
import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import Avatar from "@/components/Avatar";
import { toggleFollow, type DailyCount, type VideoPerson } from "@/lib/api";

export function StatTile({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-2xl bg-slate-50 px-3 py-3 text-center">
      <p className="text-lg font-extrabold tabular-nums text-slate-900">{value}</p>
      <p className="text-[11px] font-semibold text-slate-500">{label}</p>
      {hint && <p className="mt-0.5 text-[10px] text-emerald-600">{hint}</p>}
    </div>
  );
}

/** A small bar chart of one count per day; empty days stay visible as a baseline. */
export function DailyBars({ data, label, tone = "bg-rose-500" }: { data: DailyCount[]; label: string; tone?: string }) {
  const locale = useLocale();
  const max = Math.max(1, ...data.map((d) => d.count));
  const day = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short" });
  return (
    <figure aria-label={label}>
      <div className="flex h-24 items-end gap-1" role="img" aria-label={label}>
        {data.map((d) => (
          <div key={d.date} className="flex h-full flex-1 flex-col justify-end" title={`${day.format(new Date(`${d.date}T00:00:00`))}: ${d.count}`}>
            <div className={`w-full rounded-t ${d.count ? tone : "bg-slate-200"}`} style={{ height: d.count ? `${Math.max(8, (d.count / max) * 100)}%` : "3px" }} />
          </div>
        ))}
      </div>
      <figcaption className="mt-1 flex justify-between text-[10px] text-slate-400">
        <span>{data.length ? day.format(new Date(`${data[0].date}T00:00:00`)) : ""}</span>
        <span>{data.length ? day.format(new Date(`${data[data.length - 1].date}T00:00:00`)) : ""}</span>
      </figcaption>
    </figure>
  );
}

/** One person in a likers / followers list: links to their profile, shows how long ago, and lets you follow back. */
export function PersonRow({
  person, extra, followsMe, token,
}: {
  person: VideoPerson;
  extra?: string;
  followsMe?: boolean;
  token: string;
}) {
  const t = useTranslations("VideoInsights");
  const locale = useLocale();
  const [following, setFollowing] = useState(person.is_following);
  const [busy, setBusy] = useState(false);

  async function handleFollow() {
    if (busy) return;
    setBusy(true);
    const before = following;
    setFollowing(!before);
    try {
      setFollowing((await toggleFollow(person.id, token)).is_following);
    } catch {
      setFollowing(before);
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="flex items-center gap-3 py-2">
      <Link href={`/videos/creator/${person.id}`} aria-label={person.name} className="shrink-0">
        <Avatar src={person.avatar} name={person.name} className="h-10 w-10 rounded-full bg-slate-900 text-sm font-bold text-amber-300" />
      </Link>
      <div className="min-w-0 flex-1">
        <Link href={`/videos/creator/${person.id}`} className="block truncate text-sm font-bold text-slate-900 hover:underline">{person.name}</Link>
        <p className="truncate text-xs text-slate-500">
          @{person.username} · {new Date(person.at).toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric" })}
          {followsMe && ` · ${t("followsYou")}`}
        </p>
      </div>
      {extra && <span aria-hidden="true" className="text-lg">{extra}</span>}
      <button
        type="button" onClick={handleFollow} disabled={busy} aria-pressed={following}
        className={`shrink-0 rounded-lg px-3 py-1.5 text-xs font-bold disabled:opacity-50 ${following ? "bg-slate-100 text-slate-700 hover:bg-slate-200" : "bg-rose-500 text-white hover:bg-rose-600"}`}
      >
        {following ? t("following") : followsMe ? t("followBack") : t("follow")}
      </button>
    </li>
  );
}
