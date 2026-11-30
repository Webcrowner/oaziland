import { afterEach, describe, expect, it, vi } from "vitest";
import { createGuestHouse, createHotel, createVenue } from "./api";

function respond(status: number, body: unknown) {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: status < 400, status, json: async () => body }));
}

afterEach(() => vi.unstubAllGlobals());

const hotel = { quarter: "q", room_types: [] };

describe("posting a listing surfaces what the server says to fix", () => {
  it("uses the server's detail message", async () => {
    respond(400, { detail: "Enter the nightly rate in whole francs, from 1 XAF." });
    await expect(createHotel(hotel, "tok")).rejects.toThrow("Enter the nightly rate in whole francs, from 1 XAF.");
  });

  it("falls back to the first field error from validation", async () => {
    respond(400, { quarter: ["This field is required."] });
    await expect(createVenue({ quarter: "", spaces: [] }, "tok")).rejects.toThrow("This field is required.");
  });

  it("gives an empty message when the body has nothing readable, so the page shows its generic text", async () => {
    respond(500, {});
    await expect(createGuestHouse({ quarter: "q" }, "tok")).rejects.toThrow(/^$/);
  });

  it("returns the created place on success", async () => {
    respond(201, { id: "h-1" });
    await expect(createHotel(hotel, "tok")).resolves.toEqual({ id: "h-1" });
  });
});
