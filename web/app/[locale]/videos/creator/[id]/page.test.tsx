import type { ComponentProps } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import CreatorProfilePage from "./page";
import { renderWithIntl } from "@/components/oazigo/test-utils";

const mocks = vi.hoisted(() => ({
  getCreatorProfile: vi.fn(),
  listReels: vi.fn(),
  toggleFollow: vi.fn(),
  push: vi.fn(),
}));

vi.mock("next/navigation", () => ({ useParams: () => ({ id: "u1" }) }));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, children, ...props }: ComponentProps<"a">) => <a href={href} {...props}>{children}</a>,
  useRouter: () => ({ push: mocks.push }),
}));
vi.mock("@/components/DirectChatButton", () => ({ default: ({ label }: { label: string }) => <button>{label}</button> }));
vi.mock("@/lib/api", () => ({
  getCreatorProfile: mocks.getCreatorProfile,
  listReels: mocks.listReels,
  toggleFollow: mocks.toggleFollow,
}));

const creator = {
  user_id: "u1", username: "awa", full_name: "Awa Ndi", profile_image_url: "",
  follower_count: 1200, following_count: 3, video_count: 1, like_count: 40, view_count: 900,
  is_me: false, is_following: false,
};

describe("CreatorProfilePage", () => {
  beforeEach(() => {
    localStorage.clear();
    mocks.push.mockReset();
    mocks.getCreatorProfile.mockResolvedValue(creator);
    mocks.listReels.mockResolvedValue({
      count: 1, next: null,
      results: [{ id: "p1", caption: "Tour", view_count: 900, media: [{ id: "m", media_type: "VIDEO", file_url: "http://x/a.mp4" }] }],
    });
  });

  it("shows counts and a grid whose tiles open that video inside the creator's feed", async () => {
    renderWithIntl(<CreatorProfilePage />);

    expect(await screen.findByText("@awa")).toBeInTheDocument();
    expect(screen.getByText("1.2K")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Tour" })).toHaveAttribute("href", "/videos/p1?author=u1");
  });

  it("sends signed-out visitors to sign in when they follow, and follows when signed in", async () => {
    renderWithIntl(<CreatorProfilePage />);
    fireEvent.click(await screen.findByRole("button", { name: "Follow" }));
    expect(mocks.push).toHaveBeenCalledWith(expect.stringContaining("/login"));

    localStorage.setItem("access_token", "t");
    mocks.toggleFollow.mockResolvedValue({ is_following: true, follower_count: 1201 });
    fireEvent.click(screen.getByRole("button", { name: "Follow" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Following" })).toBeInTheDocument());
  });
});
