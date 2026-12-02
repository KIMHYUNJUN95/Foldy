import "server-only";

import { headers } from "next/headers";
import { takeRateLimit } from "@/lib/auth-attempt-limit";
import { clientIpFromHeaders } from "@/lib/client-ip";

/**
 * 초대 코드 시도 제한 — 사용자당 10분 10번 + IP 당 10분 30번(미리보기 + 가입 합산). 2026-12-02 부터 DB(`auth_attempts`)에
 * 세어 서버리스 인스턴스를 넘어 맞는다(예전 인스턴스 메모리 방식은 없앰). DB 가 안 되면 통과(fail open).
 * docs/engineering/05-rls-permissions.md 「로그인 계정 잠금 · 보안 문자 · 공개 입구 IP 제한(2026-12-02)」
 */
export async function takeInviteAttempt(userId: string): Promise<boolean> {
  const result = await takeRateLimit("invite", { key: userId, ip: clientIpFromHeaders(await headers()) });
  return result.allowed;
}
