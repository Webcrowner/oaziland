import type { ComponentProps } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import GuestHouseRoomsManager from "./GuestHouseRoomsManager";
import { renderWithIntl } from "./oazigo/test-utils";

const mocks = vi.hoisted(() => ({ listMyGuestHouses: vi.fn(), removeGuestHouseAgent: vi.fn() }));

vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, children, ...props }: ComponentProps<"a">) => <a href={href} {...props}>{children}</a>,
}));
vi.mock("@/lib/api", () => ({
  listMyGuestHouses: mocks.listMyGuestHouses,
  removeGuestHouseAgent: mocks.removeGuestHouseAgent,
  setGuestHouseName: vi.fn(),
}));
vi.mock("@/components/HotelRoomTypesEditor", () => ({ default: () => <div>room editor</div> }));
vi.mock("@/components/StaysPanel", () => ({ default: () => null }));
vi.mock("@/components/ChannelCalendarsPanel", () => ({ default: () => <div>booking sites</div> }));
vi.mock("@/components/ListingStateControl", () => ({ default: () => <div>take down</div> }));

const house = {
  id: "g1", name: "Auberge", quarter_name: "Kribi", owner_name: "Paul", verified: false,
  listed_by: null, listed_by_name: null, my_access: "owner", listing_state: "live", room_types: [],
};

describe("GuestHouseRoomsManager", () => {
  beforeEach(() => {
    localStorage.setItem("access_token", "t");
    mocks.listMyGuestHouses.mockReset();
    mocks.removeGuestHouseAgent.mockReset();
  });

  it("tells the owner the guest house is waiting for review and lets them remove its agent", async () => {
    mocks.listMyGuestHouses.mockResolvedValue([{ ...house, listed_by: "a1", listed_by_name: "Awa" }]);
    mocks.removeGuestHouseAgent.mockResolvedValue({ ...house, verified: false });
    renderWithIntl(<GuestHouseRoomsManager userId="u" />);

    expect(await screen.findByText(/Oaziland is reviewing this guest house/)).toBeInTheDocument();
    expect(screen.getByText("Managed by agent Awa.")).toBeInTheDocument();
    expect(screen.queryByText(/page as guests see it/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Remove agent" }));

    await waitFor(() => expect(screen.getByText("The agent no longer has access.")).toBeInTheDocument());
    expect(screen.queryByText(/Managed by agent/)).toBeNull();
  });

  it("gives the listing agent the rooms editor but not the owner's take-down and booking-site controls", async () => {
    mocks.listMyGuestHouses.mockResolvedValue([{ ...house, verified: true, my_access: "agent" }]);
    renderWithIntl(<GuestHouseRoomsManager userId="u" />);

    expect(await screen.findByText("room editor")).toBeInTheDocument();
    expect(screen.getByText(/You listed this guest house for Paul/)).toBeInTheDocument();
    expect(screen.queryByText("take down")).toBeNull();
    expect(screen.queryByText("booking sites")).toBeNull();
    expect(screen.queryByText(/Oaziland is reviewing/)).toBeNull();
    expect(screen.getByText(/page as guests see it/)).toBeInTheDocument();
  });
});
