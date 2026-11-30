import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import AddRolePanel from "./AddRolePanel";
import { renderWithIntl as render } from "./oazigo/test-utils";

const mocks = vi.hoisted(() => ({ addMyRole: vi.fn(), push: vi.fn() }));

vi.mock("@/i18n/navigation", () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock("@/lib/api", () => ({ addMyRole: mocks.addMyRole }));

describe("AddRolePanel", () => {
  beforeEach(() => {
    localStorage.setItem("access_token", "t");
    mocks.addMyRole.mockReset();
    mocks.push.mockReset();
  });

  it("offers only the roles the user lacks", () => {
    render(<AddRolePanel held={["renter", "agent", "landlord", "driver", "technician", "student"]} onAdded={vi.fn()} />);
    expect(screen.queryByText("Add another role")).toBeNull();

    render(<AddRolePanel held={["renter", "agent"]} onAdded={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "+ Agent" })).toBeNull();
    expect(screen.getByRole("button", { name: "+ Landlord" })).toBeInTheDocument();
  });

  it("asks for a school before adding the student role, then opens its dashboard", async () => {
    const profile = { is_student: true };
    mocks.addMyRole.mockResolvedValue(profile);
    const onAdded = vi.fn();
    render(<AddRolePanel held={["renter"]} onAdded={onAdded} />);

    fireEvent.click(screen.getByRole("button", { name: "+ Student" }));
    expect(mocks.addMyRole).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("School or university"), { target: { value: "UB" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm student role" }));

    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith("/student-dashboard"));
    expect(mocks.addMyRole).toHaveBeenCalledWith("student", { institution_name: "UB" }, "t");
    expect(onAdded).toHaveBeenCalledWith(profile);
  });
});
