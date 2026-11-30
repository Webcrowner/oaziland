import { buildRoomTypes, buildSpaces, newRoomDraft, newSpaceDraft, validateStay, type StayForm } from "../stayListing";
import { translate, type Translate } from "../../i18n/translate";

const room = (over: Partial<ReturnType<typeof newRoomDraft>> = {}) => ({ ...newRoomDraft(), ...over });
const form = (over: Partial<StayForm> = {}): StayForm => ({
  kind: "hotel", quarterId: "q1", name: "", rooms: [room({ rate: "30000" })], spaces: [newSpaceDraft()], ...over,
});

describe("validateStay", () => {
  it("accepts a simple hotel with one priced room type", () => {
    expect(validateStay(form())).toBeNull();
  });

  it("needs a neighbourhood", () => {
    expect(validateStay(form({ quarterId: "" }))).toMatch(/neighbourhood/i);
  });

  it("rejects bad nightly rates, room counts and capacities, naming the room type", () => {
    for (const rate of ["", "abc", "0", "1500.5", "-3"]) {
      expect(validateStay(form({ rooms: [room({ rate })] }))).toMatch(/room type 1.*whole francs/);
    }
    expect(validateStay(form({ rooms: [room({ rate: "100", count: "0" })] }))).toMatch(/between 1 and 500 rooms/);
    expect(validateStay(form({ rooms: [room({ rate: "100", capacity: "21" })] }))).toMatch(/between 1 and 20 guests/);
  });

  it("requires a name for every room type once there are several, and rejects twins", () => {
    const two = [room({ name: "Suite", rate: "50000" }), room({ rate: "30000" })];
    expect(validateStay(form({ rooms: two }))).toMatch(/Give room type 2 a name/);
    expect(validateStay(form({ rooms: [room({ name: "Suite", rate: "1" }), room({ name: " suite ", rate: "2" })] }))).toMatch(/Two room types are called/);
  });

  it("makes a guest house's rooms optional but its name required", () => {
    const base = form({ kind: "guestHouse", name: "Auberge", rooms: [room()] });
    expect(validateStay(base)).toBeNull();
    expect(buildRoomTypes(base)).toEqual([]);
    expect(validateStay({ ...base, name: " " })).toMatch(/guest house a name/);
    expect(validateStay({ ...base, rooms: [room({ rate: "20000" })] })).toBeNull();
  });

  it("checks every venue space", () => {
    const ok = { ...newSpaceDraft(), name: "Hall", price: "25000" };
    expect(validateStay(form({ kind: "venue", spaces: [ok] }))).toBeNull();
    expect(validateStay(form({ kind: "venue", spaces: [ok, { ...ok, name: "" }] }))).toMatch(/space 2 a name/);
    expect(validateStay(form({ kind: "venue", spaces: [{ ...ok, price: "0" }] }))).toMatch(/above zero/);
    expect(validateStay(form({ kind: "venue", spaces: [{ ...ok, theatre: "1.5" }] }))).toMatch(/whole numbers/);
  });

  it("speaks French when asked", () => {
    const french: Translate = (key, params) => translate("fr", key, params);
    expect(validateStay(form({ quarterId: "" }), french)).toBe("Choisissez le quartier.");
  });
});

describe("payloads", () => {
  it("sends every room type with numbers as numbers and the rate as a whole-franc string", () => {
    const f = form({ rooms: [room({ name: "  Deluxe  double ", category: "DELUXE", rate: "45000", count: "4", capacity: "3" }), room({ name: "Std", rate: "20000" })] });
    expect(buildRoomTypes(f)).toEqual([
      { name: "Deluxe double", category: "DELUXE", capacity: 3, base_rate_xaf: "45000", room_count: 4 },
      { name: "Std", category: "STANDARD", capacity: 2, base_rate_xaf: "20000", room_count: 1 },
    ]);
  });

  it("leaves a lone hotel room unnamed so the server names it, but names a guest house's", () => {
    expect(buildRoomTypes(form())[0].name).toBeUndefined();
    expect(buildRoomTypes(form({ kind: "guestHouse", name: "A" }))[0].name).toBe("Double room");
  });

  it("sends venue spaces with optional capacities left out", () => {
    const f = form({ kind: "venue", spaces: [{ name: " Hall ", theatre: "200", banquet: "", price: "25000" }] });
    expect(buildSpaces(f)).toEqual([{ space_name: "Hall", capacity_theatre: 200, capacity_banquet: undefined, base_price_per_hour_xaf: "25000" }]);
  });
});
