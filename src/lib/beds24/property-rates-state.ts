import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { readAllPages } from "@/lib/supabase/read-all-pages";

/**
 * 건물별 요금 읽기 상태 — `beds24_property_rates_state`.
 *
 * 도메인 계약: docs/product/33-calendar-write-features.md 「안전망은 건물을 나눠 돈다 · 웹훅이 놓친 변경 감지」
 *
 * 판매 캘린더 요금은 재고 웹훅이 메인이다(`price-webhook.ts`). 주기 동기화는 놓친 배달을 메우는
 * 안전망인데, 예전에는 9건물 × 12개월을 한 번에 읽다 Beds24 연결이 한 번 늦으면 60초를 넘겼다
 * (2026-10-19 · 10-21 504). 이제 **가장 오래 안 읽힌 건물부터 몇 곳만** 읽고, 읽었는데 Beds24 가격이
 * 우리 표와 다르면 그것을 「웹훅이 놓친 변경」으로 남긴다.
 *
 * 기록은 전부 **던지지 않는다** — 상태 표가 실패해도 요금 읽기 자체는 성공이어야 한다.
 */

type Supabase = SupabaseClient<Database>;

export type PropertyReadSource = "webhook" | "tick" | "net";

/** 안전망 한 번에 읽는 건물 수 상한. 9건물이면 세 번(명목 45분)에 한 바퀴. */
export const NET_MAX_PROPERTIES_PER_RUN = 3;
/**
 * 이 시간이 지나면 다음 건물을 **시작하지 않는다.** 큰 건물 하나가 연결 지연(10초)까지 겹쳐도
 * 라우트 상한(60초) 안에 끝나도록 남겨 둔 몫이다.
 */
export const NET_START_BUDGET_MS = 25_000;
/**
 * 웹훅이 이 안에 왔으면 안전망이 찾은 변경을 「놓침」으로 보지 않는다 — 배달은 왔고 디바운스
 * (20초 + 한 번 더 읽기) 중이었을 수 있다.
 */
export const MISSED_WEBHOOK_GRACE_MS = 3 * 60 * 1000;

export type NetCandidate = {
  externalPropertyId: string;
  organizationId: string;
  lastFullReadAt: string | null;
};

/** 한 번도 안 읽힌 건물이 먼저, 그다음 오래된 순. 같으면 건물 번호 순(결과가 흔들리지 않게). */
export function orderNetCandidates(candidates: NetCandidate[]): NetCandidate[] {
  const time = (value: string | null) => (value ? new Date(value).getTime() : Number.NEGATIVE_INFINITY);
  return [...candidates].sort(
    (a, b) =>
      time(a.lastFullReadAt) - time(b.lastFullReadAt) ||
      a.externalPropertyId.localeCompare(b.externalPropertyId),
  );
}

/**
 * 안전망이 찾은 가격 변경이 **웹훅이 놓친 것**인가.
 *
 * - 변경이 없으면 놓친 게 없다.
 * - 그 건물 재조회가 미뤄져 있으면(쿨다운 · 가격 작업 · 읽기 실패) 배달은 왔다 — 놓친 게 아니다.
 * - 웹훅이 방금 왔으면 아직 읽는 중일 수 있다.
 */
export function isMissedWebhookChange(args: {
  externalPriceChanges: number;
  lastWebhookAt: string | null;
  deferredPending: boolean;
  now?: number;
}): boolean {
  if (args.externalPriceChanges <= 0) return false;
  if (args.deferredPending) return false;
  if (!args.lastWebhookAt) return true;
  const at = new Date(args.lastWebhookAt).getTime();
  if (!Number.isFinite(at)) return true;
  return (args.now ?? Date.now()) - at > MISSED_WEBHOOK_GRACE_MS;
}

/**
 * Beds24 와 연결된 건물 전부를 안전망 순서로 돌려준다.
 *
 * 모든 회사의 건물 · 읽기 상태를 한 번에 읽으므로 1,000행씩 **끝까지 나눠 읽는다**(`readAllPages`, 유일한 정렬 키 = 기본 키).
 * 한 번에 읽으면 1,001번째부터 오류 없이 잘려, 뒤쪽 건물은 안전망이 영영 돌지 않는다.
 *
 * - 건물 읽기 실패(어느 쪽이든)는 던진다 — 일부 건물만으로 돌면 나머지는 「없는 건물」이 된다.
 * - 읽기 상태 실패는 경고만 하고 돈다. **읽힌 쪽까지의 시각은 그대로 쓴다**(사실이라 틀리지 않다). 못 읽은 건물은 「한 번도 안 읽힘」으로
 *   앞에 서고 그 안에서 건물 번호 순이다 — 첫 쪽부터 실패하면 예전처럼 전부 건물 번호 순.
 * - 읽기 상태는 건물 번호로 맞춘다. 이 표의 기본 키가 건물 번호 하나라(202610210001 · 202612070201 은 유니크 색인만 더함) 같은 번호의 줄은
 *   전체에서 하나뿐이고 지도에서 겹치지 않는다. 회사까지 넣어 맞추면, 같은 번호를 가진 다른 회사 건물은 줄을 가질 수 없어(기본 키 위반)
 *   늘 「안 읽힘」으로 맨 앞에 서게 된다.
 */
export async function listNetCandidates(supabase: Supabase): Promise<NetCandidate[]> {
  const [propertiesResult, statesResult] = await Promise.all([
    readAllPages<{ organization_id: string; external_property_id: string | null }>((from, to) =>
      supabase
        .from("properties")
        .select("organization_id, external_property_id")
        .not("external_property_id", "is", null)
        .order("id")
        .range(from, to),
    ),
    readAllPages<{ external_property_id: string; last_full_read_at: string | null }>((from, to) =>
      supabase
        .from("beds24_property_rates_state")
        .select("external_property_id, last_full_read_at")
        .order("external_property_id")
        .range(from, to),
    ),
  ]);
  if (propertiesResult.error) throw new Error(propertiesResult.error.message);
  if (statesResult.error) {
    // 순서를 다 모르면 아는 만큼만 쓰고 나머지는 건물 번호 순으로라도 돈다 — 안전망이 멈추는 것보다 낫다.
    console.error("[beds24/property-rates-state] state read failed", {
      code: (statesResult.error as { code?: string }).code,
      rowsRead: statesResult.data.length,
    });
  }
  const lastReadById = new Map(statesResult.data.map((row) => [row.external_property_id, row.last_full_read_at]));
  const seen = new Set<string>();
  const candidates: NetCandidate[] = [];
  for (const row of propertiesResult.data) {
    const externalPropertyId = row.external_property_id ? String(row.external_property_id) : null;
    if (!externalPropertyId || seen.has(externalPropertyId)) continue;
    seen.add(externalPropertyId);
    candidates.push({
      externalPropertyId,
      organizationId: row.organization_id,
      lastFullReadAt: lastReadById.get(externalPropertyId) ?? null,
    });
  }
  return orderNetCandidates(candidates);
}

async function upsertState(
  supabase: Supabase,
  row: Database["public"]["Tables"]["beds24_property_rates_state"]["Insert"],
  label: string,
): Promise<void> {
  const result = await supabase
    .from("beds24_property_rates_state")
    // 키에 회사를 넣는다(202612070201, PMS 0-F 4단계) — 다른 회사의 같은 건물 번호면 덮지 않고 기본 키 위반으로 실패한다.
    .upsert({ ...row, updated_at: new Date().toISOString() }, { onConflict: "organization_id,external_property_id" });
  if (result.error) {
    console.error(`[beds24/property-rates-state] ${label} failed`, {
      code: result.error.code,
      externalPropertyId: row.external_property_id,
    });
  }
}

/** 재고(가격) 웹훅이 이 건물에 도착했다. 디바운스로 읽기를 미룬 배달도 센다. */
export async function markPropertyWebhook(
  supabase: Supabase,
  organizationId: string,
  externalPropertyId: string,
): Promise<void> {
  await upsertState(
    supabase,
    { external_property_id: externalPropertyId, last_webhook_at: new Date().toISOString(), organization_id: organizationId },
    "webhook mark",
  );
}

/** 이 건물 12개월을 오류 없이 다시 읽었다. `readStartedAt` 은 Beds24 를 읽기 **시작한** 시각. */
export async function markPropertyFullRead(
  supabase: Supabase,
  organizationId: string,
  externalPropertyId: string,
  source: PropertyReadSource,
  readStartedAt: number,
): Promise<void> {
  await upsertState(
    supabase,
    {
      external_property_id: externalPropertyId,
      last_full_read_at: new Date(readStartedAt).toISOString(),
      last_full_read_source: source,
      organization_id: organizationId,
    },
    "full read mark",
  );
}

/** 안전망이 웹훅이 놓친 가격 변경을 찾았다. */
export async function markPropertyMissed(
  supabase: Supabase,
  organizationId: string,
  externalPropertyId: string,
  changes: number,
): Promise<void> {
  await upsertState(
    supabase,
    {
      external_property_id: externalPropertyId,
      last_missed_at: new Date().toISOString(),
      last_missed_changes: changes,
      organization_id: organizationId,
    },
    "missed mark",
  );
}

/** 놓침 판정에 필요한 것 — 마지막 웹훅 시각과 미뤄 둔 재조회가 있는지. 못 읽으면 놓침으로 보지 않는다. */
export async function readMissedContext(
  supabase: Supabase,
  externalPropertyId: string,
): Promise<{ lastWebhookAt: string | null; deferredPending: boolean } | null> {
  const [stateResult, deferredResult] = await Promise.all([
    supabase
      .from("beds24_property_rates_state")
      .select("last_webhook_at")
      .eq("external_property_id", externalPropertyId)
      .maybeSingle(),
    supabase
      .from("beds24_deferred_refreshes")
      .select("external_property_id")
      .eq("external_property_id", externalPropertyId)
      .maybeSingle(),
  ]);
  if (stateResult.error || deferredResult.error) return null;
  return {
    deferredPending: Boolean(deferredResult.data),
    lastWebhookAt: stateResult.data?.last_webhook_at ?? null,
  };
}

/**
 * 유닛(`rooms.id`) → 그 건물의 마지막 전체 읽기 시작 시각. 판매 캘린더가 「Beds24 가 마지막 전체 읽기에서 돌려주지 않은
 * 유닛」(유령)을 칸에서 뺄 때 쓴다(`isGhostUnit`, `src/lib/ops-rate-merge.ts`). 칸마다 유닛을 고르는 곳은 모두 이 함수
 * 하나로 기준 시각을 붙인다.
 *
 * 상태 표는 service_role 전용이라 **service 클라이언트**를 넘겨야 한다(로그인 클라이언트면 빈 맵). 조직으로 거른다.
 * 읽기에 실패하면 빈 맵 — 기준이 없으면 아무 유닛도 빼지 않는다. **화면 전용**이다. 쓰기 · 예약 대상 유닛을 고르는 곳은
 * `loadUnitFullReadAtOrNull` 을 쓰고 null 이면 멈춘다 — 빈 맵이면 Beds24 가 이미 지운 유닛에 쓰게 된다.
 */
export async function loadUnitFullReadAt(supabase: Supabase, organizationId: string): Promise<Map<string, string | null>> {
  return (await loadUnitFullReadAtOrNull(supabase, organizationId)) ?? new Map();
}

/** `loadUnitFullReadAt` 의 쓰기용 — 읽기에 실패하면 null(모르면 막는다). */
export async function loadUnitFullReadAtOrNull(
  supabase: Supabase,
  organizationId: string,
): Promise<Map<string, string | null> | null> {
  const [roomsResult, statesResult] = await Promise.all([
    supabase.from("rooms").select("id, properties(external_property_id)").eq("organization_id", organizationId),
    supabase
      .from("beds24_property_rates_state")
      .select("external_property_id, last_full_read_at")
      .eq("organization_id", organizationId),
  ]);
  if (roomsResult.error || statesResult.error) {
    console.error("[beds24/property-rates-state] full read lookup failed", {
      code: roomsResult.error?.code ?? statesResult.error?.code,
    });
    return null;
  }
  const readAtByProperty = new Map(
    (statesResult.data ?? []).map((row) => [String(row.external_property_id), row.last_full_read_at]),
  );
  const out = new Map<string, string | null>();
  for (const row of roomsResult.data ?? []) {
    const property = Array.isArray(row.properties) ? row.properties[0] : row.properties;
    const externalPropertyId = property?.external_property_id;
    out.set(row.id, externalPropertyId ? (readAtByProperty.get(String(externalPropertyId)) ?? null) : null);
  }
  return out;
}

/** 요금 행마다 그 유닛 건물의 전체 읽기 시각을 붙인다(`loadUnitFullReadAt`). */
export function withFullReadAt<T extends { room_id: string }>(
  rows: readonly T[],
  fullReadAt: ReadonlyMap<string, string | null>,
): Array<T & { full_read_at: string | null }> {
  return rows.map((row) => ({ ...row, full_read_at: fullReadAt.get(row.room_id) ?? null }));
}
