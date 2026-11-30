import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import ListingStateControl from "./ListingStateControl";
import { renderWithIntl } from "./oazigo/test-utils";

const setListingState = vi.fn();
vi.mock("@/lib/api", () => ({ setListingState: (...a: unknown[]) => setListingState(...a) }));

beforeEach(() => {
  localStorage.setItem("access_token", "tok");
  setListingState.mockReset();
  vi.spyOn(window, "confirm").mockReturnValue(true);
});

describe("ListingStateControl", () => {
  it("takes a live place down after confirming, and reports the new state", async () => {
    const onChange = vi.fn();
    setListingState.mockResolvedValue("unlisted");
    renderWithIntl(<ListingStateControl endpoint="hotels" placeId="h-1" state="live" onChange={onChange} />);

    fireEvent.click(screen.getByRole("button", { name: "Take down" }));

    await waitFor(() => expect(onChange).toHaveBeenCalledWith("unlisted"));
    expect(setListingState).toHaveBeenCalledWith("hotels", "h-1", "unlist", "tok");
  });

  it("does nothing if the owner doesn't confirm", () => {
    vi.spyOn(window, "confirm").mockReturnValue(false);
    renderWithIntl(<ListingStateControl endpoint="venues" placeId="v-1" state="live" onChange={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: "Take down" }));

    expect(setListingState).not.toHaveBeenCalled();
  });

  it("offers to put an owner's own take-down back online", async () => {
    setListingState.mockResolvedValue("live");
    const onChange = vi.fn();
    renderWithIntl(<ListingStateControl endpoint="guest-houses" placeId="g-1" state="unlisted" onChange={onChange} />);

    fireEvent.click(screen.getByRole("button", { name: "Put back online" }));

    await waitFor(() => expect(onChange).toHaveBeenCalledWith("live"));
    expect(setListingState).toHaveBeenCalledWith("guest-houses", "g-1", "relist", "tok");
  });

  it("gives no way back for a take-down by support, and points to support", () => {
    renderWithIntl(<ListingStateControl endpoint="hotels" placeId="h-1" state="taken_down" onChange={vi.fn()} />);

    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText(/Contact Oaziland support/)).toBeTruthy();
  });

  it("shows the server's reason when it refuses", async () => {
    setListingState.mockRejectedValue(new Error("This place was taken down by Oaziland support after a report."));
    renderWithIntl(<ListingStateControl endpoint="hotels" placeId="h-1" state="unlisted" onChange={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: "Put back online" }));

    expect(await screen.findByRole("alert")).toHaveProperty("textContent", "This place was taken down by Oaziland support after a report.");
  });
});
