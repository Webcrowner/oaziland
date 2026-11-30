import {
  emptyHostelRoomForm, emptyHostelTypeForm, emptySemesterForm, freePlaceCount, hostelRoomPayload, hostelTypeFormFrom, hostelTypePayload,
  roomsWithSpace, semesterPayload, validateAllocation, validateHostelRoomForm, validateHostelTypeForm, validateSemesterForm,
} from "../hostelOwner";
import type { HostelBoard, HostelOwnerRoomType } from "../api";
import { translate, type Translate } from "../../i18n/translate";

const typeForm = (over = {}) => ({ ...emptyHostelTypeForm(), name: "Self-contain", price: "40000", ...over });

describe("hostel room type form", () => {
  it("accepts a named, priced room type", () => {
    expect(validateHostelTypeForm(typeForm())).toBeNull();
  });

  it("explains each mistake", () => {
    expect(validateHostelTypeForm(typeForm({ name: "" }))).toMatch(/name/);
    for (const price of ["", "0", "12.5", "x", "10000001"]) expect(validateHostelTypeForm(typeForm({ price }))).toMatch(/whole francs/);
    expect(validateHostelTypeForm(typeForm({ beds: "21" }))).toMatch(/1 and 20 beds/);
    expect(validateHostelTypeForm(typeForm({ size: "0" }))).toMatch(/m²/);
  });

  it("sends one bed for a whole-room type and the chosen beds for a per-bed type", () => {
    expect(hostelTypePayload(typeForm({ beds: "4" })).beds_per_room).toBe(1);
    expect(hostelTypePayload(typeForm({ occupancy: "PER_BED", beds: "4" }), "rt-1")).toMatchObject({
      room_type: "rt-1", occupancy_model: "PER_BED", beds_per_room: 4, price_xaf: "40000", price_period: "MONTH", size_sqm: null,
    });
  });

  it("fills the form from a room type", () => {
    const rt = {
      id: "r", name: "Studio", unit_type: "STUDIO", occupancy_model: "PER_UNIT", beds_per_room: 1, price_xaf: "55000.00", price_period: "SEMESTER",
      size_sqm: "18.00", private_bathroom: true, furnished: false, description: "Bright", photos: [], total_places: 3, available_places: 1, is_active: true, rooms: [],
    } as HostelOwnerRoomType;
    expect(hostelTypeFormFrom(rt)).toMatchObject({ name: "Studio", price: "55000", period: "SEMESTER", size: "18", privateBathroom: true });
  });
});

describe("hostel rooms", () => {
  it("needs a room code, and bed count only when no room type is chosen", () => {
    expect(validateHostelRoomForm({ ...emptyHostelRoomForm(), code: "" })).toMatch(/room code/i);
    expect(validateHostelRoomForm({ ...emptyHostelRoomForm(), code: "A-101" })).toBeNull();
    expect(validateHostelRoomForm({ ...emptyHostelRoomForm(), code: "A-101", beds: "0" })).toMatch(/beds/);
    expect(validateHostelRoomForm({ ...emptyHostelRoomForm(), code: "A-101", roomTypeId: "rt", beds: "0" })).toBeNull();
  });

  it("lets a room type decide the room, otherwise sends the kind and beds", () => {
    expect(hostelRoomPayload({ ...emptyHostelRoomForm(), code: " A-1 ", roomTypeId: "rt" })).toEqual({ room_code: "A-1", room_type: "rt" });
    expect(hostelRoomPayload({ ...emptyHostelRoomForm(), code: "B-2", occupancy: "PER_UNIT" })).toEqual({
      room_code: "B-2", unit_type: "SHARED_ROOM", occupancy_model: "PER_UNIT", bed_capacity: 1,
    });
  });
});

describe("semesters", () => {
  const ok = { ...emptySemesterForm(), institution: 3, name: "Sem 1", start: "2027-09-01", end: "2028-01-31", billing: "2027-09-15" };

  it("checks institution, name and dates", () => {
    expect(validateSemesterForm(ok)).toBeNull();
    expect(validateSemesterForm({ ...ok, institution: null })).toMatch(/institution/i);
    expect(validateSemesterForm({ ...ok, name: " " })).toMatch(/name/);
    expect(validateSemesterForm({ ...ok, start: "2027-9-1" })).toMatch(/YYYY-MM-DD/);
    expect(validateSemesterForm({ ...ok, end: "2027-09-01" })).toMatch(/after the start/);
    const french: Translate = (key, params) => translate("fr", key, params);
    expect(validateSemesterForm({ ...ok, institution: null }, french)).toMatch(/établissement/);
  });

  it("sends the dates under the server's names", () => {
    expect(semesterPayload(ok)).toEqual({ institution: 3, name: "Sem 1", start_date: "2027-09-01", end_date: "2028-01-31", billing_due_date: "2027-09-15" });
  });
});

describe("placing students", () => {
  const board = {
    rooms: [
      { id: "r1", room_code: "A-1", places: [{ bed: 1, allocation: { id: "a" } }, { bed: 2, allocation: null }] },
      { id: "r2", room_code: "A-2", places: [{ bed: null, allocation: { id: "b" } }] },
      { id: "r3", room_code: "A-3", places: [{ bed: null, allocation: null }] },
    ],
  } as unknown as HostelBoard;

  it("finds rooms with room left and counts the free places", () => {
    expect(roomsWithSpace(board).map((r) => r.id)).toEqual(["r1", "r3"]);
    expect(freePlaceCount(board)).toBe(2);
  });

  it("needs a student and a room", () => {
    expect(validateAllocation("", "r1")).toMatch(/student/i);
    expect(validateAllocation("677000111", "")).toMatch(/room/i);
    expect(validateAllocation("677000111", "r1")).toBeNull();
  });
});
