"use server";

import { revalidatePath } from "next/cache";
import { logActivity } from "@/lib/activity-log";
import { getCurrentAppSession, hasOrganizationContext } from "@/lib/session";
import { canReviewStaffDocuments } from "@/lib/staff-documents/review-access";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { readIdCardPhotos, type OcrResult } from "@/lib/staff-documents/ocr";
import { STAFF_DOCUMENT_BUCKET } from "@/lib/staff-documents/server";
import { ID_CARD_CONSENT_VERSION, OCR_DAILY_LIMIT_PER_ORG, OCR_DAILY_LIMIT_PER_USER } from "@/lib/staff-documents/policy";
import { alreadySavedCurrent, isUniqueViolation } from "@/lib/staff-documents/insert-retry";
import { loadUploadTarget } from "@/lib/staff-documents/roster-server";
import { tokyoDayStart, tokyoToday } from "@/lib/tokyo-date";
import {
  documentKindFor,
  editedFieldsOf,
  normalizeIdFields,
  validateIdFields,
  type IdDocumentField,
  type IdDocumentFields,
  type IdFieldErrorKey,
} from "@/lib/staff-documents/fields";
import { scheduleStaffDocumentReviewedNotification } from "@/lib/notifications/sources/staff-document";

/**
 * 재류카드 · 마이넘버 카드 앞면 — 읽기 · 등록 · 관리자 확인(docs/product/41 §3, R2 2026-10-23).
 *
 * 사진 파일은 클라이언트가 본인 경로(`{조직}/{본인}/{서류id}/front-*.jpg`)에 직접 올린다(저장소 규칙이 경로를 막는다).
 * 여기서는 그 경로가 정말 본인 것인지 다시 보고, 표 쓰기는 모두 service role 로 한다(표에 쓰기 정책이 없다).
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FILE = /^(front|back)-[0-9a-z]{6,24}\.jpg$/;

function ownPath(path: string | null | undefined, organizationId: string, userId: string, documentId: string, side: "front" | "back") {
  if (!path) return false;
  const parts = path.split("/");
  return (
    parts.length === 4 &&
    parts[0] === organizationId &&
    parts[1] === userId &&
    parts[2] === documentId &&
    FILE.test(parts[3]) &&
    parts[3].startsWith(`${side}-`)
  );
}

async function memberSession() {
  const session = await getCurrentAppSession();
  if (!session || !hasOrganizationContext(session)) return null;
  return session;
}

export type ReadIdCardInput = { documentId: string; frontPath: string; backPath: string | null; consent: boolean };

/**
 * 찍은 사진을 AI 로 읽어 칸을 미리 채운다. 동의하지 않았으면 부르지 않는다(손 입력).
 * 보내기 직전에 동의 기록(`staff_id_ocr_reads`)을 남기고, 같은 표로 하루 횟수를 센다(사람 10 · 조직 200, 도쿄 날짜) —
 * 둘 다 DB 함수 `record_staff_id_ocr_read` 하나가 잠금 안에서 한다. 기록을 못 남기면 보내지 않는다.
 */
export async function readIdCard(
  input: ReadIdCardInput,
): Promise<OcrResult | { ok: false; reason: "forbidden" | "no_consent" | "rate_limited" }> {
  const session = await memberSession();
  if (!session) return { ok: false, reason: "forbidden" };
  if (!input.consent) return { ok: false, reason: "no_consent" };
  // 국적이 없으면 카드 종류를 모른다 — 등록(submit)과 같은 조건으로 막는다(2026-10-23 점검).
  if (!session.user.identity.nationality) return { ok: false, reason: "forbidden" };
  const kind = documentKindFor(session.user.identity.nationality);
  const org = session.organization.id;
  const uid = session.user.id;
  if (!UUID.test(input.documentId)) return { ok: false, reason: "forbidden" };
  if (!ownPath(input.frontPath, org, uid, input.documentId, "front")) return { ok: false, reason: "forbidden" };
  if (kind === "residence_card" && !ownPath(input.backPath, org, uid, input.documentId, "back")) {
    return { ok: false, reason: "forbidden" };
  }

  const service = getSupabaseServiceClient();
  // 하루 한도 세기 + 동의 기록 넣기를 DB 함수 하나(조직 단위 잠금)로 — 동시에 눌러도 한도를 넘지 않는다(2026-12-03 점검 ⑪).
  const { data: allowed, error: logError } = await service.rpc("record_staff_id_ocr_read", {
    p_organization_id: org,
    p_user_id: uid,
    p_document_id: input.documentId,
    p_consent_version: ID_CARD_CONSENT_VERSION,
    p_locale: session.user.preferredLanguage,
    p_since: tokyoDayStart(tokyoToday()),
    p_user_limit: OCR_DAILY_LIMIT_PER_USER,
    p_org_limit: OCR_DAILY_LIMIT_PER_ORG,
  });
  if (logError) {
    console.error("[staff-documents] consent log failed", logError.code);
    return { ok: false, reason: "failed" };
  }
  if (allowed !== true) return { ok: false, reason: "rate_limited" };

  const paths = kind === "residence_card" ? [input.frontPath, input.backPath as string] : [input.frontPath];
  const images = [];
  for (const path of paths) {
    const { data, error } = await service.storage.from(STAFF_DOCUMENT_BUCKET).download(path);
    if (error || !data) return { ok: false, reason: "failed" };
    images.push({ data: Buffer.from(await data.arrayBuffer()).toString("base64"), mediaType: "image/jpeg" as const });
  }

  const result = await readIdCardPhotos(kind, images);
  if (!result.ok && result.reason === "individual_number") {
    // 개인번호가 보이는 사진은 남기지 않는다(41 §9-7).
    await service.storage.from(STAFF_DOCUMENT_BUCKET).remove([input.frontPath]);
  }
  return result;
}

export type SubmitIdCardInput = {
  documentId: string;
  frontPath: string;
  backPath: string | null;
  fields: IdDocumentFields;
  /** AI 가 읽은 값(읽기를 안 썼으면 null) — 본인이 고친 칸을 남긴다. */
  readFields: IdDocumentFields | null;
};

export type SubmitIdCardResult =
  | { ok: true }
  | { ok: false; errorKey: "forbidden" | "invalid" | "failed"; fieldErrors?: Partial<Record<IdDocumentField, IdFieldErrorKey>> };

export async function submitIdCard(input: SubmitIdCardInput): Promise<SubmitIdCardResult> {
  const session = await memberSession();
  if (!session) return { ok: false, errorKey: "forbidden" };
  const nationality = session.user.identity.nationality;
  if (!nationality) return { ok: false, errorKey: "forbidden" };
  const kind = documentKindFor(nationality);
  const org = session.organization.id;
  const uid = session.user.id;
  if (!UUID.test(input.documentId)) return { ok: false, errorKey: "forbidden" };
  if (!ownPath(input.frontPath, org, uid, input.documentId, "front")) return { ok: false, errorKey: "forbidden" };
  const backPath = kind === "residence_card" ? input.backPath : null;
  if (kind === "residence_card" && !ownPath(backPath, org, uid, input.documentId, "back")) {
    return { ok: false, errorKey: "forbidden" };
  }

  const fields = normalizeIdFields(input.fields);
  if (kind === "my_number_card") {
    fields.cardNumber = "";
    fields.residenceStatus = "";
    fields.workRestriction = "";
    fields.extraActivity = "";
  }
  const fieldErrors = validateIdFields(kind, fields);
  if (Object.keys(fieldErrors).length > 0) return { ok: false, errorKey: "invalid", fieldErrors };
  const readFields = input.readFields ? normalizeIdFields(input.readFields) : null;

  const service = getSupabaseServiceClient();
  // 사진이 실제로 올라가 있는지 — 폴더 목록으로 확인하고, 다시 찍느라 남은 파일은 지운다.
  const folder = `${org}/${uid}/${input.documentId}`;
  const { data: listed } = await service.storage.from(STAFF_DOCUMENT_BUCKET).list(folder, { limit: 100 });
  const names = new Set((listed ?? []).map((f) => `${folder}/${f.name}`));
  if (!names.has(input.frontPath) || (backPath && !names.has(backPath))) return { ok: false, errorKey: "invalid" };

  const nullable = (value: string) => (value ? value : null);
  const { error } = await service.from("staff_id_documents").insert({
    id: input.documentId,
    organization_id: org,
    user_id: uid,
    kind,
    status: "pending",
    // 새 행을 먼저 넣고(아직 지금 카드 아님) → 이전 카드를 이력으로 → 새 행을 지금 카드로. 넣기가 실패해도 이전 카드가 남는다.
    is_current: false,
    front_path: input.frontPath,
    back_path: backPath,
    name_roman: nullable(fields.nameRoman),
    birth_date: nullable(fields.birthDate),
    gender: nullable(fields.gender),
    nationality_text: nullable(fields.nationalityText),
    address: nullable(fields.address),
    expires_on: nullable(fields.expiresOn),
    card_number: nullable(fields.cardNumber),
    residence_status: nullable(fields.residenceStatus),
    work_restriction: nullable(fields.workRestriction),
    extra_activity: nullable(fields.extraActivity),
    ocr_used: readFields !== null,
    ocr_values: readFields,
    edited_fields: editedFieldsOf(readFields, fields, kind),
  });
  if (error) {
    // 두 번 누르기 · 다시 보내기 — 앞 요청이 이미 끝까지 저장했으면 성공(2026-12-03 점검 ⑩).
    if (isUniqueViolation(error) && (await alreadySavedCurrent(service, { documentId: input.documentId, organizationId: org, userId: uid }))) {
      return { ok: true };
    }
    console.error("[staff-documents] insert failed", error.code);
    return { ok: false, errorKey: "failed" };
  }

  // 이전 카드 내리기 + 새 카드 올리기는 DB 함수 하나(사람 단위 잠금, 202610270001) — 관리자 대신 올리기와 겹쳐도 차례로 처리된다.
  // 실패하면 새 행만 지운다(이전 카드는 그대로, 사진은 다시 제출할 수 있게 남김 — 안 쓰이면 매일 정리 작업이 지운다).
  const { data: promoted, error: promoteError } = await service.rpc("promote_staff_id_document", {
    p_organization_id: org,
    p_user_id: uid,
    p_document_id: input.documentId,
  });
  if (promoteError || !promoted) {
    console.error("[staff-documents] promote failed", promoteError?.code ?? "not_found");
    await service.from("staff_id_documents").delete().eq("organization_id", org).eq("id", input.documentId);
    return { ok: false, errorKey: "failed" };
  }

  // 영문 이름은 가입 때 받지 않는다 — 재류카드의 로마자 이름으로 채운다(비어 있을 때만, 2026-10-23 사용자). 마이넘버 카드는 로마자가 없다.
  if (kind === "residence_card" && fields.nameRoman && !session.user.identity.nameEn) {
    await service.from("profiles").update({ name_en: fields.nameRoman }).eq("id", uid);
  }

  const unused = [...names].filter((path) => path !== input.frontPath && path !== backPath);
  if (unused.length > 0) await service.storage.from(STAFF_DOCUMENT_BUCKET).remove(unused);

  // 서류 번호 · 사진 경로 · 읽은 값은 넣지 않는다 — 서류 id · 종류만.
  await logActivity({
    organizationId: org,
    actorUserId: uid,
    feature: "staff_documents",
    action: "staff_document.submit",
    targetType: "staff_document",
    targetId: input.documentId,
    metadata: { subject_user_id: uid, kind },
  });
  revalidatePath("/account");
  return { ok: true };
}

export type ReviewIdDocumentInput = {
  documentId: string;
  decision: "confirm" | "return";
  reason?: string;
  /** 화면이 본 상태 — 그 사이 다른 사람이 처리했으면 고치지 않고 `stale`(2026-12-03 점검 ②). */
  expectedStatus: "pending" | "confirmed" | "returned";
};

const REVIEW_STATUSES = new Set(["pending", "confirmed", "returned"]);

/**
 * 관리자 확인 — 「확인함」 또는 「다시 요청(사유)」. `staff_documents.view` + 사용자 관리가 있는 같은 조직 사람만(대신 올리기와 같은 문).
 * 대상은 이 조직 활성 멤버(개발자 계정 제외) — 목록 · 대신 올리기와 같은 `loadUploadTarget`(점검 ⑬).
 * 바꾸기는 「지금 카드 · 화면이 본 상태」일 때만 — 0줄이면 다른 사람이 먼저 처리한 것(`stale`).
 */
export async function reviewIdDocument(
  input: ReviewIdDocumentInput,
): Promise<{ ok: boolean; errorKey?: "forbidden" | "reason_required" | "stale" | "failed" }> {
  const detail: { subjectUserId?: string } = {};
  const result = await runReviewIdDocument(input, detail);
  // 확인 · 다시 요청은 실패도 남긴다. 다시 요청 사유 글은 넣지 않는다. 회사 · 사람은 서버 세션에서만.
  const session = await getCurrentAppSession().catch(() => null); // 기록용 — 실패해도 본 작업 결과를 바꾸지 않는다
  if (session && hasOrganizationContext(session)) {
    await logActivity({
      organizationId: session.organization.id,
      actorUserId: session.user.id,
      feature: "staff_documents",
      action: "staff_document.review",
      targetType: "staff_document",
      targetId: typeof input?.documentId === "string" ? input.documentId : null,
      result: result.ok ? "succeeded" : "failed",
      errorCode: result.ok ? null : (result.errorKey ?? "failed"),
      metadata: {
        subject_user_id: detail.subjectUserId ?? null,
        decision: input?.decision === "confirm" || input?.decision === "return" ? input.decision : null,
      },
    });
    // 서류 주인에게 알림(N3) — 성공했고 대상이 정해졌을 때만.
    if (result.ok && detail.subjectUserId && (input.decision === "confirm" || input.decision === "return")) {
      scheduleStaffDocumentReviewedNotification({
        organizationId: session.organization.id,
        documentId: input.documentId,
        reviewerUserId: session.user.id,
        subjectUserId: detail.subjectUserId,
        decision: input.decision,
      });
    }
  }
  return result;
}

async function runReviewIdDocument(
  input: ReviewIdDocumentInput,
  detail: { subjectUserId?: string },
): Promise<{ ok: boolean; errorKey?: "forbidden" | "reason_required" | "stale" | "failed" }> {
  const session = await memberSession();
  if (!session || !(await canReviewStaffDocuments(session))) return { ok: false, errorKey: "forbidden" };
  if (!UUID.test(input.documentId)) return { ok: false, errorKey: "forbidden" };
  if (!REVIEW_STATUSES.has(input.expectedStatus)) return { ok: false, errorKey: "forbidden" };
  const reason = (input.reason ?? "").trim().slice(0, 300);
  if (input.decision === "return" && !reason) return { ok: false, errorKey: "reason_required" };

  const service = getSupabaseServiceClient();
  const { data: row } = await service
    .from("staff_id_documents")
    .select("id, organization_id, user_id, is_current")
    .eq("organization_id", session.organization.id)
    .eq("id", input.documentId)
    .maybeSingle();
  if (!row) return { ok: false, errorKey: "forbidden" };
  detail.subjectUserId = row.user_id;
  // 그 사이 새 카드가 올라와 이력이 됐으면 — 다른 사람이 처리한 것과 같다.
  if (!row.is_current) return { ok: false, errorKey: "stale" };
  // 자기 서류는 누구도 스스로 확인 · 다시 요청하지 않는다 — 다른 승인자가 본다(2026-10-23 점검 · 0-G G1 에서 개발자 예외 없앰).
  if (row.user_id === session.user.id) return { ok: false, errorKey: "forbidden" };
  if (!(await loadUploadTarget(session.organization.id, row.user_id))) return { ok: false, errorKey: "forbidden" };

  const { data: updated, error } = await service
    .from("staff_id_documents")
    .update(
      input.decision === "confirm"
        ? { status: "confirmed", confirmed_by: session.user.id, confirmed_at: new Date().toISOString(), return_reason: null }
        : { status: "returned", confirmed_by: session.user.id, confirmed_at: new Date().toISOString(), return_reason: reason },
    )
    .eq("id", input.documentId)
    .eq("organization_id", session.organization.id)
    .eq("is_current", true)
    .eq("status", input.expectedStatus)
    .select("id");
  if (error) return { ok: false, errorKey: "failed" };
  if (!updated || updated.length === 0) return { ok: false, errorKey: "stale" };
  // 「직원 서류」 탭(`/admin/users/documents` · `/mobile/users/documents`, R4)까지 — 그 아래 전부.
  revalidatePath("/admin/users", "layout");
  revalidatePath("/mobile/users", "layout");
  return { ok: true };
}
