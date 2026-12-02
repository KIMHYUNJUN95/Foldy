import "server-only";

import { authorizeCronSecretOrVaultToken, type CronTokenChecker } from "@/lib/cron-token-auth";

/**
 * 손님 메시지 정기 실행 라우트(보정 조회 · 발송 큐 · 자동 안내)의 인가 — docs/engineering/07 「손님 메시지 정기 실행」.
 *
 * `CRON_SECRET` 또는 pg_cron 토큰(`202611130006_guest_messages_cron.sql` 이 Vault 에 난수로 만든 값,
 * `guest_messages_cron_token_ok()` 로 대조). 규칙은 공용 `authorizeCronSecretOrVaultToken`(`src/lib/cron-token-auth.ts`).
 */
export function authorizeGuestMessagesCron(
  request: { headers: Headers },
  getDb: () => CronTokenChecker<"guest_messages_cron_token_ok">,
): Promise<{ ok: true } | { ok: false; status: 403 | 404 }> {
  return authorizeCronSecretOrVaultToken(request, getDb, "guest_messages_cron_token_ok", "guest-messages/cron");
}
