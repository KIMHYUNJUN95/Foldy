"use server";

import { redactActivityLogSubject, type RedactActivityLogResult } from "@/lib/activity-log-redact";
import { getCurrentAppSession, hasOrganizationContext } from "@/lib/session";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

/**
 * 개인정보 삭제 요청 — 로그 속 손님 이름 가리기(2026-12-07 결정, docs/product/57-activity-log.md §8).
 *
 * **회사 대표(owner)만.** 세션 역할이 owner 이고, DB 에서도 그 회사의 활성 대표 멤버십인지 다시 본다(개발자 · 전무 · 다른 회사
 * 대표는 안 된다). DB 함수도 실행한 사람이 활성 대표인지 한 번 더 본다. 막히면 redirect 하지 않고 `forbidden`(공용 액션 규칙).
 * 화면은 아직 없다 — 시안 승인 뒤에 붙인다.
 */

export type RedactActivityLogActionResult = RedactActivityLogResult | { ok: false; reason: "forbidden" };

async function isActiveOwner(organizationId: string, userId: string): Promise<boolean> {
  const { data, error } = await getSupabaseServiceClient()
    .from("memberships")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("user_id", userId)
    .eq("role", "owner")
    .eq("status", "active")
    .maybeSingle();
  return !error && Boolean(data);
}

export async function redactActivityLogSubjectAction(subject: string): Promise<RedactActivityLogActionResult> {
  const session = await getCurrentAppSession().catch(() => null);
  if (!session || !hasOrganizationContext(session)) return { ok: false, reason: "forbidden" };
  if (session.user.role !== "owner") return { ok: false, reason: "forbidden" };
  try {
    if (!(await isActiveOwner(session.organization.id, session.user.id))) return { ok: false, reason: "forbidden" };
    return await redactActivityLogSubject({
      organizationId: session.organization.id,
      subject,
      actorUserId: session.user.id,
    });
  } catch {
    return { ok: false, reason: "error" };
  }
}
