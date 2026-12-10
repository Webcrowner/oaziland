import { mediaSummary, hasBothKinds, filterMedia, stepIndex, indexOfMedia } from "../stayMedia";

const photo = (id: number) => ({ id, url: `http://x/p${id}.jpg`, media_type: "PHOTO" });
const video = (id: number) => ({ id, url: `http://x/v${id}.mp4`, media_type: "VIDEO" });

describe("mediaSummary", () => {
  it("takes the first photo as the cover and counts each kind", () => {
    expect(mediaSummary([video(1), photo(2), photo(3), video(4)])).toEqual({ coverUrl: "http://x/p2.jpg", photoCount: 2, videoCount: 2 });
    expect(mediaSummary([video(1)])).toEqual({ coverUrl: null, photoCount: 0, videoCount: 1 });
    expect(mediaSummary(undefined)).toEqual({ coverUrl: null, photoCount: 0, videoCount: 0 });
  });
});

describe("filterMedia", () => {
  const both = [photo(1), video(2), photo(3)];
  it("filters by kind only when a place has both", () => {
    expect(hasBothKinds(both)).toBe(true);
    expect(filterMedia(both, "VIDEO").map((m) => m.id)).toEqual([2]);
    expect(filterMedia(both, "PHOTO").map((m) => m.id)).toEqual([1, 3]);
    expect(filterMedia(both, "all")).toHaveLength(3);
    expect(filterMedia([photo(1), photo(2)], "VIDEO")).toHaveLength(2);
  });
});

describe("stepIndex", () => {
  it("wraps around and tolerates a shrunken list", () => {
    expect(stepIndex(0, -1, 3)).toBe(2);
    expect(stepIndex(2, 1, 3)).toBe(0);
    expect(stepIndex(5, 1, 3)).toBe(0);
    expect(stepIndex(0, 1, 0)).toBe(0);
  });
});

describe("indexOfMedia", () => {
  it("finds an item in the list the viewer pages through", () => {
    expect(indexOfMedia([photo(5), video(9)], 9)).toBe(1);
    expect(indexOfMedia([photo(5)], 99)).toBe(0);
  });
});
