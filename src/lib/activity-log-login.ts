import "server-only";

import { logActivity, logActivityAfterResponse } from "@/lib/activity-log";
import { getCurrentAppSession, hasOrganizationContext } from "@/lib/session";

/**
 * 계정 기록(로그인 · 로그아웃 · 비밀번호) — docs/product/57-activity-log.md. 회사는 지금 세션이 고른 회사뿐이고, 회사가 없으면
 * (개발자 · 소속 없음) 남기지 않는다. 세션을 못 읽어도 로그인 · 로그아웃을 막지 않는다(기록만 건너뜀).
 */
async function orgActor(): Promise<{ organizationId: string; userId: string } | null> {
  try {
    const session = await getCurrentAppSession();
    if (!session || !hasOrganizationContext(session)) return null;
    return { organizationId: session.organization.id, userId: session.user.id };
  } catch {
    return null;
  }
}

/** 로그인 성공 한 줄. 틀린 비밀번호 같은 실패는 어느 회사 사람인지 안전하게 알 수 없어 남기지 않는다(시도 · 잠금은 auth-attempt-limit 이 따로 센다). */
export async function logLoginSucceeded(method: "password" | "callback"): Promise<void> {
  const actor = await orgActor();
  if (!actor) return;
  await logActivityAfterResponse({
    organizationId: actor.organizationId,
    actorUserId: actor.userId,
    feature: "account",
    action: "account.login",
    targetType: "account",
    targetId: actor.userId,
    metadata: { method },
  });
}

/** 로그아웃 · 비밀번호 변경 — 세션이 닫히기 전에 부른다. 새 비밀번호는 넣지 않는다(바뀌었다는 것만). */
export async function logAccountEvent(
  action: "account.logout" | "account.password_change",
  metadata?: { via_mail_link: boolean },
): Promise<void> {
  const actor = await orgActor();
  if (!actor) return;
  await logActivity({
    organizationId: actor.organizationId,
    actorUserId: actor.userId,
    feature: "account",
    action,
    targetType: "account",
    targetId: actor.userId,
    ...(action === "account.password_change" ? { changes: [{ field: "password", before: null, after: null }] } : {}),
    ...(metadata ? { metadata } : {}),
  });
}
