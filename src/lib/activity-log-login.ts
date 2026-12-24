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

/**
 * 로그인 방법 — 활동 로그 `metadata.method`. `callback` = 웹의 메일 링크 · OAuth 돌아오기, `google` = 직원 앱의 Google id 토큰
 * (`POST /api/app/v1/auth/google`). 화면에는 그리지 않는 값이다(문구 없음) — 그리게 되면 ko · ja · en 문구를 같이 넣는다.
 */
export type LoginMethod = "password" | "callback" | "google";

/** 로그인 성공 한 줄. 틀린 비밀번호 같은 실패는 어느 회사 사람인지 안전하게 알 수 없어 남기지 않는다(시도 · 잠금은 auth-attempt-limit 이 따로 센다). */
export async function logLoginSucceeded(method: LoginMethod): Promise<void> {
  const actor = await orgActor();
  if (!actor) return;
  await logLoginSucceededFor(actor, method);
}

type AccountActor = { organizationId: string; userId: string };

/**
 * 회사 · 사람을 이미 아는 곳(앱 Bearer API — 쿠키 세션이 없다)에서 쓰는 로그인 한 줄. 웹과 같은 줄을 남긴다.
 */
export async function logLoginSucceededFor(actor: AccountActor, method: LoginMethod): Promise<void> {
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

/** 로그아웃 · 비밀번호 변경 — 웹은 세션이 닫히기 전에 부른다(쿠키로 사람을 읽으므로). 새 비밀번호는 넣지 않는다(바뀌었다는 것만). */
export async function logAccountEvent(
  action: "account.logout" | "account.password_change",
  metadata?: { via_mail_link: boolean },
): Promise<void> {
  const actor = await orgActor();
  if (!actor) return;
  await logAccountEventFor(actor, action, metadata);
}

/** 회사 · 사람을 이미 아는 곳(앱 Bearer API)에서 쓰는 계정 기록 — 웹과 같은 줄. */
export async function logAccountEventFor(
  actor: AccountActor,
  action: "account.logout" | "account.password_change",
  metadata?: { via_mail_link: boolean },
): Promise<void> {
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
