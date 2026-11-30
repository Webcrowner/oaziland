import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import VenueSpacesEditor from "./VenueSpacesEditor";
import { renderWithIntl } from "./oazigo/test-utils";
import type { Venue } from "@/lib/api";

const saveVenueSpace = vi.fn();
const deleteVenueSpace = vi.fn();
const removeVenueSpacePhoto = vi.fn();
vi.mock("@/components/MediaUploader", () => ({ default: () => null }));
vi.mock("@/lib/api", () => ({
  saveVenueSpace: (...args: unknown[]) => saveVenueSpace(...args),
  deleteVenueSpace: (...args: unknown[]) => deleteVenueSpace(...args),
  addVenueSpacePhoto: vi.fn(),
  removeVenueSpacePhoto: (...args: unknown[]) => removeVenueSpacePhoto(...args),
}));

const space = (id: string, name: string) => ({ id, space_name: name, capacity_theatre: 200, capacity_banquet: null, base_price_per_hour_xaf: "25000.00", catering_policy: "BYOC" });
const venue = (spaces: ReturnType<typeof space>[]) => ({ id: "v-1", spaces }) as unknown as Venue;

beforeEach(() => {
  localStorage.setItem("access_token", "tok");
  saveVenueSpace.mockReset();
  deleteVenueSpace.mockReset();
});

describe("VenueSpacesEditor", () => {
  it("shows each space's photos and removes one by its id", async () => {
    const onChange = vi.fn();
    const withPhoto = { ...space("s-1", "Main Hall"), photos: [{ id: 7, url: "https://example.com/hall.jpg" }] };
    const updated = venue([space("s-1", "Main Hall")]);
    removeVenueSpacePhoto.mockResolvedValue(updated);
    renderWithIntl(<VenueSpacesEditor venue={venue([withPhoto])} onChange={onChange} />);

    expect(screen.getByAltText("Main Hall, photo 1")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove photo 1" }));

    await waitFor(() => expect(onChange).toHaveBeenCalledWith(updated));
    expect(removeVenueSpacePhoto).toHaveBeenCalledWith("v-1", "s-1", 7, "tok");
  });

  it("lists the spaces and adds a new one, handing the updated venue back", async () => {
    const onChange = vi.fn();
    const updated = venue([space("s-1", "Main Hall"), space("s-2", "Garden")]);
    saveVenueSpace.mockResolvedValue(updated);
    renderWithIntl(<VenueSpacesEditor venue={venue([space("s-1", "Main Hall")])} onChange={onChange} />);

    expect(screen.getByText("Main Hall")).toBeTruthy();
    expect(screen.getByText("25,000 XAF / hour")).toBeTruthy();
    expect(screen.queryByText("Remove")).toBeNull();

    fireEvent.change(screen.getByLabelText("Space name"), { target: { value: "Garden" } });
    fireEvent.change(screen.getByLabelText("Price per hour (XAF)"), { target: { value: "15000" } });
    fireEvent.click(screen.getByRole("button", { name: "Add space" }));

    await waitFor(() => expect(onChange).toHaveBeenCalledWith(updated));
    expect(saveVenueSpace).toHaveBeenCalledWith("v-1", expect.objectContaining({ space_name: "Garden", base_price_per_hour_xaf: "15000" }), "tok");
    expect(saveVenueSpace.mock.calls[0][1]).not.toHaveProperty("space");
  });

  it("edits an existing space by sending its id, and shows the server's reason when removal is refused", async () => {
    saveVenueSpace.mockResolvedValue(venue([space("s-1", "Main Hall")]));
    deleteVenueSpace.mockRejectedValue(new Error("This space has bookings, so it can't be removed."));
    vi.spyOn(window, "confirm").mockReturnValue(true);
    renderWithIntl(<VenueSpacesEditor venue={venue([space("s-1", "Main Hall"), space("s-2", "Garden")])} onChange={vi.fn()} />);

    fireEvent.click(screen.getAllByText("Edit")[0]);
    expect((screen.getByLabelText("Space name") as HTMLInputElement).value).toBe("Main Hall");
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(saveVenueSpace).toHaveBeenCalled());
    expect(saveVenueSpace.mock.calls[0][1]).toMatchObject({ space: "s-1" });

    fireEvent.click(screen.getAllByText("Remove")[1]);
    expect(await screen.findByText("This space has bookings, so it can't be removed.")).toBeTruthy();
  });
});
