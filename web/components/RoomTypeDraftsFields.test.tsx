import { useState } from "react";
import { describe, expect, it } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import RoomTypeDraftsFields, { newRoomTypeDraft, roomTypeDraftsPayload, type RoomTypeDraft } from "./RoomTypeDraftsFields";
import { renderWithIntl } from "./oazigo/test-utils";

function Harness({ optional = false }: { optional?: boolean }) {
  const [drafts, setDrafts] = useState<RoomTypeDraft[]>([newRoomTypeDraft()]);
  return (
    <>
      <RoomTypeDraftsFields idPrefix="t" optional={optional} drafts={drafts} onChange={setDrafts} />
      <output data-testid="payload">{JSON.stringify(roomTypeDraftsPayload(drafts, { optional, defaultName: "Double room" }))}</output>
    </>
  );
}

describe("RoomTypeDraftsFields", () => {
  it("starts as one simple room type and grows only when the lister adds another", () => {
    renderWithIntl(<Harness />);
    expect(screen.getAllByLabelText(/Price per night/)).toHaveLength(1);
    expect(screen.queryByText("Remove")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Add another room type/ }));
    expect(screen.getAllByLabelText(/Price per night/)).toHaveLength(2);
    expect(screen.getAllByText("Remove")).toHaveLength(2);

    fireEvent.click(screen.getAllByText("Remove")[0]);
    expect(screen.getAllByLabelText(/Price per night/)).toHaveLength(1);
    expect(screen.queryByText("Remove")).toBeNull();
  });

  it("sends every filled room type, and nothing for an untouched optional one", () => {
    renderWithIntl(<Harness optional />);
    expect(screen.getByTestId("payload").textContent).toBe("[]");

    fireEvent.change(screen.getByLabelText(/Price per night/), { target: { value: "25000" } });
    expect(JSON.parse(screen.getByTestId("payload").textContent!)).toEqual([
      { name: "Double room", category: "STANDARD", capacity: 2, base_rate_xaf: "25000", room_count: 1 },
    ]);

    fireEvent.click(screen.getByRole("button", { name: /Add another room type/ }));
    fireEvent.change(screen.getAllByLabelText(/Room type name/)[1], { target: { value: "Suite" } });
    fireEvent.change(screen.getAllByLabelText(/Price per night/)[1], { target: { value: "60000" } });
    expect(JSON.parse(screen.getByTestId("payload").textContent!).map((r: { name: string }) => r.name)).toEqual(["Double room", "Suite"]);
  });
});
