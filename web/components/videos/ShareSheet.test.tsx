import type { ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import ShareSheet from "./ShareSheet";
import { renderWithIntl } from "@/components/oazigo/test-utils";
import { prepareVideoDownload } from "@/lib/api";

vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, children, ...props }: ComponentProps<"a">) => <a href={href} {...props}>{children}</a>,
}));
vi.mock("@/lib/api", () => ({
  listConversations: vi.fn().mockResolvedValue({ results: [] }),
  recordReelShare: vi.fn(),
  sendConversationMessage: vi.fn(),
  prepareVideoDownload: vi.fn(),
}));

const post = { id: "p1" } as never;

describe("ShareSheet download", () => {
  it("asks the server for the watermarked copy and downloads from the signed link", async () => {
    localStorage.setItem("access_token", "tok");
    vi.mocked(prepareVideoDownload).mockResolvedValue({ url: "http://api/p1/download-file/?token=t", filename: "oaziland-awa-p1.mp4" });
    const clicked: string[] = [];
    const spy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push(`${this.href}|${this.download}`);
    });

    renderWithIntl(<ShareSheet post={post} loggedIn onClose={vi.fn()} onShared={vi.fn()} />);
    expect(screen.getByText(/Oaziland watermark/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Download video/ }));

    await waitFor(() => expect(clicked).toEqual(["http://api/p1/download-file/?token=t|oaziland-awa-p1.mp4"]));
    expect(prepareVideoDownload).toHaveBeenCalledWith("p1", "tok");
    spy.mockRestore();
  });

  it("asks signed-out viewers to sign in instead of offering the download", () => {
    renderWithIntl(<ShareSheet post={post} loggedIn={false} onClose={vi.fn()} onShared={vi.fn()} />);
    expect(screen.getByRole("link", { name: "Sign in to download this video" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Download video/ })).toBeNull();
  });
});
