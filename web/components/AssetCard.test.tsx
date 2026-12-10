import type { ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import AssetCard from "./AssetCard";
import { mediaSummary } from "@/lib/media";
import { renderWithIntl } from "@/components/oazigo/test-utils";

vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, children, ...props }: ComponentProps<"a">) => <a href={href} {...props}>{children}</a>,
}));
vi.mock("@/components/ShareButton", () => ({ default: () => null }));
vi.mock("@/components/ListerRoleBadge", () => ({ default: () => null }));

const base = { href: "/hotels/1", share: { title: "H", location: "Bastos", path: "/hotels/1" }, typeLabel: "Hotel", location: "Bastos" };

describe("mediaSummary", () => {
  it("picks the first photo and first video and counts both kinds", () => {
    const summary = mediaSummary([
      { url: "v1", media_type: "VIDEO" }, { url: "p1", media_type: "PHOTO" }, { url: "p2", media_type: "PHOTO" }, { url: "v2", media_type: "VIDEO" },
    ]);
    expect(summary).toEqual({ photoUrl: "p1", videoUrl: "v1", photoCount: 2, videoCount: 2 });
    expect(mediaSummary(undefined)).toEqual({ photoUrl: null, videoUrl: null, photoCount: 0, videoCount: 0 });
  });
});

describe("AssetCard media", () => {
  it("shows a photo and a badge counting the place's videos", () => {
    const { container } = renderWithIntl(<AssetCard {...base} photoUrl="http://x/p.jpg" photoCount={3} videoCount={2} />);
    expect(container.querySelector("img")).toHaveAttribute("src", "http://x/p.jpg");
    expect(screen.getByText(/2 videos/)).toBeInTheDocument();
  });

  it("uses the video's first frame as the cover when there is no photo", () => {
    const { container } = renderWithIntl(<AssetCard {...base} videoUrl="http://x/v.mp4" videoCount={1} />);
    expect(container.querySelector("video")).toHaveAttribute("src", "http://x/v.mp4#t=0.1");
    expect(screen.queryByText("No photo yet")).toBeNull();
    expect(screen.getByText(/1 video/)).toBeInTheDocument();
  });

  it("shows no media badge for a photo-only place", () => {
    renderWithIntl(<AssetCard {...base} photoUrl="http://x/p.jpg" photoCount={4} />);
    expect(screen.queryByText(/video/i)).toBeNull();
  });
});
