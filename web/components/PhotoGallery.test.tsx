import { describe, expect, it } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import PhotoGallery from "./PhotoGallery";
import { renderWithIntl } from "@/components/oazigo/test-utils";

const photo = (id: number) => ({ id, url: `http://x/p${id}.jpg`, media_type: "PHOTO" as const });
const video = (id: number) => ({ id, url: `http://x/v${id}.mp4`, media_type: "VIDEO" as const });

describe("PhotoGallery", () => {
  it("offers an Images / Videos switch only when a place has both, and filters by it", () => {
    renderWithIntl(<PhotoGallery photos={[photo(1), photo(2), video(3)]} />);
    expect(screen.getByRole("tab", { name: "All (3)" })).toHaveAttribute("aria-selected", "true");

    fireEvent.click(screen.getByRole("tab", { name: "Videos (1)" }));
    expect(screen.getByText("▶ 1 / 1")).toBeInTheDocument();
    expect(document.querySelector("video[controls]")).not.toBeNull();

    fireEvent.click(screen.getByRole("tab", { name: "Images (2)" }));
    expect(screen.getByText("1 / 2")).toBeInTheDocument();
    expect(document.querySelector("video[controls]")).toBeNull();
  });

  it("shows no switch when there is only one kind of media", () => {
    renderWithIntl(<PhotoGallery photos={[photo(1), photo(2)]} />);
    expect(screen.queryByRole("tablist")).toBeNull();
  });

  it("opens a full-screen viewer for a photo and closes it with Escape", () => {
    renderWithIntl(<PhotoGallery photos={[photo(1), photo(2)]} />);
    fireEvent.click(screen.getByRole("button", { name: "View full screen" }));
    const dialog = screen.getByRole("dialog", { name: "Media viewer" });
    expect(dialog).toBeInTheDocument();

    fireEvent.keyDown(document, { key: "ArrowRight" });
    expect(dialog).toHaveTextContent("2 / 2");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("loads a preview for only the first few video thumbnails", () => {
    const many = Array.from({ length: 9 }, (_, i) => video(i + 1));
    const { container } = renderWithIntl(<PhotoGallery photos={[photo(100), ...many]} />);
    // The main viewer has no video (it shows the photo); thumbnails with a preview carry a muted <video>.
    expect(container.querySelectorAll("video[muted], video").length).toBe(6);
    expect(screen.getByRole("button", { name: "Show video 10" })).toBeInTheDocument();
  });

  it("opens a video in the full-screen viewer from its expand button", () => {
    renderWithIntl(<PhotoGallery photos={[video(1), photo(2)]} />);
    fireEvent.click(screen.getByRole("button", { name: "View full screen" }));
    const dialog = screen.getByRole("dialog", { name: "Media viewer" });
    expect(dialog.querySelector("video[controls]")).not.toBeNull();
    expect(dialog).toHaveTextContent("1 / 2");
    fireEvent.keyDown(document, { key: "ArrowRight" });
    expect(dialog.querySelector("video")).toBeNull();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("says so when there is no media at all", () => {
    renderWithIntl(<PhotoGallery photos={[]} />);
    expect(screen.getByText("No photo yet")).toBeInTheDocument();
  });
});
