// 재류카드 만료 알림 — 하루 한 번 평가(2026-10-23, docs/product/41 「만료 알림」 · docs/product/14).
//
// 시간이 지나서 생기는 알림이라 누가 무엇을 해서 생기지 않는다 → `/api/tasks/reminders` 크론이 부른다(다른 작업과 따로 감싸서,
// 여기서 실패해도 다른 작업 결과는 그대로). N3(2026-12-13)부터 회사 하나씩 · 그 회사 시간대의 오늘로, 회사 기준 시각
// (`residence_card.expiring` reference_time, 없으면 08:00)에 맞춰 부른다(pg_cron 매시 · scheduled-orgs).
//
// 규칙:
//   * 대상: 지금 카드(`is_current`) · **재류카드만**(마이넘버 카드 유효기간은 취로 자격이 아니다) · 상태 확인 대기/확인함(「다시 요청」은 날짜를 못 믿는다).
//   * 단계: 90일 전 · 30일 전 · 만료(만료일 다음 날부터) — `dueIdDocExpiryStage`. **건너간 뒤에도** 보낸다(크론이 빠진 날 다음 날 보냄),
//     가장 급한 단계 하나만(이미 20일 남은 카드에 90일 알림을 뒤늦게 보내지 않는다).
//   * 중복: notifications unique (recipient_user_id, dedupe_key), 키 `id_doc_expiring:<서류id>:<단계>` — 받는 사람마다 단계당 한 번.
//     보관 기간이 알림 줄을 지워도 다시 가지 않게 `notification_sent_marks`(`idDocExpiryMarkKey` — 서류 · 만료일 · 단계)를 먼저 본다.
//     쓰기 실패가 없으면(끔 · 중복 포함) 표시를 남긴다. 실패가 있으면 표시 없이 다음 날 다시(이미 간 사람은 dedupe 가 막는다).
//   * 받는 사람: 카드 주인(→ `/account/id-card`, 본인 글) + 같은 조직에서 `staff_documents.view` 를 가진 활성 멤버(단계 표 · 운영자 뺌,
//     `notificationRecipientIdsWithCapability` — N1)(→ `/mobile/users/<주인 멤버십 id>`, 「OOO님」 글). 주인이 그 권한을 가져도 본인 글 한 통만.
//   * 주인의 멤버십이 active 가 아니면(퇴사 · 정지) 보내지 않는다.
//   * 알림 글은 막지 않고 확인만 — 기간 안에 갱신 신청을 했으면(特例期間) 계속 일할 수 있어서 「확인해 주세요」로 쓴다.

import type { SupabaseClient } from "@supabase/supabase-js";
import { notificationRecipientIdsWithCapability } from "@/lib/notifications/recipients-server";
import { createNotification } from "@/lib/notifications/create";
import { createRecipientContextCache } from "@/lib/notifications/context-cache";
import type { IdDocumentExpiryNotificationPayload } from "@/lib/notifications/types";
import { loadSentMarks, recordSentMark } from "@/lib/notifications/sent-marks";
import { dueIdDocExpiryStage, idDocExpiryDedupeKey, idDocExpiryMarkKey, ID_DOC_EXPIRY_THRESHOLDS } from "@/lib/staff-documents/expiry";
import { daysUntil } from "@/lib/staff-documents/fields";
import { ymdShift } from "@/lib/tokyo-date";
import type { Database } from "@/types/database";

type Service = SupabaseClient<Database>;

type DocRow = { id: string; organization_id: string; user_id: string; expires_on: string };

export type IdDocumentReminderResult = {
  scanned: number;
  due: number;
  created: number;
  /** 알림 쓰기 실패 수(중복으로 건너뛴 것은 빼고) — 크론 응답에서 실패가 보이게. */
  failed: number;
};

const PAGE = 1000;

export async function runIdDocumentExpiryReminders(
  service: Service,
  options: { organizationId: string; today: string },
): Promise<IdDocumentReminderResult> {
  const today = options.today;
  // 90일 안(과 이미 지난 것)만 후보 — 그 밖은 오늘 보낼 단계가 없다.
  const horizon = ymdShift(today, ID_DOC_EXPIRY_THRESHOLDS.d90);

  const docs: DocRow[] = [];
  for (let from = 0; ; from += PAGE) {
    const query = service
      .from("staff_id_documents")
      .select("id, organization_id, user_id, expires_on")
      .eq("is_current", true)
      .eq("kind", "residence_card")
      .in("status", ["pending", "confirmed"])
      .not("expires_on", "is", null)
      .lte("expires_on", horizon)
      .order("id")
      .range(from, from + PAGE - 1)
      .eq("organization_id", options.organizationId);
    const { data, error } = await query;
    if (error) throw new Error(`id document reminders: ${error.message}`);
    const rows = (data ?? []) as DocRow[];
    docs.push(...rows);
    if (rows.length < PAGE) break;
  }

  const byOrg = new Map<string, { doc: DocRow; stage: NonNullable<ReturnType<typeof dueIdDocExpiryStage>>; daysLeft: number }[]>();
  for (const doc of docs) {
    const daysLeft = daysUntil(doc.expires_on, today);
    const stage = dueIdDocExpiryStage(daysLeft);
    if (!stage || daysLeft === null) continue;
    byOrg.set(doc.organization_id, [...(byOrg.get(doc.organization_id) ?? []), { doc, stage, daysLeft }]);
  }

  let due = 0;
  let created = 0;
  let failed = 0;
  // 서류 × 받는 사람마다 받는 사람 재료를 다시 읽지 않게 — 이 실행 안에서 회사 · 사건별 한 번.
  const contextCache = createRecipientContextCache();
  for (const [organizationId, items] of byOrg) {
    const userIds = [...new Set(items.map((item) => item.doc.user_id))];
    const [membershipRes, profileRes, admins] = await Promise.all([
      service.from("memberships").select("id, user_id, status").eq("organization_id", organizationId).in("user_id", userIds),
      service.from("profiles").select("id, name").in("id", userIds),
      notificationRecipientIdsWithCapability(service, organizationId, "staff_documents.view"),
    ]);
    // 멤버십 · 이름을 못 읽으면 대상을 «비활성» 으로 보고 조용히 빠뜨리게 된다 — 던져서 크론이 끝남 표시를 하지 않게(다음 틱이 다시).
    if (membershipRes.error) throw new Error(`id document reminders: memberships ${membershipRes.error.code ?? "unknown"}`);
    if (profileRes.error) throw new Error(`id document reminders: profiles ${profileRes.error.code ?? "unknown"}`);
    const activeMembership = new Map<string, string>();
    for (const row of (membershipRes.data ?? []) as { id: string; user_id: string; status: string }[]) {
      if (row.status === "active") activeMembership.set(row.user_id, row.id);
    }
    const names = new Map(((profileRes.data ?? []) as { id: string; name: string | null }[]).map((row) => [row.id, row.name]));
    const sent = await loadSentMarks(
      service,
      organizationId,
      items
        .filter(({ doc }) => activeMembership.has(doc.user_id))
        .map(({ doc, stage }) => idDocExpiryMarkKey(doc.id, doc.expires_on, stage)),
    );

    for (const { doc, stage, daysLeft } of items) {
      const membershipId = activeMembership.get(doc.user_id);
      if (!membershipId) continue;
      const markKey = idDocExpiryMarkKey(doc.id, doc.expires_on, stage);
      if (sent.has(markKey)) continue;
      due += 1;
      let docFailed = false;
      const dedupeKey = idDocExpiryDedupeKey(doc.id, stage);
      const base: Omit<IdDocumentExpiryNotificationPayload, "audience"> = {
        documentId: doc.id,
        subjectUserId: doc.user_id,
        subjectName: names.get(doc.user_id) ?? null,
        stage,
        daysLeft,
      };
      const holder = await createNotification(service, {
        organizationId,
        recipientUserId: doc.user_id,
        type: "id_document_expiring",
        href: "/account/id-card",
        sourceType: "staff_id_document",
        sourceId: doc.id,
        dedupeKey,
        payload: { ...base, audience: "holder" },
      }, { contextCache });
      if (holder.created) created += 1;
      else if (holder.failed) {
        failed += 1;
        docFailed = true;
      }
      for (const adminId of admins) {
        if (adminId === doc.user_id) continue;
        const result = await createNotification(service, {
          organizationId,
          recipientUserId: adminId,
          type: "id_document_expiring",
          href: `/mobile/users/${membershipId}`,
          sourceType: "staff_id_document",
          sourceId: doc.id,
          dedupeKey,
          payload: { ...base, audience: "admin" },
        }, { contextCache });
        if (result.created) created += 1;
        else if (result.failed) {
          failed += 1;
          docFailed = true;
        }
      }
      if (!docFailed) await recordSentMark(service, organizationId, markKey);
    }
  }

  return { scanned: docs.length, due, created, failed };
}
