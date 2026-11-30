import type { UserProfile } from "@/lib/api";

export type AppRole = "renter" | "landlord" | "agent" | "agency" | "student" | "driver" | "technician";

type RoleFlags = Pick<UserProfile, "is_agent" | "is_agency" | "is_landlord" | "is_student" | "is_technician" | "is_driver">;

/** Dashboard for each role, in the priority order used to pick a user's main dashboard. */
export const ROLE_DASHBOARDS: { role: AppRole; href: string; labelKey: string }[] = [
  { role: "agency", href: "/agency-dashboard", labelKey: "agencyDashboard" },
  { role: "agent", href: "/dashboard", labelKey: "agentDashboard" },
  { role: "landlord", href: "/landlord-portfolio", labelKey: "landlordDashboard" },
  { role: "technician", href: "/technician-dashboard", labelKey: "technicianDashboard" },
  { role: "driver", href: "/driver-dashboard", labelKey: "driverDashboard" },
  { role: "student", href: "/student-dashboard", labelKey: "studentDashboard" },
  { role: "renter", href: "/renter-dashboard", labelKey: "renterDashboard" },
];

/** Roles the user actually holds. Everyone is a renter; the rest need a profile. */
export function heldRoles(profile: RoleFlags | null): AppRole[] {
  const held = new Set<AppRole>(["renter"]);
  if (profile?.is_agent) held.add("agent");
  if (profile?.is_agency) held.add("agency");
  if (profile?.is_landlord) held.add("landlord");
  if (profile?.is_technician) held.add("technician");
  if (profile?.is_driver) held.add("driver");
  if (profile?.is_student) held.add("student");
  return ROLE_DASHBOARDS.map((r) => r.role).filter((role) => held.has(role));
}

export function dashboardHrefFor(profile: RoleFlags | null): string {
  const first = heldRoles(profile)[0];
  return ROLE_DASHBOARDS.find((r) => r.role === first)!.href;
}
