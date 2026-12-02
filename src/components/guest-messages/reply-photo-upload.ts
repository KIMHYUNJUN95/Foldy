"use client";

/**
 * 답장 사진 한 장 올리기 + 줄이기 — 47 §4-1 「사진 답장」 · §5 「사진 붙이기」.
 * 올리기는 서버가 준 서명 올림 주소(`prepareGuestReplyPhotoUpload`)로 바로 — supabase-js `uploadToSignedUrl` 과 같은 요청을
 * XHR 로 보낸다(fetch 는 올린 바이트를 알려 주지 않아 진행 고리를 실제 값으로 그릴 수 없다).
 */

import { compressImageFile } from "@/components/announcements/announcement-image-uploader";
import { getPublicSupabaseEnv } from "@/lib/env";
import { REPLY_PHOTO_LIMITS } from "@/lib/guest-messages/reply-photos";
import {
  REPLY_PHOTO_SHRINK,
  compressionStep,
  isHeicFile,
  keepPngAsIs,
  type PreparedPhoto,
} from "@/components/guest-messages/reply-photos-model";

export type { PreparedPhoto as PreparedReplyPhoto };

const isGif = (file: File) => file.type === "image/gif";

/** 채널이 받는 형식 — `channelAcceptsGif` · `isReplyPhotoMimeForChannel(channel, "image/png")` 로 부르는 쪽이 정한다. */
export type ReplyPhotoFormats = { acceptsGif: boolean; acceptsPng?: boolean };

/**
 * 고른 사진 한 장을 올릴 모양으로(47 §4-1 「사진 답장」).
 * - GIF + GIF 받는 채널(Airbnb): 줄이지 않고 원본 그대로(움직임 그대로). 3MB 넘으면 `choice` — 사람이 「멈춘 사진으로」를 고를 때까지 둔다.
 * - GIF + GIF 안 받는 채널(Booking.com): 첫 장면 JPEG 로 바꾸고 `note: "still"`(칸에 「움직이지 않는 사진으로 보내요」).
 * - PNG + PNG 받는 채널: 3MB 이하 · 긴 변 1600px 이하면 원본 PNG 그대로(`keepPngAsIs`). 넘으면 아래처럼 JPEG 로 줄인다.
 * - HEIC/HEIF: 브라우저가 열 수 있으면(Safari) 그대로 JPEG 로 줄이고, 못 열면(PC 크롬 등) 그때만 `heic-to` 를 불러 JPEG 로 바꾼 뒤 줄인다.
 * - 그 밖: 공용 압축으로 JPEG 로 줄이고, 3MB 를 넘으면 한 번 더 줄인다(사용자 결정 3). 열 수 없는 사진(변환 못 한 HEIC 등)은 막는다(결정 6).
 */
export async function prepareReplyPhoto(file: File, options: ReplyPhotoFormats): Promise<PreparedPhoto> {
  if (isGif(file) && options.acceptsGif) {
    if (file.size <= 0) return { ok: false, reason: "unreadable" }; // 빈 파일은 「너무 커요」가 아니라 열 수 없는 사진
    if (file.size <= REPLY_PHOTO_LIMITS.maxBytes) return { ok: true, blob: file, mime: "image/gif", note: null };
    return { ok: "choice", blob: file };
  }
  if (file.type === "image/png" && options.acceptsPng && file.size > 0 && file.size <= REPLY_PHOTO_LIMITS.maxBytes) {
    const size = await imageSize(file);
    if (size && keepPngAsIs({ mime: file.type, bytes: file.size, width: size.width, height: size.height, acceptsPng: true })) {
      return { ok: true, blob: file, mime: "image/png", note: null };
    }
  }
  if (isHeicFile(file)) {
    const direct = await toJpeg(file);
    if (direct.ok !== false || direct.reason !== "unreadable") return direct;
    const decoded = await heicToJpegFile(file);
    return decoded ? toJpeg(decoded) : direct;
  }
  const result = await toJpeg(file);
  return result.ok === true && isGif(file) ? { ...result, note: "still" } : result;
}

/** 가로 · 세로(px) — 열 수 없으면 null(그러면 JPEG 길로 가서 거기서 「열 수 없는 사진」이 된다). */
async function imageSize(file: Blob): Promise<{ width: number; height: number } | null> {
  try {
    const bitmap = await createImageBitmap(file);
    const size = { width: bitmap.width, height: bitmap.height };
    bitmap.close();
    return size;
  } catch {
    return null;
  }
}

/**
 * 브라우저가 못 여는 HEIC → JPEG. `heic-to`(libheif, 약 3MB)는 HEIC 를 고른 이때에만 불러온다 — 일반 번들에 들어가지 않는다.
 * 바꾸지 못하면 null(「열 수 없는 사진」).
 */
async function heicToJpegFile(file: File): Promise<File | null> {
  try {
    const { heicTo } = await import("heic-to");
    const blob = await heicTo({ blob: file, type: "image/jpeg", quality: 0.92 });
    if (!blob || blob.size === 0) return null;
    const base = (file.name || "photo").replace(/\.[^.]+$/, "") || "photo";
    return new File([blob], `${base}.jpg`, { type: "image/jpeg" });
  } catch {
    return null;
  }
}

/** 큰 GIF 를 「멈춘 사진으로」 고름 — 첫 장면 JPEG(`note: "still"`). */
export async function convertGifToStill(file: Blob): Promise<PreparedPhoto> {
  const source = file instanceof File ? file : new File([file], "photo.gif", { type: "image/gif" });
  const result = await toJpeg(source);
  return result.ok === true ? { ...result, note: "still" } : result;
}

/** 공용 압축으로 JPEG — 결과가 JPEG 가 아니면(그리기 못 함 → 원본이 그대로 돌아옴) 열 수 없는 사진으로 본다(GIF 가 몰래 새지 않게). */
async function toJpeg(file: File): Promise<PreparedPhoto> {
  const once = async (options: Parameters<typeof compressImageFile>[1]) => {
    try {
      const out = await compressImageFile(file, options);
      return out.type === "image/jpeg" ? out : null;
    } catch {
      return null;
    }
  };
  const first = await once({ type: "image/jpeg" });
  if (!first) return { ok: false, reason: "unreadable" };
  if (compressionStep(first.size, 0) === "ok") return { ok: true, blob: first, mime: "image/jpeg", note: null };
  const second = await once({ type: "image/jpeg", ...REPLY_PHOTO_SHRINK });
  if (!second) return { ok: false, reason: "unreadable" };
  if (compressionStep(second.size, 1) === "ok") return { ok: true, blob: second, mime: "image/jpeg", note: null };
  return { ok: false, reason: "too_large" };
}

/** 서명 올림 — 성공이면 true. `signal` 로 끊으면 false. */
export function uploadReplyPhoto(input: {
  bucket: string;
  path: string;
  token: string;
  blob: Blob;
  onProgress: (ratio: number) => void;
  signal?: AbortSignal;
}): Promise<boolean> {
  return new Promise((resolve) => {
    let env: ReturnType<typeof getPublicSupabaseEnv>;
    try {
      env = getPublicSupabaseEnv();
    } catch {
      resolve(false);
      return;
    }
    const url = new URL(`${env.url}/storage/v1/object/upload/sign/${input.bucket}/${input.path}`);
    url.searchParams.set("token", input.token);
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url.toString());
    xhr.setRequestHeader("apikey", env.anonKey);
    xhr.setRequestHeader("Authorization", `Bearer ${env.anonKey}`);
    xhr.setRequestHeader("x-upsert", "false");
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) input.onProgress(event.loaded / event.total);
    };
    xhr.onload = () => resolve(xhr.status >= 200 && xhr.status < 300);
    xhr.onerror = () => resolve(false);
    xhr.onabort = () => resolve(false);
    xhr.ontimeout = () => resolve(false);
    xhr.timeout = 60_000;
    input.signal?.addEventListener("abort", () => xhr.abort(), { once: true });
    const body = new FormData();
    body.append("cacheControl", "3600");
    body.append("", input.blob);
    xhr.send(body);
  });
}
