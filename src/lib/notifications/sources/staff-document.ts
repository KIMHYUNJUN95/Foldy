import "server-only";

/**
 * 직원 서류 확인 알림(N3, 24a 2순위 `staff_document.reviewed`) — 관리자가 「확인함」 · 「다시 요청」을 하면 서류 주인에게.
 * 서류 종류 · 번호 · 읽은 값 · 다시 요청 사유 글은 싣지 않는다(결정만). 확인한 사람이 자기 서류면 엔진이 뺀다.
 */
import { enqueueNotification, type EnqueueInput } from "@/lib/notifications/enqueue";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { scheduleNotificationSource } from "@/lib/notifications/sources/run-after";

export type StaffDocumentReviewedInput = {
  organizationId: string;
  documentId: string;
  reviewerUserId: string;
  subjectUserId: string;
  decision: "confirm" | "return";
};

export function staffDocumentReviewedEvent(input: StaffDocumentReviewedInput): EnqueueInput {
  return {
    organizationId: input.organizationId,
    eventKey: "staff_document.reviewed",
    actorUserId: input.reviewerUserId,
    subjectUserIds: [input.subjectUserId],
    href: "/account/id-card",
    sourceType: "staff_document",
    sourceId: input.documentId,
    // 확인 → 다시 요청처럼 결정이 바뀌면 각각 한 번.
    dedupeKey: `staff_document_reviewed:${input.documentId}:${input.decision}`,
    payload: { documentId: input.documentId, decision: input.decision },
  };
}

export function scheduleStaffDocumentReviewedNotification(input: StaffDocumentReviewedInput): void {
  scheduleNotificationSource("staff document reviewed", () =>
    enqueueNotification(getSupabaseServiceClient(), staffDocumentReviewedEvent(input)),
  );
}
