import {
  emptyRoomTypeForm, emptySpaceForm, roomTypeFormFrom, roomTypePayload, spaceFormFrom, spacePayload, splitAmenities,
  validateRoomTypeForm, validateSpaceForm,
} from "../ownerStay";
import type { OwnerRoomType, OwnerVenueSpace } from "../api";

const form = (over = {}) => ({ ...emptyRoomTypeForm(), name: "Suite", rate: "55000", ...over });

describe("room type form", () => {
  it("accepts a priced, named room type", () => {
    expect(validateRoomTypeForm(form())).toBeNull();
  });

  it("explains each mistake", () => {
    expect(validateRoomTypeForm(form({ name: " " }))).toMatch(/name/);
    for (const rate of ["", "0", "12.5", "abc", "10000001"]) expect(validateRoomTypeForm(form({ rate }))).toMatch(/whole francs/);
    expect(validateRoomTypeForm(form({ count: "501" }))).toMatch(/0 and 500/);
    expect(validateRoomTypeForm(form({ count: "0" }))).toBeNull();
    expect(validateRoomTypeForm(form({ capacity: "0" }))).toMatch(/1 and 20/);
    expect(validateRoomTypeForm(form({ size: "5000" }))).toMatch(/m²/);
    expect(validateRoomTypeForm(form({ description: "x".repeat(2001) }))).toMatch(/2000/);
  });

  it("cleans amenities and sends numbers as the server expects", () => {
    expect(splitAmenities(" Wi-Fi, fan ,wi-fi,, Kitchenette ")).toEqual(["Wi-Fi", "fan", "Kitchenette"]);
    expect(roomTypePayload(form({ name: "  Deluxe   double ", amenities: "Wi-Fi, Fan", size: "24.5", bedSetup: " 1 queen " }), "rt-1")).toEqual({
      room_type: "rt-1", name: "Deluxe double", category: "STANDARD", capacity: 2, base_rate_xaf: "55000", room_count: 1,
      bed_setup: "1 queen", size_sqm: "24.5", description: "", amenities: ["Wi-Fi", "Fan"],
    });
    expect(roomTypePayload(form())).not.toHaveProperty("room_type");
    expect(roomTypePayload(form()).size_sqm).toBeNull();
  });

  it("fills the form from a room type, using the owner's total room count", () => {
    const rt = {
      id: "rt-1", name: "Studio", category: "FAMILY", capacity: 3, base_rate_xaf: "22000.00", photos: [], room_count: 2, total_rooms: 4,
      amenities: ["Fan", "Wi-Fi"], bed_setup: "1 double", size_sqm: "24.00", description: "Nice",
    } as OwnerRoomType;
    expect(roomTypeFormFrom(rt)).toMatchObject({ name: "Studio", rate: "22000", count: "4", size: "24", amenities: "Fan, Wi-Fi", category: "FAMILY" });
  });
});

describe("venue space form", () => {
  const space = (over = {}) => ({ ...emptySpaceForm(), name: "Garden", price: "15000", ...over });

  it("checks the name, price and capacities", () => {
    expect(validateSpaceForm(space())).toBeNull();
    expect(validateSpaceForm(space({ name: "" }))).toMatch(/name/);
    expect(validateSpaceForm(space({ price: "0" }))).toMatch(/above zero/);
    expect(validateSpaceForm(space({ banquet: "2.5" }))).toMatch(/whole numbers/);
  });

  it("sends blank capacities as null so editing can clear them", () => {
    expect(spacePayload(space({ theatre: "200" }), "s-1")).toEqual({
      space: "s-1", space_name: "Garden", base_price_per_hour_xaf: "15000", capacity_theatre: 200, capacity_banquet: null,
      capacity_cocktail: null, capacity_classroom: null, catering_policy: "APPROVED_EXTERNAL",
    });
  });

  it("fills the form from a space", () => {
    const s = { id: "s", space_name: "Hall", base_price_per_hour_xaf: "25000.00", capacity_theatre: 200, capacity_banquet: null, catering_policy: "BYOC" } as OwnerVenueSpace;
    expect(spaceFormFrom(s)).toMatchObject({ name: "Hall", price: "25000", theatre: "200", banquet: "", catering: "BYOC" });
  });
});
