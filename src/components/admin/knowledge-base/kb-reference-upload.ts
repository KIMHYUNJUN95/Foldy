"use client";

// 참고 자료 파일 올리기 — 「참고 자료」 화면과 「설비」 자동 입력이 같은 순서로 올린다(51a §10-15 · §10-18).
// 서버가 자료 줄을 먼저 만들고 준 서명 주소로 올린 뒤 마무리(읽기 시작)한다.
import { createReferenceUploadUrl, deleteReferenceSource, finalizeReferenceUpload } from "@/actions/knowledge-reference";
import { compressImageFile } from "@/components/announcements/announcement-image-uploader";
import type { ReferenceLimits, ReferenceUsage } from "@/lib/ai/reference-model";
import { getSupabaseBrowserClient } from "@/lib/supabase/browser";
import { refCheckFile, refFinalizeNext, refUploadBody, type RefFileMime } from "./kb-reference-view";

/** 파일 고르기 칸의 `accept` — 서버가 받는 형식과 같다. */
export const REF_FILE_ACCEPT =
  ".pdf,.docx,.txt,.jpg,.jpeg,.png,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain,image/jpeg,image/png";

export type RefUploadResult = { ok: true; sourceId: string } | { ok: false; error: string };

export async function uploadReferenceFile(input: {
  raw: File;
  mime: RefFileMime;
  usage: ReferenceUsage;
  limits: ReferenceLimits;
  title?: string;
  target?: { scope: "org" | "building" | "room"; buildingId?: string; roomId?: string };
  onStep?: (step: "uploading" | "saving") => void;
}): Promise<RefUploadResult> {
  const { raw, mime, usage, limits } = input;
  // 사진은 다른 업로드처럼 클라이언트에서 줄여 올린다(형식은 그대로 JPEG · PNG).
  const packed = mime === "image/jpeg" || mime === "image/png" ? await compressImageFile(raw).catch(() => raw) : raw;
  const body = refUploadBody(packed, mime, raw.name);
  const recheck = refCheckFile({ mime, bytes: body.size, usage, limits });
  if (recheck) return { ok: false, error: recheck };
  const ticket = await createReferenceUploadUrl({
    title: input.title,
    fileName: raw.name,
    mime,
    bytes: body.size,
    ...(input.target ?? { scope: "org" as const }),
  }).catch(() => null);
  if (!ticket?.ok) return { ok: false, error: ticket?.error ?? "failed" };
  input.onStep?.("uploading");
  const { error: upError } = await getSupabaseBrowserClient()
    .storage.from(ticket.bucket)
    .uploadToSignedUrl(ticket.path, ticket.token, body, { contentType: mime });
  if (upError) {
    // 자료 줄은 processing 으로 남는다 — 지워서 한도를 돌려준다.
    await deleteReferenceSource(ticket.sourceId).catch(() => null);
    return { ok: false, error: "upload_failed" };
  }
  input.onStep?.("saving");
  for (let attempt = 0; ; attempt += 1) {
    const done = await finalizeReferenceUpload(ticket.sourceId).catch(() => null);
    const next = refFinalizeNext(done, attempt);
    if (next === "done" || next === "keep") return { ok: true, sourceId: ticket.sourceId };
    if (next === "retry") continue;
    // 서버가 이미 지운 거절이면 not_found 로 조용히 끝난다.
    await deleteReferenceSource(ticket.sourceId).catch(() => null);
    return { ok: false, error: done && !done.ok ? done.error : "failed" };
  }
}
