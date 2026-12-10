import "server-only";
import { cache } from "react";
import {
  CAPABILITY_KEYS,
  ORG_TIERS,
  capabilityAllowed,
  type Capability,
  type OrgTier,
} from "@/config/capabilities";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

/**
 * 권한 판정 — 서버 쪽 리졸버.
 *
 * 설계: `docs/engineering/14-permission-architecture.md` §5 · `docs/engineering/17-appendix/17f-0J-roles.md`(0-J J3)
 *
 * 규칙 자체는 `capabilityAllowed`(순수 함수 — 단계 표 + 운영자 + 지원 보기)가 갖고 있고, 여기서는 **멤버십 단계(tier) · 운영자 여부를
 * 읽어** 그 함수에 넘긴다. SQL 쪽 `has_capability()`(J3 부터 `has_tier_capability` 에 맡김)도 같은 규칙이다 — 세 경로(서버 · 클라이언트 · RLS)가
 * 한 규칙을 공유한다. 개인 부여 · 막기(`membership_permission_overrides`)는 J3 부터 판정에 들지 않는다(J-D10).
 *
 * **요청당 1회만 조회한다.** `react.cache` 로 감싸 같은 요청 안에서 여러 게이트가 물어도 DB 는 한 번만 간다.
 */

/** DB 값이 단계 셋 중 하나인가 — 모르는 값은 단계 없음(권한 없음)으로 본다. */
export function asOrgTier(value: unknown): OrgTier | null {
  return typeof value === "string" && (ORG_TIERS as readonly string[]).includes(value) ? (value as OrgTier) : null;
}

type CapabilityInput = {
  organizationId: string;
  userId: string;
};

/**
 * 이미 읽어 둔 단계로 권한을 계산한다 — **조회를 하지 않는다.** 세션 조립부가 멤버십과 같은 배치로 tier 를 읽어 두고 부른다.
 */
export function computeCapabilities(
  tier: OrgTier | null,
  /**
   * 활성 플랫폼 운영자 — `tier` 가 그 회사 활성 멤버십 단계일 때만 넘긴다(부르는 쪽이 멤버십을 확인한 뒤). 운영자 + 멤버면 모든 키
   * (0-G G2 · G-D1, DB `has_capability` 와 같은 규칙 — 판정은 `capabilityAllowed` 하나).
   */
  platformOperator = false,
  /** 0-G G3 지원 보기 세션 — 어드민 단계 − 민감 키(`capabilityAllowed` 의 `supportMode`). */
  supportMode = false,
): Capability[] {
  return CAPABILITY_KEYS.filter((capability) =>
    capabilityAllowed({ capability, orgTier: tier, platformOperator, supportMode }),
  );
}

/**
 * 이 사용자가 **지금 실제로 가진** 권한 키 전체(그 회사 활성 멤버십 단계 + 운영자). 둘 중 하나라도 못 읽으면 권한 없음.
 */
export const resolveCapabilities = cache(
  async (input: CapabilityInput): Promise<Capability[]> => memberCapabilities(input.organizationId, input.userId) as Promise<Capability[]>,
);

/** 단건 판정. 내부적으로 같은 캐시를 타므로 여러 번 불러도 조회는 1회다. */
export async function can(input: CapabilityInput, capability: Capability): Promise<boolean> {
  const capabilities = await resolveCapabilities(input);
  return capabilities.includes(capability);
}

/**
 * 조직 · 사용자만으로 그 사람의 권한을 계산한다(활성 멤버십 단계 · 플랫폼 운영자를 직접 읽음) — 세션 회사가 다를 수 있는 서버 액션이나
 * **다른 사람**을 판정할 때 쓴다(근태 · 급여 · 연차 게이트). 비활성 · 멤버 아님 · 읽기 실패면 빈 목록.
 */
export const memberCapabilities = cache(
  async (organizationId: string, userId: string): Promise<readonly Capability[]> => {
    const service = getSupabaseServiceClient();
    const [pa, m] = await Promise.all([
      service.from("platform_admins").select("id").eq("user_id", userId).eq("is_active", true).maybeSingle(),
      service
        .from("memberships")
        .select("tier, status")
        .eq("organization_id", organizationId)
        .eq("user_id", userId)
        .maybeSingle(),
    ]);
    if (pa.error || m.error) {
      console.error("[capabilities] member read failed:", (pa.error ?? m.error)?.message);
      return [];
    }
    const row = m.data as { tier: string | null; status: string } | null;
    // 멤버가 아니면 운영자라도 권한 없음(0-G G2). 운영자 + 활성 멤버면 모든 키(`capabilityAllowed`).
    const tier = row?.status === "active" ? asOrgTier(row.tier) : null;
    return tier ? computeCapabilities(tier, Boolean(pa.data)) : [];
  },
);

/**
 * 이 키를 가진 활성 멤버의 id — 알림 받는 사람 고르기(보이는 범위는 넓히지 않는다). 멤버십 단계 + **그 회사 활성 멤버인 플랫폼 운영자**
 * (모든 키, 0-G G2)로 센다 — DB `has_capability` 와 같은 판정 `capabilityAllowed`.
 */
export async function memberIdsWithCapability(organizationId: string, capability: Capability): Promise<string[]> {
  const service = getSupabaseServiceClient();
  const [mRes, pRes] = await Promise.all([
    service.from("memberships").select("user_id, tier").eq("organization_id", organizationId).eq("status", "active"),
    service.from("platform_admins").select("user_id").eq("is_active", true),
  ]);
  // 운영자 행을 못 읽으면 판정이 DB 와 어긋나므로 아무에게도 보내지 않는다.
  if (mRes.error || pRes.error) {
    console.error("[capabilities] memberIdsWithCapability read failed:", (mRes.error ?? pRes.error)?.message);
    return [];
  }
  const operators = new Set(((pRes.data ?? []) as { user_id: string }[]).map((r) => r.user_id));
  return ((mRes.data ?? []) as { user_id: string; tier: string | null }[])
    .filter((m) =>
      capabilityAllowed({ capability, orgTier: asOrgTier(m.tier), platformOperator: operators.has(m.user_id) }),
    )
    .map((m) => m.user_id);
}
