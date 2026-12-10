"use server";

import { redactActivityLogSubject, type RedactActivityLogResult } from "@/lib/activity-log-redact";
import { getCurrentAppSession, hasOrganizationContext } from "@/lib/session";
import { actorIsAdminTierInOrg, isOrgAdminTier } from "@/lib/user-management-access";

/**
 * 개인정보 삭제 요청 — 로그 속 손님 이름 가리기(2026-12-07 결정, docs/product/57-activity-log.md §8).
 *
 * **그 회사 어드민 단계만**(0-J J3c — 예전 「회사 대표(owner)만」을 단계로 바꿈, 「대표 역할 없음」 2026-12-10). 세션 단계가 어드민이고,
 * DB 에서도 그 회사의 활성 어드민 단계 멤버십이고 활성 플랫폼 운영자가 아닌지 다시 본다(`actorIsAdminTierInOrg`). 운영자 · 지원 보기 세션은
 * 단계가 없어 막힌다. DB 함수도 실행한 사람이 그 회사 활성 어드민 단계인지 한 번 더 본다(202612150101). 막히면 `forbidden`(공용 액션 규칙).
 * 화면은 아직 없다 — 시안 승인 뒤에 붙인다.
 */

export type RedactActivityLogActionResult = RedactActivityLogResult | { ok: false; reason: "forbidden" };

export async function redactActivityLogSubjectAction(subject: string): Promise<RedactActivityLogActionResult> {
  const session = await getCurrentAppSession().catch(() => null);
  if (!session || !hasOrganizationContext(session)) return { ok: false, reason: "forbidden" };
  if (!isOrgAdminTier(session.user)) return { ok: false, reason: "forbidden" };
  try {
    if (!(await actorIsAdminTierInOrg(session.user.id, session.organization.id))) return { ok: false, reason: "forbidden" };
    return await redactActivityLogSubject({
      organizationId: session.organization.id,
      subject,
      actorUserId: session.user.id,
    });
  } catch {
    return { ok: false, reason: "error" };
  }
}
