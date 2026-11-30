import { nationalDigits, toE164 } from "../phone";

describe("Cameroon phone numbers", () => {
  it("accepts the national digits, with or without the country code, in any format", () => {
    for (const typed of ["677112233", "+237 677 11 22 33", "237677112233", "00237677112233", "677-11-22-33", " (677) 112233 "]) {
      expect(toE164(typed)).toBe("+237677112233");
    }
  });

  it("is empty until something is typed, ignores non-digits and caps at 9 digits", () => {
    expect(toE164("")).toBe("");
    expect(toE164("abc")).toBe("");
    expect(nationalDigits("6771122339999")).toBe("677112233");
    expect(toE164("67")).toBe("+23767");
  });

  it("does not eat a national number that merely starts with 237", () => {
    expect(nationalDigits("237123456")).toBe("237123456");
  });
});
