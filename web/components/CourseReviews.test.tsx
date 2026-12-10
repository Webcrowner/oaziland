import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import CourseReviews from "./CourseReviews";
import { renderWithIntl } from "@/components/oazigo/test-utils";
import type { CourseReviews as Reviews } from "@/lib/api";

const mocks = vi.hoisted(() => ({ getCourseReviews: vi.fn(), deleteCourseReview: vi.fn(), removeCourseReview: vi.fn(), saveCourseReview: vi.fn() }));
vi.mock("@/lib/api", () => mocks);

const review = (id: string, name: string) => ({
  id, score: 1, text: "Spam", author_name: name, completed: false, created_at: "2026-11-01T10:00:00Z", updated_at: "2026-11-01T10:00:00Z", is_mine: false,
});

const reviews = (overrides: Partial<Reviews> = {}): Reviews => ({
  average: 1, count: 1, distribution: { "5": 0, "4": 0, "3": 0, "2": 0, "1": 1 },
  results: [review("r1", "Spammer")], my_review: null, can_review: false, cannot_review_reason: "not_enrolled", ...overrides,
});

describe("CourseReviews moderation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.setItem("access_token", "tok");
  });

  it("offers no Remove button to ordinary visitors", async () => {
    mocks.getCourseReviews.mockResolvedValue(reviews({ can_moderate: false }));
    renderWithIntl(<CourseReviews programId="p1" />);
    await screen.findByText("Spammer");
    expect(screen.queryByRole("button", { name: "Remove" })).toBeNull();
  });

  it("lets an administrator remove another learner's review after confirming", async () => {
    mocks.getCourseReviews.mockResolvedValue(reviews({ can_moderate: true }));
    mocks.removeCourseReview.mockResolvedValue(reviews({ can_moderate: true, count: 0, average: null, results: [] }));
    vi.spyOn(window, "confirm").mockReturnValue(true);
    renderWithIntl(<CourseReviews programId="p1" />);

    fireEvent.click(await screen.findByRole("button", { name: "Remove" }));
    await waitFor(() => expect(mocks.removeCourseReview).toHaveBeenCalledWith("p1", "r1", "tok"));
    await waitFor(() => expect(screen.queryByText("Spammer")).toBeNull());
  });

  it("shows the server's reason when removing fails", async () => {
    mocks.getCourseReviews.mockResolvedValue(reviews({ can_moderate: true }));
    mocks.removeCourseReview.mockRejectedValue(new Error("Only an administrator can remove another learner's review."));
    vi.spyOn(window, "confirm").mockReturnValue(true);
    renderWithIntl(<CourseReviews programId="p1" />);

    fireEvent.click(await screen.findByRole("button", { name: "Remove" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Only an administrator");
    expect(screen.getByText("Spammer")).toBeInTheDocument();
  });
});
