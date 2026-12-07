// 회사별 기능 스위치 — 서버 읽기(D11). 순수 등록부 · 판정은 `src/config/features.ts`.
//
//   * 세션: `getCurrentAppSession` 이 요청마다 한 번 `getOrganizationFeatures(orgId)` 를 불러 `session.enabledFeatures` 에 싣는다.
//     서버 문(페이지 · 서버 액션)과 메뉴(클라이언트)가 모두 그 목록 하나만 본다 — `hasFeature(session, key)`.
//   * cron · 받기 API(세션 없음): `filterOrganizationsWithFeature` · `tryReadOrganizationFeatures` — 세 가지 결과
//     (켜짐 / 꺼짐 / 읽기 오류). **「꺼짐」이 확인됐을 때만** 행을 닫거나 거부한다. 읽기 오류면 이번 실행을 건너뛰고
//     (되돌리기 · 5xx) 다음 실행에서 다시 본다 — 잠깐의 오류가 영구 상태(failed 등)로 남으면 안 된다.
//   * 실패 규칙(2026-12-07 리뷰): 이 스위치는 **보안 경계가 아니라 이용 권한(entitlement)** 이다.
//       - 표 없음(42P01 · PGRST205 — 앱이 마이그레이션보다 먼저 배포): 「지금 동작 그대로」(네 기능 모두 켬).
//       - 그 밖의 오류 · 예외: **한 번 더 읽는다.** 그래도 실패하면 세션은 네 기능 모두 켬으로 본다(회사 id 와 오류 코드만 로그).
//         잠깐의 오류로 돈 내는 기능이 사라지거나 사용자가 쓰던 입력을 잃는 것보다, 새 회사에 잠깐 더 보이는 쪽이 낫다.
//   * service 클라이언트로 읽는다 — `getIdentityRows` 와 같은 이유(요청당 한 번 · 세션 계산 전용). 회사 id 로만 거른다.

import "server-only";

import { cache } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  FEATURE_KEYS,
  FEATURE_REGISTRY,
  FEATURES_ON_READ_ERROR,
  LEGACY_ENABLED_FEATURES,
  isMissingFeatureTableError,
  resolveEnabledFeatures,
  sessionHasFeature,
  type FeatureKey,
  type FeatureRow,
} from "@/config/features";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- 여러 클라이언트 타입(Database 제네릭 등)을 받는다.
type AnyClient = SupabaseClient<any, any, any>;

export { sessionHasFeature as hasFeature };

/** 한 번 읽은 결과 — 읽기 오류(`ok: false`)와 「꺼짐」을 구분한다. 표 없음은 `ok: true` + 모두 켬. */
export type FeatureReadResult = { ok: true; features: readonly FeatureKey[] } | { ok: false; code: string };

/** cron 용 결과 — 켜진 회사 Set, 또는 읽기 오류. */
export type FeatureFilterResult = { ok: true; enabled: Set<string> } | { ok: false; code: string };

type Attempt<T> = { ok: true; value: T } | { ok: false; code: string };

/** 한 번 시도하고, 표 없음이 아닌 오류면 한 번 더. 두 번 다 실패하면 마지막 오류 코드. */
async function withOneRetry<T>(attempt: () => Promise<Attempt<T>>): Promise<Attempt<T>> {
  const first = await attempt();
  if (first.ok) return first;
  return attempt();
}

async function attemptRead(db: AnyClient, organizationId: string): Promise<Attempt<readonly FeatureKey[]>> {
  try {
    const { data, error } = await db
      .from("organization_features")
      .select("feature_key, enabled")
      .eq("organization_id", organizationId);
    if (error) {
      if (isMissingFeatureTableError(error.code)) {
        console.warn("[features] table missing — legacy (all on)", { organizationId });
        return { ok: true, value: LEGACY_ENABLED_FEATURES };
      }
      return { ok: false, code: error.code ?? "unknown" };
    }
    return { ok: true, value: resolveEnabledFeatures((data as FeatureRow[] | null) ?? []) };
  } catch {
    return { ok: false, code: "exception" };
  }
}

/** 한 회사의 켜진 기능(세 가지 결과). 오류면 한 번 더 읽는다. 세션 없는 서버 코드(받기 API 등)용. */
export async function tryReadOrganizationFeatures(db: AnyClient, organizationId: string): Promise<FeatureReadResult> {
  const result = await withOneRetry(() => attemptRead(db, organizationId));
  if (result.ok) return { ok: true, features: result.value };
  console.error("[features] read failed after retry", { organizationId, code: result.code });
  return { ok: false, code: result.code };
}

/** 세션 규칙 — 읽기 오류가 남으면 네 기능 모두 켬(파일 머리 「실패 규칙」). */
export async function readOrganizationFeatures(db: AnyClient, organizationId: string): Promise<readonly FeatureKey[]> {
  const result = await tryReadOrganizationFeatures(db, organizationId);
  if (result.ok) return result.features;
  console.error("[features] session falls back to all features on", { organizationId, code: result.code });
  return FEATURES_ON_READ_ERROR;
}

/** 세션용 — 요청 안에서 한 번만 읽는다(React.cache). 회사 없는 세션은 부르지 않는다. */
export const getOrganizationFeatures = cache(
  async (organizationId: string): Promise<readonly FeatureKey[]> =>
    readOrganizationFeatures(getSupabaseServiceClient(), organizationId),
);

/** `key` 와 그 `requires` 를 모두 포함한 키 목록. */
function keysFor(key: FeatureKey): FeatureKey[] {
  return [key, ...(FEATURE_REGISTRY[key].requires ?? [])];
}

async function attemptFilter(db: AnyClient, key: FeatureKey, ids: string[]): Promise<Attempt<Set<string>>> {
  try {
    const { data, error } = await db
      .from("organization_features")
      .select("organization_id, feature_key, enabled")
      .in("organization_id", ids)
      .in("feature_key", keysFor(key));
    if (error) {
      if (isMissingFeatureTableError(error.code)) {
        console.warn("[features] table missing — legacy (all on)", { key });
        return { ok: true, value: new Set(ids) };
      }
      return { ok: false, code: error.code ?? "unknown" };
    }
    const byOrg = new Map<string, FeatureRow[]>();
    for (const row of (data as (FeatureRow & { organization_id: string })[] | null) ?? []) {
      const list = byOrg.get(row.organization_id) ?? [];
      list.push(row);
      byOrg.set(row.organization_id, list);
    }
    return { ok: true, value: new Set(ids.filter((id) => resolveEnabledFeatures(byOrg.get(id) ?? []).includes(key))) };
  } catch {
    return { ok: false, code: "exception" };
  }
}

/**
 * cron 용 — 주어진 회사들 중 `key` 가 켜진 회사(Set), 또는 읽기 오류(`ok: false`). 회사가 많아도 읽기 한 번(`in`),
 * 오류면 한 번 더. **오류일 때 호출부는 아무 행도 닫지 않는다** — 이번 실행을 건너뛴다(파일 머리).
 */
export async function filterOrganizationsWithFeature(
  db: AnyClient,
  key: FeatureKey,
  organizationIds: readonly string[],
): Promise<FeatureFilterResult> {
  const ids = [...new Set(organizationIds.filter(Boolean))];
  if (ids.length === 0) return { ok: true, enabled: new Set() };
  const result = await withOneRetry(() => attemptFilter(db, key, ids));
  if (result.ok) return { ok: true, enabled: result.value };
  console.error("[features] cron read failed after retry", { key, organizations: ids.length, code: result.code });
  return { ok: false, code: result.code };
}

export { FEATURE_KEYS };
