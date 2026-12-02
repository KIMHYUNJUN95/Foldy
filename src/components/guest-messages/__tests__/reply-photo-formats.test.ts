import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildAttachItems, isHeicFile, isPhotoCandidate, keepPngAsIs, REPLY_PHOTO_MAX_DIM } from "@/components/guest-messages/reply-photos-model";

const compress = vi.fn();
const heicTo = vi.fn();
vi.mock("@/components/announcements/announcement-image-uploader", () => ({ compressImageFile: (...a: unknown[]) => compress(...a) }));
vi.mock("@/lib/env", () => ({ getPublicSupabaseEnv: () => ({ url: "http://x", anonKey: "k" }) }));
vi.mock("heic-to", () => ({ heicTo: (...a: unknown[]) => heicTo(...a) }));

import { prepareReplyPhoto } from "@/components/guest-messages/reply-photo-upload";

const MB = 1024 * 1024;
const file = (name: string, type: string, bytes = 10) => new File([new Uint8Array(bytes)], name, { type });
const jpeg = () => file("a.jpg", "image/jpeg");

describe("isHeicFile — HEIC/HEIF 판별(47 §4-1 형식 표)", () => {
  it("HEIC/HEIF mime types", () => {
    for (const type of ["image/heic", "image/heif", "image/HEIC", "image/heic-sequence"]) {
      expect(isHeicFile({ type, name: "x" })).toBe(true);
    }
  });
  it("no type (PC Chrome) or octet-stream + .heic/.heif name", () => {
    expect(isHeicFile({ type: "", name: "IMG_1234.HEIC" })).toBe(true);
    expect(isHeicFile({ type: "", name: "a.heif" })).toBe(true);
    expect(isHeicFile({ type: "application/octet-stream", name: "a.heic" })).toBe(true);
  });
  it("other images are not HEIC even with a .heic name", () => {
    expect(isHeicFile({ type: "image/jpeg", name: "a.heic" })).toBe(false);
    expect(isHeicFile({ type: "", name: "a.jpg" })).toBe(false);
    expect(isHeicFile({ type: "", name: "heic" })).toBe(false);
  });
  it("isPhotoCandidate keeps images, untyped files and HEIC; drops other files", () => {
    expect(isPhotoCandidate({ type: "image/png", name: "a.png" })).toBe(true);
    expect(isPhotoCandidate({ type: "", name: "a" })).toBe(true);
    expect(isPhotoCandidate({ type: "application/octet-stream", name: "a.heic" })).toBe(true);
    expect(isPhotoCandidate({ type: "application/pdf", name: "a.pdf" })).toBe(false);
    expect(isPhotoCandidate({ type: "text/plain", name: "a.txt" })).toBe(false);
  });
});

describe("keepPngAsIs — PNG 그대로 보낼지", () => {
  const base = { mime: "image/png", bytes: 1000, width: 800, height: 600, acceptsPng: true };
  it("small PNG on a PNG channel stays PNG", () => {
    expect(keepPngAsIs(base)).toBe(true);
    expect(keepPngAsIs({ ...base, width: REPLY_PHOTO_MAX_DIM, height: REPLY_PHOTO_MAX_DIM, bytes: 3 * MB })).toBe(true);
  });
  it("over 3MB · longer side over 1600 · channel without PNG · not PNG · empty → JPEG path", () => {
    expect(keepPngAsIs({ ...base, bytes: 3 * MB + 1 })).toBe(false);
    expect(keepPngAsIs({ ...base, width: REPLY_PHOTO_MAX_DIM + 1 })).toBe(false);
    expect(keepPngAsIs({ ...base, height: REPLY_PHOTO_MAX_DIM + 1 })).toBe(false);
    expect(keepPngAsIs({ ...base, acceptsPng: false })).toBe(false);
    expect(keepPngAsIs({ ...base, mime: "image/jpeg" })).toBe(false);
    expect(keepPngAsIs({ ...base, bytes: 0 })).toBe(false);
    expect(keepPngAsIs({ ...base, width: 0 })).toBe(false);
  });
});

describe("prepareReplyPhoto — PNG · HEIC", () => {
  let bitmap: ((blob: Blob) => Promise<{ width: number; height: number; close: () => void }>) | undefined;
  beforeEach(() => {
    compress.mockReset();
    heicTo.mockReset();
    compress.mockResolvedValue(jpeg());
    bitmap = async () => ({ width: 800, height: 600, close: () => {} });
    vi.stubGlobal("createImageBitmap", (blob: Blob) => bitmap!(blob));
  });
  afterEach(() => vi.unstubAllGlobals());

  it("small PNG on a PNG channel goes as the original PNG (no compression)", async () => {
    const png = file("a.png", "image/png", 2000);
    expect(await prepareReplyPhoto(png, { acceptsGif: false, acceptsPng: true })).toEqual({ ok: true, blob: png, mime: "image/png", note: null });
    expect(compress).not.toHaveBeenCalled();
  });

  it("large-dimension PNG is shrunk to JPEG", async () => {
    bitmap = async () => ({ width: 3000, height: 2000, close: () => {} });
    const out = await prepareReplyPhoto(file("a.png", "image/png", 2000), { acceptsGif: false, acceptsPng: true });
    expect(out).toMatchObject({ ok: true, mime: "image/jpeg" });
    expect(compress).toHaveBeenCalledWith(expect.any(File), { type: "image/jpeg" });
  });

  it("PNG over 3MB or channel without PNG → JPEG", async () => {
    expect(await prepareReplyPhoto(file("a.png", "image/png", 3 * MB + 1), { acceptsGif: false, acceptsPng: true })).toMatchObject({ mime: "image/jpeg" });
    expect(await prepareReplyPhoto(file("a.png", "image/png", 2000), { acceptsGif: false })).toMatchObject({ mime: "image/jpeg" });
  });

  it("HEIC the browser can open (Safari) is compressed directly — library not loaded", async () => {
    const out = await prepareReplyPhoto(file("a.heic", "image/heic"), { acceptsGif: false, acceptsPng: true });
    expect(out).toMatchObject({ ok: true, mime: "image/jpeg" });
    expect(heicTo).not.toHaveBeenCalled();
  });

  it("HEIC the browser cannot open (PC Chrome, empty type) goes through heic-to then compression", async () => {
    const heic = file("IMG_1.HEIC", "");
    compress.mockImplementation(async (input: File) => {
      if (input === heic) throw new Error("decode");
      return jpeg();
    });
    heicTo.mockResolvedValue(new Blob([new Uint8Array(20)], { type: "image/jpeg" }));
    const out = await prepareReplyPhoto(heic, { acceptsGif: false, acceptsPng: true });
    expect(out).toMatchObject({ ok: true, mime: "image/jpeg", note: null });
    expect(heicTo).toHaveBeenCalledWith(expect.objectContaining({ blob: heic, type: "image/jpeg" }));
    const converted = compress.mock.calls[1][0] as File;
    expect(converted.type).toBe("image/jpeg");
    expect(converted.name).toBe("IMG_1.jpg");
  });

  it("HEIC conversion failure stays 「unreadable」", async () => {
    compress.mockRejectedValue(new Error("decode"));
    heicTo.mockRejectedValue(new Error("libheif"));
    expect(await prepareReplyPhoto(file("a.heic", "image/heic"), { acceptsGif: false })).toEqual({ ok: false, reason: "unreadable" });
  });

  it("a non-HEIC unreadable file never loads the library", async () => {
    compress.mockRejectedValue(new Error("decode"));
    expect(await prepareReplyPhoto(file("a.webp", "image/webp"), { acceptsGif: false })).toEqual({ ok: false, reason: "unreadable" });
    expect(heicTo).not.toHaveBeenCalled();
  });
});

describe("buildAttachItems — HEIC with octet-stream type is not filtered out", () => {
  it("passes it to prepare and keeps the PNG mime", async () => {
    const png = file("b.png", "image/png");
    const prepare = vi.fn(async (f: File) =>
      f === png ? ({ ok: true, blob: f, mime: "image/png", note: null } as const) : ({ ok: true, blob: jpeg(), mime: "image/jpeg", note: null } as const),
    );
    let n = 0;
    const items = await buildAttachItems([file("a.heic", "application/octet-stream"), png, file("c.pdf", "application/pdf")], {
      room: () => 5,
      prepare,
      createUrl: () => "blob:x",
      revoke: () => {},
      isDisposed: () => false,
      nextId: () => `id${(n += 1)}`,
      onNotice: () => {},
    });
    expect(prepare).toHaveBeenCalledTimes(2);
    expect(items.map((i) => i.mime)).toEqual(["image/jpeg", "image/png"]);
  });
});
