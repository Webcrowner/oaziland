import { translateEnglish, type Translate } from "../i18n/translate";
import { isIsoDate } from "./roomBooking";
import type { HostelBoard, HostelOwnerRoomType } from "./api";

export const UNIT_TYPES = ["SHARED_ROOM", "SELF_CONTAIN", "STUDIO", "ONE_BED_APARTMENT", "MULTI_BED_APARTMENT", "POSTGRAD_UNIT", "INTERNATIONAL_UNIT"] as const;
export const PERIODS = ["MONTH", "SEMESTER", "YEAR"] as const;
export type UnitType = (typeof UNIT_TYPES)[number];
export type PricePeriod = (typeof PERIODS)[number];
export type Occupancy = "PER_UNIT" | "PER_BED";

const WHOLE = /^\d+$/;
const inRange = (value: string, min: number, max: number) => WHOLE.test(value.trim()) && Number(value) >= min && Number(value) <= max;

// ---------------------------------------------------------------- room types (what students browse and book)

export interface HostelTypeForm {
  name: string; unitType: string; occupancy: Occupancy; beds: string; price: string; period: PricePeriod; size: string;
  privateBathroom: boolean; furnished: boolean; description: string;
}

export const emptyHostelTypeForm = (): HostelTypeForm => ({
  name: "", unitType: "SELF_CONTAIN", occupancy: "PER_UNIT", beds: "1", price: "", period: "MONTH", size: "",
  privateBathroom: false, furnished: false, description: "",
});

export function hostelTypeFormFrom(rt: HostelOwnerRoomType): HostelTypeForm {
  return {
    name: rt.name, unitType: rt.unit_type, occupancy: rt.occupancy_model, beds: String(rt.beds_per_room), price: String(Math.round(Number(rt.price_xaf))),
    period: rt.price_period, size: rt.size_sqm ? String(Number(rt.size_sqm)) : "", privateBathroom: rt.private_bathroom, furnished: rt.furnished, description: rt.description ?? "",
  };
}

export function validateHostelTypeForm(f: HostelTypeForm, t: Translate = translateEnglish): string | null {
  if (!f.name.trim() || f.name.trim().length > 120) return t("hostelOwn.error.typeName");
  if (!inRange(f.beds, 1, 20)) return t("hostelOwn.error.beds");
  if (!inRange(f.price, 1, 10000000)) return t("hostelOwn.error.price");
  if (f.size.trim()) {
    const size = Number(f.size);
    if (!Number.isFinite(size) || size < 1 || size > 1000) return t("hostelOwn.error.size");
  }
  if (f.description.length > 2000) return t("hostelOwn.error.description");
  return null;
}

export function hostelTypePayload(f: HostelTypeForm, editingId?: string | null) {
  return {
    ...(editingId ? { room_type: editingId } : {}),
    name: f.name.trim().replace(/\s+/g, " "), unit_type: f.unitType, occupancy_model: f.occupancy,
    beds_per_room: f.occupancy === "PER_BED" ? Number(f.beds) : 1, price_xaf: String(Number(f.price)), price_period: f.period,
    size_sqm: f.size.trim() ? String(Number(f.size)) : null, private_bathroom: f.privateBathroom, furnished: f.furnished, description: f.description.trim(),
  };
}

// ---------------------------------------------------------------- rooms

export interface HostelRoomForm { code: string; roomTypeId: string; unitType: string; occupancy: Occupancy; beds: string }

export const emptyHostelRoomForm = (): HostelRoomForm => ({ code: "", roomTypeId: "", unitType: "SHARED_ROOM", occupancy: "PER_BED", beds: "2" });

export function validateHostelRoomForm(f: HostelRoomForm, t: Translate = translateEnglish): string | null {
  if (!f.code.trim() || f.code.trim().length > 50) return t("hostelOwn.error.roomCode");
  if (!f.roomTypeId && f.occupancy === "PER_BED" && !inRange(f.beds, 1, 20)) return t("hostelOwn.error.beds");
  return null;
}

/** With a room type the room takes that type's kind, letting and beds; without one the form says which. */
export function hostelRoomPayload(f: HostelRoomForm) {
  if (f.roomTypeId) return { room_code: f.code.trim(), room_type: f.roomTypeId };
  return { room_code: f.code.trim(), unit_type: f.unitType, occupancy_model: f.occupancy, bed_capacity: f.occupancy === "PER_BED" ? Number(f.beds) : 1 };
}

// ---------------------------------------------------------------- institutions and semesters

export interface SemesterForm { institution: number | null; name: string; start: string; end: string; billing: string }
export const emptySemesterForm = (): SemesterForm => ({ institution: null, name: "", start: "", end: "", billing: "" });

export function validateSemesterForm(f: SemesterForm, t: Translate = translateEnglish): string | null {
  if (f.institution === null) return t("hostelOwn.error.institution");
  if (!f.name.trim() || f.name.trim().length > 100) return t("hostelOwn.error.semesterName");
  if (![f.start, f.end, f.billing].every(isIsoDate)) return t("hostelOwn.error.dates");
  if (f.end <= f.start) return t("hostelOwn.error.dateOrder");
  return null;
}

export function semesterPayload(f: SemesterForm) {
  return { institution: f.institution, name: f.name.trim(), start_date: f.start, end_date: f.end, billing_due_date: f.billing };
}

// ---------------------------------------------------------------- placing students

export type Room = HostelBoard["rooms"][number];

export const roomsWithSpace = (board: HostelBoard): Room[] => board.rooms.filter((r) => r.places.some((p) => !p.allocation));
export const freePlaceCount = (board: HostelBoard): number => board.rooms.reduce((n, r) => n + r.places.filter((p) => !p.allocation).length, 0);

export function validateAllocation(student: string, unitId: string, t: Translate = translateEnglish): string | null {
  if (!student.trim()) return t("hostelOwn.error.student");
  if (!unitId) return t("hostelOwn.error.room");
  return null;
}
