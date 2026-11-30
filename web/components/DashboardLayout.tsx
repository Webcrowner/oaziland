"use client";
import { ReactNode, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { getMyKycStatus, getMyProfile, type UserProfile } from "@/lib/api";
import { heldRoles } from "@/lib/roles";
import AddRolePanel from "@/components/AddRolePanel";
import { MARKETPLACE_NAV_ITEMS } from "@/components/marketplaceNav";
import SidebarFrame from "@/components/SidebarFrame";
import NavIconImage, { NAV_ICON_BY_HREF, NavCarIcon } from "@/components/navIcons";
import {
  IconDashboard,
  IconBuilding,
  IconBriefcase,
  IconWrench,
  IconGraduationCap,
  IconCompass,
  IconShield,
  IconCreditCard,
  IconFileText,
  IconStar,
  IconUser,
  IconMessageCircle,
  IconBell,
} from "@/components/Icons";

export interface NavItem {
  href: string;
  label: string;
  icon?: React.ComponentType<{ size?: number; className?: string }>;
  badge?: string | number;
  isUrgent?: boolean;
}

export interface NavGroup {
  title: string;
  items: NavItem[];
}

interface DashboardLayoutProps {
  currentRole: "renter" | "landlord" | "agent" | "student" | "driver" | "technician";
  activeHref: string;
  title: string;
  subtitle?: string;
  badge?: string;
  action?: ReactNode;
  children: ReactNode;
}

const ROLE_NAV: Record<
  "renter" | "landlord" | "agent" | "student" | "driver" | "technician",
  { roleLabel: string; roleIcon: React.ComponentType<{ size?: number; className?: string }>; defaultGroups: NavGroup[] }
> = {
  renter: {
    roleLabel: "renterSeeker",
    roleIcon: IconCompass,
    defaultGroups: [
      {
        title: "activityOrders",
        items: [
          { href: "/renter-dashboard", label: "overviewBookings", icon: IconDashboard },
          { href: "/bookings", label: "myEscrowBookings", icon: IconCreditCard },
          { href: "/favorites", label: "savedProperties", icon: IconBuilding },
          { href: "/saved-searches", label: "searchAlerts", icon: IconCompass },
        ],
      },
      {
        title: "accountTrust",
        items: [
          { href: "/kyc", label: "identityVerificationKyc", icon: IconShield },
          { href: "/wallet", label: "inAppWallet", icon: IconCreditCard },
          { href: "/ratings", label: "myRatingsReviews", icon: IconStar },
          { href: "/account", label: "profileSettings", icon: IconUser },
        ],
      },
      {
        title: "explore",
        items: [
          { href: "/search", label: "browseRentalsSales", icon: IconBuilding },
          { href: "/student-hostels", label: "studentAccommodations", icon: IconGraduationCap },
        ],
      },
    ],
  },
  landlord: {
    roleLabel: "landlordOwner",
    roleIcon: IconBuilding,
    defaultGroups: [
      {
        title: "portfolioManagement",
        items: [
          { href: "/landlord-portfolio", label: "portfolioAnalytics", icon: IconDashboard },
          { href: "/my-listings", label: "myProperties", icon: IconBuilding },
          { href: "/property-management", label: "leasesTenants", icon: IconBuilding },
          { href: "/list-property", label: "addNewProperty", icon: IconBuilding },
        ],
      },
      {
        title: "financialsAccount",
        items: [
          { href: "/wallet", label: "walletMomoPayouts", icon: IconCreditCard },
          { href: "/bookings", label: "escrowTransactions", icon: IconFileText },
          { href: "/kyc", label: "kycVerification", icon: IconShield },
          { href: "/ratings", label: "reviewsReputation", icon: IconStar },
          { href: "/account", label: "myProfileSettings", icon: IconUser },
        ],
      },
      {
        title: "specializedProperties",
        items: [
          { href: "/host-dashboard", label: "guestHouseHub", icon: IconBuilding },
          { href: "/hotel-dashboard", label: "hotelDashboard", icon: IconBuilding },
          { href: "/venue-dashboard", label: "eventVenuesHub", icon: IconBuilding },
        ],
      },
    ],
  },
  agent: {
    roleLabel: "agentBroker",
    roleIcon: IconBriefcase,
    defaultGroups: [
      {
        title: "dealPipeline",
        items: [
          { href: "/dashboard", label: "agentPerformance", icon: IconDashboard },
          { href: "/my-listings", label: "myProperties", icon: IconBuilding },
          { href: "/agency-dashboard", label: "agencyTeamHub", icon: IconBriefcase },
          { href: "/property-management", label: "leasesAgreements", icon: IconBuilding },
        ],
      },
      {
        title: "earningsVerification",
        items: [
          { href: "/wallet", label: "commissionWalletPayouts", icon: IconCreditCard },
          { href: "/kyc", label: "agentLicenseKyc", icon: IconShield },
          { href: "/ratings", label: "clientTestimonialsRating", icon: IconStar },
          { href: "/account", label: "profileSettings", icon: IconUser },
        ],
      },
      {
        title: "clientNetwork",
        items: [
          { href: "/agents", label: "agentDirectory", icon: IconBriefcase },
          { href: "/list-property", label: "listForClient", icon: IconBuilding },
        ],
      },
    ],
  },
  student: {
    roleLabel: "studentResident",
    roleIcon: IconGraduationCap,
    defaultGroups: [
      {
        title: "housingHub",
        items: [
          { href: "/student-dashboard", label: "myHostelRoom", icon: IconDashboard },
          { href: "/student-hostels", label: "browseHostels", icon: IconGraduationCap },
          { href: "/bookings", label: "escrowReceipts", icon: IconCreditCard },
          { href: "/wallet", label: "inAppWallet", icon: IconCreditCard },
          { href: "/favorites", label: "savedProperties", icon: IconBuilding },
        ],
      },
      {
        title: "myAccountTrust",
        items: [
          { href: "/kyc", label: "studentVerificationKyc", icon: IconShield },
          { href: "/ratings", label: "myReviews", icon: IconStar },
          { href: "/account", label: "profileSettings", icon: IconUser },
        ],
      },
    ],
  },
  driver: {
    roleLabel: "oazigoDriver",
    roleIcon: NavCarIcon,
    defaultGroups: [
      {
        title: "rideOps",
        items: [
          { href: "/driver-dashboard", label: "driverControlHub", icon: IconDashboard },
          { href: "/oazigo", label: "liveRideQueue", icon: NavCarIcon },
          { href: "/bookings", label: "rideEscrowBookings", icon: IconFileText },
        ],
      },
      {
        title: "earningsTrust",
        items: [
          { href: "/wallet", label: "walletMomoPayouts", icon: IconCreditCard },
          { href: "/kyc", label: "driverIdentityLicense", icon: IconShield },
          { href: "/ratings", label: "driverRatingReviews", icon: IconStar },
          { href: "/account", label: "profileSettings", icon: IconUser },
        ],
      },
    ],
  },
  technician: {
    roleLabel: "tasklnTechnician",
    roleIcon: IconWrench,
    defaultGroups: [
      {
        title: "serviceOperations",
        items: [
          { href: "/technician-dashboard", label: "earningsPerformance", icon: IconDashboard },
          { href: "/taskln-service", label: "acceptServiceJobs", icon: IconWrench },
          { href: "/bookings", label: "serviceBookings", icon: IconFileText },
        ],
      },
      {
        title: "financesVerification",
        items: [
          { href: "/wallet", label: "walletMomoPayouts", icon: IconCreditCard },
          { href: "/kyc", label: "artisanVerificationKyc", icon: IconShield },
          { href: "/ratings", label: "technicianRatings", icon: IconStar },
          { href: "/account", label: "profileSettings", icon: IconUser },
        ],
      },
    ],
  },
};

// Every role can buy and sell on the marketplace, so this group is appended to all dashboards.
const MARKETPLACE_GROUP: NavGroup = {
  title: "marketplace",
  items: MARKETPLACE_NAV_ITEMS,
};

const INBOX_GROUP: NavGroup = {
  title: "inbox",
  items: [
    { href: "/messages", label: "messages", icon: IconMessageCircle },
    { href: "/notifications", label: "notifications", icon: IconBell },
  ],
};

// Hotels, guest houses and venues can be owned by any account, not only landlords.
const HOSPITALITY_GROUP: NavGroup = {
  title: "hospitalityHubs",
  items: [
    { href: "/host-dashboard", label: "guestHouseHub", icon: IconBuilding },
    { href: "/hotel-dashboard", label: "hotelDashboard", icon: IconBuilding },
    { href: "/venue-dashboard", label: "eventVenuesHub", icon: IconBuilding },
  ],
};

const ALL_ROLES_SHORTCUTS = [
  { role: "renter", label: "renterHub", href: "/renter-dashboard", icon: IconCompass },
  { role: "landlord", label: "landlord", href: "/landlord-portfolio", icon: IconBuilding },
  { role: "agent", label: "agent", href: "/dashboard", icon: IconBriefcase },
  { role: "agency", label: "agency", href: "/agency-dashboard", icon: IconBriefcase },
  { role: "student", label: "student", href: "/student-dashboard", icon: IconGraduationCap },
  { role: "driver", label: "oazigo", href: "/driver-dashboard", icon: NavCarIcon },
  { role: "technician", label: "taskln", href: "/technician-dashboard", icon: IconWrench },
] as const;

export default function DashboardLayout({
  currentRole,
  activeHref,
  title,
  subtitle,
  badge,
  action,
  children,
}: DashboardLayoutProps) {
  const t = useTranslations("DashboardNav");
  const roleConfig = ROLE_NAV[currentRole];
  const RoleIcon = roleConfig.roleIcon;
  const baseGroups = roleConfig.defaultGroups;
  const hasHospitality = baseGroups.some((g) => g.items.some((i) => i.href === "/hotel-dashboard"));
  const groupsToRender = [
    ...baseGroups,
    ...(hasHospitality ? [] : [HOSPITALITY_GROUP]),
    MARKETPLACE_GROUP,
    INBOX_GROUP,
  ];
  const [kycState, setKycState] = useState<"unknown" | "missing" | "pending" | "ok">("unknown");
  const [profile, setProfile] = useState<UserProfile | null>(null);

  useEffect(() => {
    const token = localStorage.getItem("access_token");
    if (!token) return;
    let stale = false;
    getMyKycStatus(token)
      .then((kyc) => {
        if (stale) return;
        setKycState(kyc === null ? "missing" : kyc.kyc_status === "VERIFIED" ? "ok" : "pending");
      })
      .catch(() => {});
    getMyProfile(token)
      .then((p) => { if (!stale) setProfile(p); })
      .catch(() => {});
    return () => { stale = true; };
  }, []);

  const held = heldRoles(profile);
  const personaShortcuts = ALL_ROLES_SHORTCUTS.filter((item) => item.role === currentRole || held.includes(item.role));

  const sidebar = (
    <div className="flex flex-col gap-4">
      <div className="p-3.5 rounded-2xl bg-gradient-to-br from-slate-900 to-slate-900/90 border border-slate-800/80 text-white relative overflow-hidden">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-amber-400 to-amber-500 text-slate-950 flex items-center justify-center font-black shadow-md shadow-amber-500/25 shrink-0">
            <RoleIcon size={20} />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-black tracking-tight text-white truncate">{t(roleConfig.roleLabel)}</p>
            <p className="text-xs text-slate-400 truncate mt-0.5">{t("verifiedWorkspace")}</p>
          </div>
        </div>
      </div>

      <nav className="flex flex-col gap-4">
        {groupsToRender.map((group) => (
          <div key={group.title} className="space-y-1">
            <div className="px-3 py-1">
              <span className="text-xs font-extrabold uppercase tracking-widest text-slate-500">              {t(group.title)}</span>
            </div>
            {group === MARKETPLACE_GROUP && (kycState === "missing" || kycState === "pending") && (
              <Link
                href="/kyc"
                className="mx-1 block rounded-xl border border-amber-800/80 bg-amber-950/60 px-3 py-2 text-xs font-bold text-amber-300 hover:bg-amber-950"
              >
                              {kycState === "missing" ? t("kycMissingNotice") : t("kycPendingNotice")}
              </Link>
            )}
            <div className="space-y-1">
              {group.items.map((item) => {
                const Icon = item.icon || IconDashboard;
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
                    {isActive && <span className="absolute left-0 top-2 bottom-2 w-1 rounded-r-full bg-amber-400" />}
                    <div
                      className={`w-12 h-12 rounded-xl flex items-center justify-center shrink-0 transition-colors ${
                        isActive
                          ? "bg-amber-400/15 text-amber-300"
                          : "bg-slate-900 text-slate-400 group-hover:bg-slate-800 group-hover:text-slate-200"
                      }`}
                    >
                      {iconSrc ? <NavIconImage src={iconSrc} size={32} /> : <Icon size={32} />}
                    </div>
                    <span className="flex-1 truncate tracking-tight">{t(item.label)}</span>
                    {item.badge !== undefined && (
                      <span
                        className={`text-[10px] font-black px-2 py-0.5 rounded-full shrink-0 ${
                          isActive
                            ? "bg-amber-400 text-slate-950"
                            : item.isUrgent
                            ? "bg-rose-950/80 text-rose-300 border border-rose-800/80"
                            : "bg-amber-950/80 text-amber-300 border border-amber-800/80"
                        }`}
                      >
                        {item.badge}
                      </span>
                    )}
                  </Link>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      <div className="pt-2 border-t border-slate-800 flex flex-col gap-2">
        <div className="px-3 pt-1">
          <span className="text-xs font-extrabold uppercase tracking-widest text-slate-500">{t("switchPersona")}</span>
        </div>
        <div className="grid grid-cols-2 gap-1 px-1">
          {personaShortcuts.map((item) => {
            const Icon = item.icon;
            const isCurrentRole = item.role === currentRole;
            return (
              <Link
                key={item.role}
                href={item.href}
                className={`flex items-center gap-1.5 text-xs font-bold px-2 py-1.5 rounded-lg transition-colors truncate ${
                  isCurrentRole ? "bg-amber-400/15 text-amber-300" : "text-slate-400 hover:text-white hover:bg-slate-900"
                }`}
              >
                <Icon size={13} className="shrink-0" />
                <span className="truncate">{t(item.label)}</span>
              </Link>
            );
          })}
        </div>
        {profile && <AddRolePanel held={held} onAdded={setProfile} />}
      </div>
    </div>
  );

  return (
    <SidebarFrame sidebar={sidebar}>
      <div className="py-6 px-4 sm:px-6 lg:px-8">
        <div className="max-w-6xl mx-auto">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 mb-8">
            <div>
              <div className="flex items-center gap-2.5 mb-1">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-extrabold uppercase tracking-wider bg-amber-100 text-amber-900 border border-amber-200">
                  <RoleIcon size={12} className="text-amber-700" />
                  <span>{t(roleConfig.roleLabel)}</span>
                </span>
                {badge && (
                  <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-slate-200 text-slate-800">{badge}</span>
                )}
              </div>
              <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">{title}</h1>
              {subtitle && <p className="text-xs sm:text-sm text-slate-500 mt-1">{subtitle}</p>}
            </div>

            {action && <div className="self-start md:self-auto">{action}</div>}
          </div>

          {children}
        </div>
      </div>
    </SidebarFrame>
  );
}
