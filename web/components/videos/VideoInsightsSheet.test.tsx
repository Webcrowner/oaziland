import type { ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import VideoInsightsSheet from "./VideoInsightsSheet";
import { renderWithIntl } from "@/components/oazigo/test-utils";

vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, children, ...props }: ComponentProps<"a">) => <a href={href} {...props}>{children}</a>,
}));
vi.mock("@/lib/api", () => ({
  getVideoAnalytics: vi.fn().mockResolvedValue({
    views: 120, likes: 1, comments: 2, shares: 3, saves: 4, engagement_rate: 8.3,
    reaction_counts: { LOVE: 1 }, shares_by_channel: { WHATSAPP: 3 }, likes_by_day: [{ date: "2026-01-01", count: 1 }],
  }),
  listVideoLikers: vi.fn().mockResolvedValue({
    count: 1, next: null,
    results: [{ id: "u9", name: "Awa Ndi", username: "awa", avatar: null, at: "2026-01-01T10:00:00Z", is_following: false, emoji: "LOVE" }],
  }),
  toggleFollow: vi.fn(),
}));

describe("VideoInsightsSheet", () => {
  it("shows the numbers, then who liked the video with a link to their profile", async () => {
    localStorage.setItem("access_token", "tok");
    renderWithIntl(<VideoInsightsSheet post={{ id: "p1", reaction_counts: { LOVE: 1 } } as never} onClose={vi.fn()} />);

    expect(await screen.findByText("120")).toBeInTheDocument();
    expect(screen.getByText("8.3%")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: /Likes/ }));
    const links = await screen.findAllByRole("link", { name: "Awa Ndi" });
    expect(links[0]).toHaveAttribute("href", "/videos/creator/u9");
    expect(screen.getByRole("button", { name: "Follow" })).toBeInTheDocument();
  });
});
