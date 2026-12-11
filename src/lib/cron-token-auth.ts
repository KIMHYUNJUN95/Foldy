import "server-only";

import { requestMatchesSecret } from "@/lib/api-secret";

/**
 * pg_cron 이 부르는 라우트의 공용 인가 — `CRON_SECRET` 또는 Vault 토큰.
 *
 * 받는 값 둘(헤더 `Authorization: Bearer …` 만, 쿼리는 안 받음):
 *  - `CRON_SECRET` — Vercel Cron · GitHub Actions · 사람이 손으로 부를 때.
 *  - pg_cron 토큰 — 마이그레이션이 Vault 에 난수로 만든 값. 값은 앱이 모르고 `*_token_ok()` RPC 로 맞는지만
 *    묻는다. 마이그레이션 전이면 함수가 없어 거절.
 * 둘 다 없으면(CRON_SECRET 미설정 + 토큰 아님) 404 — 닫힌 채. 틀린 값은 403.
 * `CRON_SECRET` 을 먼저 보고, 맞지 않을 때만 서비스 클라이언트를 만들어(`getDb`) DB 에 묻는다.
 * 값은 로그에 남기지 않는다(오류 코드만).
 *
 * 쓰는 곳: 손님 메시지 정기 실행(`guest_messages_cron_token_ok`) · Beds24 예약 보정(`beds24_reconcile_cron_token_ok`) ·
 * 알림 보내기 · 근태 리마인더(`notification_dispatch_cron_token_ok` — N1, 두 크론이 같은 토큰).
 */
export type CronTokenFunction =
  | "guest_messages_cron_token_ok"
  | "beds24_reconcile_cron_token_ok"
  | "notification_dispatch_cron_token_ok";

export type CronTokenChecker<F extends CronTokenFunction = CronTokenFunction> = {
  rpc: (fn: F, args: { p_token: string }) => PromiseLike<{
    data: unknown;
    error: { code?: string; message: string } | null;
  }>;
};

/** Vault 토큰은 32바이트 hex(64자). SQL 쪽도 32자 미만은 거절한다. */
const MIN_TOKEN_LENGTH = 32;

export async function authorizeCronSecretOrVaultToken<F extends CronTokenFunction>(
  request: { headers: Headers },
  getDb: () => CronTokenChecker<F>,
  tokenFunction: F,
  logTag: string,
): Promise<{ ok: true; via: "cron_secret" | "vault_token" } | { ok: false; status: 403 | 404 }> {
  const cronSecret = process.env.CRON_SECRET?.trim();
  if (cronSecret && requestMatchesSecret(request, [cronSecret])) return { ok: true, via: "cron_secret" };
  const bearer = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim();
  if (bearer && bearer.length >= MIN_TOKEN_LENGTH) {
    const checked = await getDb().rpc(tokenFunction, { p_token: bearer });
    if (checked.error) console.error(`[${logTag}] token check failed`, { code: checked.error.code ?? "unknown" });
    else if (checked.data === true) return { ok: true, via: "vault_token" };
  }
  return { ok: false, status: cronSecret ? 403 : 404 };
}
