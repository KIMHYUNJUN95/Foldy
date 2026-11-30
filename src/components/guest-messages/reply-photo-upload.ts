"use client";

/**
 * 답장 사진 한 장 올리기 + 줄이기 — 47 §4-1 「사진 답장」 · §5 「사진 붙이기」.
 * 올리기는 서버가 준 서명 올림 주소(`prepareGuestReplyPhotoUpload`)로 바로 — supabase-js `uploadToSignedUrl` 과 같은 요청을
 * XHR 로 보낸다(fetch 는 올린 바이트를 알려 주지 않아 진행 고리를 실제 값으로 그릴 수 없다).
 */

import { compressImageFile } from "@/components/announcements/announcement-image-uploader";
import { getPublicSupabaseEnv } from "@/lib/env";
import { isReplyPhotoMime, type ReplyPhotoMime } from "@/lib/guest-messages/reply-photos";
import { REPLY_PHOTO_SHRINK, compressionStep } from "@/components/guest-messages/reply-photos-model";

export type PreparedReplyPhoto =
  | { ok: true; blob: File; mime: ReplyPhotoMime }
  | { ok: false; reason: "unreadable" | "too_large" };

/** 공용 압축으로 JPEG 로 줄이고, 3MB 를 넘으면 한 번 더 줄인다(사용자 결정 3). 열 수 없는 사진(변환 못 한 HEIC 등)은 막는다(결정 6). */
export async function prepareReplyPhoto(file: File): Promise<PreparedReplyPhoto> {
  const once = async (options: Parameters<typeof compressImageFile>[1]) => {
    try {
      const out = await compressImageFile(file, options);
      return isReplyPhotoMime(out.type) ? out : null;
    } catch {
      return null;
    }
  };
  const first = await once({ type: "image/jpeg" });
  if (!first) return { ok: false, reason: "unreadable" };
  if (compressionStep(first.size, 0) === "ok") return { ok: true, blob: first, mime: first.type as ReplyPhotoMime };
  const second = await once({ type: "image/jpeg", ...REPLY_PHOTO_SHRINK });
  if (!second) return { ok: false, reason: "unreadable" };
  if (compressionStep(second.size, 1) === "ok") return { ok: true, blob: second, mime: second.type as ReplyPhotoMime };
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
