import "server-only";

import { landingOfMembership, ORG_SWITCH_ENABLED } from "@/lib/active-organization";
import { getIdentityRows } from "@/lib/identity-rows";
import { defaultRouteForMembership } from "@/lib/onboarding-landing";
import { commitActiveOrganization } from "@/lib/organization-switch-server";

/**
 * 회사 바꾸기의 공용 본체(PMS 0-B) — 웹 서버 액션 `switchOrganization` 과 앱 API `POST /api/app/v1/organization` 이 같이 쓴다.
 * **누구인지 · 계정이 살아 있는지는 부르는 쪽이 먼저 확인한다**(웹: 온보딩 판정 + 쿠키 세션, 앱: Bearer 엄격 확인).
 * 여기는 「그 사람이 그 회사의 활성 소속인가」만 다시 보고 `profiles.last_used_organization_id` 를 바꾼다.
 * 소속은 확인된 사용자 id 로만 읽는다 — 요청이 준 회사 id 는 그 목록 안에서 고르는 데만 쓴다.
 */

export type SwitchOrganizationResult =
  | { ok: true; landing: "/admin" | "/mobile" }
  | { ok: false; error: "forbidden" | "invalid" | "failed" };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseOrganizationIdInput(value: unknown): string | null {
  const organizationId = typeof value === "string" ? value.trim() : "";
  return UUID_RE.test(organizationId) ? organizationId : null;
}

export async function switchActiveOrganization(input: { userId: string; organizationId: string }): Promise<SwitchOrganizationResult> {
  const organizationId = parseOrganizationIdInput(input.organizationId);
  if (!organizationId) return { ok: false, error: "invalid" };
  if (!ORG_SWITCH_ENABLED) return { ok: false, error: "forbidden" };

  const identity = await getIdentityRows(input.userId);
  const target = identity.memberships.find(
    (row) =>
      row.organization_id === organizationId && row.status === "active" && row.organizations?.status === "active",
  );
  if (!target) return { ok: false, error: "forbidden" };

  if (!(await commitActiveOrganization(input.userId, organizationId, { audit: true }))) {
    return { ok: false, error: "failed" };
  }

  // 온보딩 도착과 같은 판정 — 그 회사 멤버십의 팀 종류 → 단계(0-J J6c · 0-G G1: 운영자라도 플랫폼 역할이 이기지 않는다).
  return { ok: true, landing: defaultRouteForMembership(landingOfMembership(target)) };
}
