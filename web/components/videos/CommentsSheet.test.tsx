import type { ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import CommentsSheet from "./CommentsSheet";
import { renderWithIntl } from "@/components/oazigo/test-utils";

vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, children, ...props }: ComponentProps<"a">) => <a href={href} {...props}>{children}</a>,
}));
vi.mock("@/components/ReportContentButton", () => ({ default: () => null }));
vi.mock("@/lib/api", () => ({
  getPostComments: vi.fn().mockResolvedValue([
    { id: "c1", post: "p1", author: "u9", author_name: "Awa Ndi", author_avatar: "http://x/awa.jpg", is_mine: false, text: "Nice!", created_at: "2026-01-01T00:00:00Z" },
  ]),
  addPostComment: vi.fn(),
  deletePostComment: vi.fn(),
}));

describe("CommentsSheet", () => {
  it("links each commenter's avatar and name to their creator profile", async () => {
    const post = { id: "p1", comment_count: 1 } as never;
    renderWithIntl(<CommentsSheet post={post} loggedIn={false} onClose={vi.fn()} onCountChange={vi.fn()} />);

    const links = await screen.findAllByRole("link", { name: "Awa Ndi" });
    expect(links).toHaveLength(2);
    for (const link of links) expect(link).toHaveAttribute("href", "/videos/creator/u9");
    expect(links[0].querySelector("img")).toHaveAttribute("src", "http://x/awa.jpg");
  });
});
