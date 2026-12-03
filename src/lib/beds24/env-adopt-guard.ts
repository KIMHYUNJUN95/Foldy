/**
 * 기본 회사가 env 토큰을 쓸 수 있는가(PMS 0-C-2b-2 마지막 수정 1b) — 기본 회사에 끊기지 않은 Beds24 예약 연결이 있으면(adopt 됨 ·
 * 초대 코드 연결) env 토큰은 거절한다. 연결과 env 가 같은 계정을 서로 다른 쿨다운 · 크레딧 줄로 쓰지 않게.
 *
 * - 결과는 60초 기억한다(프로세스 안). 연결 · 다시 연결 · 끊기 · adopt 가 `invalidateBeds24EnvAdoptCache()` 로 지운다 —
 *   다른 인스턴스는 최대 60초 늦게 따라온다. 확인이 도는 사이 지우기가 끼면(세대 번호가 바뀜) 그 확인 결과는 기억하지 않는다 —
 *   지우기 전에 읽은 옛 값이 60초 남지 않게(세 번째 수정).
 * - 확인이 실패하면 닫힘(거절). 연결을 끊으면 다음 확인부터 env 로 돌아간다(되돌리기 경로 그대로).
 * - `server-only` 를 import 하지 않는다(credit-ledger 와 같은 이유 — Beds24 호출 모듈을 읽는 시험이 많다).
 */

export const BEDS24_ENV_ADOPT_CACHE_MS = 60_000;

type Lookup = (organizationId: string) => Promise<boolean>;

let cache: { organizationId: string; adopted: boolean; atMs: number } | null = null;
let generation = 0;
let lookupOverride: Lookup | null = null;

async function lookupLiveReservationsConnection(organizationId: string): Promise<boolean> {
  const { getSupabaseServiceClient } = await import("@/lib/supabase/service");
  const { data, error } = await getSupabaseServiceClient()
    .from("organization_integrations")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("provider", "beds24")
    .eq("purpose", "reservations")
    .neq("status", "disconnected")
    .limit(1);
  if (error) throw new Error(`beds24_env_adopt_lookup_failed:${error.code ?? "unknown"}`);
  return (data ?? []).length > 0;
}

/** true = env 토큰을 쓰면 안 됨(연결 있음 · 확인 실패). */
export async function beds24EnvTokenAdopted(organizationId: string, nowMs: number = Date.now()): Promise<boolean> {
  if (cache && cache.organizationId === organizationId && nowMs - cache.atMs < BEDS24_ENV_ADOPT_CACHE_MS) return cache.adopted;
  const startedGeneration = generation;
  try {
    const adopted = await (lookupOverride ?? lookupLiveReservationsConnection)(organizationId);
    if (generation === startedGeneration) cache = { organizationId, adopted, atMs: nowMs };
    return adopted;
  } catch {
    console.error("[beds24] 기본 회사 연결 확인 실패 — env 토큰을 쓰지 않음");
    return true;
  }
}

export function invalidateBeds24EnvAdoptCache(): void {
  generation += 1;
  cache = null;
}

/** 시험 전용 — DB 대신 쓸 확인 함수(null 이면 원래대로). */
export function setBeds24EnvAdoptLookupForTests(lookup: Lookup | null): void {
  lookupOverride = lookup;
  invalidateBeds24EnvAdoptCache();
}
