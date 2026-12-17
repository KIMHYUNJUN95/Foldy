import "server-only";

import { unstable_cache } from "next/cache";
import { COUNTRY_RESERVATION_SELECT, type CheckInRangeCache } from "@/lib/ops-calendar";
import type { OrganizationId } from "@/lib/org-scope/organization-id";
import { orgScoped } from "@/lib/org-scope/org-scoped";
import type { getSupabaseServiceClient } from "@/lib/supabase/service";

/**
 * 「국가별 예약」 예약 줄의 짧은 보관 — 기간 · 기준을 바꿀 때 **겹치는 체크인 달을 다시 읽지 않는다**(2026-12-17 속도 2단계).
 *
 * 도메인 계약: docs/product/59-guest-country.md §4 · docs/engineering/17-multi-tenant-foundation.md §2-5
 *
 * - **회사마다 따로**: 열쇠에 회사 id 가 들어간다. 회사 id 는 부르는 쪽이 세션에서 확인한 값이다.
 * - **새 예약이 오면 버린다**: 볼 때마다 「이 회사 예약의 마지막 변경 시각 + 건수」를 먼저 묻고 열쇠에 넣는다 —
 *   예약이 새로 오거나 바뀌거나 지워지면 열쇠가 달라져 처음부터 다시 읽는다.
 * - **길어야 5분**: 나라 칸만 바뀐 줄은 변경 시각이 그대로라 위로는 모른다. `revalidate` 는 낡은 값을 한 번 더 주므로
 *   시각 칸(5분)을 열쇠에 넣어 확실히 끊는다.
 * - 줄에는 나라 · 언어 · 날짜 · 방 · 채널 칸만 있다 — 손님 이름 · 전화번호 · 금액은 애초에 읽지 않는다.
 */
const MAX_AGE_SECONDS = 300;

type ServiceClient = ReturnType<typeof getSupabaseServiceClient>;

/**
 * 방금 예약이 바뀌었으면 이 시간 동안은 보관하지 않고 바로 읽는다 — 변경 시각은 쓰기가 **시작한** 때라, 먼저 시작해 아직 끝나지 않은
 * 큰 쓰기(동기화)가 뒤늦게 끝나면 마지막 시각 · 건수가 그대로여서 낡은 값을 알아챌 수 없다.
 */
const SETTLE_MS = 60_000;

/** 이 회사 예약의 「지금 모습」 — 마지막 변경 시각과 건수. 못 읽으면 던진다(낡은 값으로 때우지 않는다). */
async function readFreshness(organizationId: OrganizationId, supabase: ServiceClient): Promise<{ settled: boolean; version: string }> {
  const { count, data, error } = await orgScoped(supabase, organizationId)
    .from("reservations")
    .select("updated_at", { count: "exact" })
    .order("updated_at", { ascending: false })
    .limit(1);
  if (error) throw new Error(error.message);
  const last = data?.[0]?.updated_at ?? null;
  return { settled: !last || Date.now() - Date.parse(last) > SETTLE_MS, version: `${last ?? "none"}#${count ?? 0}` };
}

/** 빈 칸(null)은 빼고 보관한다 — 한 덩어리가 보관 한도(2MB)를 넘지 않게. 읽는 쪽은 없는 칸과 빈 칸을 같게 본다. */
const withoutNulls = (row: Record<string, unknown>) => Object.fromEntries(Object.entries(row).filter(([, value]) => value !== null));

/** 화면 한 번에 하나 만든다 — 그 안의 달들은 같은 「지금 모습」을 쓴다. */
export function countryRangeCache(organizationId: OrganizationId, supabase: ServiceClient): CheckInRangeCache {
  const slot = Math.floor(Date.now() / (MAX_AGE_SECONDS * 1000));
  let freshness: ReturnType<typeof readFreshness> | null = null;
  return async (range, read) => {
    const { settled, version } = await (freshness ??= readFreshness(organizationId, supabase));
    if (!settled) return read();
    return unstable_cache(
      async () => (await read()).map(withoutNulls),
      ["ops-countries-range", organizationId, range.from ?? "open", range.before, range.windowStart ?? "any", version, String(slot), COUNTRY_RESERVATION_SELECT],
      { revalidate: MAX_AGE_SECONDS },
    )();
  };
}
