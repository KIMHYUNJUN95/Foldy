import { beforeEach, describe, expect, it, vi } from "vitest";

const compress = vi.fn();
vi.mock("@/components/announcements/announcement-image-uploader", () => ({ compressImageFile: (...a: unknown[]) => compress(...a) }));
vi.mock("@/lib/env", () => ({ getPublicSupabaseEnv: () => ({ url: "http://x", anonKey: "k" }) }));

import { convertGifToStill, prepareReplyPhoto } from "@/components/guest-messages/reply-photo-upload";

const MB = 1024 * 1024;
const gif = (bytes: number) => new File([new Uint8Array(bytes)], "a.gif", { type: "image/gif" });
const jpeg = (bytes = 10) => new File([new Uint8Array(bytes)], "a.jpg", { type: "image/jpeg" });

describe("prepareReplyPhoto — GIF 채널 규칙(47 §4-1)", () => {
  beforeEach(() => {
    compress.mockReset();
    compress.mockResolvedValue(jpeg());
  });

  it("Airbnb: a GIF up to 3MB goes as-is (no compression, animation kept)", async () => {
    const file = gif(3 * MB);
    const out = await prepareReplyPhoto(file, { acceptsGif: true });
    expect(out).toEqual({ ok: true, blob: file, mime: "image/gif", note: null });
    expect(compress).not.toHaveBeenCalled();
  });

  it("Airbnb: a GIF over 3MB waits for the choice — never converted silently", async () => {
    const file = gif(3 * MB + 1);
    const out = await prepareReplyPhoto(file, { acceptsGif: true });
    expect(out).toEqual({ ok: "choice", blob: file });
    expect(compress).not.toHaveBeenCalled();
  });

  it("Airbnb: an empty (0-byte) GIF is unreadable — not the 「too large」 choice", async () => {
    const out = await prepareReplyPhoto(gif(0), { acceptsGif: true });
    expect(out).toEqual({ ok: false, reason: "unreadable" });
    expect(compress).not.toHaveBeenCalled();
  });

  it("Booking.com: a GIF becomes a still JPEG with the still note", async () => {
    const out = await prepareReplyPhoto(gif(100), { acceptsGif: false });
    expect(out).toMatchObject({ ok: true, mime: "image/jpeg", note: "still" });
    expect(compress).toHaveBeenCalledWith(expect.any(File), { type: "image/jpeg" });
  });

  it("if drawing fails and the GIF comes back unchanged, it is unreadable (no GIF leaks to Booking)", async () => {
    const file = gif(100);
    compress.mockResolvedValue(file);
    expect(await prepareReplyPhoto(file, { acceptsGif: false })).toEqual({ ok: false, reason: "unreadable" });
  });

  it("a normal JPEG has no note", async () => {
    expect(await prepareReplyPhoto(jpeg(), { acceptsGif: true })).toMatchObject({ ok: true, mime: "image/jpeg", note: null });
  });

  it("convertGifToStill: first frame JPEG with the still note", async () => {
    expect(await convertGifToStill(gif(4 * MB))).toMatchObject({ ok: true, mime: "image/jpeg", note: "still" });
    compress.mockRejectedValue(new Error("canvas"));
    expect(await convertGifToStill(gif(4 * MB))).toEqual({ ok: false, reason: "unreadable" });
  });
});
