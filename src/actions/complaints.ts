"use server";

import { revalidatePath } from "next/cache";
import { logActivityAfterResponse, type UserActivityEntry } from "@/lib/activity-log";
import { getCurrentAppSession, hasOrganizationContext, type AppSession } from "@/lib/session";
import {
  createComplaint,
  createComplaintComment,
  deleteComplaint,
  deleteComplaintComment,
  reopenComplaint,
  resolveComplaint,
  updateComplaint,
  updateComplaintComment,
  uploadComplaintCommentImage,
  uploadComplaintImage,
  type ComplaintInput,
  type ComplaintPatch,
} from "@/lib/complaints";
import { convertReviewToComplaint, getExternalReview } from "@/lib/external-reviews";
import { translateReviewPart, type TranslationPart } from "@/lib/review-translate";

type ActionError = { error: string };
type CreateResult = { id: string } | ActionError;
type OkResult = { ok: true } | ActionError;

function messageFor(err: unknown): string {
  if (err instanceof Error && err.message) return err.message;
  return "save_failed";
}

function pickString(value: FormDataEntryValue | null): string {
  return typeof value === "string" ? value : "";
}

function optionalString(formData: FormData, key: string): string | null {
  const value = pickString(formData.get(key)).trim();
  return value ? value : null;
}

function optionalRating(formData: FormData): number | null {
  const raw = pickString(formData.get("rating")).trim();
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isNaN(parsed) ? null : parsed;
}

function collectImageUrls(formData: FormData): string[] {
  // `image_0..image_4` 개별 키와 반복되는 `imageUrls` 키를 둘 다 받는다(버그 리포트 액션과 같은
  // 방식). 이미 업로드된 공개 URL만 받으며, 실제 업로드는 먼저 전용 업로드 액션을 거치게 해서
  // 저장 경로를 서버가 직접 통제한다.
  const urls: string[] = [];
  for (let i = 0; i < 5; i += 1) {
    const v = pickString(formData.get(`image_${i}`));
    if (v) urls.push(v);
  }
  for (const entry of formData.getAll("imageUrls")) {
    const v = typeof entry === "string" ? entry : "";
    if (v) urls.push(v);
  }
  return Array.from(new Set(urls)).slice(0, 5);
}

/** 활동 로그(docs/product/57) — 제목 · 본문 · 손님 이름은 넣지 않는다(손님 정보). 방은 정규 이름으로 metadata.room. */
async function logComplaint(
  session: AppSession,
  entry: Pick<UserActivityEntry, "action" | "targetType" | "targetId" | "changes" | "result" | "errorCode" | "metadata">,
) {
  await logActivityAfterResponse({
    organizationId: session.organization.id,
    actorUserId: session.user.id,
    actorName: session.user.name,
    feature: "complaints",
    targetType: "customer_complaint",
    ...entry,
  });
}

function revalidateComplaintSurfaces(complaintId?: string) {
  revalidatePath("/mobile/complaints");
  if (complaintId) revalidatePath(`/mobile/complaints/${complaintId}`);
  // 어드민 콘솔도 같은 데이터를 보여 준다(상세 패널의 처리 기록 · 상태).
  revalidatePath("/admin/complaints");
}

export async function uploadComplaintImageAction(
  complaintId: string,
  formData: FormData,
): Promise<{ url: string } | ActionError> {
  const session = await getCurrentAppSession();
  if (!session || !hasOrganizationContext(session)) return { error: "no_org" };

  const file = formData.get("file");
  if (!(file instanceof File)) return { error: "missing_file" };

  try {
    const url = await uploadComplaintImage({ session, complaintId, file });
    return { url };
  } catch (err) {
    return { error: messageFor(err) };
  }
}

export async function uploadComplaintCommentImageAction(
  complaintId: string,
  commentId: string,
  formData: FormData,
): Promise<{ url: string } | ActionError> {
  const session = await getCurrentAppSession();
  if (!session || !hasOrganizationContext(session)) return { error: "no_org" };

  const file = formData.get("file");
  if (!(file instanceof File)) return { error: "missing_file" };

  try {
    const url = await uploadComplaintCommentImage({ session, complaintId, commentId, file });
    return { url };
  } catch (err) {
    return { error: messageFor(err) };
  }
}

export async function createComplaintAction(formData: FormData): Promise<CreateResult> {
  const session = await getCurrentAppSession();
  if (!session || !hasOrganizationContext(session)) return { error: "no_org" };

  const input: ComplaintInput = {
    platform: pickString(formData.get("platform")),
    title: pickString(formData.get("title")),
    description: optionalString(formData, "description"),
    platformRef: optionalString(formData, "platform_ref"),
    rating: optionalRating(formData),
    propertyId: optionalString(formData, "property_id"),
    propertyName: optionalString(formData, "property_name"),
    roomId: optionalString(formData, "room_id"),
    roomLabel: optionalString(formData, "room_label"),
    reservationId: optionalString(formData, "reservation_id"),
    guestName: optionalString(formData, "guest_name"),
    imageUrls: collectImageUrls(formData),
    // 작성 한 번당 uuid — 두 번 눌러도, 응답을 못 받아 다시 보내도 한 건만 생긴다(선택, 2026-11-10).
    submissionId: optionalString(formData, "submission_id"),
  };

  try {
    const { id } = await createComplaint({ session, input });
    await logComplaint(session, {
      action: "complaint.create",
      targetId: id,
      metadata: input.roomLabel ? { room: input.roomLabel, platform: input.platform } : { platform: input.platform },
    });
    revalidateComplaintSurfaces(id);
    return { id };
  } catch (err) {
    return { error: messageFor(err) };
  }
}

export async function updateComplaintAction(id: string, formData: FormData): Promise<OkResult> {
  const session = await getCurrentAppSession();
  if (!session || !hasOrganizationContext(session)) return { error: "no_org" };

  const patch: ComplaintPatch = {
    platform: pickString(formData.get("platform")),
    title: pickString(formData.get("title")),
    description: optionalString(formData, "description"),
    platformRef: optionalString(formData, "platform_ref"),
    rating: optionalRating(formData),
    propertyId: optionalString(formData, "property_id"),
    propertyName: optionalString(formData, "property_name"),
    roomId: optionalString(formData, "room_id"),
    roomLabel: optionalString(formData, "room_label"),
    reservationId: optionalString(formData, "reservation_id"),
    guestName: optionalString(formData, "guest_name"),
    imageUrls: collectImageUrls(formData),
  };

  try {
    await updateComplaint({ session, id, patch });
    await logComplaint(session, { action: "complaint.update", targetId: id });
    revalidateComplaintSurfaces(id);
    return { ok: true };
  } catch (err) {
    return { error: messageFor(err) };
  }
}

export async function deleteComplaintAction(id: string): Promise<OkResult> {
  const session = await getCurrentAppSession();
  if (!session || !hasOrganizationContext(session)) return { error: "no_org" };

  try {
    await deleteComplaint({ session, id });
    await logComplaint(session, { action: "complaint.delete", targetId: id });
    revalidateComplaintSurfaces(id);
    return { ok: true };
  } catch (err) {
    await logComplaint(session, { action: "complaint.delete", targetId: id, result: "failed", errorCode: messageFor(err) });
    return { error: messageFor(err) };
  }
}

export async function resolveComplaintAction(id: string): Promise<OkResult> {
  const session = await getCurrentAppSession();
  if (!session || !hasOrganizationContext(session)) return { error: "no_org" };

  try {
    await resolveComplaint({ session, id });
    await logComplaint(session, {
      action: "complaint.resolve",
      targetId: id,
      changes: [{ field: "status", before: "open", after: "resolved" }],
    });
    revalidateComplaintSurfaces(id);
    return { ok: true };
  } catch (err) {
    return { error: messageFor(err) };
  }
}

export async function reopenComplaintAction(id: string): Promise<OkResult> {
  const session = await getCurrentAppSession();
  if (!session || !hasOrganizationContext(session)) return { error: "no_org" };

  try {
    await reopenComplaint({ session, id });
    await logComplaint(session, {
      action: "complaint.reopen",
      targetId: id,
      changes: [{ field: "status", before: "resolved", after: "open" }],
    });
    revalidateComplaintSurfaces(id);
    return { ok: true };
  } catch (err) {
    return { error: messageFor(err) };
  }
}

export async function createComplaintCommentAction(
  complaintId: string,
  content: string,
  imageUrls: string[],
  /** 남기기 한 번당 uuid — 같은 값이면 새 댓글을 만들지 않는다(선택, 2026-11-10). */
  submissionId?: string,
): Promise<CreateResult> {
  const session = await getCurrentAppSession();
  if (!session || !hasOrganizationContext(session)) return { error: "no_org" };

  const urls = Array.isArray(imageUrls)
    ? imageUrls.filter((u): u is string => typeof u === "string" && u.length > 0).slice(0, 5)
    : [];

  try {
    const { id } = await createComplaintComment({
      session,
      complaintId,
      content,
      imageUrls: urls,
      submissionId: typeof submissionId === "string" ? submissionId : null,
    });
    await logComplaint(session, {
      action: "complaint.comment_create",
      targetId: complaintId,
      metadata: { comment_id: id, images: urls.length },
    });
    revalidateComplaintSurfaces(complaintId);
    return { id };
  } catch (err) {
    return { error: messageFor(err) };
  }
}

export async function updateComplaintCommentAction(
  commentId: string,
  content: string,
): Promise<OkResult> {
  const session = await getCurrentAppSession();
  if (!session || !hasOrganizationContext(session)) return { error: "no_org" };

  try {
    await updateComplaintComment({ session, commentId, content });
    revalidateComplaintSurfaces();
    return { ok: true };
  } catch (err) {
    return { error: messageFor(err) };
  }
}

export async function deleteComplaintCommentAction(commentId: string): Promise<OkResult> {
  const session = await getCurrentAppSession();
  if (!session || !hasOrganizationContext(session)) return { error: "no_org" };

  try {
    await deleteComplaintComment({ session, commentId });
    await logComplaint(session, { action: "complaint.comment_delete", targetType: "complaint_comment", targetId: commentId });
    revalidateComplaintSurfaces();
    return { ok: true };
  } catch (err) {
    await logComplaint(session, {
      action: "complaint.comment_delete",
      targetType: "complaint_comment",
      targetId: commentId,
      result: "failed",
      errorCode: messageFor(err),
    });
    return { error: messageFor(err) };
  }
}

// ────────────────────────────────────────────────────────────
// 외부 리뷰 → 수기 컴플레인 전환 + 요청 시 번역.
// 참고: docs/product/25-complaint-workflow.md.
// ────────────────────────────────────────────────────────────

export async function convertReviewToComplaintAction(
  reviewId: string,
  title: string,
  description: string,
): Promise<{ id: string; alreadyLinked: boolean } | ActionError> {
  const session = await getCurrentAppSession();
  if (!session || !hasOrganizationContext(session)) return { error: "no_org" };

  try {
    // 이미 전환된 리뷰면 새로 만들지 않고 연결된 컴플레인 id(alreadyLinked) — 화면이 안내 후 그쪽으로 간다.
    const { complaintId, alreadyLinked } = await convertReviewToComplaint({
      session,
      reviewId,
      title,
      description: description.trim() ? description.trim() : null,
    });
    if (!alreadyLinked) {
      await logComplaint(session, {
        action: "complaint.from_review",
        targetId: complaintId,
        metadata: { external_review_id: reviewId },
      });
    }
    revalidateComplaintSurfaces(complaintId);
    revalidatePath(`/mobile/complaints/reviews/${reviewId}`);
    return { id: complaintId, alreadyLinked };
  } catch (err) {
    return { error: messageFor(err) };
  }
}

export type TranslateReviewResult = { status: "ok"; text: string } | { status: "unavailable"; reason?: "consent_required" };

const TRANSLATION_PARTS: ReadonlySet<TranslationPart> = new Set([
  "review",
  "positive",
  "negative",
  "headline",
  "private",
]);

/**
 * 리뷰 본문 한 조각 번역. 원문은 클라이언트가 보낸 글이 아니라 서버가 `external_reviews` 에서 직접 읽는다(2026-10-26) —
 * 예전엔 클라이언트가 보낸 `sourceText` 를 그대로 DeepL 에 보내고 그 리뷰의 번역으로 캐시해, 아무 글이나 번역 한도를 쓰고
 * 남의 화면에 엉뚱한 번역이 뜰 수 있었다.
 *
 * 권한: 리뷰 보기는 누구나(문서 25 — `complaint.*` 키는 쓰기 · 관리 · 댓글만 가르고 보기 키는 없다). 그래서 번역도
 * "이 리뷰를 읽을 수 있는 사람"만 — 조직 RLS 로 읽히는 리뷰인지 `getExternalReview` 로 확인한다.
 */
export async function translateReviewPartAction(
  reviewId: string,
  part: TranslationPart,
): Promise<TranslateReviewResult> {
  const session = await getCurrentAppSession();
  if (!session || !hasOrganizationContext(session)) return { status: "unavailable" };
  if (typeof reviewId !== "string" || !TRANSLATION_PARTS.has(part)) return { status: "unavailable" };

  const review = await getExternalReview({ session, id: reviewId }).catch(() => null);
  if (!review) return { status: "unavailable" };

  const sourceText =
    part === "headline"
      ? review.headline
      : part === "review"
        ? review.reviewText
        : part === "positive"
          ? review.positiveReviewText
          : part === "negative"
            ? review.negativeReviewText
            : review.privateFeedback;
  if (!sourceText?.trim()) return { status: "unavailable" };

  // 로케일은 호출자가 넘긴 값이 아니라 세션에서 읽는다 — 번역 캐시가
  // 보는 사람의 실제 앱 언어 기준으로 유지된다.
  const result = await translateReviewPart({
    organizationId: session.organization.id,
    externalReviewId: review.id,
    part,
    targetLocale: session.user.preferredLanguage,
    sourceText,
    sourceLanguageCode: review.sourceLanguageCode,
  });

  if (result.status === "ok") return { status: "ok", text: result.text };
  return result.reason === "consent_required" ? { status: "unavailable", reason: "consent_required" } : { status: "unavailable" };
}
