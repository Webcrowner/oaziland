import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import VenueOwnerBookingsPanel from "./VenueOwnerBookingsPanel";
import { renderWithIntl } from "./oazigo/test-utils";

const listVenueBookings = vi.fn();
vi.mock("@/lib/api", () => ({ listVenueBookings: (...a: unknown[]) => listVenueBookings(...a), eventBookingAction: vi.fn() }));

const booking = (id: string, venue: string, space: string) => ({
  id, venue_id: venue, space_name: space, organiser_name: "Ada", event_date: "2031-05-01", start_time: "09:00:00", end_time: "12:00:00",
  guest_count: 40, total_cost_xaf: "75000", status: "PENDING", deposit_paid: false, balance_paid: false, payment_held: false,
  payout_due_at: null, balance_due_at: null, owner_payout_xaf: null, cancellation: null,
});

beforeEach(() => {
  localStorage.setItem("access_token", "tok");
  listVenueBookings.mockResolvedValue([booking("b1", "v-1", "Main Hall"), booking("b2", "v-2", "Garden"), booking("b3", "v-2", "Terrace")]);
});

describe("VenueOwnerBookingsPanel", () => {
  it("shows only the selected venue's bookings and says how many sit at the others", async () => {
    renderWithIntl(<VenueOwnerBookingsPanel venueId="v-1" />);

    expect(await screen.findByText(/Main Hall/)).toBeTruthy();
    expect(screen.queryByText(/Garden/)).toBeNull();
    expect(screen.getByText(/2 bookings at your other venues/)).toBeTruthy();
  });

  it("points to the other venues when the selected one has no bookings", async () => {
    renderWithIntl(<VenueOwnerBookingsPanel venueId="v-3" />);

    expect(await screen.findByText(/3 bookings at your other venues/)).toBeTruthy();
    expect(screen.queryByText(/Main Hall/)).toBeNull();
  });

  it("shows every booking when no venue is chosen", async () => {
    renderWithIntl(<VenueOwnerBookingsPanel />);

    expect(await screen.findByText(/Terrace/)).toBeTruthy();
    expect(screen.getByText(/Garden/)).toBeTruthy();
  });
});
