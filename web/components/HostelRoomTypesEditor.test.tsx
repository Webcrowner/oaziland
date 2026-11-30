import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import HostelRoomTypesEditor from "./HostelRoomTypesEditor";
import { renderWithIntl } from "./oazigo/test-utils";

vi.mock("@/components/MediaUploader", () => ({ default: () => null }));

const board = { hostel: { name: "Palmiers" }, room_types: [] } as never;

describe("HostelRoomTypesEditor", () => {
  it("sends the room count and prefix with the room type so all rooms are created at once", () => {
    const act = vi.fn().mockResolvedValue(undefined);
    renderWithIntl(<HostelRoomTypesEditor board={board} busy={false} act={act} />);

    fireEvent.change(screen.getByLabelText("Name students see"), { target: { value: "Self-contain" } });
    fireEvent.change(screen.getByLabelText("Price per room", { exact: false }), { target: { value: "40000" } });
    fireEvent.change(screen.getByLabelText("Number of rooms"), { target: { value: "5" } });
    fireEvent.change(screen.getByLabelText("Room code prefix"), { target: { value: "A-" } });
    fireEvent.click(screen.getByRole("button", { name: "Add room type" }));

    expect(act).toHaveBeenCalledWith(
      "room-types",
      expect.objectContaining({ name: "Self-contain", price_xaf: "40000", room_count: 5, room_prefix: "A-" }),
      expect.any(String),
      expect.any(Function),
    );
  });
});
