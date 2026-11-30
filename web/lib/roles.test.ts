import { describe, expect, it } from "vitest";
import { dashboardHrefFor, heldRoles } from "./roles";

const none = { is_agent: false, is_agency: false, is_landlord: false, is_student: false, is_technician: false, is_driver: false };

describe("roles", () => {
  it("treats everyone as a renter and lists only held roles", () => {
    expect(heldRoles(null)).toEqual(["renter"]);
    expect(heldRoles({ ...none, is_student: true, is_driver: true })).toEqual(["driver", "student", "renter"]);
  });

  it("picks the main dashboard by role priority", () => {
    expect(dashboardHrefFor(null)).toBe("/renter-dashboard");
    expect(dashboardHrefFor({ ...none, is_student: true })).toBe("/student-dashboard");
    expect(dashboardHrefFor({ ...none, is_student: true, is_agent: true })).toBe("/dashboard");
    expect(dashboardHrefFor({ ...none, is_agent: true, is_agency: true })).toBe("/agency-dashboard");
  });
});
