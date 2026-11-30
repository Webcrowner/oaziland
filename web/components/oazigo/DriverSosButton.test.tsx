import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import DriverSosButton from "./DriverSosButton";
import { renderWithIntl } from "@/components/oazigo/test-utils";
import { raiseDriverSos } from "@/lib/api";

vi.mock("@/lib/api", () => ({ raiseDriverSos: vi.fn() }));

describe("DriverSosButton", () => {
  it("offers the emergency numbers and sends the SOS with the driver's note", async () => {
    localStorage.setItem("access_token", "tok");
    vi.mocked(raiseDriverSos).mockResolvedValue({ ride_id: null, sos_id: 1, admins_alerted: 1, emergency_contact: null });

    renderWithIntl(<DriverSosButton />);
    fireEvent.click(screen.getByRole("button", { name: "SOS — I need help" }));

    expect(screen.getByRole("link", { name: "Call Police on 117" })).toHaveAttribute("href", "tel:117");
    fireEvent.change(screen.getByLabelText(/What is happening/), { target: { value: "Followed by a car" } });
    fireEvent.click(screen.getByRole("button", { name: "Send SOS to Oaziland" }));

    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("The Oaziland team has been alerted"));
    expect(raiseDriverSos).toHaveBeenCalledWith("tok", undefined, "Followed by a car");
  });
});
