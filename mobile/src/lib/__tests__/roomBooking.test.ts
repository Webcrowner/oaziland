import { addDays, bookability, cheapestRate, isIsoDate, maxGuests, nightsBetween, suggestCheckOut, todayIso, validateStayDates } from "../roomBooking";
import { translate, type Translate } from "../../i18n/translate";

describe("dates", () => {
  it("accepts only real calendar dates", () => {
    expect(isIsoDate("2027-03-20")).toBe(true);
    for (const bad of ["", "2027-3-20", "2027-02-30", "20/03/2027", "tomorrow"]) expect(isIsoDate(bad)).toBe(false);
  });

  it("counts nights and adds days across month and year ends", () => {
    expect(nightsBetween("2027-03-20", "2027-03-23")).toBe(3);
    expect(addDays("2027-12-31", 1)).toBe("2028-01-01");
    expect(addDays("2027-02-28", 1)).toBe("2027-03-01");
  });

  it("uses the device's calendar day, not UTC", () => {
    const lateEvening = new Date("2027-03-20T23:30:00");
    expect(todayIso(lateEvening)).toBe("2027-03-20");
  });

  it("explains what is wrong with the dates, in the guest's language", () => {
    const today = "2027-03-20";
    expect(validateStayDates("2027-03-21", "2027-03-23", today)).toBeNull();
    expect(validateStayDates("", "2027-03-23", today)).toMatch(/YYYY-MM-DD/);
    expect(validateStayDates("2027-03-19", "2027-03-23", today)).toMatch(/not in the past/);
    expect(validateStayDates("2027-03-21", "2027-03-21", today)).toMatch(/after check-in/);
    expect(validateStayDates("2027-03-21", "2027-06-21", today)).toMatch(/60 nights/);
    const french: Translate = (key, params) => translate("fr", key, params);
    expect(validateStayDates("2027-03-21", "2027-03-20", today, french)).toBe("Le départ doit être après l'arrivée.");
  });

  it("suggests the next day as check-out unless the guest's is still later", () => {
    expect(suggestCheckOut("2027-03-21", "")).toBe("2027-03-22");
    expect(suggestCheckOut("2027-03-21", "2027-03-20")).toBe("2027-03-22");
    expect(suggestCheckOut("2027-03-21", "2027-03-25")).toBe("2027-03-25");
    expect(suggestCheckOut("2027-03", "2027-03-25")).toBe("2027-03-25");
  });
});

describe("rooms", () => {
  const room = { room_count: 3, capacity: 2 };

  it("says whether a room type can be booked", () => {
    expect(bookability(room, undefined, 2)).toBe("ok");
    expect(bookability(room, { rooms_free: 1 }, 2)).toBe("ok");
    expect(bookability(room, { rooms_free: 0 }, 2)).toBe("soldOut");
    expect(bookability(room, undefined, 3)).toBe("tooSmall");
    expect(bookability({ ...room, room_count: 0 }, undefined, 1)).toBe("unavailable");
  });

  it("finds the largest party and the lowest rate", () => {
    expect(maxGuests([{ room_count: 1, capacity: 2 }, { room_count: 1, capacity: 5 }])).toBe(5);
    expect(maxGuests([])).toBe(1);
    expect(cheapestRate([{ base_rate_xaf: "35000.00" }, { base_rate_xaf: "22000.00" }])).toBe(22000);
    expect(cheapestRate([])).toBeNull();
  });
});
