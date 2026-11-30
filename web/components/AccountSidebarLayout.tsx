"use client";
import { ReactNode, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { getMyProfile, type UserProfile } from "@/lib/api";
import { ROLE_DASHBOARDS, heldRoles } from "@/lib/roles";
import SidebarFrame from "@/components/SidebarFrame";
import { MARKETPLACE_NAV_ITEMS } from "@/components/marketplaceNav";
import NavIconImage, { NAV_ICON_BY_HREF, NavUserIcon } from "@/components/navIcons";
import {
  IconDashboard,
  IconUser,
  IconLock,
  IconShieldCheck,
  IconEyeOff,
  IconCreditCard,
  IconFileText,
  IconStar,
  IconHeart,
  IconSearch,
  IconMessageCircle,
  IconBell,
  IconGift,
  IconSparkles,
  IconGraduationCap,
  IconBriefcase,
} from "@/components/Icons";

interface AccountNavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ size?: number; className?: string }>;
  badge?: number;
}

interface AccountNavGroup {
  title: string;
  items: AccountNavItem[];
}

const ACCOUNT_NAV_GROUPS: AccountNavGroup[] = [
  {
    title: "myProfile",
    items: [
      { href: "/account", label: "profileSettings", icon: IconUser },
      { href: "/security", label: "passwordSecurity", icon: IconLock },
      { href: "/kyc", label: "kycVerification", icon: IconShieldCheck },
      { href: "/verification", label: "businessVerification", icon: IconShieldCheck },
      { href: "/privacy-settings", label: "privacy", icon: IconEyeOff },
    ],
  },
  {
    title: "activity",
    items: [
      { href: "/bookings", label: "bookingsEscrow", icon: IconFileText },
      { href: "/my-learning", label: "myLearning", icon: IconGraduationCap },
      { href: "/careers", label: "careers", icon: IconBriefcase },
      { href: "/wallet", label: "walletTransactions", icon: IconCreditCard },
      { href: "/ratings", label: "ratingsReviews", icon: IconStar },
      { href: "/hostel-rooms", label: "hostelRooms", icon: IconFileText },
      { href: "/agent-profile", label: "agentProfile", icon: IconUser },
      { href: "/staff-access", label: "staffAccess", icon: IconLock },
    ],
  },
  {
    title: "discovery",
    items: [
      { href: "/favorites", label: "favorites", icon: IconHeart },
      { href: "/saved-searches", label: "savedSearches", icon: IconSearch },
    ],
  },
  {
    title: "inbox",
    items: [
      { href: "/messages", label: "messages", icon: IconMessageCircle },
      { href: "/notifications", label: "notifications", icon: IconBell },
    ],
  },
  {
    title: "growth",
    items: [
      { href: "/referrals", label: "referrals", icon: IconGift },
      { href: "/premium", label: "premium", icon: IconSparkles },
    ],
  },
];

interface AccountSidebarLayoutProps {
  activeHref: string;
  children: ReactNode;
}

/**
 * Persistent account navigation — every logged-in user lands somewhere
 * inside this sidebar (profile, KYC, security, wallet, bookings,
 * ratings, favorites, messages...) instead of each page being an
 * island only reachable from the /account hub's link grid.
 */
export default function AccountSidebarLayout({ activeHref, children }: AccountSidebarLayoutProps) {
  const tNav = useTranslations("DashboardNav");
  const tHeader = useTranslations("Header");
  const t = useTranslations("AccountNav");
  const [profile, setProfile] = useState<UserProfile | null>(null);

  useEffect(() => {
    const token = localStorage.getItem("access_token");
    if (!token) return;
    let stale = false;
    getMyProfile(token)
      .then((p) => { if (!stale) setProfile(p); })
      .catch(() => {});
    return () => { stale = true; };
  }, []);

  // Marketplace pages use this sidebar, so it carries a way back to every role dashboard the user holds.
  const held = heldRoles(profile);
  const dashboardsGroup: AccountNavGroup = {
    title: "myDashboards",
    items: ROLE_DASHBOARDS.filter((r) => held.includes(r.role)).map((r) => ({
      href: r.href,
      label: r.labelKey,
      icon: IconDashboard,
    })),
  };
  const marketplaceGroup: AccountNavGroup = {
    title: "marketplace",
    items: MARKETPLACE_NAV_ITEMS.map((item) => ({ href: item.href, label: item.label, icon: item.icon })),
  };
  // The Marketplace section sits right after "Activity", matching the role sidebars.
  const activityIndex = ACCOUNT_NAV_GROUPS.findIndex((g) => g.title === "activity");
  const groups = [
    ...(profile ? [dashboardsGroup] : []),
    ...ACCOUNT_NAV_GROUPS.slice(0, activityIndex + 1),
    marketplaceGroup,
    ...ACCOUNT_NAV_GROUPS.slice(activityIndex + 1),
  ];
  // Marketplace entries share the role sidebars' translations, dashboard names the header's; the rest are account-specific.
  const tr = (group: AccountNavGroup, key: string) =>
    group === marketplaceGroup ? tNav(key) : group === dashboardsGroup && key !== "myDashboards" ? tHeader(key) : t(key);
  const sidebar = (
    <div className="flex flex-col gap-4">
            <div className="p-3.5 rounded-2xl bg-gradient-to-br from-slate-900 to-slate-900/90 border border-slate-800/80 text-white relative overflow-hidden">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full flex items-center justify-center shrink-0 overflow-hidden ring-2 ring-white/15">
                  <NavUserIcon size={40} />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-black tracking-tight                   text-white truncate">{t("accountTitle")}</p>
                                    <p className="text-xs text-slate-400 truncate mt-0.5">{t("accountSubtitle")}</p>
                </div>
              </div>
            </div>

            <nav className="flex flex-col gap-4">
              {groups.map((group) => (
                <div key={group.title} className="space-y-1">
                  <div className="px-3 py-1">
                    <span className="text-xs font-extrabold uppercase tracking-widest text-slate-500">
                      {tr(group, group.title)}
                    </span>
                  </div>
                  <div className="space-y-1">
                    {group.items.map((item) => {
                      const Icon = item.icon;
                      const iconSrc = NAV_ICON_BY_HREF[item.href];
                      const isActive = activeHref === item.href;
                      return (
                        <Link
                          key={item.href}
                          href={item.href}
                          className={`group relative w-full flex items-center gap-3.5 px-3 py-2.5 rounded-2xl text-sm font-bold transition-all duration-150 text-left ${
                            isActive
                              ? "bg-slate-850 text-white border border-slate-700/70 shadow-lg shadow-black/30"
                              : "text-slate-400 hover:text-white hover:bg-slate-900 border border-transparent"
                          }`}
                        >
                          {isActive && (
                            <span className="absolute left-0 top-2 bottom-2 w-1 rounded-r-full bg-amber-400" />
                          )}
                          <div
                            className={`w-12 h-12 rounded-xl flex items-center justify-center shrink-0 transition-colors ${
                              isActive
                                ? "bg-amber-400/15 text-amber-300"
                                : "bg-slate-900 text-slate-400 group-hover:bg-slate-800 group-hover:text-slate-200"
                            }`}
                          >
                            {iconSrc ? <NavIconImage src={iconSrc} size={32} /> : <Icon size={32} />}
                          </div>
                          <span className="flex-1 truncate tracking-tight">{tr(group, item.label)}</span>
                        </Link>
                      );
                    })}
                  </div>
                </div>
              ))}
            </nav>
    </div>
  );

  return (
    <SidebarFrame sidebar={sidebar}>
      <div className="py-6 px-4 sm:px-6 lg:px-8">
        <div className="max-w-6xl mx-auto">{children}</div>
      </div>
    </SidebarFrame>
  );
}
