/**
 * 알림 B1 배포 순서 방어(문서 24b §8) — 마이그레이션 202612300101 전에 코드가 먼저 배포돼도 알림 전체가 깨지지 않게,
 * B1 새 칸(os_level · muted_until · enabled · level_filter · preview_* · last_seen_at …)을 읽다가 「칸 없음」 오류면
 * 예전 칸만으로 한 번 다시 읽는다. 그 밖의 오류는 그대로 돌려준다(부르는 쪽이 원래대로 처리).
 */

type MaybeError = { code?: string | null } | null | undefined;

/** Postgres undefined_column(42703) · PostgREST 스키마 캐시에 칸 없음(PGRST204). */
export function isMissingColumnError(error: MaybeError): boolean {
  return Boolean(error) && (error?.code === "42703" || error?.code === "PGRST204");
}

export async function withB1ColumnFallback<R extends { error: MaybeError }>(
  what: string,
  primary: () => PromiseLike<R>,
  legacy: () => PromiseLike<R>,
): Promise<R> {
  const res = await primary();
  if (!isMissingColumnError(res.error)) return res;
  console.warn("[notifications] B1 columns missing — legacy read", { what });
  return legacy();
}
