"use client";

import { getSupabaseBrowserClient } from "@/lib/supabase/browser";
import type { PreviewItem } from "@/components/announcements/announcement-image-uploader";
import { MOBILE_TASK_UPLOAD_DIR, type RequestImageFolder } from "@/lib/request-image-folders";
import { requireStoragePublicObjectUrl } from "@/lib/storage-public-url";

const BUCKET = "request-images";

/**
 * 폴더(경로 2번째 칸). 목록 기준은 `src/lib/request-image-folders.ts` — DB 정책은 `public.request_image_folder_open`(0-J J4) 이 같은 목록을 든다.
 * 새 폴더는 거기에 더하고 새 마이그레이션에서 그 함수를 바꾼다(정책을 다시 만들지 않는다).
 */
export type RequestImageType = RequestImageFolder;

function getFileExtension(file: File): string {
  const ext = file.name.split(".").pop()?.toLowerCase();
  if (ext && /^[a-z0-9]+$/.test(ext)) return ext;
  return file.type.split("/")[1] ?? "jpg";
}

export async function uploadRequestImages(params: {
  items: PreviewItem[];
  organizationId: string;
  requestId: string;
  requestType: RequestImageType;
  mobileTaskUpload?: boolean;
}) {
  const { items, organizationId, requestId, requestType } = params;
  const supabase = getSupabaseBrowserClient();
  const uploadedPaths: string[] = [];
  const imageUrls: string[] = [];

  for (const item of items) {
    const ext = getFileExtension(item.file);
    const task = params.mobileTaskUpload && (requestType === "task-images" || requestType === "task-update-images");
    const dir = task ? MOBILE_TASK_UPLOAD_DIR : requestId;
    const path = `${organizationId}/${requestType}/${dir}/${task ? "mobile-v1-" : ""}${crypto.randomUUID()}.${ext}`;
    const url = publicUrlOf(path); // 올리기 전에 — 기준 주소가 없으면 올리지 않고 실패(PMS 0-F)

    const { error } = await supabase.storage
      .from(BUCKET)
      .upload(path, item.file, { contentType: item.file.type, upsert: false });

    if (error) {
      if (uploadedPaths.length > 0) {
        await supabase.storage.from(BUCKET).remove(uploadedPaths);
      }
      throw new Error("upload_failed");
    }

    uploadedPaths.push(path);
    imageUrls.push(url);
  }

  return { imageUrls, uploadedPaths };
}

/** 저장용 표준 주소(getPublicUrl 과 같은 문자열, PMS 0-F). 버킷은 비공개 — 화면은 requestImageSrc() 로 연다. */
function publicUrlOf(path: string): string {
  return requireStoragePublicObjectUrl(BUCKET, path);
}

/**
 * 사진 한 장 올리기(2026-10-15, 시안 Motion-C-Upload-Phone) — 사진마다 진행을 보여 주는 `usePhotoUpload` 가 쓴다.
 * 경로 규칙은 `uploadRequestImages` 와 같다(`{조직}/{종류}/{요청 id}/{무작위}.{확장자}` — 서버가 이 모양을 검사한다).
 */
export async function uploadRequestImageOne(params: {
  item: PreviewItem;
  organizationId: string;
  requestId: string;
  requestType: RequestImageType;
}): Promise<{ path: string; url: string }> {
  const { item, organizationId, requestId, requestType } = params;
  const supabase = getSupabaseBrowserClient();
  const path = `${organizationId}/${requestType}/${requestId}/${crypto.randomUUID()}.${getFileExtension(item.file)}`;
  const url = publicUrlOf(path); // 올리기 전에 — 기준 주소가 없으면 올리지 않고 실패(PMS 0-F)
  const { error } = await supabase.storage.from(BUCKET).upload(path, item.file, { contentType: item.file.type, upsert: false });
  if (error) throw new Error("upload_failed");
  return { path, url };
}

/** 제출을 그만둘 때 이미 올라간 사진을 지운다(저장소에 남는 사진이 없게). */
export async function removeRequestImages(paths: string[]) {
  if (paths.length === 0) return;
  await getSupabaseBrowserClient().storage.from(BUCKET).remove(paths);
}
