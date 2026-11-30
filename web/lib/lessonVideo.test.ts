import { describe, expect, it } from "vitest";
import { checkLessonVideo, MAX_LESSON_VIDEO_MB } from "./api";

function fakeFile(type: string, sizeBytes: number): File {
  const file = new File(["x"], "lesson", { type });
  Object.defineProperty(file, "size", { value: sizeBytes });
  return file;
}

describe("checkLessonVideo", () => {
  it("accepts a video of exactly 500 MB", () => {
    expect(checkLessonVideo(fakeFile("video/mp4", MAX_LESSON_VIDEO_MB * 1024 * 1024))).toBeNull();
  });

  it("rejects anything over 500 MB", () => {
    const problem = checkLessonVideo(fakeFile("video/mp4", MAX_LESSON_VIDEO_MB * 1024 * 1024 + 1));
    expect(problem).toMatchObject({ code: "tooLarge", limitMb: 500 });
  });

  it("rejects a file that is not a video", () => {
    expect(checkLessonVideo(fakeFile("application/pdf", 1024))).toEqual({ code: "unsupported" });
  });
});
