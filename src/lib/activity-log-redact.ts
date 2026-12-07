import "server-only";

import { getSupabaseServiceClient } from "@/lib/supabase/service";

/**
 * 개인정보 삭제 요청 — 로그 속 손님 이름 가리기(2026-12-07 결정, docs/product/57-activity-log.md §8).
 *
 * DB 함수 `public.redact_activity_log_subject`(202612070601, service_role 만 실행)를 부른다. 그 회사 줄에서만 이름을
 * `[redacted]` 로 바꾸고, 가린 일 한 줄(이름 없이 줄 수만)을 남긴다. 줄은 원래 고칠 수 없다 — 이 함수가 켜는 트랜잭션 한정
 * 설정일 때만 글자 칸 넷(target_label · summary · changes · metadata)을 고칠 수 있다.
 * 누가 부를 수 있는지(회사 대표만)는 서버 액션(`src/actions/activity-log-redact.ts`)이 정한다. 이 도우미는 권한을 보지 않는다.
 */

export const REDACT_SUBJECT_MIN = 2;
export const REDACT_SUBJECT_MAX = 200;

export type RedactSubjectCheck = { ok: true; subject: string } | { ok: false };

/** 순수 — 가릴 이름 다듬기. 앞뒤 공백을 빼고 2~200자, 제어 문자 없음(DB 함수와 같은 규칙). */
export function normalizeRedactSubject(raw: unknown): RedactSubjectCheck {
  if (typeof raw !== "string") return { ok: false };
  const subject = raw.trim();
  if (subject.length < REDACT_SUBJECT_MIN || subject.length > REDACT_SUBJECT_MAX) return { ok: false };
  if (/[\u0000-\u001f\u007f]/.test(subject)) return { ok: false };
  return { ok: true, subject };
}

export type RedactActivityLogResult = { ok: true; changed: number } | { ok: false; reason: "invalid" | "error" };

export async function redactActivityLogSubject(input: {
  organizationId: string;
  subject: string;
  actorUserId: string;
}): Promise<RedactActivityLogResult> {
  const checked = normalizeRedactSubject(input.subject);
  if (!checked.ok) return { ok: false, reason: "invalid" };
  const { data, error } = await getSupabaseServiceClient().rpc("redact_activity_log_subject", {
    p_organization_id: input.organizationId,
    p_subject: checked.subject,
    p_actor_user_id: input.actorUserId,
  });
  if (error) {
    // 이름은 로그에 남기지 않는다.
    console.warn("[activity-log] redact failed:", error.code ?? error.message);
    return { ok: false, reason: "error" };
  }
  return { ok: true, changed: typeof data === "number" ? data : 0 };
}
