import type { ComponentProps } from "react";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import SuggestionsPage from "./page";
import { renderWithIntl } from "@/components/oazigo/test-utils";
import { getSuggestionBox, sendSuggestion } from "@/lib/api";

vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, children, ...props }: ComponentProps<"a">) => <a href={href} {...props}>{children}</a>,
  usePathname: () => "/suggestions",
}));
vi.mock("@/lib/api", () => ({ getSuggestionBox: vi.fn(), sendSuggestion: vi.fn() }));

const box = (enabled: boolean) => ({ enabled, title: "Tell us more", message: "We read everything.", thank_you: "Cheers!" });

describe("Suggestion box page", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
  });

  it("shows the admin's wording and the form, and sends the suggestion", async () => {
    localStorage.setItem("access_token", "tok");
    vi.mocked(getSuggestionBox).mockResolvedValue(box(true));
    vi.mocked(sendSuggestion).mockResolvedValue("Cheers!");

    renderWithIntl(<SuggestionsPage />);
    expect(await screen.findByRole("heading", { name: "Tell us more" })).toBeInTheDocument();
    expect(screen.getByText("We read everything.")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Your suggestion"), { target: { value: "Please add dark mode" } });
    fireEvent.click(screen.getByRole("button", { name: "Send suggestion" }));

    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Cheers!"));
    expect(sendSuggestion).toHaveBeenCalledWith("Please add dark mode", "IDEA", "en", "tok");
  });

  it("says the box is closed, with no form, while an admin has it switched off", async () => {
    localStorage.setItem("access_token", "tok");
    vi.mocked(getSuggestionBox).mockResolvedValue(box(false));

    renderWithIntl(<SuggestionsPage />);
    expect(await screen.findByText(/suggestion box is closed/i)).toBeInTheDocument();
    expect(screen.queryByLabelText("Your suggestion")).toBeNull();
  });

  it("asks signed-out visitors to sign in", async () => {
    vi.mocked(getSuggestionBox).mockResolvedValue(box(true));
    renderWithIntl(<SuggestionsPage />);
    expect(await screen.findByText("Please sign in to send us a suggestion.")).toBeInTheDocument();
    expect(screen.queryByLabelText("Your suggestion")).toBeNull();
  });
});
