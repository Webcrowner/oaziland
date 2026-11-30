import { checkPickedMedia, mimeTypeOf, sendFile, UploadCancelledError, MAX_VIDEO_BYTES } from "../mediaUpload";

const MB = 1024 * 1024;

describe("checkPickedMedia", () => {
  it("accepts a video of exactly 500 MB and refuses one byte more, naming the sizes", () => {
    expect(checkPickedMedia({ uri: "f.mp4", mimeType: "video/mp4", fileSize: 500 * MB })).toBeNull();
    expect(checkPickedMedia({ uri: "f.mp4", mimeType: "video/quicktime", fileSize: 500 * MB + 1 })).toEqual({ code: "tooLarge", sizeMb: 501, limitMb: 500 });
    expect(MAX_VIDEO_BYTES).toBe(500 * MB);
  });

  it("keeps photos to 10 MB", () => {
    expect(checkPickedMedia({ uri: "p.jpg", mimeType: "image/jpeg", fileSize: 10 * MB })).toBeNull();
    expect(checkPickedMedia({ uri: "p.jpg", mimeType: "image/jpeg", fileSize: 11 * MB })).toEqual({ code: "tooLarge", sizeMb: 11, limitMb: 10 });
  });

  it("refuses types the server would refuse, before any upload", () => {
    for (const mimeType of ["video/3gpp", "video/webm", "image/heic", "application/pdf"]) {
      expect(checkPickedMedia({ uri: "x", mimeType })).toEqual({ code: "unsupported" });
    }
  });

  it("lets a file through when the picker doesn't report its size (the server still checks)", () => {
    expect(checkPickedMedia({ uri: "f.mp4", mimeType: "video/mp4" })).toBeNull();
    expect(checkPickedMedia({ uri: "f.mp4", mimeType: "video/mp4", fileSize: null })).toBeNull();
  });

  it("guesses the content type from whether the picker says it is a video", () => {
    expect(mimeTypeOf({ uri: "a", type: "video" })).toBe("video/mp4");
    expect(mimeTypeOf({ uri: "a", type: "image" })).toBe("image/jpeg");
    expect(mimeTypeOf({ uri: "a", mimeType: "video/quicktime", type: "video" })).toBe("video/quicktime");
  });
});

class FakeXhr {
  static last: FakeXhr;
  static created = 0;
  method = ""; url = ""; headers: Record<string, string> = {}; body: unknown = null; status = 0; responseText = ""; aborted = false;
  upload: { onprogress?: (e: { lengthComputable: boolean; loaded: number; total: number }) => void } = {};
  onload?: () => void; onerror?: () => void; onabort?: () => void;
  constructor() { FakeXhr.last = this; FakeXhr.created += 1; }
  open(method: string, url: string) { this.method = method; this.url = url; }
  setRequestHeader(name: string, value: string) { this.headers[name] = value; }
  send(body: unknown) { this.body = body; }
  abort() { this.aborted = true; this.onabort?.(); }
  reply(status: number, text: string) { this.status = status; this.responseText = text; this.onload?.(); }
}

const file = { uri: "file:///v.mp4", name: "v.mp4", type: "video/mp4" };
const original = (globalThis as { XMLHttpRequest?: unknown }).XMLHttpRequest;

beforeEach(() => {
  FakeXhr.created = 0;
  (globalThis as { XMLHttpRequest?: unknown }).XMLHttpRequest = FakeXhr;
});
afterAll(() => {
  (globalThis as { XMLHttpRequest?: unknown }).XMLHttpRequest = original;
});

describe("sendFile", () => {
  it("posts the file with the sign-in header, reports progress up to 100, and resolves with the reply", async () => {
    const percents: number[] = [];
    const pending = sendFile<{ url: string }>("http://api/upload/", { Authorization: "Bearer t" }, file, "videos", { onProgress: (p) => percents.push(p) });
    const xhr = FakeXhr.last;

    expect(xhr.method).toBe("POST");
    expect(xhr.url).toBe("http://api/upload/");
    expect(xhr.headers).toEqual({ Authorization: "Bearer t" });
    xhr.upload.onprogress?.({ lengthComputable: true, loaded: 0, total: 400 });
    xhr.upload.onprogress?.({ lengthComputable: true, loaded: 100, total: 400 });
    xhr.upload.onprogress?.({ lengthComputable: false, loaded: 5, total: 0 });
    xhr.upload.onprogress?.({ lengthComputable: true, loaded: 400, total: 400 });
    xhr.reply(201, JSON.stringify({ url: "http://cdn/v.mp4" }));

    await expect(pending).resolves.toEqual({ url: "http://cdn/v.mp4" });
    expect(percents).toEqual([0, 25, 100]);
  });

  it("rejects with the server's reason when it refuses the file", async () => {
    const pending = sendFile("http://api/upload/", {}, file, "videos");
    FakeXhr.last.reply(400, JSON.stringify({ detail: "File is 501MB — the limit is 500MB." }));

    await expect(pending).rejects.toThrow("File is 501MB — the limit is 500MB.");
  });

  it("rejects with a generic message for a non-JSON error page or a dropped connection", async () => {
    const proxy = sendFile("http://api/upload/", {}, file, "videos");
    FakeXhr.last.reply(413, "<html>Request Entity Too Large</html>");
    await expect(proxy).rejects.toThrow("Upload failed");

    const dropped = sendFile("http://api/upload/", {}, file, "videos");
    FakeXhr.last.onerror?.();
    await expect(dropped).rejects.toThrow("Upload failed");
  });

  it("stops the request and rejects as cancelled when the signal aborts", async () => {
    const controller = new AbortController();
    const pending = sendFile("http://api/upload/", {}, file, "videos", { signal: controller.signal });

    controller.abort();

    await expect(pending).rejects.toBeInstanceOf(UploadCancelledError);
    expect(FakeXhr.last.aborted).toBe(true);
  });

  it("doesn't start at all when already cancelled", async () => {
    const controller = new AbortController();
    controller.abort();

    await expect(sendFile("http://api/upload/", {}, file, "videos", { signal: controller.signal })).rejects.toBeInstanceOf(UploadCancelledError);
    expect(FakeXhr.created).toBe(0);
  });
});
